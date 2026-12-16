import type { DesktopLocale } from '../ipc/desktop-language';
import { desktopMessage } from '../i18n/desktop-i18n';
import { z } from 'zod';
import type { CanvasNode, Project } from '../ipc/types';

/**
 * An edit node is a video node that owns a multi-track editor project. Its
 * media versions are the exports; the timeline itself lives in the editor's
 * database under `projectId`.
 */
export const editNodeSchema = z
  .object({
    /** Editor project id (UUID). */
    projectId: z.string().uuid(),
    /** The node this editor project was made for; a copy gets its own package when it is created. */
    owner: z.string().min(1).max(200),
    /** Persisted first timeline frame used by the canvas card. */
    coverAssetId: z.string().min(1).max(200).optional(),
    /** Last cover capture failure, shown on the canvas card. */
    coverError: z.string().max(1000).optional(),
    /** Cached for the card; the editor database stays authoritative. */
    summary: z
      .object({
        durationSeconds: z.number().min(0).max(1e6),
        clips: z.number().int().min(0).max(1e6),
      })
      .strict()
      .optional(),
    /** Content fingerprint of the timeline as of the last summary; an export recorded under another one is stale. */
    timelineFingerprint: z
      .string()
      .regex(/^[0-9a-f]{16}$/)
      .optional(),
    /** Canvas nodes whose media is on the timeline, as of the last summary. */
    sources: z.array(z.string().min(1).max(200)).max(2000).optional(),
  })
  .strict();
export type EditNodeState = z.infer<typeof editNodeSchema>;

/** The one form of an export's source version for a timeline fingerprint (v2: clip-order independent). */
export const timelineExportRevision = (fingerprint: string) => `timeline:v2:${fingerprint}`;

/** The card's export is not known to match the timeline last summarized: only a receipt carrying that
 * timeline's fingerprint proves it current, so earlier receipt forms count as outdated until re-exported. */
export function editExportStale(project: Pick<Project, 'nodes'>, node: CanvasNode): boolean {
  const current = node.edit?.timelineFingerprint;
  if (!current || !node.assetId) return false;
  const receipt = project.nodes
    .flatMap(item => (item.editOutput?.sourceEditNodeId === node.id ? item.editOutput.exports : []))
    .find(item => item.assetId === node.assetId);
  return receipt?.revision !== timelineExportRevision(current);
}

export const isEditNode = (node: Pick<CanvasNode, 'edit'> | undefined): node is CanvasNode & { edit: EditNodeState } =>
  Boolean(node?.edit);

/** Canvas reading order: groups first in their own order, then top to bottom, left to right. */
export function readingOrder(project: Pick<Project, 'nodes'>, ids: readonly string[]): CanvasNode[] {
  const byId = new Map(project.nodes.map(node => [node.id, node]));
  const expanded: CanvasNode[] = [];
  const seen = new Set<string>();
  const add = (node: CanvasNode) => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    if (node.kind === 'group' || node.kind === 'stack') {
      const members = project.nodes.filter(
        child =>
          child.parentId === node.id ||
          (node.kind === 'stack' && child.stackId === node.id && child.id === node.stackPrimaryId),
      );
      for (const child of sortSpatially(members)) add(child);
      return;
    }
    expanded.push(node);
  };
  const roots = ids.map(id => byId.get(id)).filter((node): node is CanvasNode => Boolean(node));
  for (const node of sortSpatially(roots)) add(node);
  return expanded;
}

function sortSpatially(nodes: CanvasNode[]): CanvasNode[] {
  // Rows: nodes whose tops sit within half a node height read as one row.
  return [...nodes].sort((a, b) => {
    const row = Math.min(a.height, b.height) / 2;
    return Math.abs(a.y - b.y) > row ? a.y - b.y : a.x - b.x;
  });
}

export function editNodeTitle(project: Pick<Project, 'nodes'>, ids: readonly string[], locale: DesktopLocale): string {
  const roots = ids.map(id => project.nodes.find(node => node.id === id)).filter(Boolean) as CanvasNode[];
  const group = roots.length === 1 && roots[0].kind === 'group' ? roots[0] : undefined;
  const base = group?.title ?? readingOrder(project, ids)[0]?.title ?? desktopMessage(locale, 'edit.title');
  return desktopMessage(locale, 'edit.sourceTitle', { title: base.slice(0, 80) });
}

/** Identifies one composition edit (key order does not matter); same result in every process. */
export function compositionRevision(value: unknown): string {
  const stable = (input: unknown): unknown =>
    Array.isArray(input)
      ? input.map(stable)
      : input && typeof input === 'object'
        ? Object.fromEntries(
            Object.keys(input)
              .sort()
              .map(key => [key, stable((input as Record<string, unknown>)[key])]),
          )
        : input;
  const text = JSON.stringify(stable(value));
  // Two FNV-1a passes with different seeds: a change detector, not a security hash.
  let a = 0x811c9dc5,
    b = 0x9747b28c;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x5bd1e995);
  }
  return `${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}${text.length.toString(16)}`;
}

/** Edit nodes (not themselves in ids) whose timeline uses any of these nodes. */
export function editNodesUsing(project: Pick<Project, 'nodes'>, ids: readonly string[]): CanvasNode[] {
  return project.nodes.filter(
    node => node.edit && !ids.includes(node.id) && node.edit.sources?.some(source => ids.includes(source)),
  );
}
