import { randomUUID } from 'node:crypto';
import { prepareMediaExportDirectory, type MediaExportDirectory } from '../media/media-export';
import type { MediaAsset } from '../../../../packages/shared/ipc/types';
import type { ExportDirectorySummary } from '../../../../packages/shared/domain/export-directory';
import { DownloadNotCommitted, type DesktopDownloads } from './downloads';
export interface ExportDirectoryScope {
  owner: string;
  projectId: string;
  label: string;
  windowId?: number;
  signal: AbortSignal;
  validate: () => void;
}
interface Lease {
  summary: ExportDirectorySummary;
  scope: ExportDirectoryScope;
  capability: MediaExportDirectory;
  expires: number;
}

/** Session-only grants to a native-picked flat directory. Never persist or restore capabilities. */
export class ExportDirectories {
  private leases = new Map<string, Lease>();

  private picking = false;

  private watched = new WeakMap<AbortSignal, Set<string>>();

  constructor(
    private store: { root: string; assetDirectory: string },
    private downloads: DesktopDownloads,
    private choose: () => Promise<string | undefined>,
    private now = () => Date.now(),
  ) {}

  private check(scope: ExportDirectoryScope) {
    scope.signal.throwIfAborted();
    scope.validate();
    scope.signal.throwIfAborted();
  }

  private prune() {
    for (const [id, lease] of this.leases)
      try {
        if (this.now() >= lease.expires) throw new Error('expired');
        this.check(lease.scope);
      } catch {
        this.leases.delete(id);
      }
  }

  list(projectId: string, owner?: string, windowId?: number): ExportDirectorySummary[] {
    this.prune();
    return [...this.leases.values()]
      .filter(
        l =>
          l.summary.projectId === projectId &&
          (!owner || l.scope.owner === owner) &&
          (windowId === undefined || l.summary.windowId === windowId),
      )
      .map(l => ({ ...l.summary }));
  }

  release(owner: string) {
    for (const [id, lease] of this.leases) if (lease.scope.owner === owner) this.leases.delete(id);
  }

  revoke(id: string, projectId: string, owner?: string) {
    const lease = this.leases.get(id);
    if (!lease || lease.summary.projectId !== projectId || (owner && lease.scope.owner !== owner))
      throw new Error('交付目录授权不存在或不属于当前连接');
    this.leases.delete(id);
    return { status: 'revoked', directoryId: id };
  }

  async pick(scope: ExportDirectoryScope) {
    this.check(scope);
    if (this.picking) throw new Error('正在选择另一个交付目录，请稍后重试');
    this.picking = true;
    try {
      const selected = await this.choose();
      this.check(scope);
      if (!selected) return { status: 'cancelled' };
      const capability = await prepareMediaExportDirectory(selected, this.store);
      this.check(scope);
      const expires = this.now() + 60 * 60 * 1000,
        id = randomUUID();
      this.release(scope.owner);
      const summary: ExportDirectorySummary = {
        id,
        projectId: scope.projectId,
        ownerLabel: scope.label,
        path: capability.path,
        expiresAt: new Date(expires).toISOString(),
        ...(scope.windowId !== undefined ? { windowId: scope.windowId } : {}),
      };
      this.leases.set(id, { summary, scope, capability, expires });
      let owners = this.watched.get(scope.signal);
      if (!owners) {
        owners = new Set();
        this.watched.set(scope.signal, owners);
        scope.signal.addEventListener(
          'abort',
          () => {
            for (const owner of owners!) this.release(owner);
            owners!.clear();
          },
          { once: true },
        );
      }
      owners.add(scope.owner);
      return {
        status: 'selected',
        directory: summary,
        policy: '当前连接/项目内有效，1小时到期；仅新建，不覆盖现有文件，不接受子路径。',
      };
    } finally {
      this.picking = false;
    }
  }

  async save(scope: ExportDirectoryScope, id: string, fileName: string | undefined, assets: MediaAsset[]) {
    const validate = () => {
      this.prune();
      const lease = this.leases.get(id);
      if (!lease || lease.scope.owner !== scope.owner || lease.summary.projectId !== scope.projectId)
        throw new Error('交付目录授权已撤销、到期或不属于当前连接');
      this.check(lease.scope);
      this.check(scope);
    };
    try {
      validate();
    } catch (error) {
      throw new DownloadNotCommitted(error);
    }
    const lease = this.leases.get(id)!;
    return this.downloads.saveInDirectory(assets, lease.capability, fileName, { signal: scope.signal, validate });
  }
}
