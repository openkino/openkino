import { desktopMessage } from "../i18n/desktop-i18n";
import type { DesktopLocale } from "../ipc/desktop-language";
import type { CanvasNode, Project } from "../ipc/types";
import { effectiveMediaNode } from "../media/media-slot";
import type { HistorySelection, HistorySkipped } from "./history";
import { resultBatchProjection } from "./result-batch";

/** Paths are returned only after a user-selected native save operation. */
export interface DownloadResult {
  cancelled: boolean;
  filesExported: number;
  path?: string;
  skippedCount: number;
  warnings: string[];
}
export interface HistoryDownloadResult extends DownloadResult {
  completedSelections: HistorySelection[];
  skipped: HistorySkipped[];
}

/** Group export expands direct children only, not nested groups or playlists. */
export function canvasDownloadAssets(
  project: Project,
  selectedIds: string[],
): string[] {
  const selected = new Set(selectedIds);
  const groups = new Set(
    project.nodes
      .filter((n) => selected.has(n.id) && n.kind === "group")
      .map((n) => n.id),
  );
  const active = new Set(
    project.tasks
      .filter((t) => t.status === "queued" || t.status === "running")
      .map((t) => t.nodeId),
  );
  const batchByMember = new Map<string, CanvasNode[]>();
  for (const batch of resultBatchProjection(project).roots.values()) {
    if (!batch.root.parentId || !groups.has(batch.root.parentId)) continue;
    for (const member of batch.members) batchByMember.set(member.id, batch.members);
  }
  const covered = new Set<string>();
  const assets: string[] = [];
  const append = (node: CanvasNode) => {
    if (
      (node.kind === "image" || node.kind === "video" || node.kind === "audio") &&
      !active.has(node.id) &&
      node.assetId &&
      project.assets[node.assetId]?.kind === node.kind
    ) assets.push(node.assetId);
  };
  for (const node of project.nodes) {
    const directGroupChild = !node.stackId && !!node.parentId && groups.has(node.parentId);
    if ((!selected.has(node.id) && !directGroupChild) || covered.has(node.id)) continue;
    const batchMembers = directGroupChild ? batchByMember.get(node.id) : undefined;
    if (batchMembers) {
      // A group exports every original result in task output order. The primary
      // choice only changes the asset shown and exported for a single root.
      for (const member of batchMembers) {
        covered.add(member.id);
        append(member);
      }
    } else {
      append(effectiveMediaNode(project, node));
    }
  }
  return [...new Set(assets)];
}

export function downloadNotice(result: DownloadResult, locale: DesktopLocale = "zh-CN"): string {
  if (result.cancelled) return desktopMessage(locale, "catalog.exportCancelled");
  const count = result.filesExported.toLocaleString(locale);
  return [
    result.path
      ? desktopMessage(locale, "catalog.exportedTo", { count, path: result.path })
      : desktopMessage(locale, "catalog.exported", { count }),
    ...(result.skippedCount ? [desktopMessage(locale, "catalog.exportSkipped", { count: result.skippedCount.toLocaleString(locale) })] : []),
    ...(result.warnings.length ? [desktopMessage(locale, "catalog.exportWarnings")] : []),
  ].join(locale === "zh-CN" ? "；" : " ");
}
