import { copyFile, readFile, access, mkdir, writeFile, rename, rm } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  readCreativeSkillRegistry,
  readCreativeSkillSnapshot,
  readContainedSkillFile,
} from '../../../../scripts/build/creative-skill-files.mjs';

export const creativeSkillRoot = () =>
  path.join(
    typeof __dirname === 'string'
      ? path.basename(__dirname) === 'electron'
        ? path.resolve(__dirname, '..')
        : __dirname
      : process.cwd(),
    'skills',
  );
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
/** Static, allowlisted application guidance. Never reads user project paths. */
export class CreativeSkills {
  constructor(private root = creativeSkillRoot()) {}

  async bundle(requireIntegrity = false) {
    const { root, registry } = await readCreativeSkillRegistry(this.root);
    const resources: Record<string, Buffer> = {};
    for (const skill of registry.skills) {
      const snapshot = await readCreativeSkillSnapshot(root, skill);
      for (const [file, bytes] of Object.entries(snapshot.files)) resources[`${skill.id}/${file}`] = bytes;
    }
    resources['registry.json'] = await readContainedSkillFile(root, 'registry.json');
    try {
      resources['integrity.json'] = await readContainedSkillFile(root, 'integrity.json');
    } catch (error) {
      if (requireIntegrity || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return { registry, resources };
  }

  /** SKILL.md plus an index of its other files; the references are read on request (files), as Claude Code loads Skills.
   * Returning every file averaged 21k chars per call, 98% of it references, scripts and tests most turns never read. */
  async load(skillId: string, requested?: string[]) {
    const { root, registry } = await readCreativeSkillRegistry(this.root);
    const skill = registry.skills.find(item => item.id === skillId);
    // The agent may guess an id; the ones it can load let it correct itself in one step.
    if (!skill) throw new Error(`未知 Skill: ${skillId}。可用：${registry.skills.map(item => item.id).join(', ')}`);
    const files = await readCreativeSkillSnapshot(root, skill);
    return {
      id: skill.id,
      version: skill.version,
      title: skill.title,
      description: skill.description,
      ...(requested
        ? {
            files: requested.map(file => {
              const bytes = files.files[file];
              if (!bytes)
                throw new Error(`Skill ${skill.id} 没有文件 ${file}。可读：${Object.keys(files.files).join(', ')}`);
              return { path: file, content: bytes.toString('utf8') };
            }),
          }
        : {
            files: [{ path: 'SKILL.md', content: files.files['SKILL.md']!.toString('utf8') }],
            otherFiles: Object.entries(files.files)
              .filter(([file]) => file !== 'SKILL.md')
              .map(([file, bytes]) => ({ path: file, bytes: bytes.length })),
          }),
    };
  }
}
/** Byte-for-byte assets/brand/openkino-mark.svg, the mark the desktop app shows. */
const OPENKINO_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><title>OpenKino</title><rect width="512" height="512" rx="112" fill="#111111"/><g transform="translate(256 256) scale(1.14) translate(-256 -256)"><defs><clipPath id="karm_fav"><rect x="152" y="225" width="244" height="62" rx="31"/></clipPath></defs><g transform="translate(8, 0)"><path d="M206 248 L346 364" fill="none" stroke="#FAFAFA" stroke-width="62" stroke-linecap="round"/><g transform="rotate(-41 155 256)"><g clip-path="url(#karm_fav)"><polygon points="144,217 277,217 249,295 116,295" fill="#FF3B30"/><polygon points="277,217 344,217 316,295 249,295" fill="#A4FF24"/><polygon points="344,217 444,217 416,295 316,295" fill="#007AFF"/></g></g><rect x="122" y="120" width="66" height="272" rx="33" fill="#FAFAFA"/></g></g></svg>
`;
/** The Codex plugin page: the same fields OpenAI's own plugins declare. */
const CODEX_PLUGIN_INTERFACE = {
  displayName: 'OpenKino',
  shortDescription: 'Your local AI canvas for images, video and editing',
  longDescription:
    'Open your OpenKino canvas beside the Codex chat. With your approval, edit the canvas or open a video timeline in the browser. OpenKino must be running on this Mac, where it stores your projects.',
  developerName: 'OpenKino',
  category: 'Productivity',
  capabilities: ['Interactive', 'Write'],
  websiteURL: 'https://openkino.app/',
  defaultPrompt: [
    'Open my OpenKino canvas beside the chat',
    'Open my video edit beside the chat so I can cut it',
    'Split my video edit at 2 seconds and show it beside the chat',
  ],
  brandColor: '#A4FF24',
  composerIcon: './assets/logo.svg',
  logo: './assets/logo.svg',
  screenshots: [],
};
/** Publish immutable, profile-scoped plugins without editing client configuration. */
export async function publishCreativeSkillPlugins(directory: string, source: string, launcher: string) {
  const { registry, resources } = await new CreativeSkills(source).bundle(true);
  const snapshotHash = createHash('sha256').update(JSON.stringify({ launcher, format: 5 }));
  for (const [file, bytes] of Object.entries(resources).sort(([a], [b]) => a.localeCompare(b)))
    snapshotHash.update(JSON.stringify([file, bytes.length])).update(bytes);
  // The license files ship in every plugin, so a change to them is a new snapshot.
  for (const file of ['LICENSE', 'NOTICE'])
    snapshotHash.update(JSON.stringify([file])).update(await readFile(path.join(source, file)));
  const snapshotId = snapshotHash.digest('hex');
  const marketplaceName = `openkino-local-${sha(path.resolve(directory)).slice(0, 12)}`;
  const snapshots = path.join(directory, 'creative-skill-snapshots');
  const target = path.join(snapshots, snapshotId);
  await mkdir(snapshots, { recursive: true, mode: 0o700 });
  const temporary = path.join(snapshots, `.preparing-${randomUUID()}`);
  await mkdir(temporary, { mode: 0o700 });
  try {
    for (const host of ['claude', 'codex']) {
      const plugin = path.join(temporary, host);
      for (const [file, text] of Object.entries(resources)) {
        const output = path.join(plugin, 'skills', file);
        await mkdir(path.dirname(output), { recursive: true, mode: 0o700 });
        await writeFile(output, text, { mode: 0o600 });
      }
      await new CreativeSkills(path.join(plugin, 'skills')).bundle(true);
      // Adapted Skills ship with the license and modification notice they were adapted under.
      for (const file of ['LICENSE', 'NOTICE']) await copyFile(path.join(source, file), path.join(plugin, file));
      const folder = path.join(plugin, host === 'claude' ? '.claude-plugin' : '.codex-plugin');
      await mkdir(folder, { recursive: true, mode: 0o700 });
      if (host === 'claude') {
        await writeFile(
          path.join(folder, 'plugin.json'),
          JSON.stringify(
            {
              name: 'openkino',
              version: registry.pluginVersion,
              description: 'OpenKino local creative workflows',
              skills: './skills/',
              mcpServers: './.mcp.json',
            },
            null,
            2,
          ) + '\n',
          { mode: 0o600 },
        );
        await writeFile(
          path.join(plugin, '.mcp.json'),
          JSON.stringify({ mcpServers: { openkino: { command: launcher, args: ['mcp'] } } }, null, 2) + '\n',
          { mode: 0o600 },
        );
      } else {
        // Codex gets the MCP server from `openkino-mcp setup` (`codex mcp add`, profile-specific name);
        // declaring it here too would register the same server twice under two names.
        await mkdir(path.join(plugin, 'assets'), { mode: 0o700 });
        await writeFile(path.join(plugin, 'assets', 'logo.svg'), OPENKINO_LOGO_SVG, { mode: 0o600 });
        await writeFile(
          path.join(folder, 'plugin.json'),
          JSON.stringify(
            {
              name: 'openkino',
              version: registry.pluginVersion,
              description: 'OpenKino local creative workflows',
              skills: './skills/',
              interface: CODEX_PLUGIN_INTERFACE,
            },
            null,
            2,
          ) + '\n',
          { mode: 0o600 },
        );
      }
    }
    const claudeMarketplace = {
      name: marketplaceName,
      owner: { name: 'OpenKino' },
      plugins: [
        {
          name: 'openkino',
          source: './claude',
          description: 'OpenKino creative workflows and local canvas tools',
          version: registry.pluginVersion,
        },
      ],
    };
    const codexMarketplace = {
      name: marketplaceName,
      interface: { displayName: 'OpenKino local workspace' },
      plugins: [
        {
          name: 'openkino',
          source: { source: 'local', path: './codex' },
          policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
          category: 'Productivity',
        },
      ],
    };
    for (const [folder, catalog] of [
      ['.claude-plugin', claudeMarketplace],
      ['.agents/plugins', codexMarketplace],
    ] as const) {
      await mkdir(path.join(temporary, folder), { recursive: true, mode: 0o700 });
      await writeFile(path.join(temporary, folder, 'marketplace.json'), JSON.stringify(catalog, null, 2) + '\n', {
        mode: 0o600,
      });
    }
    try {
      await rename(temporary, target);
    } catch (error) {
      // An existing snapshot with the same content id: POSIX reports EEXIST/ENOTEMPTY,
      // Windows reports EPERM for a directory renamed onto an existing one.
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (!(
        ['EEXIST', 'ENOTEMPTY'].includes(code) ||
        (code === 'EPERM' &&
          (await access(target).then(
            () => true,
            () => false,
          )))
      ))
        throw error;
      for (const host of ['claude', 'codex']) await new CreativeSkills(path.join(target, host, 'skills')).bundle(true);
    }
    const descriptor = {
      schemaVersion: 1,
      snapshotId,
      toolContract: registry.toolContract,
      plugins: { claude: path.join(target, 'claude'), codex: path.join(target, 'codex') },
      marketplace: { name: marketplaceName, root: target },
      registration: 'not_installed',
    };
    // Keep the historical doctor skillPath usable with all sibling methods and
    // references. Native plugins use immutable snapshots above.
    for (const [file, text] of Object.entries(resources)) {
      const output = path.join(directory, 'skills', file);
      await mkdir(path.dirname(output), { recursive: true, mode: 0o700 });
      const temporaryFile = `${output}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporaryFile, text, { mode: 0o600, flag: 'wx' });
        await rename(temporaryFile, output);
      } finally {
        await rm(temporaryFile, { force: true });
      }
    }
    const next = path.join(directory, `creative-skills.${randomUUID()}.tmp`);
    try {
      await writeFile(next, JSON.stringify(descriptor, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      await rename(next, path.join(directory, 'creative-skills.json'));
    } finally {
      await rm(next, { force: true });
    }
    return descriptor;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
