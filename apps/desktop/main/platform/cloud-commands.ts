import type { ProjectStore } from '../canvas/storage';
import type { CloudSync } from './cloud-sync';
import type { ShareService } from '../canvas/canvas-share';
import type { Project } from '../../../../packages/shared/ipc/types';

type Progress = { phase: string; done: number; total: number; bytes: number };
/** The one running long cloud operation. Every window and the Agent read it here, not from whoever started it. */
export type CloudOperation = {
  kind: 'sync' | 'restore' | 'publish';
  projectId: string;
  startedAt: number;
  progress?: Progress;
};
export class CloudCommands {
  private operation?: CloudOperation;

  private controller?: AbortController;

  constructor(
    private readonly deps: {
      store: ProjectStore;
      sync: CloudSync;
      share: ShareService;
      onOperation?: (operation: CloudOperation | undefined) => void;
      loggedIn?: () => boolean;
    },
  ) {}

  private enter(kind: CloudOperation['kind'], projectId: string) {
    if (this.operation) throw new Error('云端操作正在进行');
    this.operation = { kind, projectId, startedAt: Date.now() };
    this.controller = new AbortController();
    this.deps.onOperation?.(this.operation);
    return this.controller;
  }

  private progress = (progress: Progress) => {
    if (!this.operation) return;
    this.operation = { ...this.operation, progress };
    this.deps.onOperation?.(this.operation);
  };

  private leave() {
    this.operation = undefined;
    this.controller = undefined;
    this.deps.onOperation?.(undefined);
  }

  cloudOperation() {
    return this.operation ?? null;
  }

  private project() {
    return this.deps.store.current as Project;
  }

  private validate(id: string) {
    if (this.deps.store.currentId !== id) throw new Error('画布已切换，云端操作已取消');
  }

  async cloudStatus() {
    const p = this.project();
    const status = await this.deps.sync.status(p);
    let usage;
    try {
      usage = await this.deps.sync.transport.usage();
    } catch {}
    return {
      loggedIn: this.deps.loggedIn?.() ?? true,
      ...status,
      lastSyncedAt: status.lastSyncedAt ? new Date(status.lastSyncedAt).toISOString() : undefined,
      lastAutoSyncAt: status.lastAutoSyncAt ? new Date(status.lastAutoSyncAt).toISOString() : undefined,
      usage,
    };
  }

  async cloudSetAutoSync(enabled: boolean) {
    const p = this.project();
    await this.deps.sync.setAutoSync(p.id, enabled);
    return this.cloudStatus();
  }

  async cloudSync() {
    const p = this.project();
    const id = p.id;
    const c = this.enter('sync', id);
    try {
      this.validate(id);
      const result = await this.deps.sync.sync(p, { signal: c.signal, onProgress: this.progress });
      this.validate(id);
      return result;
    } finally {
      this.leave();
    }
  }

  cloudCancel() {
    this.controller?.abort();
  }

  cloudListProjects() {
    return this.deps.sync.transport.listProjects().then(x => x.projects);
  }

  cloudListSnapshots(id: string) {
    return this.deps.sync.transport.listSnapshots(id).then(x => x.snapshots);
  }

  cloudDeleteSnapshot(id: string) {
    return this.deps.sync.transport.deleteSnapshot(id).then(() => ({ deleted: true as const }));
  }

  async cloudRestore(id: string) {
    const origin = this.deps.store.currentId;
    const c = this.enter('restore', origin);
    try {
      this.validate(origin);
      const result = await this.deps.sync.restore(id, { signal: c.signal, onProgress: this.progress });
      return result;
    } finally {
      this.leave();
    }
  }

  async shareStatus() {
    return this.deps.share.status(this.project().id);
  }

  async sharePublish(
    options: {
      title?: string;
      nodeIds?: string[];
      shareId?: string;
      viewMode?: 'canvas' | 'page';
      description?: string;
      skillId?: string;
    } = {},
  ) {
    const p = this.project();
    const id = p.id;
    const c = this.enter('publish', id);
    try {
      this.validate(id);
      const share = await this.deps.share.publish(p, { ...options, signal: c.signal, onProgress: this.progress });
      this.validate(id);
      return { share, uploadedBlobs: Array.isArray((share as any).blobHashes) ? (share as any).blobHashes.length : 0 };
    } finally {
      this.leave();
    }
  }

  shareSetAnonymous(allow: boolean, shareId?: string) {
    return this.deps.share.setAnonymous(this.project().id, allow, shareId).then(share => ({ share }));
  }

  shareRevoke(shareId?: string) {
    return this.deps.share.revoke(this.project().id, shareId).then(() => ({ revoked: true as const }));
  }

  shareComments(shareId?: string) {
    return this.deps.share
      .comments(this.project().id, shareId)
      .then(comments => ({ comments, untrusted: true as const }));
  }

  shareDeleteComment(id: string, shareId?: string) {
    return this.deps.share.deleteComment(this.project().id, id, shareId).then(() => ({ deleted: true as const }));
  }
}
