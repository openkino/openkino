import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { timelineExportRevision } from '../../../../packages/shared/domain/edit-node';
import { ToolRecoveryError } from '../../../../packages/shared/ipc/agent-tool-errors';
import type { Command, Project } from '../../../../packages/shared/ipc/types';
import { syncDirectory } from '../app/durable-fs';
import { atomicWrite, type ProjectStore } from '../canvas/storage';
import type { EditOutputReceipt } from './edit-output';
import {
  artifactSchema,
  filmSnapshot,
  InvalidArtifact,
  registerArtifact,
  sha,
  stale,
  verifyArtifact,
} from './export-artifact';
import type { FilmHost } from './film-host';
import { timelineInputs, type TimelineAccess } from './timeline-commit';

const hash = (value: unknown) => sha(JSON.stringify(value));

// Studio receives JSON settings. Property order is not an export option.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(k => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  return value;
}

const hex = z.string().regex(/^[a-f0-9]{64}$/);
const published = z
  .object({
    assetId: z.string().min(1),
    outputNodeId: z.string().min(1),
    version: z.number().int().positive(),
  })
  .strict();
const record = z
  .object({
    key: hex,
    signature: hex,
    projectId: z.string(),
    instance: z.string().uuid(),
    account: hex,
    subject: hex,
    filmId: z.string().uuid(),
    nodeId: z.string(),
    base: z.string().regex(/^[a-f0-9]{16}$/),
    target: hex,
    snapshot: hex,
    status: z.enum(['rendering', 'built', 'published', 'conflict', 'invalid']),
    jobId: z.string().optional(),
    artifact: artifactSchema.optional(),
    result: published.optional(),
  })
  .strict();
type RecordFile = z.infer<typeof record>;
const fileOf = (root: string, key: string) => path.join(root, 'export-receipts', key + '.json');
const operation = (projectId: string, exportId: string) => hash(['timeline-export', projectId, exportId]);
const proofKey = (r: RecordFile) =>
  hash([
    r.key,
    r.signature,
    r.projectId,
    r.instance,
    r.account,
    r.subject,
    r.filmId,
    r.nodeId,
    r.base,
    r.target,
    r.snapshot,
    r.artifact?.sha256,
  ]);
const receiptId = (r: RecordFile) => sha(proofKey(r));
const revision = (r: RecordFile) => timelineExportRevision(r.base);

async function load(root: string, key: string) {
  const raw = await fs.readFile(fileOf(root, key), 'utf8').catch(e => {
    if (e.code !== 'ENOENT') throw e;
  });
  if (raw === undefined) return;
  const row = record.parse(JSON.parse(raw));
  if (row.key !== key || (row.status === 'published' && !row.result)) throw Error('Invalid export receipt.');
  return row;
}

async function save(root: string, row: RecordFile) {
  const result = await atomicWrite(fileOf(root, row.key), record.parse(row), { backupValue: undefined });
  if (result.durabilityWarning) throw Error(result.durabilityWarning);
}

function committed(store: ProjectStore, row: RecordFile) {
  if (row.status === 'published') return row.result;
  // Only a proof committed with this exact export may be reconciled. Never
  // reopen a replaced project just to interpret a failed authorization.
  if (!row.artifact || store.committedRevision(row.projectId, row.key, proofKey(row)) === undefined) return;
  const project = store.get(row.projectId);
  const id = receiptId(row);
  for (const node of project.nodes) {
    if (node.editOutput?.sourceEditNodeId !== row.nodeId) continue;
    const index = node.editOutput.exports.findIndex(item => item.id === id && item.revision === revision(row));
    if (index < 0) continue;
    const assetId = node.editOutput.exports[index].assetId;
    return { assetId, outputNodeId: node.id, version: index + 1 };
  }
  // A later manual deletion must not turn a committed operation into another
  // render. Even the interval between the canvas rename and receipt sync is
  // covered by the local proof written in the same project document.
  throw stale('This export was published and the output was subsequently removed. Do not republish.');
}

async function acknowledge(store: ProjectStore, row: RecordFile, result: z.infer<typeof published>) {
  await save(store.root, { ...row, status: 'published', result: published.parse(result) });
  store.acknowledgeEdit(row.projectId, row.key, proofKey(row));
}

/** Reconcile only committed projects. No permission or render is resumed. */
export async function recoverPublishedExports(store: ProjectStore) {
  await store.pruneAcknowledgedEdits(async (key, signature) => {
    try {
      const row = await load(store.root, key);
      if (!row || proofKey(row) !== signature || store.jobInstance(row.projectId) !== row.instance) return false;
      const result = committed(store, row);
      if (!result) return false;
      if (row.status !== 'published') await save(store.root, { ...row, status: 'published', result });
      return true;
    } catch {
      store.recoveryWarnings.push('An export receipt requires review. Do not start a replacement export.');
      return false;
    }
  });
}

export type ExportPublication = {
  file: string;
  exportId: string;
  revision: string;
  beforeImport: () => Promise<void>;
  afterImport: (file: string) => Promise<void>;
  validate: (project: Project) => void;
  dispatch: (prepare: (project: Project) => Command) => Promise<Project>;
};
type Publish = (input: ExportPublication) => Promise<EditOutputReceipt>;
type Renderer = Pick<FilmHost, 'read' | 'startExport' | 'finishExport'>;
const operations = new Map<string, Promise<unknown>>();

export class TimelineExport {
  private readonly pin: ReturnType<ProjectStore['pinFilm']>;

  private readonly filmId: string;

  private readonly dir: string;

  private readonly instance: string;

  private readonly account: string;

  private readonly epoch: number;

  private readonly subject: string;

  private readonly writeRevision: string;

  constructor(
    private readonly store: ProjectStore,
    private readonly film: Renderer,
    private readonly projectId: string,
    private readonly nodeId: string,
    private readonly access: TimelineAccess | undefined,
    private readonly drafting: (id: string) => boolean,
    private readonly currentAccount: () => { id?: string; epoch: number } = () => ({ epoch: 0 }),
  ) {
    this.writeRevision = store.backgroundWrites.revision;
    access?.validate();
    this.filmId = timelineInputs(store.get(projectId), nodeId).filmId;
    this.pin = store.pinFilm(projectId, this.filmId);
    this.dir = path.join(store.root, 'films', this.filmId);
    this.instance = store.jobInstance(projectId);
    const account = this.currentAccount();
    this.epoch = account.epoch;
    this.account = hash([this.instance, account.id]);
    this.subject = access?.subject ? hash([this.account, this.epoch, access.subject]) : hash([this.account, null]);
  }

  private check(write = false) {
    this.access?.validate();
    this.pin.validate(write);
    if (write) this.store.assertBackgroundWrite(this.writeRevision);
    const account = this.currentAccount();
    if (this.epoch !== account.epoch || this.account !== hash([this.instance, account.id]))
      throw new ToolRecoveryError('PERMISSION_CHANGED', 'The local account changed during export.');
    if (this.store.jobInstance(this.projectId) !== this.instance) throw stale('Project instance changed.');
  }

  private target(project: Project) {
    this.check(true);
    const input = timelineInputs(project, this.nodeId);
    if (input.filmId !== this.filmId || input.locked || this.drafting(this.filmId))
      throw stale('The edit changed, is locked or has an unsaved draft. Review it before exporting.');
    return input.version;
  }

  private owns(row: RecordFile) {
    return (
      row.instance === this.instance &&
      row.account === this.account &&
      row.projectId === this.projectId &&
      row.filmId === this.filmId &&
      row.nodeId === this.nodeId
    );
  }

  // Scope the old protocol's one implicit slot per revision to the native
  // binding nonce. The receipt path is deterministic before render admission,
  // even if no caller ever sees the first reply. Do not persist the nonce.
  private legacyId(rev: string) {
    return hash(['legacy-export', this.subject, this.projectId, this.instance, this.nodeId, this.filmId, rev]);
  }

  async lookupLegacy(rev: string) {
    if (!this.access?.subject) return;
    const result = await this.query(this.legacyId(rev));
    return result.status === 'unknown' ? undefined : result;
  }

  async query(exportId: string) {
    const row = await load(this.store.root, operation(this.projectId, exportId));
    this.check();
    if (!row || !this.owns(row) || row.subject !== this.subject) return { exportId, status: 'unknown' };
    const saved = committed(this.store, row);
    return { exportId, revision: revision(row), status: saved ? 'published' : row.status, ...saved };
  }

  /** Native, account-bound recovery can inspect a previous turn's export.
   * A lookup is read-only. A resume never falls through to build(). */
  async recover(exportId: string, base: string, publish: Publish, confirm?: (digest: string) => Promise<boolean>) {
    const key = operation(this.projectId, exportId);
    const inspect = async () => {
      const row = await load(this.store.root, key);
      this.check();
      if (!row || !this.owns(row) || row.base !== base) return { exportId, status: 'unknown' };
      const saved = committed(this.store, row);
      const info = { exportId, revision: revision(row) };
      if (saved) return { ...info, ...saved, status: 'published', committed: true, duplicate: true };
      if (!confirm || row.status !== 'built' || !row.artifact) return { ...info, status: row.status };
      this.target(this.store.get(this.projectId));
      if (!(await confirm(row.artifact.sha256))) return { ...info, status: 'built', declined: true };
      this.check(true);
      const fresh = await load(this.store.root, key);
      this.check(true);
      if (!fresh || fresh.status !== 'built' || proofKey(fresh) !== proofKey(row))
        throw stale('The export changed while awaiting confirmation.');
      return { ...(await this.publish(row, exportId, publish)), status: 'published' };
    };
    return confirm ? this.serialize(key, inspect) : inspect();
  }

  // Only equal operation IDs wait for one another. Each waiter rechecks
  // its own capability and arguments, including after an earlier failure.
  private async serialize<T>(key: string, action: () => Promise<T>) {
    const file = fileOf(this.store.root, key);
    const prior = operations.get(file);
    const job = (prior ? prior.catch(() => undefined) : Promise.resolve()).then(action);
    operations.set(file, job);
    try {
      return await job;
    } finally {
      if (operations.get(file) === job) operations.delete(file);
    }
  }

  async run(ask: Record<string, unknown>, publish: Publish, studio?: { id: string; rev: string }) {
    const settings = structuredClone(ask);
    const base = studio?.rev ?? this.access?.base;
    const implicit = !studio && !this.access?.operationId && !!this.access?.subject;
    let original = base;
    let id = studio?.id ?? this.access?.operationId;
    if (implicit) {
      original ??= (await this.film.read(this.dir)).rev;
      id = this.legacyId(original);
    }
    const exportId = id ?? randomUUID();
    const key = operation(this.projectId, exportId);
    // An explicit retry carrying the recovered implicit ID may also include
    // the exact revision. Never let a caller substitute another revision.
    const options = canonical(settings);
    const signatureFor = (revision?: string) => hash([this.nodeId, options, revision, !!studio]);
    const signature = signatureFor(implicit ? undefined : base);
    return this.serialize(key, async () => {
      this.check(true);
      let row = await load(this.store.root, key);
      this.check(true);
      if (row) {
        const sameImplicitId = !!this.access?.subject && !studio && exportId === this.legacyId(row.base);
        const matches =
          signature === row.signature || (sameImplicitId && base === row.base && row.signature === signatureFor());
        if (!this.owns(row) || row.subject !== this.subject || !matches || (implicit && row.base !== original))
          throw stale('Export ID belongs to another request.');
        const saved = committed(this.store, row);
        if (saved) {
          if (implicit) {
            // A file can be replaced in place without changing film.html.
            // Do not present an earlier export as a new render of those bytes.
            const current = await this.film.read(this.dir);
            const inputs = await filmSnapshot(this.dir, current);
            this.check(true);
            if (
              inputs.digest !== row.snapshot ||
              timelineInputs(this.store.get(this.projectId), this.nodeId).version !== row.target
            )
              throw stale(
                'The earlier export was published from different inputs. Check its receipt and choose a new operationId for a new export.',
              );
          }
          return { ...saved, duplicate: true, exportId, revision: revision(row), committed: true };
        }
        if (row.status !== 'built')
          throw stale('Export ' + row.status + '. Inspect the original operation before proceeding.');
      } else row = await this.build(key, signature, original, settings, studio?.id);
      return this.publish(row, exportId, publish);
    });
  }

  private buildDirectory(key: string) {
    return path.join(this.store.root, 'export-builds', key);
  }

  private async build(
    key: string,
    signature: string,
    base: string | undefined,
    ask: Record<string, unknown>,
    jobId?: string,
  ) {
    const { store, projectId, nodeId, instance, filmId } = this;
    const target = this.target(store.get(projectId));
    const film = await this.film.read(this.dir);
    if (base !== undefined && base !== film.rev) throw stale('The requested timeline revision is no longer current.');
    const directory = this.buildDirectory(key);
    await store.ensureJobInstance(projectId, () => this.check(true));
    await fs.mkdir(path.dirname(directory), { recursive: true });
    await fs.mkdir(directory);
    await syncDirectory(path.dirname(directory));
    const source = path.join(directory, 'source');
    const output = path.join(directory, 'output');
    const frozen = await filmSnapshot(this.dir, film, jobId ? undefined : source).catch(async error => {
      // mkdir above was exclusive and no job has been admitted yet.
      await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    });
    const row: RecordFile = {
      key,
      signature,
      projectId,
      nodeId,
      instance,
      account: this.account,
      subject: this.subject,
      filmId,
      base: film.rev,
      target,
      snapshot: frozen.digest,
      status: 'rendering',
      jobId,
    };
    await save(store.root, row);
    try {
      if (this.target(store.get(projectId)) !== target) throw stale('The source changed before rendering.');
      frozen.validate();
      if (!jobId) {
        await fs.mkdir(output);
        this.check(true);
        row.jobId = (await this.film.startExport(source, ask, output)).id;
        await save(store.root, row);
      }
      const [file] = await this.film.finishExport(jobId ? this.dir : source, row.jobId!);
      if (!jobId && path.dirname(file) !== output) throw new InvalidArtifact('Unexpected Studio output directory.');
      row.artifact = await registerArtifact(directory, file);
      row.status = 'built';
      await save(store.root, row);
      // Only the digest and registered video are needed from now on. Do
      // not remove original Studio files or files owned by running jobs.
      if (!jobId) {
        for (const folder of [source, output])
          await fs.rm(folder, { recursive: true, force: true }).catch(() => undefined);
      }
      return row;
    } catch (error) {
      if (row.status === 'rendering')
        await save(store.root, { ...row, status: error instanceof ToolRecoveryError ? 'conflict' : 'invalid' });
      throw error;
    }
  }

  private async publish(row: RecordFile, exportId: string, send: Publish) {
    const { store, projectId } = this;
    const artifact = row.artifact;
    if (!artifact) throw Error('Missing artifact proof.');
    const file = path.join(this.buildDirectory(row.key), 'artifact' + artifact.ext);
    const checks: (() => void)[] = [];
    const validate = (project: Project) => {
      if (this.target(project) !== row.target)
        throw stale('The original edit or a source changed. Review the retained export.');
      for (const check of checks) check();
    };
    const beforeImport = async () => {
      this.check(true);
      validate(store.get(projectId));
      checks.push(await verifyArtifact(file, artifact));
      const current = await this.film.read(this.dir);
      if (current.rev !== row.base) throw stale('The timeline changed. The prior version was retained.');
      const sources = await filmSnapshot(this.dir, current);
      if (sources.digest !== row.snapshot) throw stale('Source media changed. The prior version was retained.');
      checks.push(sources.validate);
      validate(store.get(projectId));
    };
    const afterImport = async (path: string) => {
      checks.push(await verifyArtifact(path, artifact));
    };
    const dispatch = (prepare: (project: Project) => Command) =>
      store.trackCommits(
        {
          commits: 0,
          intent: { projectId, key: row.key, signature: proofKey(row), validate: () => validate(store.get(projectId)) },
        },
        () => store.dispatch({ type: 'batch', commands: [] }, projectId, undefined, false, validate, prepare),
      );
    let result: EditOutputReceipt;
    try {
      this.check(true);
      validate(store.get(projectId));
      result = await send({
        file,
        revision: revision(row),
        exportId: proofKey(row),
        beforeImport,
        afterImport,
        validate,
        dispatch,
      });
    } catch (error) {
      const saved = committed(store, row);
      if (saved) result = { ...saved, duplicate: true };
      else {
        // Losing only the request leaves an already registered artifact
        // unpublished. A subsequent request must pass every guard again.
        if (error instanceof ToolRecoveryError && error.code === 'BINDING_REVOKED' && this.access?.disconnected?.())
          throw error;
        if (error instanceof InvalidArtifact || error instanceof ToolRecoveryError)
          await save(store.root, { ...row, status: error instanceof InvalidArtifact ? 'invalid' : 'conflict' });
        throw error;
      }
    }
    const { assetId, outputNodeId, version } = result;
    // The canvas is authoritative even when the separate acknowledgement
    // fails. Its durable proof will be reconciled on lookup or next launch.
    await acknowledge(store, row, { assetId, outputNodeId, version }).catch(() => undefined);
    return { ...result, exportId, revision: revision(row), committed: true };
  }
}
