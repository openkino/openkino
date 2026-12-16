import { access, readFile, unlink, writeFile } from 'node:fs/promises';
import { constants, existsSync, readFileSync } from 'node:fs';
import { join, resolve, dirname, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import brand from '../../packages/shared/brand.json' with { type: 'json' };
import { diagnoseGenerationHook, installGenerationHook, pruneGenerationHooks } from './canvas-agent-hooks.mjs';

export class ControlError extends Error {
  constructor(code, message, nextAction) {
    super(message);
    this.code = code;
    this.nextAction = nextAction;
  }
}

// The exact `openkino` build flag excludes staging. Acceptance packages keep that
// flag, so they are told apart by the package metadata next to this bundle; if it
// cannot be read, keep the released app's name rather than renaming it.
function publicOpenkinoRelease() {
  if (
    typeof __OPENKINO_DISTRIBUTION__ === 'undefined' ||
    !__OPENKINO_DISTRIBUTION__ ||
    brand.protocolScheme !== 'openkino'
  )
    return false;
  try {
    const metadata = JSON.parse(readFileSync(join(dirname(process.argv[1] ?? ''), '..', 'package.json'), 'utf8'));
    return metadata.canvasStudioAcceptanceId === undefined;
  } catch {
    return true;
  }
}

export function controlProfile(root, desktopNumber, publicRelease = publicOpenkinoRelease()) {
  const directory = resolve(root);
  const launcher = join(
    directory,
    'desktop-control',
    process.platform === 'win32' ? 'openkino-mcp.cmd' : 'openkino-mcp',
  );
  const suffix = desktopNumber === undefined ? '' : `${String(desktopNumber).padStart(2, '0')}-`;
  const name = publicRelease
    ? desktopNumber === undefined
      ? 'openkino'
      : `openkino-${String(desktopNumber).padStart(2, '0')}`
    : `openkino-${suffix}${createHash('sha256').update(directory).digest('hex').slice(0, 4)}`;
  return {
    name,
    launcher,
    skillPath: join(directory, 'desktop-control', 'skills/openkino-canvas/SKILL.md'),
    mcpConfig: { command: launcher, args: ['mcp'] },
    cliFallback: {
      command: launcher,
      examples: [
        ['windows'],
        ['tools', '--summary'],
        ['tools', '--search', 'KEYWORDS'],
        ['tools', '--name', 'TOOL'],
        ['call', 'TOOL', '--input', 'arguments.json'],
      ],
    },
  };
}

export async function diagnoseControl(root, probe, desktopNumber) {
  if (desktopNumber !== undefined && (!Number.isSafeInteger(desktopNumber) || desktopNumber < 1))
    throw new ControlError(
      'INVALID_ARGUMENTS',
      'Invalid desktop number.',
      'Use the exact desktop number from OpenKino.',
    );
  const profile = controlProfile(root, desktopNumber);
  try {
    await access(profile.launcher, constants.X_OK);
  } catch {
    throw new ControlError(
      'LAUNCHER_UNAVAILABLE',
      'OpenKino CLI launcher is unavailable.',
      'Start the intended OpenKino profile once, or correct --data-dir. Do not use a different profile implicitly.',
    );
  }
  const result = await probe();
  if (
    desktopNumber !== undefined &&
    result.windows.filter(window => window.desktopNumber === desktopNumber).length !== 1
  )
    throw new ControlError(
      'DESKTOP_UNAVAILABLE',
      'The requested desktop is not uniquely available.',
      'Return to OpenKino and select the intended desktop. No registration was changed.',
    );
  const skillAvailable = await access(profile.skillPath).then(
    () => true,
    () => false,
  );
  return {
    status: 'ready',
    service: 'connected',
    ...profile,
    skillAvailable,
    windows: result.windows,
    toolCount: result.toolCount,
    eventHook: await diagnoseGenerationHook(profile.name, profile.launcher),
    projectAccess: 'not_requested',
    sessionToolsLoaded: 'unknown',
    nextAction:
      'Use the returned windows to match the explicit target; call target_project with BOTH windowId and projectId and access=read (or edit for authorized edits). Reuse bindingId. If MCP tools are not loaded in this session, use CLI call immediately. No project permission was granted by this check.',
  };
}

const exec = promisify(execFile);
const batchArg = value => `"${String(value).replaceAll('"', '""').replaceAll('%', '%%')}"`;

function resolveWindowsBin(bin) {
  if (process.platform !== 'win32' || /[\\/]/.test(bin)) return bin;
  const pathKey = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH');
  const dirs = [
    ...(pathKey ? (process.env[pathKey] ?? '').split(';') : []),
    ...(process.env.APPDATA ? [join(process.env.APPDATA, 'npm')] : []),
  ].filter(Boolean);
  const exts = /\.[a-z0-9]+$/i.test(bin) ? [''] : ['.exe', '.cmd', '.bat', ''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, bin + ext);
      if (existsSync(candidate)) return candidate;
    }
  }
  return bin;
}

function execCli(bin, args, opts = {}) {
  const resolved = resolveWindowsBin(bin);
  const env = { ...process.env, NO_COLOR: '1' };
  if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(resolved)) {
    const commandLine = `""${resolved.replaceAll('%', '%%')}"${args.length ? ' ' + args.map(batchArg).join(' ') : ''}"`;
    return exec(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', commandLine], {
      ...opts,
      env,
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
  }
  return exec(resolved, args, { ...opts, env, windowsHide: true });
}

const runClaude = args => execCli('claude', args, { timeout: 20_000, maxBuffer: 256 * 1024 });
const runClient = (bin, args, cwd) => execCli(bin, args, { cwd, timeout: 20_000, maxBuffer: 256 * 1024 });
const missingMcp = (output, name) =>
  output.split(/\r?\n/).some(raw => {
    const line = raw.trim();
    return (
      line === `No MCP server found with name: ${name}` ||
      line === `No MCP server named "${name}". Run \`claude mcp add\` to add one.` ||
      line.startsWith(`No MCP server named "${name}". Configured servers:`)
    );
  });

async function verifyStdio(profile) {
  const client = new Client({ name: 'openkino-setup-check', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: profile.launcher, args: ['mcp'], stderr: 'pipe' }), {
      timeout: 10_000,
    });
    const result = await client.listTools({}, { timeout: 10_000 });
    if (!result.tools.some(t => t.name === 'target_project')) throw new Error('Missing desktop tools');
  } catch {
    throw new ControlError(
      'STDIO_CHECK_FAILED',
      'The installed CLI could not expose the desktop MCP tools.',
      'Use doctor to check the profile and app version. No client configuration was changed.',
    );
  } finally {
    await client.close();
  }
}

const field = (output, name) =>
  output
    .split(/\r?\n/)
    .map(line => line.trim())
    .find(line => line.startsWith(`${name}:`))
    ?.slice(name.length + 1)
    .trim();
const checkFailed = () =>
  new ControlError(
    'CLIENT_CHECK_FAILED',
    'Could not establish the existing MCP configuration.',
    'Inspect the client version/configuration before retrying. No entry was changed; CLI call remains available.',
  );
const conflict = () =>
  new ControlError(
    'CONFIG_CONFLICT',
    'The MCP name points to a different or disabled configuration; it was preserved.',
    'Resolve the conflict explicitly; setup/remove never overwrite another entry.',
  );
export const sessionNotice = '已开着的会话需新开会话才加载工具；当前任务可继续使用 CLI call。';
export const unsupportedClients = ['claude.ai/code 网页版', 'Codex 云端', 'SSH 远程会话：连不到本地 MCP'];
const sameCommand = (entry, ready) =>
  entry.command === ready.launcher &&
  Array.isArray(entry.args) &&
  entry.args.length === 1 &&
  entry.args[0] === 'mcp' &&
  !entry.url &&
  !entry.cwd &&
  (!entry.env || Object.keys(entry.env).length === 0) &&
  (!entry.env_vars || entry.env_vars.length === 0);
const parseJson = output => {
  try {
    return JSON.parse(output);
  } catch {
    throw checkFailed();
  }
};

// CLI output contract: https://github.com/openai/codex/blob/main/codex-rs/cli/src/mcp_cmd.rs
function codexEntry(output, name) {
  const entry = parseJson(output);
  if (!entry || entry.name !== name || !entry.transport || typeof entry.transport.type !== 'string')
    throw checkFailed();
  return entry;
}

// Grok's list contract: https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/src/mcp_cmd.rs
// and flattened command/args: https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-config/src/mcp_server_config.rs
function grokEntry(output, name) {
  const entries = parseJson(output);
  if (
    !Array.isArray(entries) ||
    entries.some(
      entry =>
        !entry ||
        typeof entry.name !== 'string' ||
        typeof entry.scope !== 'string' ||
        (typeof entry.command !== 'string' && typeof entry.url !== 'string'),
    )
  )
    throw checkFailed();
  const found = entries.filter(entry => entry.name === name);
  if (found.length > 1) throw checkFailed();
  return found[0];
}

// agy (1.4.11–1.5.14) main.handleMCPList renders this table to stdout. See
// docs/agy-cli-format.md for installed-binary evidence. Commands are rendered
// as a single string, so preserve spaces rather than guessing argv boundaries.
function agyEntry(output, name) {
  const lines = output
    .split(/\r?\n/)
    .map(line => line.trimEnd())
    .filter(Boolean);
  if (lines.length === 1 && lines[0].trim() === 'No MCP servers configured.') return undefined;
  // Names may contain spaces, so slice by the header's column offsets.
  const header = lines.shift() ?? '';
  if (!/^NAME\s+TYPE\s+STATUS\s+COMMAND\/URL$/.test(header)) throw checkFailed();
  const [type, status, command] = ['TYPE', 'STATUS', 'COMMAND/URL'].map(column => header.indexOf(column));
  const entries = lines.map(line => {
    const entry = {
      name: line.slice(0, type).trim(),
      type: line.slice(type, status).trim(),
      status: line.slice(status, command).trim(),
      command: line.slice(command),
    };
    if (
      !entry.name ||
      !['stdio', 'http'].includes(entry.type) ||
      !['enabled', 'disabled'].includes(entry.status) ||
      !entry.command
    )
      throw checkFailed();
    return entry;
  });
  if (!entries.length || new Set(entries.map(entry => entry.name)).size !== entries.length) throw checkFailed();
  return entries.find(entry => entry.name === name);
}

function adapter(id, spec) {
  return { id, bin: id, detect: run => run(id, ['--version']), ...spec };
}

export const clientRegistry = {
  claude: adapter('claude', {
    get: name => ['mcp', 'get', name],
    add: ready => ['mcp', 'add', '--scope', 'user', '--transport', 'stdio', ready.name, '--', ready.launcher, 'mcp'],
    remove: name => ['mcp', 'remove', '--scope', 'user', name],
    missing: missingMcp,
    parse: output => output,
    matches: (output, ready) =>
      field(output, 'Type') === 'stdio' &&
      field(output, 'Command') === ready.launcher &&
      field(output, 'Args') === 'mcp',
  }),
  codex: adapter('codex', {
    get: name => ['mcp', 'get', name, '--json'],
    add: ready => ['mcp', 'add', ready.name, '--', ready.launcher, 'mcp'],
    remove: name => ['mcp', 'remove', name],
    missing: (output, name) =>
      output
        .split(/\r?\n/)
        .some(
          line =>
            line.trim() === `Error: No MCP server named '${name}' found.` ||
            line.trim() === `No MCP server named '${name}' found.`,
        ),
    parse: codexEntry,
    matches: (entry, ready) =>
      entry.enabled !== false &&
      !entry.disabled_reason &&
      entry.transport.type === 'stdio' &&
      sameCommand(entry.transport, ready),
  }),
  agy: adapter('agy', {
    get: () => ['mcp', 'list'],
    add: ready => ['mcp', 'add', ready.name, ready.launcher, 'mcp'],
    remove: name => ['mcp', 'remove', name],
    parse: agyEntry,
    matches: (entry, ready) =>
      entry.type === 'stdio' && entry.status === 'enabled' && entry.command === `${ready.launcher} mcp`,
  }),
  grok: adapter('grok', {
    get: () => ['mcp', 'list', '--json'],
    add: ready => ['mcp', 'add', '-s', 'user', ready.name, ready.launcher, '--', 'mcp'],
    remove: name => ['mcp', 'remove', '-s', 'user', name],
    parse: grokEntry,
    matches: (entry, ready) =>
      entry.scope === 'user' && entry.enabled !== false && !entry.blocked_reason && sameCommand(entry, ready),
  }),
};
export function selectedClients(client) {
  if (client === 'auto') return Object.values(clientRegistry);
  if (!Object.hasOwn(clientRegistry, client))
    throw new ControlError('UNSUPPORTED_CLIENT', 'Unsupported MCP client.', 'Use claude, codex, agy, grok or auto.');
  return [clientRegistry[client]];
}

async function inspectClient(adapter, ready, run) {
  if (adapter.inspect) return adapter.inspect(ready);
  let output;
  try {
    ({ stdout: output } = await run(adapter.bin, adapter.get(ready.name)));
  } catch (error) {
    if (error.code === 'ENOENT')
      throw new ControlError(
        'CLIENT_NOT_INSTALLED',
        `${adapter.id} CLI was not found on PATH; OpenKino CLI is ready.`,
        'Install the local CLI or use cliFallback.',
      );
    if (adapter.missing?.(`${error.stdout ?? ''}\n${error.stderr ?? ''}`, ready.name)) return undefined;
    throw checkFailed();
  }
  return adapter.parse(output, ready.name);
}

// Only an entry naming an OpenKino launcher that no longer exists is ours to replace.
const launcherOf = entry => {
  const raw = typeof entry === 'string' ? entry : JSON.stringify(entry ?? '');
  const matched = raw.match(
    /(?:[A-Za-z]:)?(?:\\{1,2}|\/)[^"'\n]*?(?:\\{1,2}|\/)desktop-control(?:\\{1,2}|\/)openkino-mcp(?:\.cmd)?/,
  )?.[0];
  return matched && typeof entry !== 'string' ? matched.replaceAll('\\\\', '\\') : matched;
};
export const isStaleEntry = (entry, exists = existsSync) => {
  const launcher = launcherOf(entry);
  return Boolean(launcher) && !exists(launcher);
};

async function removeEntry(adapter, target, run, settingsPath) {
  if (adapter.unregister) await adapter.unregister(target);
  else await run(adapter.bin, adapter.remove(target.name));
  if (adapter.id === 'claude')
    await pruneGenerationHooks({ name: target.name, ...(settingsPath ? { settingsPath } : {}) });
}

async function registerClient(adapter, root, ready, run) {
  let existing = await inspectClient(adapter, ready, run);
  if (
    existing !== undefined &&
    !adapter.matches(existing, ready) &&
    isStaleEntry(existing) &&
    !(adapter.id === 'claude' && !field(existing, 'Scope')?.startsWith('User config'))
  ) {
    try {
      await removeEntry(adapter, ready, run);
    } catch (error) {
      if (error instanceof ControlError) throw error;
      throw new ControlError(
        'REMOVAL_UNCERTAIN',
        'The stale entry could not be replaced.',
        'Run doctor before retrying.',
      );
    }
    existing = await inspectClient(adapter, ready, run);
  }
  let registration = 'reused',
    verified;
  if (existing !== undefined) {
    if (!adapter.matches(existing, ready)) throw conflict();
  } else {
    try {
      if (adapter.register) await adapter.register(ready);
      else await run(adapter.bin, adapter.add(ready));
    } catch (error) {
      if (error instanceof ControlError) throw error;
      throw new ControlError(
        'REGISTRATION_UNCERTAIN',
        'MCP registration did not return confirmed success.',
        'Run setup again to inspect existing configuration before any add. CLI call remains available; no automatic add retry was made.',
      );
    }
    registration = 'created';
    try {
      verified = await inspectClient(adapter, ready, run);
    } catch {
      throw new ControlError(
        'REGISTRATION_UNVERIFIED',
        'Registration returned success but could not be read back.',
        'Use CLI call now; run setup again to verify. Do not assume session tools have loaded.',
      );
    }
    if (verified === undefined)
      throw new ControlError(
        'REGISTRATION_UNVERIFIED',
        'Registration is still absent after add.',
        'Inspect the client before retrying; no automatic add retry was made.',
      );
    if (!adapter.matches(verified, ready)) throw conflict();
  }
  const migration =
    adapter.id === 'claude' ? await migrateLegacyBrand(root, ready, args => run(adapter.bin, args)) : [];
  const plugin = adapter.id === 'codex' ? await installCodexPlugin(root, args => run(adapter.bin, args)) : undefined;
  let eventHook;
  if (adapter.id === 'claude')
    try {
      eventHook = await installGenerationHook(ready.name, ready.launcher);
    } catch {
      throw new ControlError(
        'HOOK_SETUP_FAILED',
        'MCP is configured, but the generation event hook could not be installed and verified.',
        'Inspect Claude settings.json and run setup again; existing settings were preserved where possible. CLI track_progress remains available.',
      );
    }
  return {
    ...ready,
    registration,
    client: adapter.id,
    scope: registration === 'created' ? 'user' : 'existing',
    migration,
    ...(plugin ? { plugin } : {}),
    ...(eventHook ? { eventHook } : {}),
    nextAction: sessionNotice,
  };
}

const listArgs = {
  claude: ['mcp', 'list'],
  codex: ['mcp', 'list', '--json'],
  agy: ['mcp', 'list'],
  grok: ['mcp', 'list', '--json'],
};
const numberedNames = [
  'openkino',
  ...Array.from({ length: 20 }, (_, index) => `openkino-${String(index + 1).padStart(2, '0')}`),
];
/** Lists, and with apply removes, OpenKino entries and hooks whose launcher is gone. Nothing else is touched. */
export async function pruneClients(
  root,
  { apply = false, run = (bin, args) => runClient(bin, args, resolve(root)), exists = existsSync, settingsPath } = {},
) {
  const stale = [],
    unchecked = [];
  for (const adapter of Object.values(clientRegistry)) {
    let detected = false;
    try {
      await adapter.detect(run);
      detected = true;
      let names = numberedNames;
      if (listArgs[adapter.id]) {
        const listed = await run(adapter.bin, listArgs[adapter.id]);
        names = [
          ...new Set(`${listed.stdout ?? ''}\n${listed.stderr ?? ''}`.match(/\bopenkino(?:-[a-z0-9]+)*\b/g) ?? []),
        ];
      }
      for (const name of names) {
        const target = { name };
        const entry = await inspectClient(adapter, target, run);
        if (entry === undefined || !isStaleEntry(entry, exists)) continue;
        if (adapter.id === 'claude' && !field(entry, 'Scope')?.startsWith('User config')) continue;
        target.launcher = launcherOf(entry);
        stale.push({ client: adapter.id, ...target });
        if (apply) {
          await removeEntry(adapter, target, run, settingsPath);
          if ((await inspectClient(adapter, target, run)) !== undefined) throw checkFailed();
        }
      }
    } catch (error) {
      if (detected || (error.code !== 'ENOENT' && error?.code !== 'CLIENT_NOT_INSTALLED')) unchecked.push(adapter.id);
    }
  }
  const hooks = await pruneGenerationHooks({ launcherExists: exists, apply, ...(settingsPath ? { settingsPath } : {}) })
    .then(result => result.removed)
    .catch(() => {
      if (!unchecked.includes('claude')) unchecked.push('claude');
      return [];
    });
  return { applied: apply && unchecked.length === 0, stale, hooks, unchecked };
}

/** CLI and file adapters share inspect/conflict/commit/readback semantics. */
/** Setup is the pairing: a paired client edits without a per-connection prompt (read by electron/main.ts pairedClient). */
async function setPaired(root, client, paired) {
  const file = join(root, 'desktop-control', 'paired-clients.json');
  let clients = [];
  try {
    ({ clients } = JSON.parse(await readFile(file, 'utf8')));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const next = paired ? [...new Set([...clients, client])] : clients.filter(id => id !== client);
  await writeFile(file, `${JSON.stringify({ clients: next })}\n`, { mode: 0o600 });
}

export async function manageClients(
  root,
  probe,
  {
    action = 'setup',
    client = 'claude',
    run = (bin, args) => runClient(bin, args, resolve(root)),
    verify = verifyStdio,
    desktopNumber,
    name,
  } = {},
) {
  const adapters = selectedClients(client);
  if (!['setup', 'doctor', 'remove'].includes(action))
    throw new ControlError('INVALID_ARGUMENTS', 'Invalid registration action.', 'Use setup, doctor or remove.');
  const ready = await diagnoseControl(root, probe, desktopNumber);
  if (name !== undefined) {
    if (!/^[a-zA-Z0-9_-]+$/.test(name))
      throw new ControlError(
        'INVALID_ARGUMENTS',
        'Invalid MCP registration name.',
        'Use letters, digits, underscores or hyphens in --name.',
      );
    ready.name = name;
  }
  if (action === 'setup') await verify(ready);
  const results = [];
  for (const adapter of adapters) {
    try {
      if (client === 'auto') {
        try {
          await adapter.detect(run);
        } catch (error) {
          if (error instanceof ControlError) throw error;
          if (error.code === 'ENOENT')
            throw new ControlError(
              'CLIENT_NOT_INSTALLED',
              `${adapter.id} is not installed on PATH.`,
              'Install the local CLI or use CLI call.',
            );
          throw checkFailed();
        }
      }
      if (action === 'setup') {
        results.push({ ...(await registerClient(adapter, root, ready, run)), status: 'registered' });
        await setPaired(root, adapter.id, true);
      } else {
        const entry = await inspectClient(adapter, ready, run);
        if (entry !== undefined && !adapter.matches(entry, ready)) throw conflict();
        if (action === 'remove' && entry !== undefined) {
          // Claude get can resolve a local/project entry. Never remove a hidden
          // user entry based on a matching entry from another scope.
          if (adapter.id === 'claude' && !field(entry, 'Scope')?.startsWith('User config')) throw checkFailed();
          try {
            await removeEntry(adapter, ready, run);
          } catch (error) {
            if (error instanceof ControlError) throw error;
            throw new ControlError(
              'REMOVAL_UNCERTAIN',
              'Removal did not return confirmed success.',
              'Run doctor before retrying; no automatic remove retry was made.',
            );
          }
          if ((await inspectClient(adapter, ready, run)) !== undefined)
            throw new ControlError(
              'REMOVAL_UNVERIFIED',
              'The entry is still present after removal.',
              'Inspect the client; no automatic remove retry was made.',
            );
        }
        if (action === 'remove') await setPaired(root, adapter.id, false);
        results.push({
          client: adapter.id,
          status:
            action === 'remove' && entry !== undefined
              ? 'removed'
              : entry === undefined
                ? 'not_registered'
                : 'registered',
        });
      }
    } catch (error) {
      if (client !== 'auto' && action !== 'doctor') throw error;
      const safe = error instanceof ControlError ? error : checkFailed();
      results.push({
        client: adapter.id,
        status:
          safe.code === 'CLIENT_NOT_INSTALLED'
            ? 'not_installed'
            : safe.code === 'CONFIG_CONFLICT'
              ? 'conflict'
              : 'check_failed',
        code: safe.code,
        message: safe.message,
        nextAction: safe.nextAction,
      });
    }
  }
  return {
    ...ready,
    ...(action === 'setup' && client !== 'auto' ? results[0] : {}),
    status: ready.status,
    results,
    nextAction: action === 'setup' && client !== 'auto' ? results[0].nextAction : sessionNotice,
    unsupportedClients,
  };
}

/** Compatibility for callers whose runner accepts Claude argv only. */
export async function setupClaude(root, probe, run = runClaude, verify = verifyStdio, desktopNumber) {
  const result = await manageClients(root, probe, { run: (_bin, args) => run(args), verify, desktopNumber });
  return { ...result.results[0], status: result.status };
}

/** Codex: install this profile's plugin (detail page, skills). Its MCP server is the entry setup registers,
 * so the plugin declares none. Each app version publishes a new snapshot; a marketplace still pointing at
 * an older snapshot of this profile is replaced, anything else under the name is left alone. */
export async function installCodexPlugin(root, run) {
  const directory = join(resolve(root), 'desktop-control');
  const snapshots = join(directory, 'creative-skill-snapshots');
  const { marketplace } = JSON.parse(await readFile(join(directory, 'creative-skills.json'), 'utf8'));
  if (dirname(resolve(marketplace.root)) !== snapshots) throw Error('Invalid OpenKino marketplace root');
  const { marketplaces } = JSON.parse((await run(['plugin', 'marketplace', 'list', '--json'])).stdout);
  const current = marketplaces.find(entry => entry.name === marketplace.name);
  const same = current && resolve(current.root) === resolve(marketplace.root);
  if (current && !same) {
    if (dirname(resolve(current.root)) !== snapshots)
      throw new ControlError(
        'CONFIG_CONFLICT',
        'The OpenKino plugin marketplace name belongs to another configuration; it was preserved.',
        'Resolve the marketplace conflict explicitly, then retry setup.',
      );
    await run(['plugin', 'marketplace', 'remove', marketplace.name]);
  }
  if (!same) await run(['plugin', 'marketplace', 'add', marketplace.root]);
  await run(['plugin', 'add', `openkino@${marketplace.name}`]);
  return {
    id: `openkino@${marketplace.name}`,
    marketplace: marketplace.name,
    action: same ? 'reinstalled' : current ? 'upgraded' : 'installed',
  };
}

/** A profile-owned upgrade marker gates client changes; no global JSON rewrites. */
export async function migrateLegacyBrand(_root, _ready, _run = runClaude) {
  return [];
}
