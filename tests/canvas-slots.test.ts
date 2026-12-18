import { expect, test } from 'vitest';
import { applyCommand, assertProject, createNode, createProject } from '../packages/shared/domain/domain';
import { placeGeneratedOutput } from '../packages/shared/domain/canvas-output-placement';
import { withoutWorkFiles } from '../packages/shared/domain/auto-layout';
import { insertionObstacles } from '../packages/shared/domain/insert-nodes';
import { pendingResultBatch } from '../apps/desktop/renderer/canvas/use-unread-results';
import type { GenerationTask, Project } from '../packages/shared/ipc/types';

function reserve() {
  let p = createProject('Synthetic');
  const first = createNode('image', 0, 40);
  for (let i = 0; i < 3; i++) {
    const node = i === 0 ? first : placeGeneratedOutput(p, p.nodes[i - 1], createNode('image')).node;
    const task: GenerationTask = {
      id: 'task-' + i,
      nodeId: first.id,
      ...(i ? { resultNodeId: node.id } : {}),
      batchId: 'task-0',
      batchSlot: { batchId: 'task-0', ordinal: i + 1, count: 3 },
      prompt: '',
      kind: 'image',
      config: first.config!,
      status: 'running',
      progress: 0,
      createdAt: p.createdAt,
      updatedAt: p.createdAt,
      referenceAssetIds: [],
      resultAssetIds: [],
    };
    p = applyCommand(p, {
      type: 'batch',
      commands: [
        { type: 'create_node', node },
        { type: 'set_task', task },
      ],
    });
  }
  return p;
}

function finish(p: Project, i: number) {
  const id = 'asset-' + i;
  return applyCommand(p, {
    type: 'batch',
    commands: [
      {
        type: 'add_asset',
        asset: {
          id,
          kind: 'image',
          name: id,
          path: id + '.png',
          url: 'asset://' + id,
          source: 'mock',
          createdAt: p.createdAt,
        },
      },
      { type: 'patch_node', id: p.nodes[i].id, patch: { assetId: id } },
      {
        type: 'set_task',
        task: { ...p.tasks[i], status: 'succeeded', progress: 100, resultAssetIds: [id], jobPhase: 'completed' },
      },
    ],
  });
}

const fail = (p: Project) =>
  applyCommand(p, {
    type: 'set_task',
    task: { ...p.tasks[1], status: 'failed', jobPhase: 'failed', error: 'Offline test' },
  });
const dismiss = (p: Project) =>
  applyCommand(p, { type: 'dismiss_failed_slot', nodeId: p.nodes[1].id, taskId: p.tasks[1].id });
test('3, 1, failure 2: one ordered summary, dismiss only the failed slot and reuse its location across reload', () => {
  const start = reserve();
  const two = finish(finish(start, 2), 0);
  expect(pendingResultBatch(two, new Set())).toBeUndefined();
  const p = fail(two);
  const ids = start.nodes.map(n => n.id);
  expect(pendingResultBatch(p, new Set())).toMatchObject({ count: 3, success: 2, failed: [2], ids });
  expect(pendingResultBatch(p, new Set(['notice:task-0']))).toBeUndefined();
  expect(p.nodes.map(n => n.x)).toEqual([...p.nodes.map(n => n.x)].sort((a, b) => a - b));
  expect(insertionObstacles(p).size).toBe(3);
  const reopened = JSON.parse(JSON.stringify(dismiss(p)));
  assertProject(reopened);
  expect(dismiss(reopened).revision).toBe(reopened.revision);
  expect(reopened.tasks).toEqual(p.tasks);
  expect(reopened.assets).toEqual(p.assets);
  expect(withoutWorkFiles(reopened).nodes).toEqual([p.nodes[0], p.nodes[2]]);
  expect(insertionObstacles(reopened).size).toBe(2);
  expect(placeGeneratedOutput(reopened, p.nodes[0], createNode('image')).node).toMatchObject({
    x: p.nodes[1].x,
    y: p.nodes[1].y,
  });
});
test('cannot clear a running, successful, uncertain, locked, modified or reused slot', () => {
  const live = reserve();
  const unknown = applyCommand(live, {
    type: 'set_task',
    task: { ...live.tasks[1], status: 'interrupted', jobPhase: 'submit_unknown' },
  });
  const failed = fail(live);
  const modify = (patch: { locked?: boolean; prompt?: string }) =>
    applyCommand(failed, { type: 'patch_node', id: live.nodes[1].id, patch });
  const reused = applyCommand(failed, {
    type: 'set_task',
    task: { ...live.tasks[1], id: 'replacement', batchId: undefined, batchSlot: undefined },
  });
  for (const p of [live, unknown, finish(live, 1), modify({ locked: true }), modify({ prompt: 'new' }), reused]) {
    expect(() => dismiss(p)).toThrow();
  }
  expect(pendingResultBatch(finish(finish(unknown, 2), 0), new Set())).toMatchObject({ unknown: 1, failed: [] });
  expect(() =>
    applyCommand(live, {
      type: 'set_task',
      task: { ...live.tasks[0], batchSlot: { batchId: 'task-0', ordinal: 2, count: 3 } },
    }),
  ).toThrow();
});

test.each(['123', '132', '213', '231', '312', '321'])(
  'slot identity survives settlement order %s and cold read',
  order => {
    const start = reserve();
    const placements = (p: Project) => p.nodes.map(n => [n.id, n.x, n.y]);
    let p = start;
    for (const [i, next] of [...order].entries()) {
      p = finish(p, Number(next) - 1);
      expect(placements(p)).toEqual(placements(start));
      const notice = pendingResultBatch(p, new Set());
      if (i < 2) expect(notice).toBeUndefined();
      else expect(notice).toMatchObject({ ids: start.nodes.map(n => n.id), success: 3, failed: [] });
      p = JSON.parse(JSON.stringify(p));
      assertProject(p);
    }
    expect(p.nodes.map(n => n.assetId)).toEqual(['asset-0', 'asset-1', 'asset-2']);
    expect(p.tasks.map(t => t.batchSlot?.ordinal)).toEqual([1, 2, 3]);
  },
);

test('clearing before or after adjacent completions keeps all surviving cards and payloads intact', () => {
  const p = fail(reserve());
  const cleared = dismiss(p);
  expect(insertionObstacles(p).size).toBe(3);
  expect(insertionObstacles(cleared).size).toBe(2);
  const first = finish(finish(cleared, 0), 2);
  const last = dismiss(finish(finish(p, 0), 2));
  const state = (q: Project) => q.nodes.map(n => [n.id, n.x, n.y, n.assetId, n.dismissedSlotTaskId]);
  expect(state(first)).toEqual(state(last));
  expect(state(dismiss(first))).toEqual(state(first));
  expect(first.assets).toEqual(last.assets);
  expect(insertionObstacles(first).size).toBe(2);
  const changed = applyCommand(first, { type: 'patch_node', id: first.nodes[1].id, patch: { prompt: 'Edited' } });
  expect(insertionObstacles(changed).size).toBe(3);
});
