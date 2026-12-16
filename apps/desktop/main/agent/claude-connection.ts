import { readFile, mkdir, readdir, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { readClaudeModels, type ClaudeModelCatalog } from '../generation/annotation-claude-models';
import type { ClaudeConnection, ClaudeConnectionInput } from '../../../../packages/shared/ipc/claude-connection';

type Stored = { provider: 'local'; region: string };
const defaults: Stored = { provider: 'local', region: 'us-east-2' };

/** Host-side view of Claude Code. Credentials remain in Claude Code's own profile. */
export class ClaudeConnectionStore {
  private value: Stored = { ...defaults };

  constructor(
    private file: string,
    _legacySecrets?: unknown,
  ) {}

  async load() {
    const runtimeRoot = join(dirname(this.file), 'claude-runtime');
    await mkdir(runtimeRoot, { recursive: true, mode: 0o700 });
    for (const name of await readdir(runtimeRoot))
      if (/^turn-[A-Za-z0-9]+$/.test(name)) await rm(join(runtimeRoot, name), { recursive: true, force: true });
    // Never load or migrate provider keys written by older releases.
    try {
      const value = JSON.parse(await readFile(this.file, 'utf8'));
      if (value?.provider === 'local' && typeof value.region === 'string')
        this.value = { provider: 'local', region: value.region };
      else await rm(this.file, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.value = { ...defaults };
    }
    return this.get();
  }

  get(): ClaudeConnection {
    return { provider: 'local', region: this.value.region, hasKey: false, model: '' };
  }

  save(input: ClaudeConnectionInput): Promise<ClaudeConnection> {
    if (!input || input.provider !== 'local')
      return Promise.reject(new Error('仅支持本机 Claude Code；宿主不保存第三方凭据'));
    this.value = { provider: 'local', region: input.region ?? this.value.region };
    return Promise.resolve(this.get());
  }

  async importLocal() {
    return this.get();
  }

  async catalog(): Promise<ClaudeModelCatalog> {
    return readClaudeModels();
  }

  async withRuntime<T>(run: (settingsFile?: string) => Promise<T>): Promise<T> {
    return run();
  }
}
