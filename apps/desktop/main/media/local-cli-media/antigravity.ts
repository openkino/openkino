import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { client, methods, ndJsonStream, RequestError } from '@agentclientprotocol/sdk';
import { z } from 'zod';
import sharp from 'sharp';
import { ANTIGRAVITY_IMAGE_MODEL } from '../../../../../packages/shared/models/antigravity-image';
import { generationStages } from '../../../../../packages/shared/models/generation-stage';
import {
  antigravityEnvironment,
  antigravityHome,
  findAntigravityExecutable,
  resolveAntigravityExecutable,
} from '../../agent/antigravity-executable';
import { RUNTIME_RESOURCES } from '../../../../../packages/shared/ipc/runtime-resources';
import { atomicWrite } from '../../canvas/storage';
import type { LocalCliAdapter, LocalCliRunRequest } from './types';

const maxImageBytes = 32 * 1024 * 1024;
const sessionIdSchema = z.string().uuid();
const receiptSchema = z.object({
  requestId: sessionIdSchema,
  model: z.literal(ANTIGRAVITY_IMAGE_MODEL),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

async function readImage(file: string) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size > maxImageBytes) throw new Error('Antigravity 图片文件无效或超过 32 MiB。');
  const bytes = await fs.readFile(file);
  const metadata = await sharp(bytes, { limitInputPixels: 100_000_000 }).metadata();
  if (metadata.format !== 'png' || !metadata.width || !metadata.height) throw new Error('Antigravity 未返回有效 PNG。');
  return bytes;
}

// agy's generate_image writes JPEG (2026-11-25, agy 1.5.16) and may write PNG; the task result is always stored as PNG.
const artifactImage = /\.(?:png|jpe?g|webp)$/i;

async function toPng(file: string) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size > maxImageBytes) throw new Error('Antigravity 图片文件无效或超过 32 MiB。');
  const bytes = await fs.readFile(file);
  const metadata = await sharp(bytes, { limitInputPixels: 100_000_000 }).metadata();
  return metadata.format === 'png' ? bytes : sharp(bytes, { limitInputPixels: 100_000_000 }).png().toBuffer();
}

async function readResult(directory: string) {
  const receipt = receiptSchema.parse(JSON.parse(await fs.readFile(path.join(directory, 'result.json'), 'utf8')));
  const file = path.join(directory, 'result.png');
  if (digest(await readImage(file)) !== receipt.sha256) throw new Error('Antigravity 图片回执哈希不匹配。');
  return { file, requestId: receipt.requestId, model: receipt.model };
}

const redact = (message: string) =>
  message.replace(/(?:Bearer\s+\S+|(?:api[_-]?key|token|password)\s*[=:]\s*\S+)/gi, '[REDACTED]');

export async function runAntigravityImage(request: LocalCliRunRequest, executable: string, geminiDirectory: string) {
  const { directory } = request;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15 * 60_000)]);
  signal.throwIfAborted();
  await fs.mkdir(directory, { mode: 0o700 });
  const workspace = path.join(directory, 'workspace');
  await fs.mkdir(workspace, { mode: 0o700 });
  const assetRoot = await fs.realpath(request.assetDirectory);
  const images = [];
  for (const reference of request.references) {
    const file = await fs.realpath(reference.path);
    if (!file.startsWith(assetRoot + path.sep)) throw new Error('Antigravity 参考图必须来自项目素材库。');
    const bytes = await sharp(file, { limitInputPixels: 100_000_000 })
      .rotate()
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer();
    images.push({ type: 'image' as const, mimeType: 'image/png', data: bytes.toString('base64') });
  }
  const env = await antigravityEnvironment(executable);
  const appDataDirectory = 'antigravity-cli';
  const child = spawn(
    executable,
    [
      'acp',
      '--gemini-dir',
      geminiDirectory,
      '--app-data-dir',
      appDataDirectory,
      '--include-default-customizations=false',
      '--disable-telemetry',
      '--sandbox',
    ],
    { cwd: workspace, env, signal, stdio: 'pipe', windowsHide: true },
  );
  let stderr = '';
  const generatorCalls = new Set<string>();
  let response = '';
  child.stderr.on('data', chunk => {
    stderr = (stderr + chunk).slice(-4000);
  });
  const stopped = new Promise<never>((_, reject) => {
    child.once('error', reject);
    child.once('exit', (code, reason) =>
      reject(new Error(`Antigravity CLI 退出（${code ?? reason}）\n${redact(stderr)}`)),
    );
  });
  try {
    const app = client({ name: 'openkino-image' } as never);
    app.onRequest(methods.client.session.requestPermission, async ({ params }) => {
      const rejection = params.options.find(option => option.kind === 'reject_once');
      return { outcome: rejection ? { outcome: 'selected', optionId: rejection.optionId } : { outcome: 'cancelled' } };
    });
    app.onNotification(methods.client.session.update, ({ params }) => {
      const update = params.update as typeof params.update & { name?: string; rawInput?: { TypeName?: string } };
      if (
        update.sessionUpdate === 'tool_call' &&
        update.name === 'invoke_subagent' &&
        update.rawInput?.TypeName === 'image-generator'
      )
        generatorCalls.add(update.toolCallId);
      if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text')
        response = (response + update.content.text).slice(-2000);
    });
    const connection = app.connect(
      ndJsonStream(Writable.toWeb(child.stdin) as never, Readable.toWeb(child.stdout) as never),
    );
    await Promise.race([
      connection.agent.request(methods.agent.initialize, {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'openkino-image', version: '1.0.0' },
      }),
      stopped,
    ]);
    const session = await Promise.race([
      connection.agent.request(methods.agent.session.new, {
        cwd: workspace,
        mcpServers: [],
      }),
      stopped,
    ]);
    const requestId = sessionIdSchema.parse(session.sessionId);
    await request.onIdentity(requestId);
    const prompt = [
      'Use the built-in image-generator subagent exactly once to generate one image for the creative brief below.',
      'Use any attached images as visual references. Ask the subagent for one result and no variations or retries.',
      "Wait until the image exists in this conversation's artifacts before ending the turn. Do not use shell commands, external providers, or produce an image from code.",
      'Creative brief:',
      request.prompt,
    ].join('\n');
    await request.onStage(generationStages.submitting);
    await atomicWrite(path.join(directory, 'request.json'), {
      taskId: request.taskId,
      requestId,
      model: ANTIGRAVITY_IMAGE_MODEL,
      prompt,
    });
    signal.throwIfAborted();
    request.beforeSubmit();
    const turn = await Promise.race([
      connection.agent.request(methods.agent.session.prompt, {
        sessionId: requestId,
        prompt: [{ type: 'text', text: prompt }, ...images],
      }),
      stopped,
    ]);
    if (turn.stopReason !== 'end_turn' || generatorCalls.size !== 1)
      throw new Error(
        `Antigravity 图片生成未完成（${turn.stopReason}，原生生成调用 ${generatorCalls.size} 次）。\n${redact(response)}`,
      );
    await request.onStage(generationStages.readingResult);
    const artifacts = path.join(geminiDirectory, appDataDirectory, 'brain', requestId);
    const files = (await fs.readdir(artifacts, { withFileTypes: true })).filter(
      entry => entry.isFile() && artifactImage.test(entry.name),
    );
    if (files.length !== 1)
      throw new Error(`Antigravity 会话返回 ${files.length} 张图片，画布任务需要一张。\n${redact(response)}`);
    const bytes = await toPng(path.join(artifacts, files[0].name));
    signal.throwIfAborted();
    const file = path.join(directory, 'result.png');
    await fs.writeFile(file, bytes, { flag: 'wx', mode: 0o600, flush: true });
    await atomicWrite(path.join(directory, 'result.json'), {
      requestId,
      model: ANTIGRAVITY_IMAGE_MODEL,
      sha256: digest(bytes),
    });
    return { file, requestId, model: ANTIGRAVITY_IMAGE_MODEL };
  } catch (error) {
    if (error instanceof RequestError && error.code === RequestError.authRequired().code)
      throw new Error(`请先在 Antigravity Agent 面板登录 Google。\n${error.message}`, { cause: error });
    throw error;
  } finally {
    child.kill();
  }
}

export const antigravityAdapter: LocalCliAdapter = {
  cli: 'antigravity',
  async status() {
    return (await findAntigravityExecutable())
      ? { available: true, detail: '已安装 Antigravity CLI', model: ANTIGRAVITY_IMAGE_MODEL }
      : {
          available: false,
          detail: `需要先下载 Antigravity 组件（${(RUNTIME_RESOURCES.antigravity.source.bytes / 1e6).toFixed(0)} MB），可在 Agent 面板选择 Antigravity 后下载。`,
        };
  },
  async run(request) {
    return runAntigravityImage(request, await resolveAntigravityExecutable(), path.join(antigravityHome(), '.gemini'));
  },
  readResult,
};
