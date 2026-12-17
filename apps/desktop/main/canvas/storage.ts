import { syncDirectory } from '../app/durable-fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { TextDraftFiles } from './text-drafts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { completeAssetPublications } from '../media/media';
import {
  createProject,
  assertProject,
  normalizeProject,
  applyCommand,
  applyViewportCommand,
  stripRetiredDirectorData,
} from '../../../../packages/shared/domain/domain';
import { isDefaultProjectName } from '../../../../packages/shared/domain/project-auto-name';
import type {
  Command,
  GenerationTask,
  MediaAsset,
  Project,
  TextDraftInput,
} from '../../../../packages/shared/ipc/types';
import { assertCanvasHistoryTransition, type CanvasHistoryProtection } from './canvas-edit-history-guard';
import type { BackgroundWrites } from '../../../../packages/shared/ipc/project-activity';
import { notCommitted, ToolRecoveryError } from '../../../../packages/shared/ipc/agent-tool-errors';
import { ProjectRuntimeRegistry } from './project-runtime';

type WriteOptions = { backupValue?: unknown; beforePublish?: () => void };
interface EditIntent {
  projectId: string;
  key: string;
  signature: string;
  validate: () => void;
}
interface CommitCount {
  commits: number;
  intent?: EditIntent;
}
interface PublishedEdit {
  key: string;
  signature: string;
  revision: number;
}

// Only hashes and the committed revision survive a lost acknowledgement.
// These are local transaction metadata, stripped by normalizeProject before
// validation, export, renderer access, undo or use as model input.
function pendingEdits(value: unknown, revision: number) {
  const receipts = new Map<string, PublishedEdit>();
  if (Array.isArray(value))
    for (const row of value) {
      if (
        typeof row?.key !== 'string' ||
        !/^[a-f0-9]{64}$/.test(row.key) ||
        typeof row.signature !== 'string' ||
        !/^[a-f0-9]{64}$/.test(row.signature) ||
        !Number.isSafeInteger(row.revision) ||
        row.revision < 0 ||
        row.revision > revision
      )
        continue;
      receipts.set(row.key, { key: row.key, signature: row.signature, revision: row.revision });
    }
  return receipts;
}

export interface AtomicWriteResult {
  durabilityWarning?: string;
}
export const MAX_PROJECT_BYTES = 100 * 1024 ** 2;

function containsProductionPlans(value: unknown): boolean {
  if (
    !value ||
    typeof value !== 'object' ||
    !('schemaVersion' in value) ||
    value.schemaVersion !== 1 ||
    !('nodes' in value) ||
    !Array.isArray(value.nodes)
  )
    return false;
  const hasPlan = (nodes: unknown) =>
    Array.isArray(nodes) && nodes.some(node => node && typeof node === 'object' && node.productionPlan !== undefined);
  const project = value as Project;
  return (
    hasPlan(project.nodes) ||
    [project.trash, project.templates].some(
      entries => Array.isArray(entries) && entries.some(entry => entry && hasPlan(entry.nodes)),
    )
  );
}

/** Rename is the commit point. Failures after it must not be reported as an uncommitted edit. */
export async function atomicWrite(
  file: string,
  value: unknown,
  options: WriteOptions = {},
): Promise<AtomicWriteResult> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  const backupTemporary = `${file}.bak.${randomUUID()}.tmp`;
  const writeSynced = async (destination: string, document: unknown) => {
    const serialized = JSON.stringify(document);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_PROJECT_BYTES)
      throw new Error('项目文件超过 100 MiB，保存已取消；请将大型分析数据保存为 sidecar 或拆分项目');
    const handle = await fs.open(destination, 'wx', 0o600);
    try {
      await handle.writeFile(serialized);
      await handle.sync();
    } finally {
      await handle.close();
    }
  };
  try {
    await writeSynced(temporary, value);
    let previous: unknown = options.backupValue;
    let canCopyExistingAsBackup = false;
    if (!Object.hasOwn(options, 'backupValue')) {
      try {
        previous = JSON.parse(await fs.readFile(file, 'utf8'));
      } catch (error) {
        if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    } else if (previous !== undefined && !(containsProductionPlans(value) && !containsProductionPlans(previous))) {
      // Fast path: when caller already supplies the validated in-memory previous snapshot and the primary file exists,
      // copy the existing primary bytes directly into .bak instead of re-serializing and fsyncing a second full JSON copy.
      try {
        await fs.access(file);
        canCopyExistingAsBackup = true;
      } catch {
        canCopyExistingAsBackup = false;
      }
    }
    if (previous !== undefined && containsProductionPlans(value) && !containsProductionPlans(previous)) {
      await atomicWrite(`${file}.pre-production-plans`, previous);
      previous = value;
      canCopyExistingAsBackup = false;
    }
    if (canCopyExistingAsBackup) {
      await fs.copyFile(file, backupTemporary);
      await fs.rename(backupTemporary, `${file}.bak`);
    } else if (previous !== undefined) {
      await writeSynced(backupTemporary, previous);
      await fs.rename(backupTemporary, `${file}.bak`);
    }
    options.beforePublish?.();
    await fs.rename(temporary, file);
  } catch (error) {
    await Promise.all([fs.rm(temporary, { force: true }), fs.rm(backupTemporary, { force: true })]);
    throw error;
  }
  // The new state is committed even if the OS cannot confirm directory durability.
  try {
    await syncDirectory(path.dirname(file));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'UNKNOWN';
    if (!['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM'].includes(code))
      return {
        durabilityWarning: `文件已写入，但系统未能确认目录持久化（${code}）。请导出项目备份并检查磁盘。`,
      };
  }
  return {};
}

// The editor rename already has an in-memory reader in normalizeProject.
// Persist it once without inventing a second project schema or modifying
// current-format files. Templates and trashed nodes use the same reader.
function needsEditorUpgrade(value: Project): boolean {
  const legacy = (nodes: Project['nodes']) =>
    Array.isArray(nodes) &&
    nodes.some(node => node?.fluxProjectPath !== undefined && node.popProjectPath === undefined);
  return (
    legacy(value?.nodes) ||
    [value?.templates, value?.trash].some(items => Array.isArray(items) && items.some(item => legacy(item?.nodes)))
  );
}

function parseProject(raw: unknown): Project {
  const value = normalizeProject(raw);
  stripRetiredDirectorData(value);
  assertProject(value);
  return value;
}

export async function readProject(
  file: string,
  onRecovery?: () => void,
  onLegacy?: (bytes: Buffer) => void,
  onEdits?: (edits: Map<string, PublishedEdit>, instance?: string) => void,
): Promise<Project> {
  for (const candidate of [file, `${file}.bak`]) {
    try {
      const stat = await fs.stat(candidate);
      if (stat.size > MAX_PROJECT_BYTES) throw new Error('项目文件超过 100 MiB');
      const bytes = await fs.readFile(candidate);
      const raw = JSON.parse(bytes.toString('utf8'));
      const legacy = onLegacy && needsEditorUpgrade(raw);
      const edits = raw?.pendingEdits;
      const instance =
        typeof raw?.jobInstance === 'string' && /^[a-f0-9-]{36}$/.test(raw.jobInstance) ? raw.jobInstance : undefined;
      const value = parseProject(raw);
      onEdits?.(pendingEdits(edits, value.revision), instance);
      if (candidate !== file) onRecovery?.();
      else if (legacy) onLegacy(bytes);
      return value;
    } catch (error) {
      if (candidate.endsWith('.bak')) throw new Error(`项目及备份无法读取：${(error as Error).message}`);
    }
  }
  throw new Error('项目无法读取');
}

/** Publish a separate inode without replacing an earlier original. On a
 * restart after the backup but before the commit, verify and reuse it. */
async function preserveLegacyProject(file: string, original: Buffer, id: string) {
  const backup = file + '.pre-pop';
  const temporary = backup + '.' + randomUUID() + '.tmp';
  const handle = await fs.open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(original);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await fs.link(temporary, backup);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  } finally {
    await fs.rm(temporary, { force: true });
  }
  await syncDirectory(path.dirname(file));
  const stat = await fs.lstat(backup);
  const primary = await fs.stat(file);
  if (!stat.isFile() || stat.size !== original.length || (stat.dev === primary.dev && stat.ino === primary.ino))
    throw new Error('旧项目备份不可独立读取');
  const bytes = await fs.readFile(backup);
  if (!bytes.equals(original) || parseProject(JSON.parse(bytes.toString('utf8'))).id !== id)
    throw new Error('旧项目备份校验失败');
}

// Navigation is persisted independently; document undo must never rewind the camera.
const documentFields = (p: Project) => ({
  trash: p.trash,
  nodes: p.nodes,
  edges: p.edges,
  name: p.name,
  library: p.library,
  libraryEntries: p.libraryEntries,
  libraryFolders: p.libraryFolders,
  elements: p.elements,
  templates: p.templates,
});
type HistoryEntry = ReturnType<typeof documentFields>;

// Stored projects are replaced, never edited, so a frozen subtree stays frozen:
// stop there, and a viewport-only commit only freezes its new top-level object.
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

const viewportFields = new Set(['viewport', 'revision', 'updatedAt']);

function assertViewportOnly(current: Project, next: Project): void {
  const before = current as unknown as Record<string, unknown>,
    after = next as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)]))
    if (!viewportFields.has(key) && before[key] !== after[key]) throw new Error('视口提交不能修改项目内容');
}

/** Jobs address project IDs, never the foreground project. */
export function assertNoActiveProjectGeneration(project: Project): void {
  if (project.tasks.some(task => ['queued', 'running', 'uploading'].includes(task.status)))
    throw new Error('项目有运行中或排队中的生成任务，请等待任务结束后再删除。');
}

export class ProjectStore {
  readonly assetDirectory: string;

  private readonly textDrafts: TextDraftFiles;

  hasActiveTextDraft(projectId: string, nodeId: string) {
    return this.textDrafts.active(projectId, nodeId);
  }

  // Film IDs are stored in a flat directory. Reject ambiguous legacy
  // aliases instead of letting another project's turn mutate that film.
  pinFilm(id: string, filmId: string) {
    const instance = this.runtimes.instanceId(id);
    const validate = (write = false) => {
      if (write) this.hasTurnWriter(id);
      if (this.runtimes.instanceId(id) !== instance) throw Error('Project instance has changed');
      for (const project of this.projects.values()) {
        if (project.id !== id && project.nodes.some(n => n.edit?.projectId === filmId))
          throw Error('This timeline belongs to more than one project. Resolve the shared copy before editing.');
      }
    };
    validate();
    return {
      validate,
      publish: (operation: () => Promise<void>) =>
        this.withWriter(id, instance, async () => {
          validate(true);
          await operation();
        }),
    };
  }

  private withWriter<T>(id: string, instance: symbol, operation: () => Promise<T>) {
    return this.enqueue(async () => {
      const writer = await this.runtimes.acquire(id, 'writer', instance);
      try {
        return await operation();
      } finally {
        writer.release();
      }
    }, id);
  }

  private draftAction<T>(id: string, nodeId: string, action: () => Promise<T>) {
    return this.withWriter(id, this.runtimes.instanceId(id), async () => {
      if (!this.snapshot(id).nodes.some(n => n.id === nodeId && n.kind === 'text')) throw Error('Missing draft target');
      return action();
    });
  }

  readTextDraft(id: string, nodeId: string, owner?: () => boolean) {
    return this.draftAction(id, nodeId, () => this.textDrafts.read(id, nodeId, owner));
  }

  saveTextDraft(
    id: string,
    nodeId: string,
    value: TextDraftInput,
    expectedId: string | null = null,
    owner: () => boolean = () => true,
  ) {
    return this.draftAction(id, nodeId, () => this.textDrafts.save(id, nodeId, value, expectedId, owner));
  }

  discardTextDraft(id: string, nodeId: string, expectedId: string, owner: () => boolean) {
    return this.draftAction(id, nodeId, () => this.textDrafts.discard(id, nodeId, expectedId, owner));
  }

  readonly runtimes = ProjectRuntimeRegistry.forStore(this);

  private projects = new Map<string, Project>();

  private recycling = new Set<string>();

  // Stored alongside the primary, outside the portable Project. A restore
  // or install never imports the source generation's publication authority.
  private readonly jobInstances = new Map<string, string>();

  private readonly durableInstances = new Set<string>();

  /** Rendering has no task document to save before starting. Persist the
   * same local instance token without creating a canvas revision or history. */
  async ensureJobInstance(id: string, validate: () => void) {
    const instance = this.runtimes.instanceId(id);
    const key = this.jobInstance(id);
    const check = () => {
      validate();
      this.hasTurnWriter(id);
      if (this.runtimes.instanceId(id) !== instance || this.jobInstances.get(id) !== key)
        throw Error('Project instance has changed');
    };
    check();
    if (!this.durableInstances.has(key))
      await this.withWriter(id, instance, async () => {
        check();
        if (this.durableInstances.has(key)) return;
        const current = this.get(id);
        await this.persistProject(current, { backupValue: current, beforePublish: check });
      });
    return key;
  }

  jobInstance(id: string) {
    this.queryMetadata(id);
    let key = this.jobInstances.get(id);
    if (!key) {
      key = randomUUID();
      this.jobInstances.set(id, key);
    }
    return key;
  }

  private histories = new Map<string, { past: HistoryEntry[]; future: HistoryEntry[] }>();

  private queue: Promise<unknown> = Promise.resolve();

  private selecting?: Promise<unknown>;

  private readonly writers = new Map<string, Promise<unknown>>();

  private readonly publishingAssets = new Map<string, Map<symbol, MediaAsset>>();

  private readonly published = new Map<string, Map<string, PublishedEdit>>();

  /** Drop evidence only when the independent receipt has been confirmed.
   * Pending proofs must survive every later document edit and restart. */
  async pruneAcknowledgedEdits(confirmed: (key: string, signature: string) => Promise<boolean>) {
    for (const [id, edits] of this.published) {
      for (const { key, signature } of edits.values()) {
        if (await confirmed(key, signature)) this.acknowledgeEdit(id, key, signature);
      }
    }
  }

  committedRevision(id: string, key: string, signature: string) {
    const proof = this.published.get(id)?.get(key);
    return proof?.signature === signature ? proof.revision : undefined;
  }

  acknowledgeEdit(id: string, key: string, signature: string) {
    const pending = this.published.get(id);
    if (pending?.get(key)?.signature === signature) pending.delete(key);
  }

  private defaultCurrentId = '';

  private appState: Record<string, unknown> = {};

  private defaultNavigationToken = Symbol('canvas-navigation');

  private selections = new AsyncLocalStorage<{ currentId: string }>();

  // Independent of project queues: a pause must be able to invalidate an
  // admitted writer that has not yet reached the primary rename.
  private policy: BackgroundWrites = { paused: false, revision: 'initial' };

  private changingPolicy = false;

  get backgroundWrites(): BackgroundWrites {
    return { ...this.policy };
  }

  private get pauseMarker() {
    return path.join(this.root, 'background-writes.paused');
  }

  private async loadBackgroundWrites() {
    const file = path.join(this.root, 'background-writes.json');
    const files = await fs.readdir(this.root);
    try {
      if (files.includes(path.basename(this.pauseMarker))) throw Error('Incomplete pause');
      const value = JSON.parse(await fs.readFile(file, 'utf8'));
      if (
        typeof value?.paused !== 'boolean' ||
        typeof value.revision !== 'string' ||
        !/^[a-f0-9-]{36}$/.test(value.revision)
      )
        throw Error('Invalid background write policy');
      this.policy = { paused: value.paused, revision: value.revision };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !files.includes('background-writes.json.bak')) return;
      // An older enabled backup must never silently reactivate writes.
      this.policy = { paused: true, revision: randomUUID() };
      this.recoveryWarnings.push('Background writes paused. Check the task center before resuming.');
    }
  }

  async setBackgroundWrites(request: BackgroundWrites, validate: () => void) {
    validate();
    if (
      this.changingPolicy ||
      typeof request?.paused !== 'boolean' ||
      request.revision !== this.policy.revision ||
      this.policy.paused === request.paused
    )
      throw Error('Background write setting changed. Refresh before continuing.');
    const next = { paused: request.paused, revision: randomUUID() };
    this.changingPolicy = true;
    try {
      await this.persist(path.join(this.root, 'background-writes.json'), next, { beforePublish: validate });
      // A stale marker is safe after a crash. Only an explicit, durable
      // resume may remove the interlock after a failed primary write.
      if (!next.paused) await fs.rm(this.pauseMarker, { force: true });
      this.policy = next;
    } catch (error) {
      if (next.paused) {
        validate();
        this.policy = next;
        try {
          await this.persist(this.pauseMarker, next);
        } catch {
          // Even a completely unwritable volume cannot let in-flight writes
          // through. Do not promise that this pause will survive a restart.
          this.policy = { ...next, sessionOnly: true };
        }
      }
      throw error;
    } finally {
      this.changingPolicy = false;
    }
  }

  permitsBackgroundWrite(revision: string) {
    return !this.changingPolicy && !this.policy.paused && this.policy.revision === revision;
  }

  assertBackgroundWrite(revision: string) {
    if (!this.permitsBackgroundWrite(revision))
      throw new ToolRecoveryError(
        'PERMISSION_CHANGED',
        'Background writes paused or authorization expired. Check the receipt and request new authorization.',
      );
  }

  private readonly turnWrites = new AsyncLocalStorage<{
    id: string;
    instance: symbol;
    validate: () => void;
    scoped: boolean;
  }>();

  /** Narrow an existing turn or a window binding. This guard cannot turn
   * a foreground-only client into a background-authorized writer. */
  withBackgroundWrites<T>(id: string, revision: string, action: () => T) {
    const prior = this.turnWrites.getStore();
    if (prior && prior.id !== id) throw Error('Project outside authorized turn');
    const validate = () => {
      prior?.validate();
      this.assertBackgroundWrite(revision);
    };
    return this.turnWrites.run(
      { id, instance: prior?.instance ?? this.runtimes.instanceId(id), validate, scoped: prior?.scoped ?? false },
      action,
    );
  }

  withTurnWrites<T>(id: string, validate: () => void, action: () => T) {
    return this.turnWrites.run({ id, instance: this.runtimes.instanceId(id), validate, scoped: true }, action);
  }

  hasTurnWriter(id: string) {
    const turn = this.turnWrites.getStore();
    if (!turn) return false;
    if (turn.id !== id) throw new Error('Project outside authorized turn');
    if (turn.instance !== this.runtimes.instanceId(id)) throw Error('Project instance changed before writing');
    turn.validate();
    return turn.scoped;
  }

  /** A worker can record the outcome of an admitted task after its turn
   * expires. This narrowly scoped write cannot create a task, publish media,
   * change inputs or cross a delete/restore boundary. */
  async recordTaskProgress(projectId: string, taskId: string, patch: Partial<GenerationTask>) {
    const turn = this.turnWrites.getStore();
    if (turn && (turn.id !== projectId || turn.instance !== this.runtimes.instanceId(projectId)))
      throw new Error('Task belongs to an earlier project instance');
    const fields = ['progress', 'stage', 'status', 'providerRequestId', 'error', 'autoRecoveryDisabled', 'jobPhase'];
    if (Object.keys(patch).some(key => !fields.includes(key))) throw new Error('Invalid task status update');
    const update = { ...patch };
    await this.turnWrites.exit(() =>
      this.update(projectId, p => {
        const old = p.tasks.find(t => t.id === taskId);
        if (!old) throw new Error('任务记录丢失');
        if (['succeeded', 'failed', 'cancelled'].includes(old.status)) return p;
        if (!Object.entries(update).some(([key, value]) => !Object.is(old[key as keyof GenerationTask], value)))
          return p;
        return applyCommand(p, { type: 'set_task', task: { ...old, ...update, updatedAt: new Date().toISOString() } });
      }),
    );
  }

  private commitCounters = new AsyncLocalStorage<CommitCount>();

  /** Counts project writes persisted by `operation`, including its queued writes. */
  trackCommits<T>(counter: CommitCount, operation: () => Promise<T>): Promise<T> {
    return this.commitCounters.run(counter, operation);
  }

  private selectionNavigationTokens = new WeakMap<{ currentId: string }, symbol>();

  /** An in-memory window navigation lifetime, independent of document revisions. */
  get navigationToken(): symbol {
    const selection = this.selections.getStore();
    if (!selection) return this.defaultNavigationToken;
    let token = this.selectionNavigationTokens.get(selection);
    if (!token) {
      token = Symbol('canvas-navigation');
      this.selectionNavigationTokens.set(selection, token);
    }
    return token;
  }

  get currentId(): string {
    return this.selections.getStore()?.currentId ?? this.defaultCurrentId;
  }

  set currentId(id: string) {
    const selection = this.selections.getStore();
    if (selection && selection.currentId !== id) {
      this.selectionNavigationTokens.set(selection, Symbol('canvas-navigation'));
      selection.currentId = id;
      this.runtimes.selectionChanged(selection);
    }
    if (this.defaultCurrentId !== id) this.defaultNavigationToken = Symbol('canvas-navigation');
    this.defaultCurrentId = id;
  }

  withSelection<T>(selection: { currentId: string }, action: () => T): T {
    return this.selections.run(selection, action);
  }

  readonly recoveryWarnings: string[] = [];

  onChange?: (project: Project) => void;

  onProjectChange?: (project: Project) => void;

  private readonly commitListeners = new Set<(project: Project) => void>();

  subscribeCommitted(listener: (project: Project) => void): () => void {
    this.commitListeners.add(listener);
    return () => {
      this.commitListeners.delete(listener);
    };
  }

  onWarning?: (message: string) => void;

  constructor(
    readonly root: string,
    private readonly historyProtection: CanvasHistoryProtection = {},
  ) {
    this.assetDirectory = path.join(root, 'assets');
    this.textDrafts = new TextDraftFiles(root, atomicWrite);
  }

  private file(id: string): string {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('无效项目 ID');
    return path.join(this.root, 'projects', `${id}.json`);
  }

  // Viewport-only commits are saved beside, not inside, the project file. A
  // saved viewport applies on load only on top of the exact project revision
  // it was written against; the next full project write supersedes it.
  // Kept outside projects/, whose every *.json is read as a project.
  private viewportFile(id: string): string {
    this.file(id);
    return path.join(this.root, 'viewports', `${id}.json`);
  }

  /** Revision of each project's durable primary document. */
  private persistedRevisions = new Map<string, number>();

  private historyRevisions = new Map<string, number>();

  private viewportFiles = new Set<string>();

  private async persistProject(p: Project, options?: WriteOptions, counter?: CommitCount): Promise<void> {
    const outstanding = this.published.get(p.id) ?? new Map<string, PublishedEdit>();
    const intent = counter?.intent;
    const snapshot = new Map(outstanding);
    if (intent) {
      if (intent.projectId !== p.id || counter?.commits !== 0 || outstanding.has(intent.key))
        throw new Error('Invalid or duplicate project edit');
      snapshot.set(intent.key, { key: intent.key, signature: intent.signature, revision: p.revision });
    }
    const instance = this.jobInstances.get(p.id);
    const document = {
      ...p,
      ...(instance ? { jobInstance: instance } : {}),
      ...(snapshot.size ? { pendingEdits: [...snapshot.values()] } : {}),
    };
    if (options?.backupValue && instance)
      options = { ...options, backupValue: { ...options.backupValue, jobInstance: instance } };
    const beforePublish = () => {
      try {
        intent?.validate();
        options?.beforePublish?.();
      } catch (error) {
        throw notCommitted(error);
      }
    };
    await this.persist(this.file(p.id), document, { ...options, beforePublish });
    if (instance) this.durableInstances.add(instance);
    if (intent) {
      outstanding.set(intent.key, snapshot.get(intent.key)!);
      this.published.set(p.id, outstanding);
    }
    this.persistedRevisions.set(p.id, p.revision);
    if (!this.viewportFiles.has(p.id)) return;
    try {
      await fs.rm(this.viewportFile(p.id), { force: true });
      this.viewportFiles.delete(p.id);
    } catch {
      // A superseded viewport file no longer matches the project revision.
    }
  }

  private async persistViewport(p: Project, beforePublish: () => void): Promise<void> {
    const baseRevision = this.persistedRevisions.get(p.id);
    if (baseRevision === undefined) return this.persistProject(p, { beforePublish });
    this.viewportFiles.add(p.id);
    await this.persist(
      this.viewportFile(p.id),
      { projectId: p.id, baseRevision, revision: p.revision, updatedAt: p.updatedAt, viewport: p.viewport },
      { backupValue: undefined, beforePublish },
    );
  }

  private async readSavedViewport(p: Project): Promise<Project> {
    let text: string;
    try {
      text = await fs.readFile(this.viewportFile(p.id), 'utf8');
    } catch {
      return p;
    }
    // Even a damaged or stale file is removed by the next full project write.
    this.viewportFiles.add(p.id);
    let saved: unknown;
    try {
      saved = JSON.parse(text);
    } catch {
      return p;
    }
    if (!saved || typeof saved !== 'object') return p;
    const { projectId, baseRevision, revision, updatedAt, viewport } = saved as Record<string, unknown>;
    if (
      projectId !== p.id ||
      baseRevision !== p.revision ||
      !Number.isSafeInteger(revision) ||
      (revision as number) <= p.revision ||
      typeof updatedAt !== 'string'
    )
      return p;
    try {
      const next = {
        ...applyViewportCommand(p, { type: 'set_viewport', viewport }),
        revision: revision as number,
        updatedAt,
      };
      assertProject(next);
      return next;
    } catch {
      return p;
    }
  }

  // Independent projects need not wait for a slow disk write in a peer.
  // Lifecycle changes (install, trash and restore) still fence the
  // writers admitted before them and cannot be overtaken by later edits.
  private enqueue<T>(operation: () => Promise<T>, projectId?: string): Promise<T> {
    this.runtimes.assertOutsideCleanup();
    const prior = projectId
      ? (this.writers.get(projectId) ?? this.queue)
      : Promise.all([this.queue, ...this.writers.values()]);
    const next = prior.then(operation);
    const settled = next.catch(() => undefined);
    if (projectId) {
      this.writers.set(projectId, settled);
      void settled.then(() => {
        if (this.writers.get(projectId) === settled) this.writers.delete(projectId);
      });
    } else {
      this.queue = settled;
      this.writers.clear();
    }
    return next;
  }

  private notifyProject(callback: ((project: Project) => void) | undefined, project: Project): void {
    if (!callback) return;
    try {
      // Callbacks only read or serialize: share the frozen stored project
      // instead of one full copy per callback per commit.
      callback(deepFreeze(project));
    } catch {
      // A renderer/window notification cannot roll back an already committed
      // project. Do not report a false transaction failure to the caller.
      console.warn('ProjectStore: project notification failed after commit');
    }
  }

  private notifyWarning(message: string): void {
    try {
      this.onWarning?.(message);
    } catch {
      console.warn('ProjectStore: storage warning notification failed after commit');
    }
  }

  private async clearCommittedAssetMarkers(assets: MediaAsset[]): Promise<void> {
    try {
      await completeAssetPublications(this.assetDirectory, assets);
    } catch {
      // The project has committed. A remaining marker is reconciled on restart.
      console.warn('ProjectStore: committed asset marker cleanup failed');
    }
  }

  private async persist(file: string, value: unknown, options?: WriteOptions): Promise<void> {
    const result = await atomicWrite(file, value, options);
    if (result.durabilityWarning && !this.recoveryWarnings.includes(result.durabilityWarning)) {
      this.recoveryWarnings.push(result.durabilityWarning);
      this.notifyWarning(result.durabilityWarning);
    }
  }

  /** Zero-copy read-only snapshot iterator for background scanners (e.g. interrupted task recovery). */
  readOnlyProjects(): Iterable<Readonly<Project>> {
    return this.projects.values();
  }

  private assertCompatibleAssets(project: Project, replacingId?: string, previousAssets?: Project['assets']): void {
    const changedEntries = previousAssets
      ? Object.entries(project.assets).filter(([id, a]) => previousAssets[id] !== a)
      : Object.entries(project.assets);
    if (!changedEntries.length) return;
    for (const [id, asset] of changedEntries) {
      for (const pending of this.publishingAssets.get(id)?.values() ?? []) {
        if (JSON.stringify(pending) !== JSON.stringify(asset))
          throw new Error(`资源 ID 冲突：${id}。不会覆盖其他项目的资源。`);
      }
    }
    for (const known of this.projects.values()) {
      if (known.id === replacingId) continue;
      for (const [id, a] of changedEntries) {
        if (Object.hasOwn(known.assets, id) && JSON.stringify(known.assets[id]) !== JSON.stringify(a))
          throw new Error(`资源 ID 冲突：${id}。不会覆盖其他项目的资源。`);
      }
    }
  }

  async initialize(firstProjectName = '我的第一个项目'): Promise<Project> {
    await fs.mkdir(this.assetDirectory, { recursive: true });
    await this.loadBackgroundWrites();
    await fs.mkdir(path.join(this.root, 'projects'), { recursive: true });
    const files = (await fs.readdir(path.join(this.root, 'projects'))).filter(f => f.endsWith('.json'));
    for (const file of files) {
      try {
        let original: Buffer | undefined;
        let recovered = false;
        let p = await readProject(
          path.join(this.root, 'projects', file),
          () => {
            recovered = true;
            this.recoveryWarnings.push(`${file} 的主文件损坏，已恢复上一个备份。`);
          },
          bytes => {
            original = bytes;
          },
          (edits, instance) => {
            if (instance) {
              this.jobInstances.set(file.slice(0, -5), instance);
              this.durableInstances.add(instance);
            }
            if (edits.size) this.published.set(file.slice(0, -5), edits);
          },
        );
        if (file !== `${p.id}.json`) throw new Error('项目文件名与 ID 不一致');
        this.persistedRevisions.set(p.id, p.revision);
        p = await this.readSavedViewport(p);
        this.assertCompatibleAssets(p);
        if (original) await preserveLegacyProject(this.file(p.id), original, p.id);
        const interrupted = p.tasks.some(t => t.status === 'running' || t.status === 'queued');
        const previous = p;
        if (interrupted) {
          p = {
            ...p,
            revision: p.revision + 1,
            updatedAt: new Date().toISOString(),
            tasks: p.tasks.map(t =>
              t.status === 'running' || t.status === 'queued'
                ? {
                    ...t,
                    status: 'interrupted',
                    ...(t.jobPhase === 'registered' ? { jobPhase: 'awaiting_authorization' as const } : {}),
                    error:
                      t.jobPhase === 'submit_unknown'
                        ? '提交结果未知，远端可能已受理并计费。请核对原请求，不会自动重发。'
                        : '应用关闭中断了任务。不会自动重试或再次扣费。',
                    updatedAt: new Date().toISOString(),
                  }
                : t,
            ),
          };
        }
        if (interrupted || original) await this.persistProject(p, { backupValue: recovered ? undefined : previous });
        this.projects.set(p.id, p);
      } catch (error) {
        this.recoveryWarnings.push(`${file} 未能载入（${(error as Error).message}）；原文件已保留，未覆盖。`);
      }
    }
    try {
      const state = JSON.parse(await fs.readFile(path.join(this.root, 'state.json'), 'utf8'));
      if (state && typeof state === 'object' && !Array.isArray(state)) this.appState = state;
      if (this.projects.has(state.currentId)) this.currentId = state.currentId;
    } catch {
      /* First launch. */
    }
    if (!this.currentId) this.currentId = this.projects.keys().next().value ?? '';
    if (!this.currentId) return this.create(firstProjectName);
    return this.current;
  }

  get current(): Project {
    const p = this.projects.get(this.currentId);
    if (!p) throw new Error('未打开项目');
    return structuredClone(p);
  }

  /** Revision of the last document commit; viewport-only commits advance revision but not this. */
  documentRevision(id: string): number {
    this.get(id);
    return this.historyRevisions.get(id) ?? this.persistedRevisions.get(id)!;
  }

  editHistory(id: string) {
    this.get(id);
    const history = this.histories.get(id);
    return { canUndo: Boolean(history?.past.length), canRedo: Boolean(history?.future.length) };
  }

  /** Read-only preflight; dispatch repeats this against the queued live state. */
  previewEditHistory(action: 'undo' | 'redo', id = this.currentId): Project {
    return structuredClone(this.historyTransition(this.get(id), action));
  }

  private historyTransition(current: Project, action: 'undo' | 'redo'): Project {
    const history = this.histories.get(current.id);
    const previous = (action === 'undo' ? history?.past : history?.future)?.at(-1);
    if (!previous) return current;
    const liveById = new Map(current.nodes.map(item => [item.id, item]));
    const target = {
      ...current,
      ...previous,
      nodes: previous.nodes.map(node => {
        const live = liveById.get(node.id);
        // Transcription results land outside history; a snapshot taken before the
        // result existed must not rewind it. Edits of a finished draft stay undoable.
        if (
          node.transcription &&
          live?.transcription &&
          node.transcription.operationId === live.transcription.operationId
        )
          return node.transcription.status === 'complete'
            ? { ...node, transcription: live.transcription }
            : { ...node, transcription: live.transcription, text: live.text };
        if (!node.edit || !live?.edit) return node;
        return {
          ...node,
          edit: {
            ...node.edit,
            summary: live.edit.summary,
            sources: live.edit.sources,
            coverAssetId: live.edit.coverAssetId,
            coverError: live.edit.coverError,
          },
        };
      }),
      revision: current.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    assertProject(target);
    assertCanvasHistoryTransition(current, target, this.historyProtection);
    return target;
  }

  get(id: string): Project {
    if (this.recycling.has(id)) throw new Error('项目正在移到回收站，请稍后重试');
    const p = this.projects.get(id);
    if (!p) throw new Error('项目不存在');
    return structuredClone(p);
  }

  /** The stored project itself, deep-frozen instead of copied (an 18 MB project
   * costs about 15 ms to clone). Mutating it throws rather than corrupting the
   * store; use get() for a copy you can edit. */
  snapshot(id: string): Readonly<Project> {
    if (this.recycling.has(id)) throw new Error('项目正在移到回收站，请稍后重试');
    const p = this.projects.get(id);
    if (!p) throw new Error('项目不存在');
    return deepFreeze(p);
  }

  queryMetadata(id: string): Pick<Project, 'id' | 'revision'> {
    if (this.recycling.has(id)) throw new Error('项目正在移到回收站，请稍后重试');
    const p = this.projects.get(id);
    if (!p) throw new Error('项目不存在');
    return { id: p.id, revision: p.revision };
  }

  all(): Project[] {
    return Array.from(this.projects.values(), p => structuredClone(p));
  }

  /** Window chrome needs names and counters, never copies of every media graph. */
  desktopSummaries(): { id: string; name: string; taskCount: number }[] {
    return Array.from(this.projects.values(), project => ({
      id: project.id,
      name: project.name,
      taskCount: project.tasks.filter(task => ['queued', 'running', 'uploading'].includes(task.status)).length,
    }));
  }

  list(): { id: string; name: string; updatedAt: string; nodeCount: number; thumbnailAssetId?: string }[] {
    return Array.from(this.projects.values(), p => ({
      id: p.id,
      name: p.name,
      updatedAt: p.updatedAt,
      nodeCount: p.nodes.length,
      ...(() => {
        const node = p.nodes.find(n => n.assetId && p.assets[n.assetId]?.kind === 'image');
        return node?.assetId ? { thumbnailAssetId: node.assetId } : {};
      })(),
    })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name));
  }

  findAsset(id: string): MediaAsset | undefined {
    for (const p of this.projects.values()) if (Object.hasOwn(p.assets, id)) return structuredClone(p.assets[id]);
    return undefined;
  }

  /** Read one current-project asset without cloning its graph/task history. */
  findAssetOwner(id: string): { projectId: string; asset?: MediaAsset } {
    for (const project of this.projects.values())
      if (Object.hasOwn(project.assets, id))
        return { projectId: project.id, asset: structuredClone(project.assets[id]) };
    return { projectId: '' };
  }

  findCurrentAsset(id: string): { projectId: string; asset?: MediaAsset } {
    const project = this.projects.get(this.currentId);
    return {
      projectId: this.currentId,
      asset: project && Object.hasOwn(project.assets, id) ? structuredClone(project.assets[id]) : undefined,
    };
  }

  async select(id: string): Promise<Project> {
    // Selection publishes state.json in request order, but only fences the
    // destination document. A queued edit in the old tab may be waiting for
    // the user to finish something in the new one. Lifecycle fences still
    // include all selections via the destination's writer chain.
    const instance = this.runtimes.instanceId(id);
    const prior = this.selecting;
    const next = this.enqueue(async () => {
      await prior;
      if (this.runtimes.instanceId(id) !== instance) throw Error('Project instance changed before selection');
      const project = this.get(id);
      if (id === this.currentId) return project;
      await this.persist(
        path.join(this.root, 'state.json'),
        { ...this.appState, currentId: id },
        { backupValue: { ...this.appState, currentId: this.currentId } },
      );
      this.currentId = id;
      // project is the caller's copy; notify with the stored one.
      this.notifyProject(this.onChange, this.projects.get(id)!);
      return project;
    }, id);
    const settled = next.catch(() => undefined);
    this.selecting = settled;
    try {
      return await next;
    } finally {
      if (this.selecting === settled) this.selecting = undefined;
    }
  }

  /** Global, monotonic onboarding state shares the native write queue. A failed
   * disk write grants no display; concurrent projects/windows get one winner. */
  claimEmptyCanvasSuggestion(): Promise<boolean> {
    return this.enqueue(async () => {
      if (this.appState.emptyCanvasSuggestionSeen === true) return false;
      // A global hint must not let its sender window change the last selected
      // project restored at restart. currentId can be window-local under ALS.
      const next = { ...this.appState, currentId: this.defaultCurrentId, emptyCanvasSuggestionSeen: true };
      await this.persist(path.join(this.root, 'state.json'), next, {
        backupValue: { ...this.appState, currentId: this.defaultCurrentId },
      });
      this.appState = next;
      return true;
    });
  }

  /** Projects the user allowed external Agents to edit without a per-connection card (headless phone control). */
  remoteEditAllowed(projectId: string): boolean {
    return (this.appState.remoteEditProjectIds as string[] | undefined)?.includes(projectId) ?? false;
  }

  setRemoteEditAllowed(projectId: string, allowed: boolean): Promise<void> {
    return this.enqueue(async () => {
      this.get(projectId);
      const ids = new Set(this.appState.remoteEditProjectIds as string[] | undefined);
      if (allowed) ids.add(projectId);
      else ids.delete(projectId);
      const next = { ...this.appState, currentId: this.defaultCurrentId, remoteEditProjectIds: [...ids] };
      await this.persist(path.join(this.root, 'state.json'), next, {
        backupValue: { ...this.appState, currentId: this.defaultCurrentId },
      });
      this.appState = next;
    });
  }

  private deletedFile(id: string): string {
    this.file(id); // Shared ID/path validation; never accept a path from IPC.
    return path.join(this.root, 'project-trash', `${id}.json`);
  }

  async listDeletedProjects(): Promise<{ id: string; name: string; deletedAt: string }[]> {
    await this.flush();
    const directory = path.join(this.root, 'project-trash');
    let files: string[];
    try {
      files = await fs.readdir(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const entries = [];
    for (const file of files.filter(file => /^[A-Za-z0-9_-]+\.json$/.test(file))) {
      const id = file.slice(0, -5);
      if (this.projects.has(id)) continue;
      const project = await readProject(this.deletedFile(id));
      if (project.id !== id) throw new Error('回收站项目 ID 不一致');
      entries.push({ id, name: project.name, deletedAt: (await fs.stat(this.deletedFile(id))).mtime.toISOString() });
    }
    return entries.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }

  async trashProject(id: string, validate: () => void): Promise<void> {
    this.file(id);
    return this.enqueue(async () => {
      const project = this.get(id);
      validate(); // Recheck live window/desktop/group reservations in the write queue.
      assertNoActiveProjectGeneration(project);
      const destination = this.deletedFile(id);
      // Reserve synchronously before any filesystem await, so new opens and
      // generation admission cannot race the move after the final guard.
      this.recycling.add(id);
      try {
        await fs.mkdir(path.dirname(destination), { recursive: true });
        try {
          await fs.access(destination);
          throw new Error('回收站已有同 ID 项目，请先恢复。');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        // Fold the latest viewport into the durable project before moving it.
        await this.persistProject(project, { backupValue: project });
        await fs.rename(this.file(id), destination); // Deletion commit point.
        this.projects.delete(id);
        this.durableInstances.delete(this.jobInstances.get(id) ?? '');
        this.jobInstances.delete(id);
        this.published.delete(id);
        this.runtimes.invalidate(id);
        this.histories.delete(id);
        this.historyRevisions.delete(id);
        this.persistedRevisions.delete(id);
        if (this.currentId === id) this.currentId = this.projects.keys().next().value ?? '';
        try {
          await fs.rename(`${this.file(id)}.bak`, `${destination}.bak`);
        } catch {
          /* Primary is committed; a leftover .bak is never scanned as a project. */
        }
      } finally {
        this.recycling.delete(id);
      }
    });
  }

  async restoreProject(id: string): Promise<void> {
    const source = this.deletedFile(id);
    return this.enqueue(async () => {
      if (this.projects.has(id)) throw new Error('同 ID 项目已存在，无法覆盖恢复。');
      let pending: Map<string, PublishedEdit> | undefined;
      const project = await readProject(source, undefined, undefined, edits => {
        pending = edits;
      });
      if (project.id !== id) throw new Error('回收站项目 ID 不一致');
      this.assertCompatibleAssets(project);
      // Publish the validated document (possibly recovered from .bak), using
      // an exclusive link to refuse on-disk collisions, even unloaded files.
      const temporary = `${source}.restore-${randomUUID()}`;
      try {
        await atomicWrite(temporary, pending?.size ? { ...project, pendingEdits: [...pending.values()] } : project, {
          backupValue: undefined,
        });
        await fs.link(temporary, this.file(id));
      } finally {
        await fs.rm(temporary, { force: true }).catch(() => {});
      }
      this.projects.set(id, project);
      if (pending?.size) this.published.set(id, pending);
      this.persistedRevisions.set(id, project.revision);
      try {
        await fs.unlink(source);
      } catch {
        this.notifyWarning('项目已恢复，但回收站副本未能移除；资产和项目均已保留。');
      }
    });
  }

  async create(name: string, validate?: () => void): Promise<Project> {
    return this.enqueue(async () => {
      validate?.();
      const baseName = name.trim() || '未命名项目';
      const existingNames = new Set([...this.projects.values()].map(project => project.name));
      let uniqueName = baseName;
      for (let suffix = 2; existingNames.has(uniqueName); suffix++) {
        uniqueName = `${baseName} ${suffix}`;
      }
      const p = createProject(uniqueName);
      await this.persistProject(p, { beforePublish: validate });
      this.projects.set(p.id, p);
      await this.persist(path.join(this.root, 'state.json'), {
        ...this.appState,
        currentId: p.id,
      });
      this.currentId = p.id;
      this.notifyProject(this.onChange, p);
      return structuredClone(p);
    });
  }

  /** Rename a project once when it still carries a built-in default title; never overwrites user or Agent names. */
  async autoRenameIfUntitled(id: string, candidate: string | undefined): Promise<Project | undefined> {
    const base = candidate?.trim();
    if (!base) return undefined;
    let renamed = false;
    const saved = await this.update(id, current => {
      if (!isDefaultProjectName(current.name)) return current;
      const existingNames = new Set(
        [...this.projects.values()].filter(project => project.id !== id).map(project => project.name),
      );
      let uniqueName = base;
      for (let suffix = 2; existingNames.has(uniqueName); suffix++) uniqueName = `${base} ${suffix}`;
      renamed = true;
      return applyCommand(current, { type: 'rename_project', name: uniqueName });
    });
    return renamed ? saved : undefined;
  }

  async install(p: Project, options: { activate?: boolean } = {}): Promise<Project> {
    assertProject(p);
    return this.enqueue(async () => {
      // Imported packages become an independent local project, not an overwrite.
      p = { ...p, id: randomUUID(), revision: 0 };
      this.assertCompatibleAssets(p);
      await this.persistProject(p);
      this.projects.set(p.id, p);
      if (options.activate !== false) {
        await this.persist(path.join(this.root, 'state.json'), { ...this.appState, currentId: p.id });
        this.currentId = p.id;
      }
      await this.clearCommittedAssetMarkers(Object.values(p.assets));
      this.notifyProject(options.activate === false ? this.onProjectChange : this.onChange, p);
      return structuredClone(p);
    });
  }

  async update(
    id: string,
    operation: (p: Project) => Project,
    onCommit?: () => void,
    mode: 'document' | 'viewport' | 'derived' = 'document',
  ): Promise<Project> {
    // Capture identity before queuing. An old request behind trash + restore
    // must never apply to the replacement, even if it has the same project ID.
    try {
      this.hasTurnWriter(id);
    } catch (error) {
      // This request never entered the queue. A later failure after the
      // primary rename must still be reconciled from its commit proof.
      throw notCommitted(error);
    }
    const instanceId = this.runtimes.instanceId(id);
    return this.withWriter(id, instanceId, () => this.commitUpdate(id, operation, onCommit, mode));
  }

  private async commitUpdate(
    id: string,
    operation: (p: Project) => Project,
    onCommit: (() => void) | undefined,
    mode: 'document' | 'viewport' | 'derived',
  ): Promise<Project> {
    // A viewport operation reads the stored (already validated) project and
    // must return it unchanged except for viewport/revision/updatedAt.
    const stored = this.projects.get(id);
    if (mode === 'viewport' && !stored) throw new Error('项目不存在');
    const current = mode === 'viewport' ? stored! : this.get(id);
    let next: Project;
    try {
      this.hasTurnWriter(id);
      next = operation(current);
      if (mode === 'viewport') assertViewportOnly(current, next);
      else assertProject(next);
      if (next !== current && next.id !== id) throw new Error('项目 ID 不可更改');
      if (next !== current && mode !== 'viewport') this.assertCompatibleAssets(next, id, current.assets);
    } catch (error) {
      // Rejected before persistence: the stored project is unchanged.
      throw notCommitted(error);
    }
    if (next === current) return structuredClone(current);
    if (mode === 'derived' && !this.historyRevisions.has(id))
      this.historyRevisions.set(id, this.persistedRevisions.get(id)!);
    // Recheck the admitted writer immediately before rename, after the
    // asynchronous temp/backup steps. Lifecycle saves have their own guards.
    const beforePublish = () => {
      this.hasTurnWriter(id);
    };
    if (mode === 'viewport') await this.persistViewport(next, beforePublish);
    else {
      // Reserve IDs until the new document is visible to the other queues.
      const reservation = Symbol();
      const added = Object.values(next.assets).filter(a => current.assets[a.id] !== a);
      for (const asset of added) {
        const group = this.publishingAssets.get(asset.id) ?? new Map<symbol, MediaAsset>();
        group.set(reservation, asset);
        this.publishingAssets.set(asset.id, group);
      }
      try {
        await this.persistProject(next, { backupValue: current, beforePublish }, this.commitCounters.getStore());
      } finally {
        for (const asset of added) {
          const group = this.publishingAssets.get(asset.id)!;
          group.delete(reservation);
          if (!group.size) this.publishingAssets.delete(asset.id);
        }
      }
    }
    if (mode === 'document') this.historyRevisions.set(id, next.revision);
    const counter = this.commitCounters.getStore();
    if (counter) counter.commits++;
    this.projects.set(id, next);
    onCommit?.();
    if (mode !== 'viewport') {
      for (const listener of this.commitListeners) {
        try {
          listener(next);
        } catch {
          console.warn('ProjectStore: query index notification failed');
        }
      }
      await this.clearCommittedAssetMarkers(
        Object.values(next.assets).filter(asset => current.assets[asset.id]?.path !== asset.path),
      );
      this.notifyProject(this.onProjectChange, next);
      if (id === this.currentId) this.notifyProject(this.onChange, next);
    }
    return structuredClone(next);
  }

  async updateDocument(id: string, operation: (p: Project) => Project): Promise<Project> {
    let before: HistoryEntry | undefined;
    return this.update(
      id,
      p => {
        const original = documentFields(p);
        const result = operation(p);
        if (JSON.stringify(original) !== JSON.stringify(documentFields(result))) before = original;
        return result;
      },
      () => {
        if (!before) return;
        const history = this.histories.get(id) ?? { past: [], future: [] };
        history.past.push(before);
        if (history.past.length > 100) history.past.shift();
        history.future = [];
        this.histories.set(id, history);
      },
    );
  }

  /** Internal publication: validate and prepare once against the queued latest
   * state, retaining shared-command validation, persistence and undo receipts. */
  async dispatchPrepared(
    prepare: (project: Project) => Command,
    id: string,
    validate: (project: Project) => void,
  ): Promise<Project> {
    return this.dispatch({ type: 'batch', commands: [] }, id, undefined, true, validate, prepare);
  }

  async dispatch(
    command: Command,
    id = this.currentId,
    expectedRevision?: number,
    requireActiveProject = false,
    validate?: (project: Project) => void,
    prepare?: (project: Project) => Command,
    recordHistory = true,
  ): Promise<Project> {
    // Trace node deletions to their caller; an edit node once vanished into the
    // trash during regression with no visible delete input.
    if (command.type === 'delete_nodes')
      // eslint-disable-next-line no-console -- keeps the deletion trace visible during regressions.
      console.info('ProjectStore: delete_nodes', command.ids, new Error().stack?.split('\n').slice(2, 6).join(' | '));
    let committedHistory: { past: HistoryEntry[]; future: HistoryEntry[] } | undefined;
    // Validators receive a clone; only an unvalidated pan/zoom takes the fast path.
    const viewportOnly = command.type === 'set_viewport' && !validate && !prepare;
    return this.update(
      id,
      p => {
        const active = this.currentId === id || this.hasTurnWriter(id);
        if (requireActiveProject && !active) throw new Error('画布已切换；旧编辑不能应用到其他项目。');
        if (expectedRevision !== undefined && (p.revision !== expectedRevision || !active))
          throw new Error('项目已变更；请重新检查 Agent 提案，不能将旧操作应用到新状态。');
        const history = this.histories.get(id) ?? { past: [], future: [] };
        validate?.(p);
        // Internal result publication can prepare placement against the latest
        // state in this same queue turn. Explicit revision checks above remain
        // strict, and validation must pass before preparing or applying anything.
        const prepared = prepare ? prepare(p) : command;
        if (prepared.type === 'undo' || prepared.type === 'redo') {
          const source = prepared.type === 'undo' ? history.past : history.future;
          const previous = source.at(-1);
          if (!previous) return p;
          const target = this.historyTransition(p, prepared.type);
          committedHistory =
            prepared.type === 'undo'
              ? {
                  past: history.past.slice(0, -1),
                  future: [...history.future, documentFields(p)],
                }
              : {
                  past: [...history.past, documentFields(p)],
                  future: history.future.slice(0, -1),
                };
          return target;
        }
        const next = viewportOnly ? applyViewportCommand(p, prepared) : applyCommand(p, prepared);
        if (next === p) return p;
        if (recordHistory && !['set_viewport', 'set_task', 'add_asset'].includes(prepared.type)) {
          committedHistory = {
            past: [...history.past.slice(-99), documentFields(p)],
            future: [],
          };
        }
        return next;
      },
      () => {
        if (committedHistory) this.histories.set(id, committedHistory);
      },
      viewportOnly ? 'viewport' : recordHistory ? 'document' : 'derived',
    );
  }

  async flush(projectId?: string): Promise<void> {
    this.runtimes.assertOutsideCleanup();
    if (projectId) await (this.writers.get(projectId) ?? this.queue);
    else await Promise.all([this.queue, ...this.writers.values()]);
  }
}
