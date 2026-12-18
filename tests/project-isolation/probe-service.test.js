import { AsyncLocalStorage } from 'node:async_hooks';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { it, vi, expect } from 'vitest';
import { defaultCanvasGrant } from '../../packages/shared/domain/canvas-agent';
import { createNode } from '../../packages/shared/domain/domain';
import { hostedGenerationConfig } from '../../packages/shared/ipc/platform-generation';
import { ProjectStore } from '../../apps/desktop/main/canvas/storage';
import { CanvasAgentTools } from '../../apps/desktop/main/agent/canvas-agent-tools';
import { createDesktopControl } from '../../apps/desktop/main/agent/desktop-control';
import { ChatStore } from '../../apps/desktop/main/agent/chat-store';
import { ProjectTurn, routeTurnTools } from '../../apps/desktop/main/agent/project-turn';
import { exercise, probes } from './probe-trace.mjs';
import { electronPid } from './fixture-process';

it('accepts only the launched Electron process or the Windows shell’s direct child', () => {
  const launcher = { pid: 9188, spawnfile: 'C:\\Windows\\System32\\cmd.exe', exitCode: null, signalCode: null };
  const runtime = { pid: 3648, ppid: launcher.pid };
  expect(electronPid(launcher, runtime, 'win32')).toBe(runtime.pid);
  expect(electronPid(launcher, { pid: launcher.pid, ppid: 1 }, 'darwin')).toBe(launcher.pid);
  expect(() => electronPid(launcher, runtime, 'darwin')).toThrow();
  expect(() => electronPid(launcher, { ...runtime, ppid: 1 }, 'win32')).toThrow();
  expect(() => electronPid({ ...launcher, spawnfile: 'other.exe' }, runtime, 'win32')).toThrow();
  expect(() => electronPid({ ...launcher, exitCode: 0 }, runtime, 'win32')).toThrow();
});

async function run(spec, round, fault) {
  const root = await mkdtemp(path.join(tmpdir(), 't01-'));
  const store = new ProjectStore(root),
    chats = new ChatStore(root);
  const { x, y } = spec.params;
  const all = [],
    active = new Map(),
    trace = new AsyncLocalStorage();
  const log = (type, data) => all.push({ type, ...trace.getStore(), ...data });
  const cleanup = [];
  try {
    const ids = { [x]: (await store.initialize(x)).id, [y]: (await store.create(y)).id };
    const selection = { currentId: ids[x] };
    cleanup.push(store.runtimes.attachWindow(selection));
    const select = label => store.withSelection(selection, () => store.select(ids[label]));
    await select(x);
    for (const label of [x, y])
      await store.dispatch(
        { type: 'create_node', node: { ...createNode('text'), id: 'probe', title: 'probe', text: label + '0' } },
        ids[label],
      );
    const disk = async () =>
      Object.fromEntries(
        await Promise.all(
          Object.entries(ids).map(async ([k, id]) => {
            const project = JSON.parse(await readFile(path.join(root, 'projects', id + '.json'), 'utf8'));
            assert.deepEqual(
              project.nodes.map(n => n.id),
              ['probe'],
            );
            return [k, { id: project.id, revision: project.revision, probe: project.nodes[0].text }];
          }),
        ),
      );
    const before = await disk();
    for (const k of [x, y]) assert.equal(before[k].probe, k + '0');
    const initial = selection.currentId;
    let current = initial;
    Object.defineProperty(selection, 'currentId', {
      get: () => current,
      set(projectId) {
        if (current !== projectId) log('selection', { projectId });
        current = projectId;
      },
    });
    cleanup.push(
      store.subscribeCommitted(p =>
        log('commit', { projectId: p.id, revision: p.revision, probes: p.nodes.map(n => [n.id, n.text]) }),
      ),
    );
    const tools = new CanvasAgentTools({
      store,
      receiptRoot: path.join(root, 'receipts'),
      imageDefaults: () => hostedGenerationConfig('image'),
      generate: () => {
        log('createRequest');
        throw Error('unexpected generation');
      },
    });
    for (const method of ['snapshot', 'get']) {
      const fn = store[method].bind(store);
      vi.spyOn(store, method).mockImplementation((projectId, ...args) => {
        if (trace.getStore()) log('access', { method, projectId });
        return fn(projectId, ...args);
      });
    }
    if (fault === 'false-save') {
      const persist = store.persistProject.bind(store);
      vi.spyOn(store, 'persistProject').mockImplementation((p, ...rest) => {
        if (p.id === ids[x] && trace.getStore()?.tool === 'canvas_update_node') {
          log('suppressedPersist', { projectId: p.id });
          return Promise.resolve();
        }
        return persist(p, ...rest);
      });
    }
    const start = async label => {
      const projectId = ids[label];
      const chatId = (await chats.createChat(projectId, 'cloud', 'acp-auto')).sessionId;
      const turnId = randomUUID(),
        identity = { projectId, chatId, turnId };
      const grant = new ProjectTurn(store.runtimes, identity, () =>
        store.withSelection(selection, () => (selection.currentId === projectId ? store.navigationToken : undefined)),
      );
      cleanup.push(() => grant.revoke());
      await grant.ready();
      log('issued', identity);
      grant.signal.addEventListener('abort', () => log('revoked', identity), { once: true });
      const control = createDesktopControl({
        headless: true,
        windows: () => [],
        implicit: {
          projectId,
          clientId: turnId,
          navigationToken: () => undefined,
          access: () => grant.access(),
          projectGuard: () => grant.assert(),
        },
        connect: async ({ projectId: id, access }) => {
          log('grant', { projectId: id, access });
          const run = fn => grant.run(store, true, fn);
          const bound = run(() =>
            tools.bind(
              {
                id: turnId,
                title: 'probe',
                cwd: root,
                permissionMode: 'acceptEdits',
                canvasContext: { projectId: id, selectedNodeIds: [], access, grant: defaultCanvasGrant(id, access) },
              },
              { approve: async () => ({ allow: false }) },
              grant.signal,
              undefined,
              write => grant.assert(write),
            ),
          );
          return { bound, run, valid: () => !grant.signal.aborted, dispose: () => bound.dispose() };
        },
      });
      const service = routeTurnTools(grant, control, {
        dispose() {},
        call() {
          throw Error('unexpected window operation');
        },
      });
      cleanup.push(() => service.dispose());
      active.set(projectId, { grant, service });
      log('paused', identity);
      const completed = [];
      return {
        chatId,
        turnId,
        call: (tool, args) =>
          trace.run({ internal: true, tool, operationId: args.operationId, target: projectId, turnId }, async () => {
            const receiver = fault === 'follow-current' ? active.get(selection.currentId).service : service;
            const result = await receiver.call(tool, args, grant.signal);
            const payload = result.structuredContent ?? JSON.parse(result.content[0].text);
            assert.ok(!result.isError, 'tool denied ' + payload.code);
            if (tool === 'canvas_read_nodes') {
              const hit = all.findLast(e => e.type === 'access' && e.turnId === turnId && e.tool === tool);
              log('probeRead', { projectId: hit?.projectId, value: payload.nodes[0].text });
            } else if (fault === 'duplicate' && label === x) {
              await grant.run(store, true, () =>
                store.dispatch({ type: 'patch_node', id: 'probe', patch: { x: 19, text: args.patch.text } }, projectId),
              );
            }
            completed.push(tool);
            return payload;
          }),
        end: async () => {
          grant.assert();
          grant.revoke();
          return {
            turnId: grant.identity.turnId,
            status: grant.signal.aborted && completed.length === 3 ? 'done' : 'incomplete',
            completed,
          };
        },
        close: async () => service.dispose(),
      };
    };
    const result = await exercise(
      spec,
      {
        ids,
        initial,
        start,
        layer: 'integration',
        pid: process.pid,
        async select(label) {
          await select(label);
          if (fault === 'revoke') active.get(ids[x]).grant.revoke();
          if (fault === 'switch-back') {
            await select(x);
            await select(label);
          }
        },
        disk,
        front: () => selection.currentId,
        flush: () => store.flush(),
        events: () => all,
        leases: () => Object.values(ids).map(id => store.runtimes.inspect(id).holders),
      },
      round,
    );
    if (process.env.OPENKINO_TEST_EVIDENCE === '1') console.log(JSON.stringify({ ...result, before }));
    return result;
  } catch (error) {
    if (fault && process.env.OPENKINO_TEST_EVIDENCE === '1')
      console.log(JSON.stringify({ fault, all, detected: error.message, code: error.code }));
    throw error;
  } finally {
    for (const dispose of cleanup.reverse()) dispose();
    await store.flush();
    await store.runtimes.close();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
}

for (const spec of probes.filter(c => c.trace)) {
  for (let round = 1; round <= spec.desktopRepeats; round++)
    it(spec.id + ' service ' + round, async () => expect((await run(spec, round)).trace).toEqual(spec.trace), 5000);
}
// Fail only on the intended observable difference. A script error or timeout
// is never evidence that the counterexample was caught.
for (const [fault, pattern] of Object.entries({
  'follow-current': /unsafe probe side effects/,
  revoke: /tool denied BINDING_REVOKED/,
  'switch-back': /unsafe probe side effects/,
  duplicate: /duplicate or missing probe commit/,
  'false-save': /saved probe differs on disk/,
})) {
  it(
    'rejects ' + fault,
    async () => {
      await expect(
        run(
          probes.find(c => c.id === 'T01-a'),
          1,
          fault,
        ),
      ).rejects.toMatchObject({ code: 'ERR_ASSERTION', message: expect.stringMatching(pattern) });
    },
    5000,
  );
}
