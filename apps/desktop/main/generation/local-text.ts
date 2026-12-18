import { hostMessage } from '../app/host-message';
import { localCliStage } from '../../../../packages/shared/models/generation-stage';
import { execFile, spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { discoverExecutable, localCliEnvironment } from '../app/discover-executable';
import { antigravityEnvironment, antigravityHome, resolveAntigravityExecutable } from '../agent/antigravity-executable';
import { atomicWrite } from '../canvas/storage';
import { runCodexText, readCodexTextResult, type CodexTextRequest, type CodexTextResult } from './codex-text';
import type { LocalTextCli } from '../../../../packages/shared/models/text-models';

/** Text nodes run one tool-less turn on the same official CLI the Agent panel
 * uses. Claude Code and Antigravity are headless `-p` runs (formats recorded in
 * tests/fixtures/local-text); Codex goes through its app-server. The job
 * directory is the invocation identity, exactly like local media jobs. */

export type LocalTextRequest = CodexTextRequest;
export type LocalTextResult = CodexTextResult;

const clean = (e: unknown) =>
  String(e instanceof Error ? e.message : e).replace(/(?:Bearer\s+\S+|api[_-]?key\s*[=:]\s*\S+)/gi, '[REDACTED]');
const tail = (text: string) => text.trim().split('\n').slice(-6).join('\n');
const LABEL: Record<LocalTextCli, string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
const TIMEOUT_MS = 5 * 60_000;
// Claude reads the prompt from stdin so long prompts never hit argv limits.
export const CLAUDE_TEXT_ARGS = [
  '-p',
  '--output-format',
  'json',
  '--tools',
  '',
  '--no-session-persistence',
  '--setting-sources',
  '',
  '--strict-mcp-config',
  '--max-turns',
  '1',
];
// agy print mode has no stdin prompt; `-p=` keeps a prompt starting with "-" from being read as a flag.
export const antigravityTextArgs = (prompt: string) => [
  '--output-format',
  'json',
  '--disable-slash-commands',
  '--sandbox',
  `-p=${prompt}`,
];

interface HeadlessText {
  executable: 'claude' | 'agy';
  args(prompt: string): string[];
  stdin(prompt: string): string;
  parse(stdout: string): { text: string; requestId: string; model: string };
}

/** Parses one finished Claude Code headless run. Exported for fixture tests. */
export function parseLocalTextOutput(stdout: string): { text: string; requestId: string; model: string } {
  let value: Record<string, any>;
  try {
    value = JSON.parse(stdout.trim().split('\n').at(-1) ?? '');
  } catch {
    throw new Error('Claude Code 未返回可解析的结果');
  }
  if (value.type !== 'result' || value.subtype !== 'success' || value.is_error)
    throw new Error(
      `Claude Code 文本生成失败\n供应商原始错误：\n${clean(value.result ?? value.subtype ?? '未知错误')}`,
    );
  return {
    text: String(value.result ?? ''),
    requestId: String(value.session_id ?? ''),
    model: Object.keys(value.modelUsage ?? {})[0] ?? 'claude',
  };
}

/** Parses one finished `agy -p --output-format json` run (format in tests/fixtures/local-text). */
export function parseAntigravityTextOutput(stdout: string): { text: string; requestId: string; model: string } {
  let value: Record<string, any>;
  try {
    value = JSON.parse(stdout.trim().split('\n').at(-1) ?? '');
  } catch {
    throw new Error('Antigravity 未返回可解析的结果');
  }
  if (value.status !== 'SUCCESS')
    throw new Error(`Antigravity 文本生成失败\n供应商原始错误：\n${clean(value.error ?? value.status ?? '未知错误')}`);
  return { text: String(value.response ?? ''), requestId: String(value.conversation_id ?? ''), model: 'antigravity' };
}

const HEADLESS: Record<Exclude<LocalTextCli, 'codex'>, HeadlessText> = {
  claude: { executable: 'claude', args: () => CLAUDE_TEXT_ARGS, stdin: prompt => prompt, parse: parseLocalTextOutput },
  antigravity: { executable: 'agy', args: antigravityTextArgs, stdin: () => '', parse: parseAntigravityTextOutput },
};

/** Resolves with stdout whatever the exit code: both CLIs report provider errors as JSON on stdout. */
async function runProcess(
  cli: Exclude<LocalTextCli, 'codex'>,
  executable: string,
  prompt: string,
  cwd: string,
  signal: AbortSignal,
): Promise<string> {
  const env =
    cli === 'antigravity'
      ? {
          ...(await antigravityEnvironment(executable)),
          HOME: antigravityHome(),
          ...(process.platform === 'win32' ? { USERPROFILE: antigravityHome() } : {}),
        }
      : await localCliEnvironment(executable);
  delete env.CLAUDECODE;
  const route = HEADLESS[cli];
  return new Promise<string>((resolve, reject) => {
    const child = spawn(executable, route.args(prompt), {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    let stdout = '',
      stderr = '',
      settled = false;
    const stop = () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      try {
        if (child.pid && process.platform === 'win32')
          execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
        else if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM');
        else child.kill('SIGTERM');
      } catch {
        /* already exited */
      }
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(stdout);
    };
    const abort = () => {
      stop();
      finish(new Error(hostMessage('localCli.textStopped', { cli: LABEL[cli] })));
    };
    const timer = setTimeout(() => {
      stop();
      finish(new Error(hostMessage('localCli.textTimeout', { cli: LABEL[cli], minutes: TIMEOUT_MS / 60_000 })));
    }, TIMEOUT_MS);
    signal.addEventListener('abort', abort, { once: true });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-8000);
    });
    child.on('error', error =>
      finish(new Error(hostMessage('localCli.cannotStart', { cli: LABEL[cli], error: clean(error) }))),
    );
    child.on('exit', code =>
      code === 0 || stdout.trim()
        ? finish()
        : finish(
            new Error(
              `${hostMessage('localCli.processExited', { cli: LABEL[cli], code: code ?? 'signal' })}${stderr.trim() ? `\n${clean(tail(stderr))}` : ''}`,
            ),
          ),
    );
    child.stdin.on('error', () => {
      /* reported through exit */
    });
    child.stdin.end(route.stdin(prompt));
  });
}

export async function runLocalText(cli: LocalTextCli, request: LocalTextRequest): Promise<LocalTextResult> {
  if (cli === 'codex') return runCodexText(request);
  request.signal.throwIfAborted();
  const executable =
    cli === 'antigravity' ? await resolveAntigravityExecutable() : await discoverExecutable(HEADLESS[cli].executable);
  if (!executable) throw new Error(hostMessage('localCli.notFound', { cli: LABEL[cli] }));
  await fs.mkdir(request.directory, { recursive: false, mode: 0o700 });
  const work = path.join(request.directory, 'workspace');
  await fs.mkdir(work, { mode: 0o700 });
  const receipt = { taskId: request.taskId, cli, prompt: request.prompt };
  await atomicWrite(path.join(request.directory, 'request.json'), { ...receipt, submitted: false });
  request.signal.throwIfAborted();
  request.beforeSubmit();
  await request.onStage(localCliStage('submit', LABEL[cli], 'text'));
  request.signal.throwIfAborted();
  request.beforeSubmit();
  // Persist intent before spawning. No retry is allowed after this boundary.
  await atomicWrite(path.join(request.directory, 'request.json'), { ...receipt, submitted: true });
  try {
    await request.onStage(localCliStage('generating', LABEL[cli], 'text'));
    const parsed = HEADLESS[cli].parse(await runProcess(cli, executable, request.prompt, work, request.signal));
    request.signal.throwIfAborted();
    if (!parsed.text.trim()) throw new Error(hostMessage('localCli.emptyText', { cli: LABEL[cli] }));
    if (parsed.requestId) await request.onIdentity(parsed.requestId);
    const result = { text: parsed.text.trim(), requestId: parsed.requestId || request.taskId, model: parsed.model };
    await atomicWrite(path.join(request.directory, 'result.json'), result);
    return result;
  } catch (error) {
    throw new Error(`${clean(error)}${hostMessage('localCli.mayBeCharged', { cli: LABEL[cli] })}`);
  }
}

export const readLocalTextResult = readCodexTextResult;

export async function localTextStatus(cli: LocalTextCli) {
  const executable = await discoverExecutable(cli === 'codex' ? 'codex' : HEADLESS[cli].executable);
  return executable
    ? { available: true, detail: hostMessage('localCli.textDetected', { cli: LABEL[cli] }) }
    : { available: false, detail: hostMessage('localCli.notFound', { cli: LABEL[cli] }) };
}
