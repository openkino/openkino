import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { SavedTextDraft, TextDraftInput } from '../../../../packages/shared/ipc/types';
import type { atomicWrite } from './storage';

const snapshot = z
  .object({ text: z.string().max(16 * 1024 * 1024), textFormat: z.enum(['plain', 'markdown']).optional() })
  .strict();
const content = z.object({ base: snapshot, value: snapshot }).strict();
const schema = content.extend({ id: z.string().uuid(), projectId: z.string(), nodeId: z.string() });
const key = (projectId: string, nodeId: string) =>
  createHash('sha256')
    .update(JSON.stringify([projectId, nodeId]))
    .digest('hex');
const changed = () => new Error('VERSION_CONFLICT: A newer draft exists. Reload before replacing it.');

/** A recovery copy is independent of the published document. All mutation
 * methods are called on the project's writer queue, with an exact draft CAS. */
export class TextDraftFiles {
  private readonly owners = new Map<string, Set<() => boolean>>();

  constructor(
    private readonly root: string,
    private readonly write: typeof atomicWrite,
  ) {}

  private file(projectId: string, nodeId: string) {
    return path.join(this.root, 'drafts', key(projectId, nodeId) + '.json');
  }

  active(projectId: string, nodeId: string) {
    const id = key(projectId, nodeId);
    const live = this.owners.get(id);
    if (!live) return false;
    for (const owner of live) if (!owner()) live.delete(owner);
    if (!live.size) this.owners.delete(id);
    return live.size > 0;
  }

  private claim(projectId: string, nodeId: string, owner?: () => boolean) {
    if (!owner?.()) return;
    const id = key(projectId, nodeId);
    this.active(projectId, nodeId);
    const live = this.owners.get(id) ?? new Set();
    live.add(owner);
    this.owners.set(id, live);
  }

  async read(projectId: string, nodeId: string, owner?: () => boolean): Promise<SavedTextDraft | undefined> {
    let text;
    try {
      text = await fs.readFile(this.file(projectId, nodeId), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    const saved = schema.parse(JSON.parse(text));
    if (saved.projectId !== projectId || saved.nodeId !== nodeId) throw changed();
    this.claim(projectId, nodeId, owner);
    return saved;
  }

  async save(
    projectId: string,
    nodeId: string,
    value: TextDraftInput,
    expectedId: string | null,
    owner: () => boolean,
  ) {
    const previous = await this.read(projectId, nodeId);
    if ((previous?.id ?? null) !== expectedId) throw changed();
    const saved = { ...content.parse(value), projectId, nodeId, id: randomUUID() };
    const result = await this.write(this.file(projectId, nodeId), saved, {
      backupValue: undefined,
      beforePublish: () => {
        if (!owner()) throw changed();
      },
    });
    this.claim(projectId, nodeId, owner);
    if (result.durabilityWarning) throw new Error(result.durabilityWarning);
    return saved;
  }

  async discard(projectId: string, nodeId: string, expectedId: string, owner: () => boolean) {
    const found = await this.read(projectId, nodeId);
    if (!found) return;
    if (!owner() || found.id !== expectedId) throw changed();
    await fs.rm(this.file(projectId, nodeId));
    this.owners.delete(key(projectId, nodeId));
  }
}
