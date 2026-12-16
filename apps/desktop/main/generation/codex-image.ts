import { hostMessage } from '../app/host-message';
import { localCliStage } from '../../../../packages/shared/models/generation-stage';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs, constants } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { discoverExecutable, localCliEnvironment } from '../app/discover-executable';
import { atomicWrite } from '../canvas/storage';
import type { CodexImageStatus } from '../../../../packages/shared/models/codex-image';

const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_FRAME = 48 * 1024 * 1024;
const cleanError = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /(?:sk-[A-Za-z0-9_-]+|Bearer\s+\S+|(?:api[_-]?key|token|password)\s*[=:]\s*\S+)/gi,
    '[REDACTED]',
  );
const within = (root: string, file: string) => file.startsWith(root + path.sep);

/** One owned stdio process. No shared daemon, imported conversation or global config writes. */
export class CodexImageRpc {
  private child: ChildProcessWithoutNullStreams;

  private buffer = '';

  private counter = 0;

  private pending = new Map<
    number,
    { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();

  private failure?: Error;

  private closed = false;

  private notifications = Promise.resolve();

  onEvent: (method: string, params: any) => Promise<void> = async () => {};

  onFailure: (error: Error) => void = () => {};

  constructor(executable: string, cwd: string, env: NodeJS.ProcessEnv = process.env) {
    this.child = spawn(executable, ['app-server', '--listen', 'stdio://'], {
      cwd,
      stdio: 'pipe',
      env,
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => {
      try {
        this.buffer += chunk;
        let index: number;
        while ((index = this.buffer.indexOf('\n')) >= 0) {
          const line = this.buffer.slice(0, index);
          this.buffer = this.buffer.slice(index + 1);
          if (line.length > MAX_FRAME) throw new Error(hostMessage('localCli.codex.frameTooLarge'));
          if (!line.trim()) continue;
          const frame = JSON.parse(line);
          const pending = this.pending.get(frame.id);
          if (pending && !frame.method) {
            this.pending.delete(frame.id);
            clearTimeout(pending.timer);
            if (frame.error)
              pending.reject(
                new Error(
                  hostMessage('localCli.codex.protocolFailed') +
                    hostMessage('localCli.providerOriginal') +
                    cleanError(frame.error),
                ),
              );
            else pending.resolve(frame.result);
          } else if (frame.method && frame.id !== undefined) {
            // Image-only sessions never approve shell, file edits, MCP, or interactive questions.
            this.write({
              id: frame.id,
              error: { code: -32601, message: 'This session only permits built-in image generation.' },
            });
          } else if (frame.method) {
            this.notifications = this.notifications.then(() => this.onEvent(frame.method, frame.params ?? {}));
            void this.notifications.catch(error => this.fail(error));
          }
        }
        if (this.buffer.length > MAX_FRAME) throw new Error(hostMessage('localCli.codex.frameTooLarge'));
      } catch (error) {
        this.fail(error);
      }
    });
    // Drain stderr without exposing prompts, credentials, or generated image bytes.
    this.child.stderr.on('data', () => {});
    this.child.on('error', error =>
      this.fail(new Error(hostMessage('localCli.cannotStart', { cli: 'Codex', error: cleanError(error) }))),
    );
    this.child.stdin.on('error', () => this.fail(new Error(hostMessage('localCli.codex.connectionClosed'))));
    this.child.on('exit', () => {
      if (!this.closed) this.fail(new Error(hostMessage('localCli.codex.imageProcessExited')));
    });
  }

  private fail(error: unknown) {
    if (this.closed || this.failure) return;
    this.failure = new Error(cleanError(error));
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(this.failure);
    }
    this.pending.clear();
    this.onFailure(this.failure);
  }

  private write(value: unknown) {
    if (this.closed || this.child.stdin.destroyed) throw new Error(hostMessage('localCli.codex.connectionClosed'));
    this.child.stdin.write(JSON.stringify(value) + '\n');
  }

  request(method: string, params: unknown, timeout = 30_000): Promise<any> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const id = ++this.counter;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(hostMessage('localCli.codex.rpcTimeout', { method })));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.write({ id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  async initialize() {
    await this.request('initialize', { clientInfo: { name: 'openkino_image_provider', version: '0.1.0' } });
    this.write({ method: 'initialized' });
  }

  async close() {
    this.closed = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(hostMessage('localCli.codex.sessionClosed')));
    }
    this.pending.clear();
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        try {
          if (this.child.pid && process.platform !== 'win32') process.kill(-this.child.pid, 'SIGKILL');
          else this.child.kill('SIGKILL');
        } catch {
          /* already exited */
        }
      }, 1000);
      this.child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      this.child.stdin.end();
      try {
        if (this.child.pid && process.platform !== 'win32') process.kill(-this.child.pid, 'SIGTERM');
        else this.child.kill('SIGTERM');
      } catch {
        resolve();
      }
    });
  }
}

async function inspect(rpc: CodexImageRpc): Promise<CodexImageStatus> {
  // Login is the CLI's own business: whatever account the CLI uses is the one that pays.
  const capabilities = await rpc.request('modelProvider/capabilities/read', {});
  if (capabilities.imageGeneration !== true)
    return { available: false, detail: hostMessage('localCli.codex.noImageCapability') };
  const models = await rpc.request('model/list', {});
  const model = models.data?.find((item: any) => item.isDefault && item.inputModalities?.includes('image'))?.model;
  if (typeof model !== 'string') return { available: false, detail: hostMessage('localCli.codex.noImageInput') };
  return { available: true, model, detail: hostMessage('localCli.codex.imageConnected') };
}

export async function codexImageStatus(): Promise<CodexImageStatus> {
  const executable = await discoverExecutable('codex');
  if (!executable) return { available: false, detail: hostMessage('localCli.notFound', { cli: 'Codex' }) };
  const rpc = new CodexImageRpc(executable, homedir(), await localCliEnvironment(executable));
  try {
    await rpc.initialize();
    return await inspect(rpc);
  } catch (error) {
    return { available: false, detail: hostMessage('localCli.codex.cannotRun', { error: cleanError(error) }) };
  } finally {
    await rpc.close();
  }
}

export interface CodexImageRequest {
  taskId: string;
  directory: string;
  assetDirectory: string;
  prompt: string;
  imagePaths: string[];
  signal: AbortSignal;
  onStage: (stage: string) => Promise<void>;
  onIdentity: (threadId: string) => Promise<void>;
  beforeSubmit: () => void;
}
export interface CodexImageResult {
  file: string;
  threadId: string;
  turnId: string;
  itemId: string;
  model: string;
  /** The exact prompt text submitted to the image-generation turn. */
  finalPrompt: string;
  /** Staged reference paths in the exact order sent to Codex. */
  imagePaths: string[];
  sha256: string;
}

export async function readCodexImageResult(directory: string): Promise<CodexImageResult> {
  const receipt = JSON.parse(await fs.readFile(path.join(directory, 'result.json'), 'utf8'));
  const root = await fs.realpath(directory);
  const file = await fs.realpath(path.join(directory, 'result.png'));
  if (
    !within(root, file) ||
    !/^[A-Za-z0-9_-]{1,256}$/.test(receipt.threadId) ||
    typeof receipt.itemId !== 'string' ||
    typeof receipt.model !== 'string' ||
    typeof receipt.finalPrompt !== 'string' ||
    !Array.isArray(receipt.imagePaths) ||
    !receipt.imagePaths.every((value: unknown) => typeof value === 'string') ||
    typeof receipt.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(receipt.sha256)
  )
    throw new Error(hostMessage('localCli.codex.receiptInvalid'));
  const imagePaths = await Promise.all(
    receipt.imagePaths.map(async (value: string) => {
      const staged = await fs.realpath(value).catch(() => '');
      if (!staged || !within(root, staged)) throw new Error(hostMessage('localCli.codex.receiptReferencePath'));
      return staged;
    }),
  );
  const metadata = await sharp(file, { limitInputPixels: 100_000_000 }).metadata();
  if (!metadata.width || !metadata.height || (await fs.stat(file)).size > MAX_IMAGE_BYTES)
    throw new Error(hostMessage('localCli.codex.receiptFile'));
  const sha256 = createHash('sha256')
    .update(await fs.readFile(file))
    .digest('hex');
  if (sha256 !== receipt.sha256) throw new Error(hostMessage('localCli.codex.receiptHash'));
  return { ...receipt, file, imagePaths, sha256 };
}

export async function runCodexImage(request: CodexImageRequest): Promise<CodexImageResult> {
  const { signal, directory } = request;
  signal.throwIfAborted();
  const executable = await discoverExecutable('codex');
  if (!executable) throw new Error(hostMessage('localCli.notFound', { cli: 'Codex' }));
  // A directory is an invocation identity. An uncertain invocation must never run twice.
  await fs.mkdir(directory, { recursive: false, mode: 0o700 });
  const work = path.join(directory, 'workspace');
  await fs.mkdir(work, { mode: 0o700 });
  const assetRoot = await fs.realpath(request.assetDirectory);
  const inputs: { type: 'localImage'; path: string }[] = [];
  for (const [index, source] of request.imagePaths.entries()) {
    const file = await fs.realpath(source);
    if (!within(assetRoot, file) || !(await fs.stat(file)).isFile())
      throw new Error(hostMessage('localCli.codex.referenceInvalid'));
    await sharp(file, { limitInputPixels: 100_000_000 }).metadata();
    const staged = path.join(work, `reference-${index + 1}${path.extname(file) || '.image'}`);
    await fs.copyFile(file, staged, constants.COPYFILE_EXCL);
    inputs.push({ type: 'localImage', path: staged });
  }
  const rpc = new CodexImageRpc(executable, work, await localCliEnvironment(executable));
  let threadId = '',
    turnId = '',
    model = '',
    image: any;
  let resolveDone!: () => void, rejectDone!: (error: Error) => void;
  const done = new Promise<void>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });
  void done.catch(() => {});
  let submitted = false;
  let interrupting: Promise<unknown> | undefined;
  const abort = () => {
    if (threadId && turnId) {
      interrupting ??= rpc.request('turn/interrupt', { threadId, turnId }, 3000).catch(() => {});
      setTimeout(() => {
        void rpc.close();
      }, 0);
    } else void rpc.close();
    rejectDone(new Error(hostMessage('localCli.codex.imageStopped')));
  };
  const timeout = setTimeout(() => rejectDone(new Error(hostMessage('localCli.codex.imageTimeout'))), 15 * 60_000);
  signal.addEventListener('abort', abort, { once: true });
  rpc.onFailure = rejectDone;
  rpc.onEvent = async (method, params) => {
    if (params.threadId && params.threadId !== threadId) return;
    if (params.turnId && turnId && params.turnId !== turnId) return;
    if (method === 'turn/started') turnId = params.turn?.id ?? turnId;
    if (method === 'item/started' && params.item?.type === 'imageGeneration')
      await request.onStage(localCliStage('generating', 'Codex', 'image'));
    if (method === 'item/completed' && params.item?.type === 'imageGeneration') {
      if (image) throw new Error(hostMessage('localCli.codex.multipleImages'));
      image = params.item;
      if (image.failure?.type === 'usageLimitExceeded')
        throw new Error(
          `${hostMessage('localCli.codex.quotaExhausted')}${image.failure.resetsAt ? hostMessage('localCli.codex.quotaResets', { time: new Date(image.failure.resetsAt * 1000).toISOString() }) : ''}${hostMessage('localCli.providerOriginal')}${cleanError(image.failure)}`,
        );
      if (image.failure || image.status !== 'completed')
        throw new Error(
          hostMessage('localCli.codex.imageFailed') +
            hostMessage('localCli.providerOriginal') +
            cleanError(image.failure ?? { status: image.status, error: image.error }),
        );
    }
    if (method === 'turn/completed') {
      if (params.turn?.status !== 'completed')
        throw new Error(
          hostMessage('localCli.codex.turnUnfinished') +
            hostMessage('localCli.providerOriginal') +
            cleanError(params.turn?.error ?? { status: params.turn?.status }),
        );
      resolveDone();
    }
  };
  try {
    await rpc.initialize();
    signal.throwIfAborted();
    const status = await inspect(rpc);
    if (!status.available) throw new Error(status.detail);
    model = status.model!;
    const configured = await rpc.request('config/read', { includeLayers: false });
    const disabledMcp = Object.fromEntries(
      Object.keys(configured.config?.mcp_servers ?? {}).map(name => [`mcp_servers.${name}.enabled`, false]),
    );
    const thread = await rpc.request('thread/start', {
      cwd: work,
      model,
      modelProvider: 'openai',
      ephemeral: true,
      approvalPolicy: 'never',
      sandbox: 'workspace-write',
      config: {
        ...disabledMcp,
        'features.image_generation': true,
        'features.shell_tool': false,
        'features.multi_agent': false,
        web_search: 'disabled',
      },
      developerInstructions:
        "You are an image-only provider. Use the built-in image generation tool exactly once to generate or edit ONE raster image. Preserve the user's instructions and reference order. Do not call shell, code execution, MCP, web, API fallback, or any other external provider. Do not make a second generation attempt after any failure. Do not access or change project files. Return a short completion message after the image tool finishes.",
    });
    threadId = thread.thread?.id;
    if (typeof threadId !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(threadId))
      throw new Error(hostMessage('localCli.invalidThread'));
    await request.onIdentity(threadId);
    const finalPrompt = `Use the built-in image generation tool to ${inputs.length ? 'edit using the attached reference images' : 'generate an image'}. Generate exactly one image.\n\n${request.prompt}`;
    const imagePaths = await Promise.all(inputs.map(input => fs.realpath(input.path)));
    const imageSha256 = await Promise.all(
      imagePaths.map(async file =>
        createHash('sha256')
          .update(await fs.readFile(file))
          .digest('hex'),
      ),
    );
    await atomicWrite(path.join(directory, 'request.json'), {
      taskId: request.taskId,
      threadId,
      model,
      prompt: request.prompt,
      finalPrompt,
      imagePaths,
      imageSha256,
      submitted: false,
    });
    signal.throwIfAborted();
    request.beforeSubmit();
    await request.onStage(localCliStage('submit', 'Codex', 'image'));
    signal.throwIfAborted();
    request.beforeSubmit();
    // Persist intent before turn/start. No retry is allowed after this boundary.
    await atomicWrite(path.join(directory, 'request.json'), {
      taskId: request.taskId,
      threadId,
      model,
      prompt: request.prompt,
      finalPrompt,
      imagePaths,
      imageSha256,
      submitted: true,
    });
    submitted = true;
    const turn = await rpc.request('turn/start', { threadId, input: [{ type: 'text', text: finalPrompt }, ...inputs] });
    turnId = turn.turn?.id ?? '';
    if (signal.aborted) abort();
    await done;
    signal.throwIfAborted();
    if (!image || image.failure) throw new Error(hostMessage('localCli.codex.noStructuredImage'));
    await request.onStage(localCliStage('saving', 'Codex', 'image'));
    let bytes: Buffer;
    if (
      typeof image.result === 'string' &&
      image.result.length &&
      image.result.length <= Math.ceil(MAX_IMAGE_BYTES / 3) * 4 &&
      /^[A-Za-z0-9+/]+={0,2}$/.test(image.result)
    ) {
      bytes = Buffer.from(image.result, 'base64');
    } else if (typeof image.savedPath === 'string') {
      const file = await fs.realpath(image.savedPath);
      const generated = await fs
        .realpath(path.join(process.env.CODEX_HOME ?? path.join(homedir(), '.codex'), 'generated_images'))
        .catch(() => '');
      if (!within(await fs.realpath(work), file) && !(generated && within(generated, file)))
        throw new Error(hostMessage('localCli.codex.outputOutside'));
      const info = await fs.stat(file);
      if (!info.isFile() || info.size < 1 || info.size > MAX_IMAGE_BYTES)
        throw new Error(hostMessage('localCli.codex.fileSize'));
      bytes = await fs.readFile(file);
    } else throw new Error(hostMessage('localCli.codex.noImageData'));
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new Error(hostMessage('localCli.codex.tooLarge'));
    const file = path.join(directory, 'result.png');
    await sharp(bytes, { limitInputPixels: 100_000_000 }).png().toFile(file);
    if ((await fs.stat(file)).size > MAX_IMAGE_BYTES) throw new Error(hostMessage('localCli.codex.pngTooLarge'));
    signal.throwIfAborted();
    if (typeof image.id !== 'string' || !image.id.length) throw new Error(hostMessage('localCli.codex.noResultId'));
    const result = {
      file: await fs.realpath(file),
      threadId,
      turnId,
      itemId: image.id,
      model,
      finalPrompt,
      imagePaths,
      sha256: createHash('sha256')
        .update(await fs.readFile(file))
        .digest('hex'),
    };
    signal.throwIfAborted();
    await atomicWrite(path.join(directory, 'result.json'), result);
    return result;
  } catch (error) {
    if (signal.aborted)
      await Promise.all([
        fs.rm(path.join(directory, 'result.json'), { force: true }),
        fs.rm(path.join(directory, 'result.png'), { force: true }),
      ]);
    throw new Error(
      `${cleanError(error)}${submitted ? hostMessage('localCli.mayBeCharged', { cli: 'Codex' }) : hostMessage('localCli.imageNotSubmitted')}`,
    );
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
    await interrupting;
    await rpc.close();
  }
}
