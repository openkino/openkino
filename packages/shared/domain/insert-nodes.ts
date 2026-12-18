import { intentSchema } from '../ipc/insert-intent';
import type { CanvasNode, Command, Project } from '../ipc/types';
import { textNodeHeight } from '../media/text-layout';
import { folderFootprint, folderProjection, isFolder } from './folders';
import { selectionBounds } from './geometry';
import { LAYOUT } from './layout-rules';
import { CanvasSpatialIndex, type InsertIntent, type Rect } from './node-placement';
import { dismissedSlots } from './generation-slots';
import { resultBatchProjection } from './result-batch';
import { inlineStackFootprint } from './stack-footprint';

export const titled = (b: Rect): Rect => ({
  x: b.x,
  y: b.y - LAYOUT.title,
  width: b.width,
  height: b.height + LAYOUT.title,
});

// A new node kind must explicitly choose its projected footprint. This
// exhaustiveness check also runs when there is no visible renderer.
function footprint(node: CanvasNode, members: Map<string, CanvasNode[]>): Rect {
  switch (node.kind) {
    case 'stack':
      return { ...node, ...inlineStackFootprint(node, members.get(node.id) ?? [], true) };
    case 'group':
      return folderFootprint(node);
    case 'text':
    case 'html':
    case 'image':
    case 'audio':
    case 'video':
    case 'playlist':
      return node;
    default: {
      const missing: never = node.kind;
      throw new Error('Missing canvas footprint for ' + missing);
    }
  }
}

// Build from the command's actual input, never from the mounted DOM or another
// window's cached revision. A stack may expand without a document write.
export function insertionObstacles(project: Project, parentId?: string) {
  const { hidden } = folderProjection(project.nodes, parentId);
  const batches = resultBatchProjection(project);
  for (const id of dismissedSlots(project)) hidden.add(id);
  const members = new Map<string, CanvasNode[]>();
  for (const node of project.nodes)
    if (node.stackId) {
      let list = members.get(node.stackId);
      if (!list) members.set(node.stackId, (list = []));
      list.push(node);
    }
  const obstacles = new Map<string, Rect>();
  for (const node of project.nodes) {
    if (hidden.has(node.id) || node.stackId || node.workFile || batches.hidden.has(node.id)) continue;
    obstacles.set(node.id, titled(footprint(node, members)));
  }
  return obstacles;
}

export function prepareInsertion(
  project: Project,
  commands: Command[],
  raw: unknown,
  validate: (node: unknown) => void,
) {
  const intent: InsertIntent = intentSchema.parse(raw);
  const fresh: CanvasNode[] = [];
  const ids = new Set<string>();
  let connected = false;
  for (const c of commands) {
    if (c.type === 'add_asset' && !fresh.length) continue;
    if (c.type === 'connect' && ids.has(c.edge.target)) {
      connected = true;
      continue;
    }
    if (c.type !== 'create_node' || c.autoPlace !== undefined || connected) throw new Error('Invalid insertion batch');
    validate(c.node);
    if (ids.has(c.node.id)) throw new Error('Duplicate insertion id');
    ids.add(c.node.id);
    fresh.push(c.node.kind === 'text' ? { ...c.node, height: textNodeHeight(c.node) } : c.node);
  }
  if (!fresh.length) throw new Error('Missing insertion nodes');
  // A cloned group keeps its own internal hierarchy. Only its roots need to
  // agree on the destination. A new stack member cannot join an old stack.
  const roots = fresh.filter(n => !ids.has(n.stackId ?? n.parentId ?? ''));
  const parentId = roots[0]?.parentId;
  if (!roots.length || roots.some(n => n.stackId || n.parentId !== parentId)) throw new Error('Mixed insertion layers');
  if (parentId) {
    const byId = new Map(project.nodes.map(n => [n.id, n]));
    const folder = byId.get(parentId);
    if (!isFolder(folder)) throw new Error('Destination folder changed');
    for (let n = folder; n; n = byId.get(n.parentId ?? '')) if (n.locked) throw new Error('Destination locked');
  }
  // The project validator runs after the batch. Reject disconnected cycles
  // before the projection follows parent links on the proposed nodes.
  const incoming = new Map(fresh.map(node => [node.id, node]));
  const checked = new Set<string>();
  for (const node of fresh) {
    if (checked.has(node.id)) continue;
    const chain = new Set<string>();
    let cursor: CanvasNode | undefined = node;
    while (cursor && !checked.has(cursor.id)) {
      if (chain.has(cursor.id)) throw new Error('Cyclic insertion hierarchy');
      chain.add(cursor.id);
      cursor = incoming.get(cursor.stackId ?? cursor.parentId ?? '');
    }
    for (const id of chain) checked.add(id);
  }
  const boxes = insertionObstacles(project, parentId);
  // A copied folder has off-board children. Only its card should determine
  // the insertion footprint, but children receive the same translation.
  const block = insertionObstacles({ ...project, nodes: fresh, tasks: [] });
  const preferred = selectionBounds([...block.values()]);
  if (!preferred) throw new Error('Insertion has no visible root');
  let x = preferred.x,
    y = preferred.y;
  if (intent.kind === 'beside') {
    const source = boxes.get(intent.sourceId);
    if (!source) throw new Error('Insertion source changed');
    x = source.x + source.width + LAYOUT.nodeGap;
    y = source.y;
  } else if (intent.kind === 'nearby') {
    const all = selectionBounds([...boxes.values()]);
    x = all ? all.x + all.width + LAYOUT.nodeGap : 0;
    y = all?.y ?? -LAYOUT.title;
  } else if (intent.kind === 'center') {
    const { safe } = intent.area;
    x = safe.x + (safe.width - preferred.width) / 2;
    y = safe.y + (safe.height - (preferred.height - LAYOUT.title)) / 2 - LAYOUT.title;
  }
  const index = new CanvasSpatialIndex(boxes.values(), LAYOUT.compactGap);
  const target = index.place({ ...preferred, x, y }, intent.kind === 'nearby' ? undefined : intent.area);
  const dx = target.x - preferred.x,
    dy = target.y - preferred.y;
  return new Map(fresh.map(n => [n.id, { ...n, x: n.x + dx, y: n.y + dy }]));
}
