import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { createNode } from '../../packages/shared/domain/domain';
import { ProjectStore } from '../../apps/desktop/main/canvas/storage';
import { CanvasAgentTools } from '../../apps/desktop/main/agent/canvas-agent-tools';
import { createDesktopControl } from '../../apps/desktop/main/agent/desktop-control';
import { defaultCanvasGrant } from '../../packages/shared/domain/canvas-agent';
import { hostedGenerationConfig } from '../../packages/shared/ipc/platform-generation';
import { callDesktopTool } from '../../scripts/control/safe-target.mjs';
import design from './pr1.json';

const payload = result => result.structuredContent ?? JSON.parse(result.content[0].text);
const success = result => {
  expect(result.isError, JSON.stringify(payload(result))).toBeFalsy();
  return payload(result);
};

async function setup(root) {
  const store = new ProjectStore(root);
  await store.initialize('A');
  const x = store.current,
    y = await store.create('B');
  const probe = { ...createNode('text'), title: 'probe', text: 'A0' };
  await store.dispatch({ type: 'create_node', node: probe }, x.id);
  await store.dispatch({ type: 'create_node', node: { ...createNode('text'), title: 'probe', text: 'B0' } }, y.id);
  const windows = [{ currentId: x.id }, { currentId: x.id }];
  const generate = vi.fn(() => {
    throw Error('unexpected generation');
  });
  const tools = new CanvasAgentTools({
    store,
    receiptRoot: path.join(root, 'receipts'),
    imageDefaults: () => hostedGenerationConfig('image'),
    generate,
  });
  const writes = [],
    accesses = [],
    opens = [],
    bindings = [];
  const unsubscribe = store.subscribeCommitted(p => writes.push(p.id));
  const select = (project, window = 1) => store.withSelection(windows[window - 1], () => store.select(project.id));
  const controllers = [];
  let visible = 1;
  const host = ({ headless = false, implicit } = {}) => {
    const control = createDesktopControl({
      headless,
      implicit,
      windows: () =>
        headless
          ? []
          : windows
              .slice(0, visible)
              .map(({ currentId }, i) => ({ windowId: i + 1, projectId: currentId, name: store.get(currentId).name })),
      projectSnapshot: id => ({ id: store.snapshot(id).id }),
      backgroundProgress: (info, args, signal) =>
        tools.backgroundProgress('test-observer', info.projectId, args, signal),
      authorizeNavigation: async () => {},
      openProject: async id => {
        opens.push(id);
        await select(store.get(id));
        return 1;
      },
      connect: async ({ windowId, projectId, access }) => {
        const selection = headless ? { currentId: projectId } : windows[windowId - 1];
        const run = action => store.withSelection(selection, action);
        const token = run(() => store.navigationToken);
        const controller = new AbortController();
        const valid = () =>
          !controller.signal.aborted && selection.currentId === projectId && run(() => store.navigationToken) === token;
        if (!valid()) throw Error('wrong target');
        bindings.push({ windowId, projectId, access });
        const bound = run(() =>
          tools.bind(
            {
              id: randomUUID(),
              title: 'Test',
              cwd: root,
              permissionMode: access === 'edit' ? 'acceptEdits' : 'plan',
              canvasContext: { projectId, access, selectedNodeIds: [], grant: defaultCanvasGrant(projectId, access) },
            },
            { approve: async () => ({ allow: false }) },
            controller.signal,
          ),
        );
        return {
          bound,
          valid,
          run: action =>
            run(() => {
              accesses.push(store.currentId);
              return action();
            }),
          dispose: () => {
            controller.abort();
            bound.dispose();
          },
        };
      },
    });
    controllers.push(control);
    return control;
  };
  return {
    x,
    y,
    probe,
    host,
    store,
    select,
    writes,
    opens,
    bindings,
    accesses,
    generate,
    showSecond: () => {
      visible = 2;
    },
    close() {
      for (const controller of controllers) controller.dispose();
      unsubscribe();
    },
  };
}

it.each(design.cases.filter(c => c.group === 'T08'))(
  '$id $title',
  async spec => {
    const root = await mkdtemp(path.join(tmpdir(), 'isolation-'));
    const f = await setup(root);
    const { x, y, host, select, writes, opens, bindings, accesses, generate } = f;
    let server = host();
    const clientId = randomUUID();
    const reads = [];
    const read = async (control, bindingId) => {
      const result = await control.call('canvas_get_context', { bindingId, overview: true });
      if (!result.isError) {
        const data = success(
          await control.call('canvas_read_nodes', { bindingId, nodeIds: [f.probe.id], fields: ['text'] }),
        );
        expect(data.nodes).toMatchObject([{ id: f.probe.id, text: 'A0' }]);
        reads.push(data.nodes[0].text);
      }
      return result;
    };
    const { variant } = spec.params;
    let facts, eviction;
    try {
      if (variant === 'oldServer' || variant === 'oldClient') {
        expect(spec.phases).toEqual(['prepareClient', 'changeBindingState', 'reuseOrRetarget']);
        await select(y);
        const sent = [];
        // V1 protocol adapter retains its open-on-missing-window behavior.
        // Binding validation, window state, storage and reads all use the host.
        const legacy = {
          callTool: async ({ name, arguments: args }) => {
            if (name === 'list_projects') {
              const { windows } = success(await server.call(name, {}));
              return { content: [{ type: 'text', text: JSON.stringify({ windows }) }] };
            }
            sent.push(args);
            if (!args.windowId) {
              opens.push(args.projectId);
              await select(x);
            }
            return server.call(name, args);
          },
        };
        const target = args =>
          variant === 'oldServer'
            ? callDesktopTool(legacy, { name: 'target_project', arguments: { ...args, navigation: 'none' } })
            : server.call('target_project', args);
        const missing = await target({ projectId: x.id });
        expect(missing.isError).toBe(true);
        expect(payload(missing).code).toBe('PROJECT_NOT_OPEN');
        expect(sent).toEqual([]);
        await select(x);
        const result = success(await target({ projectId: x.id, windowId: 1 }));
        if (variant === 'oldServer') expect(sent).toEqual([{ projectId: x.id, windowId: 1 }]);
        facts = {
          implicitOpens: opens.length,
          matchedRead: success(await read(server, result.bindingId)).projectId === x.id,
        };
      } else if (variant === 'headless') {
        expect(spec.phases).toEqual(['runIsolatedHeadless', 'checkDesktopRejectsWindowZero']);
        const isolated = host({ headless: true });
        const { bindingId } = success(await isolated.call('target_project', { projectId: x.id, clientId }));
        const context = success(await read(isolated, bindingId));
        const forged = await server.call('target_project', { windowId: 0, projectId: x.id, access: 'edit' });
        expect(payload(forged).code).toBe('INVALID_INPUT');
        expect(bindings).toEqual([{ windowId: 0, projectId: x.id, access: 'read' }]);
        facts = { headlessRead: context.projectId === x.id, windowZeroBypass: !forged.isError };
      } else {
        expect(spec.phases).toEqual(['prepareClient', 'changeBindingState', 'reuseOrRetarget']);
        const { bindingId } = success(
          await server.call('target_project', {
            windowId: 1,
            projectId: x.id,
            ...(variant === 'legacy' ? {} : { clientId }),
          }),
        );
        success(await read(server, bindingId));
        await select(y);
        server.prune();
        if (variant !== 'legacy') {
          expect(server.snapshot().bindings).toMatchObject([{ bindingId, projectId: x.id, projectName: x.name }]);
          const denied = await server.call('canvas_create_node', {
            bindingId,
            kind: 'text',
            title: 'probe',
            text: 'unsafe',
            operationId: randomUUID(),
          });
          expect(payload(denied).code).toBe('PROJECT_NOT_OPEN');
        }
        const retained = [];
        switch (variant) {
          case 'release':
            success(await server.call('desktop_release', { bindingId }));
            break;
          case 'revoked':
            server.revoke(bindingId);
            break;
          case 'restart':
            server.dispose();
            server = host();
            break;
          case 'evict':
            for (let i = 0; i < 4; i++) {
              await select(x);
              for (let j = 0; j < 50; j++) {
                const next = success(await server.call('target_project', { projectId: x.id, clientId: randomUUID() }));
                retained.push(next.bindingId);
              }
              await select(y);
              server.prune();
            }
            expect(new Set([bindingId, ...retained]).size).toBe(201);
            expect(server.snapshot().bindings.map(b => b.bindingId)).toEqual(retained);
            eviction = {
              distinct: new Set([bindingId, ...retained]).size,
              retained: server.snapshot().bindings.length,
              boundaryReads: [],
            };
            break;
          case 'twoViews':
            f.showSecond();
            break;
          case 'stable':
          case 'legacy':
            break;
          default:
            throw Error('Missing adapter: ' + variant);
        }
        if (variant === 'twoViews') {
          success(await read(server, bindingId));
          const resumed = server.snapshot().bindings.find(info => info.bindingId === bindingId);
          const implicit = host({
            implicit: { projectId: x.id, clientId: randomUUID(), navigationToken: () => Symbol.for('turn') },
          });
          success(
            await implicit.call('canvas_update_node', {
              operationId: randomUUID(),
              nodeId: f.probe.id,
              patch: { text: 'A1' },
            }),
          );
          facts = {
            externalWindow: resumed.windowId,
            Xwrites: writes.filter(id => id === x.id).length,
            Ywrites: writes.filter(id => id === y.id).length,
          };
        } else {
          await select(x);
          const before = bindings.length;
          const concurrent = await Promise.all([read(server, bindingId), read(server, bindingId)]);
          for (const reply of concurrent) {
            if (variant === 'stable') expect(success(reply).projectId).toBe(x.id);
            else expect(payload(reply).code).toBe('BINDING_REVOKED');
          }
          facts = {
            restores: bindings.length - before,
            oldIdActive: server.snapshot().bindings.some(info => info.bindingId === bindingId),
            implicitOpens: opens.length,
          };
          if (variant === 'evict') {
            for (const index of [0, retained.length - 1]) {
              const target = success(await read(server, retained[index])).projectId;
              expect(target).toBe(x.id);
              eviction.boundaryReads.push({ index, target });
            }
            expect(bindings.length - before).toBe(2);
            eviction.oldest = payload(await read(server, bindingId)).code;
            expect(eviction.oldest).toBe('BINDING_REVOKED');
          }
        }
      }
      const cold = new ProjectStore(root);
      await cold.initialize();
      const probes = [x, y].map(p => cold.get(p.id).nodes.map(n => [n.title, n.text]));
      expect(probes).toEqual([[['probe', variant === 'twoViews' ? 'A1' : 'A0']], [['probe', 'B0']]]);
      expect(facts).toStrictEqual(spec.expect);
      if (process.env.OPENKINO_TEST_EVIDENCE === '1')
        console.log(
          JSON.stringify({
            id: spec.id,
            facts,
            observed: { connections: bindings.length, opens: opens.length, accesses, reads, writes, probes, eviction },
          }),
        );
      expect({
        crossProjectAccess: accesses.filter(id => id !== x.id).length,
        unauthorizedWrites: variant === 'twoViews' ? writes.filter(id => id !== x.id).length : writes.length,
        unrequestedNavigation: opens.length,
        duplicateCharges: generate.mock.calls.length,
      }).toEqual(design.globalExpect);
    } finally {
      f.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  design.fixture.deadlineMs.integration,
);

it('observes only named tasks and cancels a dormant observer on revocation', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'task-observer-'));
  const f = await setup(root);
  try {
    const { store, x, y } = f;
    const node = createNode('text');
    await store.dispatch({ type: 'create_node', node }, x.id);
    const now = new Date().toISOString();
    const task = {
      id: 'probe-task',
      nodeId: node.id,
      kind: 'text',
      config: node.config,
      prompt: 'private',
      createdAt: now,
      updatedAt: now,
      status: 'running',
      progress: 20,
      referenceAssetIds: [],
      resultAssetIds: [],
    };
    await store.dispatch({ type: 'set_task', task }, x.id);
    const control = f.host();
    const { bindingId } = success(await control.call('target_project', { projectId: x.id, clientId: randomUUID() }));
    await f.select(y);
    const query = args => control.call('track_progress', { bindingId, ...args });
    expect(success(await query({ taskId: task.id }))).toEqual({
      projectId: x.id,
      id: task.id,
      status: 'running',
      progress: 20,
    });
    for (const args of [
      { action: 'list' },
      { types: ['task.failed'] },
      ...['cancel', 'recover'].map(action => ({
        action,
        taskId: task.id,
        operationId: 'test',
        expectedTaskVersion: 'a'.repeat(64),
      })),
    ])
      expect((await query(args)).isError).toBe(true);
    const events = query({ taskIds: [task.id], types: ['task.succeeded'], waitMs: 3000 });
    await store.dispatch(
      { type: 'set_task', task: { ...task, status: 'succeeded', progress: 100, resultText: 'private' } },
      x.id,
    );
    expect(success(await events).events).toEqual([
      { taskId: task.id, type: 'task.succeeded', seq: 1, status: 'succeeded' },
    ]);
    const waiting = query({ taskIds: [task.id], afterSeq: 1, waitMs: 3000 });
    control.revoke(bindingId);
    expect(payload(await waiting).code).toBe('BINDING_REVOKED');
    expect(payload(await query({ taskId: task.id })).code).toBe('BINDING_REVOKED');
    expect(f.bindings).toHaveLength(1);
    expect(f.opens).toHaveLength(0);
    expect(f.generate).not.toHaveBeenCalled();
  } finally {
    f.close();
    await rm(root, { recursive: true, force: true });
  }
});
