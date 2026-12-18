import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ToolRecoveryError, notCommitted } from '../../../../packages/shared/ipc/agent-tool-errors';
import type { Project } from '../../../../packages/shared/ipc/types';
import { canvasNodeAncestors, canvasNodeVersion } from '../canvas/canvas-node-version';
import { atomicWrite, type ProjectStore } from '../canvas/storage';
import { syncDirectory } from '../app/durable-fs';
import type { FilmOp } from './film-host';

export type TimelineAccess = {
  validate: () => void;
  scoped: boolean;
  // Private to this binding. Never take a dependency fingerprint from a model.
  reads: Map<string, string>;
  operationId?: string;
  // Set by the native tool binding. Never parsed from the model request.
  subject?: string;
  disconnected?: () => boolean;
  exportId?: string;
  base?: string;
};

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const hash = (value: unknown) => digest(JSON.stringify(value));
const conflict = (reason: string) => new ToolRecoveryError('VERSION_CONFLICT', reason);
const hex = z.string().regex(/^[0-9a-f]{64}$/);
const revision = z.string().regex(/^[0-9a-f]{16}$/);
const proofSchema = z
  .object({
    projectId: z.string(),
    filmId: z.string().uuid(),
    nodeId: z.string(),
    operation: hex,
    signature: hex,
    base: revision,
    rev: revision,
    digest: hex,
    inode: z.string().regex(/^\d+$/),
    stage: z.string().uuid(),
    committed: z.boolean().nullable(),
  })
  .strict();
type Proof = z.infer<typeof proofSchema>;

function paths(root: string, projectId: string, filmId: string, nodeId: string, operation: string) {
  const name = hash([projectId, filmId, nodeId, operation]) + '.json';
  return { receipt: path.join(root, 'timeline-receipts', name), pending: path.join(root, 'timeline-pending', name) };
}

async function evidence(file: string) {
  const raw = await fs.readFile(file, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (raw === undefined) return;
  const proof = proofSchema.parse(JSON.parse(raw));
  const { projectId, filmId, nodeId, operation } = proof;
  if (
    proof.rev !== proof.digest.slice(0, 16) ||
    path.basename(file) !== path.basename(paths('', projectId, filmId, nodeId, operation).receipt)
  )
    throw Error('Damaged timeline receipt. Inspect the saved edit.');
  return proof;
}

const matches = async (file: string, proof: Proof) => {
  const current = await fs.stat(file, { bigint: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  return (
    !!current && current.ino.toString() === proof.inode && digest(await fs.readFile(file, 'utf8')) === proof.digest
  );
};

/** Startup owns the store exclusively. Consult only outstanding markers,
 * never resume the former turn and never replay a Studio operation. */
export async function recoverTimelineCommits(store: ProjectStore) {
  const directory = path.join(store.root, 'timeline-pending');
  const names = await fs.readdir(directory).catch(error => {
    if (error.code !== 'ENOENT') store.recoveryWarnings.push('Could not inspect unfinished timeline edits.');
    return [];
  });
  for (const name of names) {
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
    try {
      const intent = await evidence(path.join(directory, name));
      if (!intent) continue;
      const { projectId, filmId, nodeId, operation, rev, base } = intent;
      const { pending, receipt } = paths(store.root, projectId, filmId, nodeId, operation);
      const film = path.join(store.root, 'films', filmId, 'film.html');
      const staged = film + '.' + intent.stage + '.tmp';
      const prior = await evidence(receipt);
      if (
        prior &&
        (prior.signature !== intent.signature || prior.digest !== intent.digest || prior.stage !== intent.stage)
      )
        throw Error('Mismatched timeline operation');
      const published = await matches(film, intent);
      const committed = prior?.committed ?? (published ? true : (await matches(staged, intent)) ? false : null);
      if (committed === null) throw Error('Cannot prove the outcome of this edit.');
      if (!prior) {
        const result = await atomicWrite(receipt, { ...intent, committed }, { backupValue: undefined });
        if (result.durabilityWarning) throw Error(result.durabilityWarning);
      }
      if (!committed && (await matches(staged, intent))) await fs.rm(staged);
      if (committed && published) {
        const node = store.get(projectId).nodes.find(n => n.id === nodeId);
        if (
          node?.edit?.projectId === filmId &&
          (!node.edit.timelineFingerprint || node.edit.timelineFingerprint === base)
        ) {
          store.pinFilm(projectId, filmId).validate();
          // The file is authoritative. Invalidate stale projections instead
          // of applying an old summary or rendering during startup.
          const edit = {
            ...node.edit,
            timelineFingerprint: rev,
            summary: undefined,
            coverAssetId: undefined,
            coverError: undefined,
          };
          await store.dispatch(
            { type: 'patch_node', id: nodeId, patch: { edit } },
            projectId,
            undefined,
            false,
            undefined,
            undefined,
            false,
          );
        }
      }
      await fs.rm(pending);
    } catch {
      store.recoveryWarnings.push('An unfinished timeline edit still needs verification. Its files were preserved.');
    }
  }
}

export function timelineInputs(project: Project, nodeId: string) {
  const node = project.nodes.find(n => n.id === nodeId);
  if (!node?.edit) throw conflict('The edit no longer exists.');
  const byId = new Map(project.nodes.map(n => [n.id, n]));
  const sources = (node.edit.sources ?? []).map(id => {
    const source = byId.get(id);
    return [id, source ? canvasNodeVersion(project, source) : null];
  });
  // Card thumbnails, exports and layout do not change the saved timeline.
  return {
    filmId: node.edit.projectId,
    locked: canvasNodeAncestors(project, node).some(n => n.locked),
    version: hash([node.id, node.createdAt, node.edit.owner, node.edit.projectId, sources]),
  };
}

/** Prepared outside both queues. Only Studio can supply a checked document.
 * Its own per-film queue stays held through the compare-and-rename, so UI
 * saves cannot interleave between validation and publication. */
export class TimelineCommit {
  private readonly pin: ReturnType<ProjectStore['pinFilm']>;

  private readonly initial: ReturnType<typeof timelineInputs>;

  private readonly file: string;

  constructor(
    private readonly store: Pick<ProjectStore, 'root' | 'get' | 'pinFilm'>,
    private readonly projectId: string,
    private readonly nodeId: string,
    private readonly access: TimelineAccess,
    private readonly drafting: (filmId: string) => boolean,
  ) {
    access.validate();
    this.initial = timelineInputs(store.get(projectId), nodeId);
    this.pin = store.pinFilm(projectId, this.initial.filmId);
    this.file = path.join(store.root, 'films', this.initial.filmId, 'film.html');
  }

  private validate(write = false) {
    this.access.validate();
    this.pin.validate(write);
    const current = timelineInputs(this.store.get(this.projectId), this.nodeId);
    if (current.version !== this.initial.version) throw conflict('The edit or one of its sources changed.');
    if (write && current.locked) throw conflict('The edit or its parent is locked.');
    if (write && this.drafting(current.filmId))
      throw conflict('An unsaved draft is open in Studio. Wait for it to be saved.');
  }

  remember(rev: string) {
    this.validate();
    this.access.reads.set(hash([this.nodeId, rev]), this.initial.version);
  }

  private files(id: string) {
    return paths(this.store.root, this.projectId, this.initial.filmId, this.nodeId, hash(id));
  }

  async projected(id: string, rev: string) {
    const { pending, receipt } = this.files(id);
    const record = await evidence(receipt);
    if (
      record?.committed &&
      record.rev === rev &&
      this.store.get(this.projectId).nodes.find(n => n.id === this.nodeId)?.edit?.timelineFingerprint === rev
    )
      await fs.rm(pending, { force: true });
  }

  private async receipt(id: string) {
    const { receipt, pending } = this.files(id);
    const record = await evidence(receipt);
    if (record) return record;
    const intent = await evidence(pending);
    if (intent && (await matches(this.file, intent))) return { ...intent, committed: true };
    return intent;
  }

  async query(id: string) {
    const record = await this.receipt(id);
    this.validate();
    return { operationId: id, committed: record?.committed ?? null, rev: record?.committed ? record.rev : undefined };
  }

  async apply(base: string, ops: FilmOp[], edit: (publish: (text: string) => Promise<void>) => Promise<void>) {
    const signature = hash([base, ops]);
    const operationId = this.access.operationId ?? signature;
    const { receipt, pending } = this.files(operationId);
    const existing = async () => {
      const proof = await this.receipt(operationId);
      this.validate();
      if (!proof) return;
      if (proof.signature !== signature) throw conflict('Operation ID is bound to another edit.');
      if (proof.committed === false)
        throw conflict('The interrupted edit was not published. Read the film before making another edit.');
      if (!proof.committed) throw Error('Unresolved timeline operation. Inspect the saved edit. Do not retry.');
      return { operationId, rev: proof.rev, committed: true, rebased: false, replayed: true as const };
    };
    const prior = await existing();
    if (prior) return prior;
    const read = this.access.reads.get(hash([this.nodeId, base]));
    if ((read !== undefined || this.access.scoped) && read !== this.initial.version)
      throw conflict('Read this edit and its sources again before applying changes.');
    this.validate(true);
    let saved: Proof | undefined;
    let note: string | undefined;
    try {
      await edit(async text => {
        const stage = randomUUID();
        const temporary = this.file + '.' + stage + '.tmp';
        try {
          const handle = await fs.open(temporary, 'wx');
          try {
            await handle.writeFile(text);
            await handle.sync();
          } finally {
            await handle.close();
          }
          const ino = (await fs.stat(temporary, { bigint: true })).ino;
          const sum = digest(text);
          const proof: Proof = {
            projectId: this.projectId,
            filmId: this.initial.filmId,
            nodeId: this.nodeId,
            operation: hash(operationId),
            base,
            stage,
            signature,
            rev: sum.slice(0, 16),
            digest: sum,
            inode: ino.toString(),
            committed: null,
          };
          await this.pin.publish(async () => {
            this.validate(true);
            if (await existing()) throw conflict('The operation already completed.');
            const prepared = await atomicWrite(pending, proof, { backupValue: undefined });
            try {
              if (prepared.durabilityWarning) throw Error(prepared.durabilityWarning);
              if (digest(await fs.readFile(this.file, 'utf8')).slice(0, 16) !== base)
                throw conflict('Film changed since read_edit.');
              this.validate(true);
              await fs.rename(temporary, this.file);
            } catch (error) {
              await fs.rm(pending, { force: true });
              throw notCommitted(error);
            }
            proof.committed = true;
            saved = proof;
            try {
              await syncDirectory(path.dirname(this.file));
              note = (await atomicWrite(receipt, proof, { backupValue: undefined })).durabilityWarning;
            } catch {
              note = 'Film saved. Receipt confirmation is pending. Check read_edit with the original operationId.';
            }
          });
        } finally {
          if (!saved) await fs.rm(temporary, { force: true }).catch(() => undefined);
        }
      });
    } catch (error) {
      // A concurrent identical operation can win Studio's queue.
      if (!saved && error instanceof ToolRecoveryError && error.code === 'VERSION_CONFLICT') {
        const won = await existing();
        if (won) return won;
      }
      if (!saved) throw error;
    }
    if (!saved) throw Error('Studio returned without publishing.');
    this.access.reads.set(hash([this.nodeId, saved.rev]), this.initial.version);
    return { operationId, rev: saved.rev, committed: true, rebased: false, replayed: false, note };
  }
}
