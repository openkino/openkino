import type { CanvasEdge, CanvasNode, Project } from "../ipc/types";
import { fitViewport } from "./geometry";

export type ShareScope = "project" | "selection";

export interface ShareManifestOptions {
  /** Re-resolved against the current project each time a selection is shared. */
  scope?: ShareScope;
  nodeIds?: string[];
  /** The share canvas uses this logical size when a selection gets its own viewport. */
  viewportSize?: { width: number; height: number };
  viewportPadding?: number;
  /** Node id -> hash of its uploaded {@link ShareHtmlBundle}. */
  htmlBundles?: ReadonlyMap<string, string>;
  /** Node id -> hash of its uploaded webpage snapshot. */
  htmlPosters?: ReadonlyMap<string, string>;
}

export interface ShareMedia {
  hash: string;
  mime: string;
  width?: number;
  height?: number;
  duration?: number;
  thumb?: string;
  tiny?: string;
  poster?: string;
  display?: string;
  displayMime?: string;
}

export interface ShareManifestNode {
  id: string;
  kind: CanvasNode["kind"];
  title?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  parentId?: string;
  text?: string;
  noteColor?: CanvasNode["noteColor"];
  textStyle?: CanvasNode["textStyle"];
  textFormat?: CanvasNode["textFormat"];
  textAppearance?: CanvasNode["textAppearance"];
  collapsed?: true;
  media?: ShareMedia;
  /** A webpage node's page, served by the share host from this bundle. */
  html?: { bundle: string; poster?: string };
}

/** Everything the share host needs to serve one webpage node; `assets` and `three` are blob hashes. */
export interface ShareHtmlBundle {
  kind: "openkino-share-html";
  document: string;
  assets: Record<string, string>;
  three?: string;
}

export interface ShareManifestEdge {
  id: string;
  from: string;
  to: string;
}

export interface ShareManifest {
  kind: "openkino-share";
  schemaVersion: 1;
  title: string;
  createdAt: string;
  viewport: Project["viewport"];
  nodes: ShareManifestNode[];
  edges: ShareManifestEdge[];
}

/** Resolve a saved selection against the current project. Group descendants are
 * intentionally looked up at publish time, so nodes added to a group later are
 * included in its next selection share. */
/** The asset a shared node shows: its own media, or an unexported video edit's cover. */
export function shareMediaAssetId(node: CanvasNode): string | undefined {
  return node.assetId ?? node.edit?.coverAssetId;
}

export function resolveShareSelection(project: Project, nodeIds: readonly string[]): CanvasNode[] {
  const byId = new Map(project.nodes.map(node => [node.id, node]));
  const children = new Map<string, CanvasNode[]>();
  for (const node of project.nodes) {
    if (!node.parentId) continue;
    const list = children.get(node.parentId) ?? [];
    list.push(node);
    children.set(node.parentId, list);
  }
  const included = new Set<string>();
  const visit = (id: string, includeDescendants: boolean) => {
    const node = byId.get(id);
    if (!node || included.has(id)) return;
    included.add(id);
    if (includeDescendants) {
      for (const child of children.get(id) ?? []) visit(child.id, true);
    }
  };
  for (const id of nodeIds) {
    const node = byId.get(id);
    if (node) visit(id, (children.get(id)?.length ?? 0) > 0);
  }
  if (!included.size) throw new Error("分享的节点已全部删除");
  return project.nodes.filter(node => included.has(node.id));
}

/**
 * Build the deliberately small, public representation of a project.
 *
 * This function constructs every field explicitly: project/node objects are
 * never spread into the result, so prompts, local paths, tasks and provider
 * details cannot accidentally become part of a public share.
 */
export function buildShareManifest(
  project: Project,
  media: Map<string, ShareMedia>,
  createdAt = new Date().toISOString(),
  options: ShareManifestOptions = {},
): ShareManifest {
  const selectedNodes =
    options.scope === "selection" ? resolveShareSelection(project, options.nodeIds ?? []) : project.nodes;
  const selectedIds = new Set(selectedNodes.map(node => node.id));
  const nodes = selectedNodes.map<ShareManifestNode>(node => {
    const result: ShareManifestNode = {
      id: node.id,
      kind: node.kind,
      x: node.x,
      y: node.y,
      w: node.width,
      h: node.height,
    };
    if (node.title !== undefined) result.title = node.title;
    if (node.parentId !== undefined && selectedIds.has(node.parentId)) result.parentId = node.parentId;
    if (node.text !== undefined) result.text = node.text;
    if (node.noteColor !== undefined) result.noteColor = node.noteColor;
    if (node.textStyle !== undefined) result.textStyle = node.textStyle;
    if (node.textFormat !== undefined) result.textFormat = node.textFormat;
    if (node.textAppearance !== undefined)
      result.textAppearance = { theme: node.textAppearance.theme, fontSize: node.textAppearance.fontSize };
    if (node.collapsed) result.collapsed = true;
    const bundle = options.htmlBundles?.get(node.id);
    if (bundle !== undefined)
      result.html = {
        bundle,
        ...(options.htmlPosters?.get(node.id) ? { poster: options.htmlPosters.get(node.id) } : {}),
      };
    const mediaAssetId = shareMediaAssetId(node);
    if (mediaAssetId !== undefined) {
      const asset = media.get(mediaAssetId);
      if (asset) result.media = { ...asset };
    }
    return result;
  });

  const edges = project.edges
    .filter(edge => selectedIds.has(edge.source) && selectedIds.has(edge.target))
    .map<ShareManifestEdge>((edge: CanvasEdge) => ({ id: edge.id, from: edge.source, to: edge.target }));

  const viewport =
    options.scope === "selection"
      ? fitViewport(selectedNodes, options.viewportSize ?? { width: 800, height: 600 }, options.viewportPadding ?? 80)
      : { x: project.viewport.x, y: project.viewport.y, zoom: project.viewport.zoom };

  return {
    kind: "openkino-share",
    schemaVersion: 1,
    title: project.name,
    createdAt,
    viewport,
    nodes,
    edges,
  };
}
