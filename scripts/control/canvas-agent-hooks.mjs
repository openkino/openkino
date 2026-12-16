import { readFile, mkdir, writeFile, rename, rm, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, dirname, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';

const isWindowsLauncher = value =>
  process.platform === 'win32' || /^[A-Za-z]:[\\/]/.test(value) || /\.cmd$/i.test(value);
const quotePosix = value => "'" + value.replaceAll("'", "'\\''") + "'";
const quoteWindows = value => '"' + value.replaceAll('"', '""') + '"';
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Long video queues can exceed an hour; the waiter and the hook share this bound.
export const generationWaitSeconds = 14400;
export const generationEventTools = ['canvas_generate_media', 'canvas_run_steps', 'canvas_platform'];
// Submission tools only: hooking task/receipt reads would start a waiter per poll and wake the session repeatedly.

/** The launcher is host-owned; neither a tool result nor project text becomes shell code. */
export function generationEventHook(name, launcher, projectId) {
  if (!isAbsolute(launcher) && !/^[A-Za-z]:[\\/]/.test(launcher))
    throw new Error('Event hook launcher must be absolute');
  const q = isWindowsLauncher(launcher) ? quoteWindows : quotePosix;
  return {
    matcher: `^mcp__${escapeRegex(name)}__(?:${generationEventTools.join('|')})$`,
    hooks: [
      {
        type: 'command',
        command: `${q(launcher)} wait --from-hook --rewake${projectId ? ` --project-id ${q(projectId)}` : ''}`,
        asyncRewake: true,
        timeout: generationWaitSeconds,
      },
    ],
  };
}

export const claudeSettingsPath = () =>
  join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const containsHook = (entries, hook) =>
  entries.some(
    entry =>
      entry?.matcher === hook.matcher &&
      Array.isArray(entry.hooks) &&
      entry.hooks.some(
        candidate =>
          candidate?.type === 'command' &&
          candidate.command === hook.hooks[0].command &&
          candidate.asyncRewake === true &&
          candidate.timeout === hook.hooks[0].timeout,
      ),
  );

async function settingsAt(file) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { text: undefined, settings: {} };
    throw error;
  }
  const settings = JSON.parse(text);
  if (
    !object(settings) ||
    (settings.hooks !== undefined && !object(settings.hooks)) ||
    (settings.hooks?.PostToolUse !== undefined && !Array.isArray(settings.hooks.PostToolUse))
  )
    throw new Error('Invalid Claude hook settings; existing settings were preserved');
  return { text, settings };
}

export async function diagnoseGenerationHook(name, launcher, file = claudeSettingsPath()) {
  const hook = generationEventHook(name, launcher);
  try {
    const { settings } = await settingsAt(file);
    return { installed: containsHook(settings.hooks?.PostToolUse ?? [], hook), settingsPath: file, hook };
  } catch {
    return {
      installed: false,
      settingsPath: file,
      hook,
      error: 'HOOK_SETTINGS_UNREADABLE',
      nextAction: 'Inspect Claude settings; setup preserves invalid or unreadable settings.',
    };
  }
}

const openkinoLauncher = command => {
  if (typeof command !== 'string') return undefined;
  return /^(?:'([^']*\/desktop-control\/openkino-mcp)'|"([^"]*[\\/]desktop-control[\\/]openkino-mcp(?:\.cmd)?)") wait\b/
    .exec(command)
    ?.slice(1)
    .find(Boolean);
};

/** Removes our hooks only: for one MCP name, or every hook whose launcher is gone. */
export async function pruneGenerationHooks({
  name,
  launcherExists,
  apply = true,
  settingsPath = claudeSettingsPath(),
}) {
  const file = await realpath(settingsPath).catch(error => {
    if (error.code === 'ENOENT') return settingsPath;
    throw error;
  });
  const before = await settingsAt(file);
  const entries = before.settings.hooks?.PostToolUse ?? [];
  const namePrefix = name && `^mcp__${escapeRegex(name)}__`;
  const removed = [];
  const kept = entries.flatMap(entry => {
    if (!Array.isArray(entry?.hooks)) return [entry];
    const hooks = entry.hooks.filter(hook => {
      const launcher = openkinoLauncher(hook?.command);
      const drop =
        launcher && (namePrefix ? entry.matcher?.startsWith(namePrefix) : launcherExists && !launcherExists(launcher));
      if (drop) removed.push({ matcher: entry.matcher, launcher });
      return !drop;
    });
    return hooks.length ? [{ ...entry, hooks }] : [];
  });
  if (!removed.length || !apply) return { removed, settingsPath };
  const postToolUse = kept.length ? { PostToolUse: kept } : {};
  const { PostToolUse: _dropped, ...otherEvents } = before.settings.hooks;
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(
      temporary,
      JSON.stringify({ ...before.settings, hooks: { ...otherEvents, ...postToolUse } }, null, 2) + '\n',
      { mode: 0o600, flag: 'wx' },
    );
    if ((await settingsAt(file)).text !== before.text) throw new Error('Claude settings changed during cleanup; retry');
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
  return { removed, settingsPath };
}

/** Append only our exact hook, preserving unrelated settings, events and matchers. */
export async function installGenerationHook(name, launcher, settingsPath = claudeSettingsPath()) {
  const hook = generationEventHook(name, launcher);
  // Shared dotfiles often symlink settings.json; write the target and keep the link.
  const file = await realpath(settingsPath).catch(error => {
    if (error.code === 'ENOENT') return settingsPath;
    throw error;
  });
  const before = await settingsAt(file);
  const entries = before.settings.hooks?.PostToolUse ?? [];
  if (containsHook(entries, hook)) return { installed: true, registration: 'reused', settingsPath, hook };
  const settings = { ...before.settings, hooks: { ...before.settings.hooks, PostToolUse: [...entries, hook] } };
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(settings, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    if ((await settingsAt(file)).text !== before.text)
      throw new Error('Claude settings changed during setup; retry setup to inspect current settings');
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
  const receipt = await diagnoseGenerationHook(name, launcher, settingsPath);
  if (!receipt.installed)
    throw new Error('Claude event hook could not be verified; inspect settings before retrying setup');
  return { ...receipt, registration: 'created' };
}
