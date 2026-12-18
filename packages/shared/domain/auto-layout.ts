import type { ELK, ElkNode } from 'elkjs/lib/elk-api.js';
import { applyCommand, assertProject } from './domain';
import { selectionBounds } from './geometry';
import type { CanvasNode, Command, Project } from '../ipc/types';
import { dismissedSlots } from './generation-slots';
import { resultBatchProjection } from './result-batch';
import { inlineStackFootprint } from './stack-footprint';
import { layoutNameFamilies } from './layout-names';
import { FOLDER_CARD, folderProjection, isFolder } from './folders';
import { animationCardHeight, canvasHtmlContent } from './canvas-html';

import { LAYOUT, layoutSubmissionTimes, packBlocks, packCards, simpleGraphLayout } from './layout-rules';

export type WebpageMeasurement = { content: string; width: number; height: number };

export function measuredWebpageHeight(node: CanvasNode, measurement?: WebpageMeasurement) {
  if (!node.html) return;
  if (node.html.animation) return animationCardHeight(node.width, node.html.animation);
  if (measurement?.width === node.width && measurement.content === canvasHtmlContent(node.html))
    return measurement.height;
  return undefined;
}

/** Project only the visible card sizes. Persist positions and group frames, never these HTML heights. */
export async function layoutFootprints(
  project: Project,
  measure: (node: CanvasNode) => Promise<number>,
  measurements: Record<string, WebpageMeasurement> = {},
  layer?: { parentId?: string },
) {
  const hidden = layer ? undefined : folderProjection(project.nodes).hidden;
  const nodes = [...project.nodes];
  for (const [i, node] of nodes.entries()) {
    if (!node.html || node.stackId || hidden?.has(node.id) || (layer && node.parentId !== layer.parentId)) continue;
    const height = measuredWebpageHeight(node, measurements[node.id]) ?? (await measure(node));
    if (height > node.height) nodes[i] = { ...node, height };
  }
  return { ...project, nodes };
}

/** Hidden Agent work files keep their positions; arrange only what the user sees. */
export function withoutWorkFiles(project: Project): Project {
  const hidden = dismissedSlots(project);
  for (const node of project.nodes) if (node.workFile) hidden.add(node.id);
  if (!hidden.size) return project;
  // Project order is unrelated to ownership; include nested internal material
  // even when a child is stored before its parent.
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of project.nodes)
      if (
        !hidden.has(node.id) &&
        ((node.parentId && hidden.has(node.parentId)) || (node.stackId && hidden.has(node.stackId)))
      ) {
        hidden.add(node.id);
        changed = true;
      }
  }
  return {
    ...project,
    nodes: project.nodes.filter(node => !hidden.has(node.id)),
    edges: project.edges.filter(edge => !hidden.has(edge.source) && !hidden.has(edge.target)),
  };
}

export async function createAutoLayout(
  project: Project,
  elk: Pick<ELK, 'layout'>,
  expandedStackIds: ReadonlySet<string> = new Set(),
  expandedResultBatchId?: string,
  aspectRatio = 1.6,
) {
  assertProject(project);
  const ratio = Number.isFinite(aspectRatio) && aspectRatio > 0 ? Math.max(0.5, Math.min(2.5, aspectRatio)) : 1.6;
  const original = project;
  const expanded = 0;
  const retainedStacks = original.nodes.filter(n => n.kind === 'stack').length;
  const rootOf = (node: CanvasNode): string => {
    const parent = node.stackId ?? node.parentId;
    return parent ? rootOf(original.nodes.find(n => n.id === parent)!) : node.id;
  };
  const lockedRoots = new Set(original.nodes.filter(n => n.locked).map(rootOf));
  const children = new Map<string | undefined, CanvasNode[]>();
  for (const n of project.nodes) {
    const parent = n.stackId ?? n.parentId;
    children.set(parent, [...(children.get(parent) ?? []), n]);
  }
  const members = (node: CanvasNode): CanvasNode[] => [node, ...(children.get(node.id) ?? []).flatMap(members)];
  // Submission time, not completion/update time: slow jobs still belong to
  // the work session in which their prompts were sent.
  const submitted = layoutSubmissionTimes(project.tasks);
  const timeOf = (node: CanvasNode): number => {
    const contents = members(node);
    const times = contents.map(n => submitted.get(n.id) ?? Date.parse(n.createdAt ?? '')).filter(Number.isFinite);
    return times.length ? Math.max(...times) : -Infinity;
  };
  // Layout-only blocks keep one generation's alternatives together. These
  // containers never enter project data or alter reference/group membership.
  const batchOf = new Map<string, string>();
  const byId = new Map(project.nodes.map(node => [node.id, node]));
  for (const task of project.tasks) {
    if (!['image', 'video'].includes(task.kind)) continue;
    const key = task.batchId ?? JSON.stringify([task.nodeId, task.createdAt, task.prompt, task.config]);
    // Receipts identify the actual output nodes. Assets are immutable and may
    // be shared by manual copies, which must remain independent layout units.
    const resultIds = task.resultNodeIds ?? [task.resultNodeId ?? task.nodeId];
    for (const [index, id] of resultIds.entries()) {
      const node = byId.get(id);
      if (!node || node.kind !== task.kind) continue;
      if (task.status === 'succeeded' && (!task.resultAssetIds[index] || node.assetId !== task.resultAssetIds[index]))
        continue;
      batchOf.set(id, key);
    }
  }
  const projectedBatches = resultBatchProjection(project);
  const foldedVirtualRoots = new Map<string, CanvasNode>();
  const virtualIds = new Set<string>();
  for (const [parent, siblings] of [...children]) {
    // A retained stack owns hidden members; never insert layout wrappers there.
    if (project.nodes.find(n => n.id === parent)?.kind === 'stack') continue;
    const batches = new Map<string, CanvasNode[]>();
    for (const n of siblings) {
      const key = batchOf.get(n.id);
      if (!key || !['image', 'video'].includes(n.kind) || lockedRoots.has(rootOf(n))) continue;
      batches.set(key, [...(batches.get(key) ?? []), n]);
    }
    const replacements = new Map<string, CanvasNode>();
    const hidden = new Set<string>();
    for (const batch of batches.values()) {
      if (batch.length < 2) continue;
      let id = `layout-batch-${batch[0].id}`;
      while (project.nodes.some(n => n.id === id) || virtualIds.has(id)) id += '-layout';
      // A single-task result batch paints only its anchor while folded. Keep
      // hidden outputs attached, but do not reserve their historical spread.
      const foldedRoot = batch.find(node => {
        const projection = projectedBatches.roots.get(node.id);
        return (
          projection?.members.length === batch.length &&
          projection.members.every(member => batch.some(item => item.id === member.id))
        );
      });
      if (foldedRoot) foldedVirtualRoots.set(id, foldedRoot);
      const bounds = selectionBounds(foldedRoot ? [foldedRoot] : batch)!;
      const virtual: CanvasNode = {
        ...batch[0],
        ...bounds,
        x: bounds.x - 32,
        y: bounds.y - (foldedRoot ? 48 : 80),
        id,
        kind: 'group',
      };
      virtualIds.add(id);
      children.set(id, batch);
      replacements.set(batch[0].id, virtual);
      for (const n of batch.slice(1)) hidden.add(n.id);
    }
    children.set(
      parent,
      siblings.filter(n => !hidden.has(n.id)).map(n => replacements.get(n.id) ?? n),
    );
  }
  const roots = children.get(undefined) ?? [];
  // Pin a whole top-level cluster if any member is locked. This preserves both
  // absolute lock positions and group membership instead of tearing groups apart.
  const fixed = roots.filter(n => members(n).some(m => m.locked));
  const fixedIds = new Set(fixed.map(n => n.id));
  const movable = roots.filter(n => !fixedIds.has(n.id));
  const geometry = new Map<string, { x: number; y: number; width: number; height: number }>();

  async function arrange(
    nodes: CanvasNode[],
    compact = false,
    splitByTime = true,
  ): Promise<{ width: number; height: number }> {
    if (!nodes.length) return { width: 0, height: 0 };
    const times = new Map(nodes.map(n => [n.id, timeOf(n)]));
    const chronological = nodes.some(n => Number.isFinite(times.get(n.id)!));
    if (chronological) {
      // Unknown legacy dates precede known work; equal times retain project order.
      // Names and reference edges must not pull recent work back into old rows.
      nodes = [...nodes].sort((a, b) => {
        const left = times.get(a.id)!,
          right = times.get(b.id)!;
        return left === right ? 0 : left < right ? -1 : 1;
      });
    }
    const originalSiblings = nodes;
    const peerContainers: CanvasNode[] = [];
    if (!chronological && !compact && splitByTime) {
      const times = new Map(nodes.map(n => [n.id, timeOf(n)]));
      nodes = [...nodes].sort((a, b) => {
        const left = times.get(a.id)!,
          right = times.get(b.id)!;
        return left === right ? 0 : left < right ? -1 : 1;
      });
      const temporalSessions: CanvasNode[][] = [];
      let previous = -Infinity;
      for (const n of nodes) {
        const time = times.get(n.id)!;
        if (!temporalSessions.length || (time !== previous && time - previous > 10 * 60_000)) temporalSessions.push([]);
        temporalSessions[temporalSessions.length - 1].push(n);
        previous = time;
      }
      // Meaningful repeated names take priority over time boundaries. Unmatched
      // and default-titled nodes retain the existing work-session grouping.
      const families = layoutNameFamilies(nodes);
      const buckets = new Map<string, CanvasNode[]>();
      temporalSessions.forEach((session, i) => {
        for (const n of session) {
          const family = families.get(n.id);
          const key = family === undefined ? `time:${i}` : `name:${family}`;
          buckets.set(key, [...(buckets.get(key) ?? []), n]);
        }
      });
      const sessions = [...buckets.values()];
      // Keep dependency chains intact even if they span work sessions. This
      // also avoids inventing reference edges solely to influence the solver.
      const owner = new Map<string, number>();
      sessions.forEach((session, i) => session.forEach(n => members(n).forEach(m => owner.set(m.id, i))));
      const parents = sessions.map((_, i) => i);
      const root = (i: number): number => (parents[i] === i ? i : (parents[i] = root(parents[i])));
      // A widely reused reference is a cross-block link, not a reason to merge
      // every named/time block into one enormous connected component.
      const referenceTargets = new Map<string, Set<string>>();
      const referenceBuckets = new Map<string, Set<number>>();
      for (const edge of project.edges) {
        const target = owner.get(edge.target);
        if (edge.role !== 'reference' || target === undefined) continue;
        if (!referenceTargets.has(edge.source)) referenceTargets.set(edge.source, new Set());
        if (!referenceBuckets.has(edge.source)) referenceBuckets.set(edge.source, new Set());
        referenceTargets.get(edge.source)!.add(edge.target);
        referenceBuckets.get(edge.source)!.add(target);
      }
      for (const edge of project.edges) {
        const a = owner.get(edge.source),
          b = owner.get(edge.target);
        if (
          edge.role === 'reference' &&
          (referenceTargets.get(edge.source)?.size ?? 0) >= 8 &&
          (referenceBuckets.get(edge.source)?.size ?? 0) >= 3
        )
          continue;
        if (a !== undefined && b !== undefined) {
          const left = root(a),
            right = root(b);
          parents[Math.max(left, right)] = Math.min(left, right);
        }
      }
      const clusters = new Map<number, CanvasNode[]>();
      sessions.forEach((session, i) => clusters.set(root(i), [...(clusters.get(root(i)) ?? []), ...session]));
      if (clusters.size > 1) {
        const blocks = [...clusters.values()];
        const sizes = [];
        for (const cluster of blocks) sizes.push(await arrange(cluster, false, false));
        const packed = packBlocks(sizes, LAYOUT.layerGap, ratio);
        blocks.forEach((cluster, i) => {
          for (const n of cluster) {
            geometry.get(n.id)!.x += packed.positions[i].x;
            geometry.get(n.id)!.y += packed.positions[i].y;
          }
        });
        return packed;
      }
    }
    if (!chronological && !compact) {
      const owner = new Map<string, string>();
      for (const n of nodes) for (const m of members(n)) owner.set(m.id, n.id);
      const incoming = new Map<string, Set<string>>();
      const outgoing = new Set<string>();
      for (const edge of project.edges) {
        const source = owner.get(edge.source),
          target = owner.get(edge.target);
        if (!source || !target || source === target) continue;
        outgoing.add(source);
        if (!incoming.has(target)) incoming.set(target, new Set());
        incoming.get(target)!.add(source);
      }
      const families = layoutNameFamilies(nodes);
      const peers = new Map<string, CanvasNode[]>();
      for (const n of nodes) {
        if (!['image', 'video'].includes(n.kind) || outgoing.has(n.id) || !incoming.has(n.id)) continue;
        const key = JSON.stringify([n.kind, families.get(n.id), [...incoming.get(n.id)!].sort()]);
        peers.set(key, [...(peers.get(key) ?? []), n]);
      }
      const replacements = new Map<string, CanvasNode>();
      const hidden = new Set<string>();
      for (const batch of peers.values()) {
        if (batch.length < LAYOUT.peerThreshold) continue;
        let id = `layout-peers-${batch[0].id}`;
        while (byId.has(id) || virtualIds.has(id)) id += '-layout';
        const virtual: CanvasNode = { ...batch[0], id, kind: 'group' };
        virtualIds.add(id);
        children.set(id, batch);
        peerContainers.push(virtual);
        replacements.set(batch[0].id, virtual);
        for (const n of batch.slice(1)) hidden.add(n.id);
      }
      nodes = nodes.filter(n => !hidden.has(n.id)).map(n => replacements.get(n.id) ?? n);
    }
    for (const n of nodes) {
      // A closed folder is one card on the board; its contents keep their own arrangement inside it.
      if (isFolder(n)) {
        geometry.set(n.id, { x: 0, y: 0, ...FOLDER_CARD });
        continue;
      }
      if (n.kind === 'group' && children.has(n.id)) {
        const foldedRoot = foldedVirtualRoots.get(n.id);
        if (foldedRoot) {
          // Preserve each hidden output's offset from its visible anchor, so
          // later revealing a formerly independent node does not erase layout.
          for (const child of children.get(n.id)!)
            geometry.set(child.id, {
              x: child.x - foldedRoot.x,
              y: child.y - foldedRoot.y,
              width: child.width,
              height: child.height,
            });
          geometry.set(n.id, {
            x: 0,
            y: 0,
            width: Math.max(
              240,
              foldedRoot.width +
                64 +
                (foldedRoot.id === expandedResultBatchId
                  ? Math.min(3, children.get(n.id)!.length - 1) * (foldedRoot.width + 28)
                  : 0),
            ),
            height: Math.max(
              160,
              foldedRoot.height +
                96 +
                (foldedRoot.id === expandedResultBatchId
                  ? (Math.ceil((children.get(n.id)!.length - 1) / 3) - 1) * (foldedRoot.height + 28)
                  : 0),
            ),
          });
          continue;
        }
        const bounds = await arrange(children.get(n.id)!, virtualIds.has(n.id));
        geometry.set(n.id, {
          x: 0,
          y: 0,
          width: Math.max(240, bounds.width + LAYOUT.groupWidth),
          height: Math.max(160, bounds.height + LAYOUT.groupHeight),
        });
      } else {
        const footprint = inlineStackFootprint(n, children.get(n.id) ?? [], expandedStackIds.has(n.id));
        geometry.set(n.id, {
          x: 0,
          y: 0,
          width: Math.max(n.width, footprint.width),
          height: Math.max(n.height, footprint.height),
        });
      }
    }
    const owner = new Map<string, string>();
    for (const n of nodes) for (const m of members(n)) owner.set(m.id, n.id);
    const pairs = new Set<string>();
    const edges = (compact || chronological ? [] : project.edges).flatMap(edge => {
      const source = owner.get(edge.source),
        target = owner.get(edge.target);
      const pair = JSON.stringify([source, target]);
      if (!source || !target || source === target || pairs.has(pair)) return [];
      pairs.add(pair);
      return [{ id: edge.id, sources: [source + ':out'], targets: [target + ':in'] }];
    });
    // Independent material boards need no graph solver: pack stable rows using
    // actual card sizes (including titles), without inventing reference edges.
    if (!edges.length) {
      const sizes = nodes.map(n => geometry.get(n.id)!);
      const packed = packCards(sizes, compact, ratio, chronological);
      nodes.forEach((n, i) =>
        Object.assign(geometry.get(n.id)!, {
          x: packed.positions[i].x,
          y: packed.positions[i].y,
        }),
      );
      return packed;
    }
    const graph: ElkNode = {
      id: 'layout-root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': 'RIGHT',
        'elk.spacing.nodeNode': String(LAYOUT.nodeGap),
        'elk.layered.spacing.nodeNodeBetweenLayers': String(LAYOUT.layerGap),
        'elk.spacing.componentComponent': String(LAYOUT.componentGap),
        'elk.padding': '[top=0,left=0,bottom=0,right=0]',
        'elk.randomSeed': '1',
        'elk.separateConnectedComponents': 'true',
      },
      children: nodes.map(n => {
        const g = geometry.get(n.id)!;
        return {
          id: n.id,
          width: g.width,
          height: g.height + 32,
          layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
          ports: [
            {
              id: n.id + ':in',
              x: 0,
              y: 32 + g.height / 2,
              width: 0,
              height: 0,
              layoutOptions: { 'elk.port.side': 'WEST' },
            },
            {
              id: n.id + ':out',
              x: g.width,
              y: 32 + g.height / 2,
              width: 0,
              height: 0,
              layoutOptions: { 'elk.port.side': 'EAST' },
            },
          ],
        };
      }),
      edges,
    };
    const simple = simpleGraphLayout(
      nodes.map(n => ({ id: n.id, ...geometry.get(n.id)! })),
      edges.map(e => ({ source: e.sources[0].slice(0, -4), target: e.targets[0].slice(0, -3) })),
      ratio,
    );
    const result = simple
      ? {
          width: simple.width,
          height: simple.height,
          children: graph.children!.map(n => ({
            ...n,
            x: simple.positions.get(n.id)!.x,
            y: simple.positions.get(n.id)!.y - LAYOUT.title,
          })),
        }
      : await elk.layout(graph);
    let layoutBounds = { width: result.width ?? 0, height: result.height ?? 0 };
    for (const n of result.children ?? []) {
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) throw new Error('布局计算未返回有效位置');
      Object.assign(geometry.get(n.id)!, { x: n.x!, y: n.y! + 32 });
    }
    const graphRatio = layoutBounds.width / Math.max(1, layoutBounds.height);
    if (nodes.length >= 12 && (graphRatio < ratio * 0.45 || graphRatio > ratio * 3)) {
      // Large graphs with mixed reference sets can evade peer grids entirely.
      // Keep the solver's layer order, but wrap it into a material board. Cross-
      // row edges retain their data and may point back to the start of a row.
      const ordered = [...(result.children ?? [])].sort((a, b) => a.x! - b.x! || a.y! - b.y!);
      const packed = packBlocks(
        ordered.map(n => ({ width: n.width!, height: n.height! })),
        LAYOUT.nodeGap,
        ratio,
      );
      ordered.forEach((n, i) =>
        Object.assign(geometry.get(n.id)!, {
          x: packed.positions[i].x,
          y: packed.positions[i].y + 32,
        }),
      );
      layoutBounds = { width: packed.width, height: packed.height };
    }
    // Flatten layout-only peer wrappers back to their original sibling space.
    // Parent traversal, membership and the eventual command still use originals.
    for (const container of peerContainers) {
      const g = geometry.get(container.id)!;
      for (const child of children.get(container.id)!) {
        geometry.get(child.id)!.x += g.x + 32;
        geometry.get(child.id)!.y += g.y + 48;
      }
    }
    if (peerContainers.length) {
      const left = Math.min(...originalSiblings.map(n => geometry.get(n.id)!.x));
      const top = Math.min(...originalSiblings.map(n => geometry.get(n.id)!.y)) - 32;
      for (const n of originalSiblings) {
        geometry.get(n.id)!.x -= left;
        geometry.get(n.id)!.y -= top;
      }
      return { width: layoutBounds.width - left, height: layoutBounds.height - top };
    }
    return layoutBounds;
  }

  await arrange(movable);
  const originalBounds = selectionBounds(movable);
  const fixedBounds = selectionBounds(
    fixed.flatMap(root =>
      members(root)
        .filter(node => !node.stackId)
        .map(node => {
          const footprint = inlineStackFootprint(node, children.get(node.id) ?? [], expandedStackIds.has(node.id));
          return {
            ...node,
            width: Math.max(node.width, footprint.width),
            height: Math.max(node.height, footprint.height),
          };
        }),
    ),
  );
  const offset = {
    x: fixedBounds ? fixedBounds.x + fixedBounds.width + LAYOUT.layerGap : (originalBounds?.x ?? 0),
    y: originalBounds?.y ?? 0,
  };
  const moves: { id: string; x: number; y: number }[] = [];
  const resizes: Command[] = [];

  function place(node: CanvasNode, x: number, y: number) {
    const g = geometry.get(node.id)!;
    const absolute = { id: node.id, x: x + g.x, y: y + g.y };
    if (!virtualIds.has(node.id) && (absolute.x !== node.x || absolute.y !== node.y)) moves.push(absolute);
    if (isFolder(node)) {
      // The card moves; everything inside follows by the same offset and the folder's frame keeps its size.
      if (absolute.x !== node.x || absolute.y !== node.y)
        for (const member of members(node).slice(1))
          if (!virtualIds.has(member.id))
            moves.push({ id: member.id, x: member.x + absolute.x - node.x, y: member.y + absolute.y - node.y });
      return;
    }
    // Expanded inline stacks have a layout-only media footprint. Persisting it
    // would resize the slot and every thumbnail on the next paint.
    if (!virtualIds.has(node.id) && node.kind !== 'stack' && (g.width !== node.width || g.height !== node.height))
      resizes.push({
        type: 'patch_node',
        id: node.id,
        patch: { width: g.width, height: g.height },
      });
    if (node.kind === 'group') {
      for (const child of children.get(node.id) ?? [])
        place(child, absolute.x + LAYOUT.groupX, absolute.y + LAYOUT.groupY);
    } else if (node.kind === 'stack') {
      // Hidden stack members retain their relative geometry and membership.
      for (const child of children.get(node.id) ?? []) {
        if (absolute.x !== node.x || absolute.y !== node.y)
          moves.push({
            id: child.id,
            x: child.x + absolute.x - node.x,
            y: child.y + absolute.y - node.y,
          });
      }
    }
  }

  for (const node of movable) place(node, offset.x, offset.y - 32);
  const command: Command = {
    type: 'batch',
    commands: [...(moves.length ? [{ type: 'move_nodes' as const, moves }] : []), ...resizes],
  };
  if (command.commands.length) applyCommand(original, command);
  return {
    command,
    moved: moves.length,
    skipped: fixed.flatMap(members).length,
    expanded,
    retainedStacks,
  };
}
