import { it, expect } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createNode } from '../../packages/shared/domain/domain';
import { ProjectTurn } from '../../apps/desktop/main/agent/project-turn';
import { ProjectStore } from '../../apps/desktop/main/canvas/storage';

function gate() {
  let release;
  const wait = new Promise(resolve => {
    release = resolve;
  });
  return { release, wait };
}

it('serializes one project while another publishes during a stalled primary rename', async () => {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'project-queues-'));
  const store = new ProjectStore(root);
  const { rename } = fs;
  const blocked = gate(),
    resume = gate();
  const jobs = [],
    order = [];
  let timer;
  try {
    const X = (await store.initialize('A')).id;
    const Y = (await store.create('B')).id;
    const probe = { ...createNode('text'), title: 'probe', text: 'A0' };
    await store.dispatch({ type: 'create_node', node: probe }, X);
    await store.dispatch({ type: 'create_node', node: { ...probe, text: 'B0' } }, Y);
    const file = id => path.join(root, 'projects', id + '.json');
    const read = async id => JSON.parse(await fs.readFile(file(id), 'utf8')).nodes[0].text;
    const unsubscribe = store.subscribeCommitted(p => order.push(p.nodes[0].text));
    let held = false;
    fs.rename = async (from, to) => {
      if (!held && to === file(X)) {
        held = true;
        blocked.release();
        await resume.wait;
      }
      return rename(from, to);
    };
    const write = (id, text) => store.dispatch({ type: 'patch_node', id: probe.id, patch: { text } }, id);
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Project B blocked by A')), 5000);
    });
    jobs.push(write(X, 'A1'));
    await Promise.race([blocked.wait, timeout]);
    jobs.push(write(X, 'A2'), write(Y, 'B1'));
    await Promise.race([jobs[2], timeout]);
    expect(order).toEqual(['B1']);
    expect(await read(X)).toBe('A0');
    expect(await read(Y)).toBe('B1');
    resume.release();
    await store.flush();
    expect(order).toEqual(['B1', 'A1', 'A2']);
    expect(await read(X)).toBe('A2');
    expect(store.currentId).toBe(Y);
    unsubscribe();
  } finally {
    clearTimeout(timer);
    resume.release();
    await Promise.allSettled(jobs);
    fs.rename = rename;
    await fs.rm(root, { recursive: true, force: true });
  }
}, 10000);

it('revalidates the admitted turn after staging but before the durable rename', async () => {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'write-authority-'));
  const store = new ProjectStore(root);
  const { rename } = fs;
  try {
    const projectId = (await store.initialize('A')).id;
    const probe = { ...createNode('text'), title: 'probe', text: 'A0' };
    await store.dispatch({ type: 'create_node', node: probe }, projectId);
    const file = path.join(root, 'projects', projectId + '.json');
    const prior = await fs.readFile(file, 'utf8');
    const turn = new ProjectTurn(
      store.runtimes,
      { projectId, chatId: 'chat', turnId: 'turn' },
      () => store.navigationToken,
    );
    await turn.ready();
    let reached = false;
    fs.rename = async (from, to) => {
      await rename(from, to);
      if (to === file + '.bak') {
        reached = true;
        turn.revoke();
      }
    };
    await expect(
      turn.run(store, true, () =>
        store.dispatch({ type: 'patch_node', id: probe.id, patch: { text: 'stale' } }, projectId),
      ),
    ).rejects.toMatchObject({ code: 'BINDING_REVOKED' });
    expect(reached).toBe(true);
    expect(await fs.readFile(file, 'utf8')).toEqual(prior);
    expect(store.get(projectId).nodes[0].text).toBe('A0');
  } finally {
    fs.rename = rename;
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('tracks active drafts in every attached window and rejects a stale recovery copy', async () => {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'draft-owners-'));
  const store = new ProjectStore(root);
  try {
    const id = (await store.initialize('X')).id;
    const node = { ...createNode('text'), text: 'v' };
    await store.dispatch({ type: 'create_node', node }, id);
    const input = text => ({ base: { text: 'v' }, value: { text } });
    let first = true,
      second = true;
    const win1 = () => first;
    const draft = await store.saveTextDraft(id, node.id, input('one'), null, win1);
    expect((await store.readTextDraft(id, node.id, () => second)).id).toEqual(draft.id);
    second = false;
    expect(store.hasActiveTextDraft(id, node.id)).toBe(true);
    await store.saveTextDraft(id, node.id, input('new'), draft.id, win1);
    await expect(store.saveTextDraft(id, node.id, input('stale'), draft.id, () => true)).rejects.toThrow(
      'VERSION_CONFLICT',
    );
    first = false;
    expect(store.hasActiveTextDraft(id, node.id)).toBe(false);
    const cold = new ProjectStore(root);
    await cold.initialize();
    expect((await cold.readTextDraft(id, node.id)).value.text).toBe('new');
    expect(cold.get(id).nodes[0].text).toBe('v');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('orders target writes and rapid selections while another writer waits, including failed and stale switches', async () => {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'selection-order-'));
  const store = new ProjectStore(root);
  const { rename } = fs;
  const blocked = gate(),
    release = gate();
  const state = path.join(root, 'state.json');
  const primary = id => path.join(root, 'projects', id + '.json');
  const disk = async file => JSON.parse(await fs.readFile(file, 'utf8'));
  const changes = [];
  let timer;
  try {
    const a = (await store.initialize('A')).id;
    const b = (await store.create('B')).id;
    const c = (await store.create('C')).id;
    await store.select(a);
    const write = (id, name) => store.dispatch({ type: 'rename_project', name }, id);
    let fail = false;
    fs.rename = async (from, to) => {
      if (to === primary(a)) {
        blocked.release();
        await release.wait;
      }
      if (to === state && fail) throw Object.assign(Error('selection write error'), { code: 'EIO' });
      await rename(from, to);
      if (to === state) changes.push((await disk(state)).currentId);
    };
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('unrelated writer blocked navigation')), 5000);
    });
    const pending = write(a, 'A1');
    await Promise.race([blocked.wait, timeout]);
    const save = write(b, 'B1'),
      first = store.select(b),
      second = write(b, 'B2'),
      next = store.select(c),
      last = store.select(b);
    const results = await Promise.race([Promise.all([save, first, second, next, last]), timeout]);
    expect(results.map(p => p.name)).toEqual(['B1', 'B1', 'B2', 'C', 'B2']);
    expect(changes).toEqual([b, c, b]);
    expect((await disk(state)).currentId).toBe(b);
    expect((await disk(primary(a))).name).toBe('A');
    release.release();
    await pending;
    const token = store.navigationToken;
    fail = true;
    await expect(store.select(c)).rejects.toThrow(/selection write error/);
    expect(store.navigationToken).toBe(token);
    expect(store.currentId).toBe(b);
    expect((await disk(state)).currentId).toBe(b);
    fail = false;
    const deleted = store.trashProject(a, () => {});
    const restored = store.restoreProject(a);
    const stale = store.select(a);
    await expect(stale).rejects.toThrow(/instance/i);
    await Promise.all([deleted, restored]);
    expect(store.currentId).toBe(b);
    expect(changes).toEqual([b, c, b]);
    expect((await store.select(a)).name).toBe('A1');
    expect((await disk(state)).currentId).toBe(a);
    await store.flush();
    expect(store.writers.size).toBe(0);
    if (process.env.OPENKINO_TEST_EVIDENCE === '1')
      console.log(JSON.stringify({ id: 'selection-order', a, b, c, changes, observed: results.map(p => p.name) }));
  } finally {
    clearTimeout(timer);
    release.release();
    await store.flush();
    fs.rename = rename;
    await store.runtimes.close();
    await fs.rm(root, { recursive: true, force: true });
  }
}, 10000);
