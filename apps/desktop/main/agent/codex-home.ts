import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { parse, stringify } from 'smol-toml';
import { openkinoCodexPrompt } from './system-prompt';

type Table = Record<string, unknown>;
const table = (value: unknown): Table | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Table) : undefined;

// The user's own MCP servers, plugins, hooks, skills and instructions belong to their terminal Codex, not to a OpenKino chat.
function removeAmbientCapabilities(config: Table) {
  for (const key of [
    'plugins',
    'marketplaces',
    'mcp_servers',
    'skills',
    'agents',
    'developer_instructions',
    'model_instructions_file',
    'experimental_compact_prompt_file',
    'instructions',
    'hooks',
    'notify',
  ])
    delete config[key];
  config.features = { ...table(config.features), plugins: false, apps: false };
  config.skills = { bundled: { enabled: false } };
  for (const profile of Object.values(table(config.profiles) ?? {})) {
    const record = table(profile);
    if (record) removeAmbientCapabilities(record);
  }
}

async function skillFiles(root: string, depth = 0, found = new Set<string>()): Promise<Set<string>> {
  if (depth > 6) return found;
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return found;
    throw error;
  }
  for (const entry of entries) {
    const entryPath = path.join(root, entry.name);
    if (entry.isSymbolicLink()) {
      const target = await realpath(entryPath).catch(error => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (!target) continue;
      if ((await lstat(target)).isDirectory()) await skillFiles(target, depth + 1, found);
      else if (entry.name === 'SKILL.md') found.add(target);
    } else if (entry.isDirectory()) await skillFiles(entryPath, depth + 1, found);
    else if (entry.name === 'SKILL.md') found.add(entryPath);
  }
  return found;
}

/** Builds OpenKino's private CODEX_HOME: the user's model and provider settings and login, without their ambient capabilities. */
export async function prepareCodexHome(
  privateHome: string,
  userHome = process.env.CODEX_HOME ?? path.join(homedir(), '.codex'),
) {
  await mkdir(privateHome, { recursive: true, mode: 0o700 });
  let source = '';
  try {
    source = await readFile(path.join(userHome, 'config.toml'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const config = parse(source) as Table;
  removeAmbientCapabilities(config);
  // A long edit turn carries every tool result and viewed image; near the 475k window each request took 2–4 minutes
  // against seconds after compaction (11-14 promo case, 51 min vs 8 min in the reference app), so compact early.
  config.model_auto_compact_token_limit = 200_000;
  // The playbook the Claude and cloud agents get (reply forms, asking, credits), minus the subagents Codex does not register.
  // No tool map here: in the 11-18 benchmark a map stopped Codex reading ALL_TOOLS descriptions, so it guessed argument shapes
  // (tool failures 0.3 -> 2.0 per run) with no gain in requests, tokens or time.
  config.developer_instructions = openkinoCodexPrompt;
  // Codex also loads user skills outside CODEX_HOME; each one is switched off by path.
  const skills = new Set<string>();
  for (const root of [path.join(homedir(), '.agents', 'skills'), path.join(userHome, 'skills'), '/etc/codex/skills'])
    await skillFiles(root, 0, skills);
  if (skills.size)
    config.skills = {
      ...table(config.skills),
      config: [...skills].sort().map(skillPath => ({ path: skillPath, enabled: false })),
    };
  await writeFile(path.join(privateHome, 'config.toml'), stringify(config), { mode: 0o600 });
  // One login for both: a link keeps token refreshes from either side visible to the other.
  // Standard Windows accounts cannot create symlinks without Admin/Developer Mode (EPERM), so copy auth.json there.
  const auth = path.join(userHome, 'auth.json'),
    link = path.join(privateHome, 'auth.json');
  if (process.platform === 'win32') {
    const temporary = `${link}.${process.pid}.tmp`;
    await rm(temporary, { force: true });
    try {
      await copyFile(auth, temporary);
      await rename(temporary, link);
    } catch (error) {
      await rm(temporary, { force: true });
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  } else {
    const current = await readlink(link).catch(error => {
      if (error.code === 'ENOENT' || error.code === 'EINVAL') return undefined;
      throw error;
    });
    if (current !== auth) {
      const temporary = `${link}.${process.pid}.tmp`;
      await rm(temporary, { force: true });
      await symlink(auth, temporary);
      await rename(temporary, link);
    }
  }
  return privateHome;
}
