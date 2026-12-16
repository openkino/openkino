import { batchQuote, executeLauncher, windowsScriptHeader } from '../app/script-launcher';
import { readEnvPath, withCanonicalPath } from '../app/discover-executable';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { publishCreativeSkillPlugins } from './creative-skills';
import { canvasLinkScheme } from '../../../../packages/shared/domain/canvas-link';
import { homedir } from 'node:os';
import {
  externalAgentClients,
  type ExternalAgentClient,
  type ExternalAgentSetupResult,
} from '../../../../packages/shared/ipc/external-agent';
import { bundledNodeExecutable } from '../app/bundled-node';

import {
  formatExternalAgentInstructions,
  shellQuote,
  type ExternalAgentInstructionOptions,
} from '../../../../packages/shared/ipc/external-agent-instructions.mjs';
export { shellQuote };

/** The config directories chosen in Agent settings; a Finder launch has no CLAUDE_CONFIG_DIR of its own. */
export async function chosenConfigEnvironment(profile: string): Promise<NodeJS.ProcessEnv> {
  let saved: Record<string, { configDir?: unknown } | undefined> = {};
  try {
    saved = JSON.parse(await fs.readFile(path.join(profile, 'delegated', 'cli-overrides.json'), 'utf8'));
  } catch {
    return {};
  }
  const env: NodeJS.ProcessEnv = {};
  for (const [runtime, key] of [
    ['claude_cli', 'CLAUDE_CONFIG_DIR'],
    ['codex_app_server', 'CODEX_HOME'],
  ] as const) {
    const value = saved?.[runtime]?.configDir;
    if (typeof value === 'string' && path.isAbsolute(value)) env[key] = value;
  }
  return env;
}

const runLauncher = (launcher: string, extraEnv: NodeJS.ProcessEnv) => (bin: string, args: string[]) =>
  executeLauncher(bin, args, {
    cwd: path.dirname(launcher),
    timeout: 300_000,
    maxBuffer: 1_048_576,
    env: withCanonicalPath(
      { ...process.env, ...extraEnv },
      [
        ...readEnvPath().split(path.delimiter),
        ...(process.platform === 'win32' && process.env.APPDATA ? [path.join(process.env.APPDATA, 'npm')] : []),
        path.join(homedir(), '.local', 'bin'),
        ...(process.platform === 'win32'
          ? []
          : [
              path.join(homedir(), '.npm-global/bin'),
              path.join(homedir(), '.grok/bin'),
              '/opt/homebrew/bin',
              '/usr/local/bin',
              '/usr/bin',
              '/bin',
            ]),
      ]
        .filter(entry => entry && path.isAbsolute(entry))
        .join(path.delimiter),
    ),
  });

/** Lists stale OpenKino connections; removal only ever follows an explicit apply. */
export async function pruneLocalAgents(
  launcher: string,
  apply: boolean,
  profile: string,
  run: (bin: string, args: string[]) => Promise<{ stdout: string }> = (bin, args) =>
    chosenConfigEnvironment(profile).then(env => runLauncher(launcher, env)(bin, args)),
) {
  if (!path.isAbsolute(launcher)) throw new Error('无效的本机 Agent 连接目标');
  const { stdout } = await run(launcher, ['doctor', '--prune', ...(apply ? ['--apply'] : [])]);
  const value = JSON.parse(stdout);
  if (!Array.isArray(value.stale) || !Array.isArray(value.hooks)) throw new Error('无效的清理结果');
  return {
    applied: value.applied === true,
    stale: value.stale as { client: string; name: string; launcher: string }[],
    hooks: value.hooks as { matcher: string; launcher: string }[],
    unchecked: (value.unchecked ?? []) as string[],
  };
}

function validateClientReceipt(value: unknown, client: ExternalAgentClient | 'auto'): ExternalAgentSetupResult {
  const clients = client === 'auto' ? externalAgentClients : [client];
  if (!value || typeof value !== 'object' || !('results' in value) || !Array.isArray(value.results))
    throw new Error('无效的客户端注册回执');
  const results = value.results;
  if (
    results.length !== clients.length ||
    !clients.every(
      client =>
        results.filter(
          (item: unknown) => item && typeof item === 'object' && 'client' in item && item.client === client,
        ).length === 1,
    )
  )
    throw new Error('无效的客户端注册回执');
  const statuses = ['registered', 'not_registered', 'not_installed', 'conflict', 'check_failed', 'removed'];
  if (
    value.results.some(
      (item: { status?: unknown }) => typeof item.status !== 'string' || !statuses.includes(item.status),
    )
  )
    throw new Error('无效的客户端注册状态');
  if (
    value.results.some(
      (item: { code?: unknown; nextAction?: unknown }) =>
        (item.code !== undefined && typeof item.code !== 'string') ||
        (item.nextAction !== undefined && typeof item.nextAction !== 'string'),
    ) ||
    ('nextAction' in value && value.nextAction !== undefined && typeof value.nextAction !== 'string')
  )
    throw new Error('无效的客户端注册回执');
  return {
    results: value.results.map((item: { client: string; status: string; code?: string; nextAction?: string }) => ({
      client: item.client,
      status: item.status,
      code: item.code,
      nextAction: item.nextAction,
    })),
    nextAction: 'nextAction' in value && typeof value.nextAction === 'string' ? value.nextAction : '',
  } as ExternalAgentSetupResult;
}

async function runLocalAgentCommand(
  action: 'setup' | 'doctor',
  launcher: string,
  desktopNumber: number,
  run: ((bin: string, args: string[]) => Promise<{ stdout: string }>) | undefined,
  profile: string | undefined,
  client: ExternalAgentClient | 'auto',
) {
  if (
    !path.isAbsolute(launcher) ||
    !Number.isSafeInteger(desktopNumber) ||
    desktopNumber < 1 ||
    (client !== 'auto' && !externalAgentClients.some(candidate => candidate === client))
  )
    throw new Error('无效的本机 Agent 连接目标');
  run ??= async (bin, args) => runLauncher(launcher, profile ? await chosenConfigEnvironment(profile) : {})(bin, args);
  const { stdout } = await run(launcher, [action, '--client', client, '--desktop-number', String(desktopNumber)]);
  return validateClientReceipt(JSON.parse(stdout), client);
}

/** Run the installed launcher in main; never accept renderer-supplied commands. */
export async function connectLocalAgents(
  launcher: string,
  desktopNumber: number,
  run?: (bin: string, args: string[]) => Promise<{ stdout: string }>,
  profile?: string,
  client: ExternalAgentClient | 'auto' = 'auto',
) {
  return runLocalAgentCommand('setup', launcher, desktopNumber, run, profile, client);
}

/** Read current registrations without registering clients or applying cleanup. */
export async function checkLocalAgents(
  launcher: string,
  desktopNumber: number,
  run?: (bin: string, args: string[]) => Promise<{ stdout: string }>,
  profile?: string,
) {
  return runLocalAgentCommand('doctor', launcher, desktopNumber, run, profile, 'auto');
}

/** A stable per-profile entrypoint, refreshed atomically when the installed app starts. */
export async function installExternalAgentLauncher(
  root: string,
  executable: string,
  bundle: string,
  isPackaged = false,
) {
  const nodeExecutable = bundledNodeExecutable();
  const directory = path.join(root, 'desktop-control');
  await fs.access(executable);
  await fs.access(bundle);
  await fs.access(nodeExecutable);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  await fs.chmod(directory, 0o700);
  const launchMetadata = path.join(directory, 'launch.json');
  const launchTemporary = `${launchMetadata}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(
      launchTemporary,
      JSON.stringify({ executable, appPath: isPackaged ? null : path.dirname(path.dirname(bundle)) }),
      { mode: 0o600, flag: 'wx' },
    );
    await fs.rename(launchTemporary, launchMetadata);
  } finally {
    await fs.rm(launchTemporary, { force: true });
  }
  const windows = process.platform === 'win32';
  const launcher = path.join(directory, windows ? 'openkino-mcp.cmd' : 'openkino-mcp');
  const script = windows
    ? `${windowsScriptHeader}rem Managed by OpenKino. No system Node is required.\r\nset NODE_OPTIONS=\r\nset ELECTRON_NO_ASAR=\r\n${batchQuote(nodeExecutable)} ${batchQuote(bundle)} --data-dir ${batchQuote(root)} %*\r\n`
    : `#!/bin/sh\n# Managed by OpenKino. No system Node is required.\nunset NODE_OPTIONS ELECTRON_NO_ASAR\nexec ${shellQuote(nodeExecutable)} ${shellQuote(bundle)} --data-dir ${shellQuote(root)} "$@"\n`;
  for (const entry of [launcher]) {
    const temporary = `${entry}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, script, { mode: 0o700, flag: 'wx' });
      await fs.rename(temporary, entry);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }
  const toolsSource = path.join(path.dirname(bundle), 'tools.json');
  let toolsSnapshot: string | undefined;
  try {
    toolsSnapshot = await fs.readFile(toolsSource, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (toolsSnapshot !== undefined) {
    const toolsFile = path.join(directory, 'tools.json');
    const toolsTemporary = `${toolsFile}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(toolsTemporary, toolsSnapshot, { mode: 0o600, flag: 'wx' });
      await fs.rename(toolsTemporary, toolsFile);
    } finally {
      await fs.rm(toolsTemporary, { force: true });
    }
  }
  // Publish the bundled guide inside this profile, not in another client's
  // global skill/config directory. Legacy launchers may have no bundled guide.
  const guideSource = path.join(path.dirname(bundle), 'skills/openkino-canvas/SKILL.md');
  let guide: string | undefined;
  try {
    guide = await fs.readFile(guideSource, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (guide !== undefined) {
    const folder = path.join(directory, 'skills/openkino-canvas');
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    const next = path.join(folder, `SKILL.${randomUUID()}.tmp`);
    try {
      await fs.writeFile(next, guide, { mode: 0o600, flag: 'wx' });
      await fs.rename(next, path.join(folder, 'SKILL.md'));
    } finally {
      await fs.rm(next, { force: true });
    }
  }
  const skillsRoot = path.join(path.dirname(bundle), 'skills');
  let hasRegistry = false;
  try {
    await fs.access(path.join(skillsRoot, 'registry.json'));
    hasRegistry = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (hasRegistry) await publishCreativeSkillPlugins(directory, skillsRoot, launcher);
  return launcher;
}

declare const __OPENKINO_DISTRIBUTION__: boolean;

// The build flag means the exact `openkino` distribution, excluding staging.
// Test brands can retain that flag, so the protocol identity must agree too.
export function externalAgentInstructions(
  launcher: string,
  root: string,
  desktopNumber?: number,
  publicRelease = typeof __OPENKINO_DISTRIBUTION__ !== 'undefined' &&
    __OPENKINO_DISTRIBUTION__ &&
    canvasLinkScheme === 'openkino',
  options?: ExternalAgentInstructionOptions,
) {
  return formatExternalAgentInstructions(launcher, root, desktopNumber, publicRelease, options);
}
