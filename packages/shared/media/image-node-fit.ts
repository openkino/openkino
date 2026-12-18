import { effectiveMediaNode } from './media-slot';
import type { CanvasNode, Command, MediaAsset, Project } from '../ipc/types';

export const DEFAULT_IMAGE_NODE_HEIGHT = 280;
/** Target visual area matches a 16:9 card at height 280 (~497.78 × 280),
 * so 9:16 mirrors it at 280 × 497.78 (wide enough for single-row video controls) and 1:1 lands at ~373.33 × 373.33. */
export const DEFAULT_MEDIA_NODE_AREA = DEFAULT_IMAGE_NODE_HEIGHT * DEFAULT_IMAGE_NODE_HEIGHT * (16 / 9);
/** Cap the long edge so extreme banners/strips never blow out the canvas. */
export const MAX_MEDIA_NODE_EDGE = 560;

export function fittedMediaSize(asset: Pick<MediaAsset, 'kind' | 'width' | 'height'>) {
  if (
    !['image', 'video'].includes(asset.kind) ||
    !asset.width ||
    !asset.height ||
    asset.width <= 0 ||
    asset.height <= 0
  )
    return undefined;
  const scale = Math.min(
    Math.sqrt(DEFAULT_MEDIA_NODE_AREA / (asset.width * asset.height)),
    MAX_MEDIA_NODE_EDGE / Math.max(asset.width, asset.height),
  );
  const width = asset.width * scale,
    height = asset.height * scale;
  if (width < 1 || height < 1 || !Number.isFinite(width + height)) return undefined;
  return { width, height };
}

/** Use balanced visual area across upload, generation and export. Keep the center and
 * actual image/video aspect; this changes canvas geometry, never the saved pixels.
 * Keep the historical exports so existing result-commit callers share this rule. */
export function imageNodeFit(
  node: Pick<CanvasNode, 'x' | 'y' | 'width' | 'height'>,
  asset: Pick<MediaAsset, 'kind' | 'width' | 'height'>,
) {
  const size = fittedMediaSize(asset);
  if (!size || Math.max(Math.abs(size.width - node.width), Math.abs(size.height - node.height)) < 0.01) return {};
  return {
    x: node.x + (node.width - size.width) / 2,
    y: node.y + (node.height - size.height) / 2,
    width: size.width,
    height: size.height,
  };
}

/** Existing standalone images and videos use the same rule as committed results. */
export function fitImageNodesCommand(
  project: Project,
  normalized: ReadonlySet<string> = new Set(),
): Command | undefined {
  const commands: Command[] = [];
  // Runs on every received revision: index once instead of scanning per node.
  const byId = new Map<string, CanvasNode>();
  for (const node of project.nodes) if (!byId.has(node.id)) byId.set(node.id, node);
  const reserved = new Map<string, string>();
  for (const t of project.tasks)
    if (t.batchSlot && t.status === 'succeeded' && t.resultAssetIds[0])
      reserved.set(t.resultNodeId ?? t.nodeId, t.resultAssetIds[0]);
  const busy = new Set(
    project.tasks.filter(task => ['running', 'queued'].includes(task.status)).map(task => task.nodeId),
  );
  for (const node of project.nodes) {
    if (!['image', 'video'].includes(node.kind) || node.stackId) continue;
    let ancestor: CanvasNode | undefined = node;
    const seen = new Set<string>();
    let locked = false;
    while (ancestor && !seen.has(ancestor.id)) {
      seen.add(ancestor.id);
      if (ancestor.locked) {
        locked = true;
        break;
      }
      ancestor = ancestor.parentId === undefined ? undefined : byId.get(ancestor.parentId);
    }
    if (locked || busy.has(node.id)) continue;
    const media = effectiveMediaNode(project, node);
    const asset = media.assetId && project.assets[media.assetId];
    if (!asset || reserved.get(node.id) === asset.id) continue;
    if (normalized.has(imageFitKey(project.id, node.id, asset.id))) continue;
    const patch = imageNodeFit(node, asset);
    if (Object.keys(patch).length) commands.push({ type: 'patch_node', id: node.id, patch });
  }
  return commands.length ? { type: 'batch', commands } : undefined;
}

export const imageFitKey = (projectId: string, nodeId: string, assetId: string) => `${projectId}:${nodeId}:${assetId}`;

/** Remember completed normalization, so subsequent manual resizing stays intact,
 * including after reload. New assets on the same node get the default again. */
export function createImageFitTracker(storage?: Pick<Storage, 'getItem' | 'setItem'>) {
  const key = 'canvas-studio:media-fit-balanced:v3';
  let normalized = new Set<string>();
  try {
    const saved: unknown = JSON.parse(storage?.getItem(key) ?? '[]');
    if (Array.isArray(saved)) normalized = new Set(saved.filter((item): item is string => typeof item === 'string'));
  } catch {
    /* In-memory tracking still preserves manual resizing this session. */
  }
  return {
    command: (project: Project) => fitImageNodesCommand(project, normalized),
    accept(project: Project) {
      for (const node of project.nodes) {
        const media = ['image', 'video'].includes(node.kind) ? effectiveMediaNode(project, node) : undefined;
        const asset = media?.assetId ? project.assets[media.assetId] : undefined;
        const size = asset && fittedMediaSize(asset);
        if (asset && size && Math.max(Math.abs(node.width - size.width), Math.abs(node.height - size.height)) < 0.01)
          normalized.add(imageFitKey(project.id, node.id, asset.id));
      }
      try {
        storage?.setItem(key, JSON.stringify([...normalized]));
      } catch {
        /* Optional UI preference storage. */
      }
    },
  };
}
