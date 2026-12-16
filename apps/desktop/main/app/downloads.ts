import type { MediaAsset } from '../../../../packages/shared/ipc/types';
import type { DownloadResult, HistoryDownloadResult } from '../../../../packages/shared/domain/downloads';
import type { HistoryExportResolution } from '../canvas/history';
import type { ProjectStore } from '../canvas/storage';
import {
  prepareMediaExport,
  prepareMediaExportDestination,
  exportMedia,
  prepareDirectoryExportDestination,
  type MediaExportDirectory,
  type MediaExportLocation,
  type MediaExportResult,
} from '../media/media-export';

export interface DownloadDialogs {
  choosePath(suggestedName: string): Promise<string | undefined>;
  confirmOverwrite(filePath: string): Promise<boolean>;
}
/** The exporter positively reported that no target was published. */
export class DownloadNotCommitted extends Error {
  readonly code?: string;

  constructor(error: unknown) {
    super(error instanceof Error ? error.message : String(error), { cause: error });
    this.name = 'DownloadNotCommitted';
    this.code =
      error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
  }
}

/** One native save owner across canvas, library and History. Renderer state is
 * not trusted to prevent duplicate dialogs or overlapping exports. */
export class DesktopDownloads {
  private busy = false;

  constructor(
    private readonly store: Pick<ProjectStore, 'root' | 'assetDirectory'>,
    private readonly dialogs: DownloadDialogs,
  ) {}

  async saveInDirectory(
    assets: readonly MediaAsset[],
    directory: MediaExportDirectory,
    fileName: string | undefined,
    options: { signal: AbortSignal; validate: () => void },
  ): Promise<MediaExportResult> {
    if (this.busy) throw new Error('另一个下载正在选择位置或写入，请等待完成。');
    this.busy = true;
    let submitted = false;
    try {
      options.signal.throwIfAborted();
      options.validate();
      const plan = await prepareMediaExport(assets, this.store);
      const destination = await prepareDirectoryExportDestination(plan, directory, fileName ?? plan.suggestedName);
      options.signal.throwIfAborted();
      options.validate();
      submitted = true;
      const result = await exportMedia(plan, destination.path, { destination, allowOverwrite: false, ...options });
      if (result.status === 'failed')
        throw new DownloadNotCommitted(result.error?.message ?? '文件交付失败，未报告成功。');
      return result;
    } catch (error) {
      throw submitted ? error : new DownloadNotCommitted(error);
    } finally {
      this.busy = false;
    }
  }

  /** Native-only selection; use a location token when rendering before save. */
  async save(
    assets: readonly MediaAsset[],
    selectedPath?: string | MediaExportLocation,
    options?: { signal?: AbortSignal; validate?: () => void },
  ): Promise<MediaExportResult> {
    if (this.busy) throw new Error('另一个下载正在选择位置或写入，请等待完成。');
    this.busy = true;
    let submitted = false;
    try {
      options?.signal?.throwIfAborted();
      options?.validate?.();
      const plan = await prepareMediaExport(assets, this.store);
      const cancelled = (): MediaExportResult => ({
        status: 'cancelled',
        format: plan.format,
        filesExported: 0,
        exportedAssetIds: [],
        bytesWritten: 0,
        skipped: [...plan.skipped],
        warnings: [],
      });
      const location = typeof selectedPath === 'object' ? selectedPath : undefined;
      const filePath =
        selectedPath === undefined
          ? await this.dialogs.choosePath(plan.suggestedName)
          : typeof selectedPath === 'string'
            ? selectedPath
            : selectedPath.path;
      if (!filePath) return cancelled();
      options?.signal?.throwIfAborted();
      options?.validate?.();
      const ticket = await prepareMediaExportDestination(plan, filePath, location);
      if (ticket.exists && !(await this.dialogs.confirmOverwrite(ticket.path))) return cancelled();
      options?.signal?.throwIfAborted();
      options?.validate?.();
      submitted = true;
      const result = await exportMedia(plan, filePath, {
        destination: ticket,
        allowOverwrite: ticket.exists,
        signal: options?.signal,
        validate: options?.validate,
      });
      if (result.status === 'failed')
        throw new DownloadNotCommitted(result.error?.message ?? '文件导出失败，未报告成功。');
      return result;
    } catch (error) {
      throw submitted ? error : new DownloadNotCommitted(error);
    } finally {
      this.busy = false;
    }
  }
}

export function publicDownload(result: MediaExportResult): DownloadResult {
  return {
    cancelled: result.status === 'cancelled',
    filesExported: result.filesExported,
    ...(result.path ? { path: result.path } : {}),
    skippedCount: result.skipped.filter(item => item.reason !== 'duplicate-source').length,
    warnings: [...result.warnings],
  };
}

/** Multiple History items can intentionally reference one physical source.
 * A deduplicated file acknowledges every selected alias, never a failed item. */
export function historyDownloadResult(
  resolution: HistoryExportResolution,
  result?: MediaExportResult,
): HistoryDownloadResult {
  const exported = new Set(result?.exportedAssetIds ?? []);
  const skipped = [...resolution.skipped];
  if (result?.status === 'exported') {
    for (const { selection, asset } of resolution.resolved) {
      if (exported.has(asset.id)) continue;
      const reason = result.skipped.find(item => item.assetId === asset.id)?.reason;
      skipped.push({
        selection,
        reason: reason === 'missing-file' ? 'missing-file' : 'unsafe-file',
      });
    }
  }
  return {
    ...(result ? publicDownload(result) : { cancelled: false, filesExported: 0, skippedCount: 0, warnings: [] }),
    completedSelections:
      result?.status === 'exported'
        ? resolution.resolved.filter(row => exported.has(row.asset.id)).map(row => row.selection)
        : [],
    skipped,
    skippedCount: skipped.length,
  };
}
