import { beforeAll, afterAll, it, vi, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual, promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { createNode } from '../../packages/shared/domain/domain';
import { ProjectStore, readProject } from '../../apps/desktop/main/canvas/storage';
import { ProjectRuntimeRegistry } from '../../apps/desktop/main/canvas/project-runtime';
import { GenerationService } from '../../apps/desktop/main/generation/providers';
import { hostedGenerationConfig } from '../../packages/shared/ipc/platform-generation';
import { manifest, saveReceipt } from './runtime-manifest';
import design from './pr2.json';

const deadline = design.fixture.deadlineMs.integration;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fileHash = async file => sha(await fs.readFile(file));
const report = entry => {
  if (process.env.OPENKINO_TEST_EVIDENCE === '1') console.log(JSON.stringify(entry));
};
const dataRoot = () => fs.mkdtemp(path.join(tmpdir(), 'runtime-'));
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const filename = (root, id) => path.join(root, 'projects', id + '.json');
const patch = (node, text) => ({ type: 'patch_node', id: node.id, patch: { text } });
const gate = () => {
  let resolve;
  const wait = new Promise(done => {
    resolve = done;
  });
  return { wait, resolve };
};
let directory;
beforeAll(async () => {
  directory = await dataRoot();
  await build({
    entryPoints: ['tests/project-isolation/runtime-child.js'],
    outfile: path.join(directory, 'reader.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    packages: 'external',
    define: { 'import.meta.env.DEV': 'false', __OPENKINO_DISTRIBUTION__: 'false', __STUDIO_NATIVE_BUILD__: '{}' },
  });
});
afterAll(async () => {
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});

async function subprocess(root, id, mode) {
  return promisify(execFile)(process.execPath, [path.join(directory, 'reader.cjs'), root, id, mode], {
    env: {
      PATH: process.env.PATH,
      HOME: root,
      TMPDIR: root,
      USERPROFILE: root,
      NODE_PATH: path.resolve('node_modules'),
    },
    timeout: deadline,
  });
}

async function fixture(root) {
  const store = new ProjectStore(root);
  const x = (await store.initialize('A')).id;
  const y = (await store.create('B')).id;
  const probe = { ...createNode('text'), title: 'probe', text: 'A0' };
  await store.dispatch({ type: 'create_node', node: probe }, x);
  await store.dispatch({ type: 'create_node', node: { ...createNode('text'), title: 'probe', text: 'B0' } }, y);
  const writes = [],
    reads = [],
    navigations = [],
    requests = [];
  const observe = () => store.subscribeCommitted(p => writes.push([p.id, p.nodes[0]?.text]));
  const unsubscribe = observe();
  const generate = (...args) => {
    requests.push(args.length);
    throw Error('Unexpected generation');
  };
  const token = store.navigationToken;
  const select = vi.spyOn(store, 'select');
  const check = (lease, target) => {
    const saved = lease.read();
    reads.push([target, saved.id, saved.nodes[0]?.text]);
    expect(saved.id).toBe(target);
    expect(Object.isFrozen(saved)).toBe(true);
    return saved;
  };
  return {
    root,
    store,
    x,
    y,
    probe,
    generate,
    reads,
    writes,
    requests,
    check,
    unsubscribe,
    async verify(allowed) {
      if (token !== store.navigationToken) navigations.push(store.currentId);
      expect(store.currentId).toBe(y);
      const disk = await read(filename(root, y));
      expect(disk.nodes.map(n => [n.title, n.text])).toEqual([['probe', 'B0']]);
      const unexpected = writes.filter(([id, text], index) => id !== x || text !== allowed[index]);
      expect(writes).toEqual(allowed.map(t => [x, t]));
      return {
        crossProjectAccess: reads.filter(([want, got]) => want !== got).length,
        unauthorizedWrites: unexpected.length,
        unrequestedNavigation: select.mock.calls.length + navigations.length,
        duplicateCharges: requests.length,
      };
    },
  };
}

// Observe the actual per-runtime store subscription, including disposal overlap.
function watch(store) {
  const original = store.subscribeCommitted.bind(store);
  const log = [];
  let active = 0,
    peak = 0;
  vi.spyOn(store, 'subscribeCommitted').mockImplementation(fn => {
    const close = original(fn);
    peak = Math.max(peak, ++active);
    log.push('open');
    return () => {
      close();
      active--;
      log.push('closed');
    };
  });
  return {
    log,
    get active() {
      return active;
    },
    get peak() {
      return peak;
    },
  };
}

async function recordHistory(f, legacy) {
  const { store, x, probe } = f;
  const node = { ...createNode(legacy ? 'image' : 'text'), title: 'source' };
  if (legacy) node.config = hostedGenerationConfig('image');
  const now = new Date().toISOString();
  const task = {
    id: 'history-1',
    nodeId: node.id,
    kind: node.kind,
    config: node.config,
    prompt: 'probe',
    createdAt: now,
    updatedAt: now,
    status: legacy ? 'running' : 'succeeded',
    progress: legacy ? 50 : 100,
    referenceAssetIds: [],
    resultAssetIds: [],
    ...(legacy ? {} : { resultText: 'saved' }),
  };
  const edge = { id: 'edge-1', source: probe.id, target: node.id, role: 'reference' };
  await store.dispatch(
    {
      type: 'batch',
      commands: [
        { type: 'create_node', node },
        { type: 'connect', edge },
        { type: 'set_task', task },
      ],
    },
    x,
  );
  return {
    id: x,
    nodes: [
      [probe.id, 'probe', legacy ? 'A0' : 'A1', null],
      [node.id, 'source', legacy ? undefined : '', legacy ? 'legacy/clip' : null],
    ],
    references: [[probe.id, node.id, 'reference']],
    history: [[x, 'history-1', node.id, legacy ? 'interrupted' : 'succeeded', legacy ? null : 'saved', false]],
    receipt: [x, 'probe-write', legacy ? 'not_found' : 'completed'],
  };
}

async function migrate(f, variant, trace) {
  const { x, root, requests, generate } = f;
  const expected = await recordHistory(f, true);
  await f.store.runtimes.close();
  const file = filename(root, x);
  const original = await read(file);
  original.nodes[1].fluxProjectPath = 'legacy/clip';
  const bytes = JSON.stringify(original, null, 2);
  await fs.writeFile(file, bytes);
  trace.hashes = { original: await fileHash(file), reopens: [] };
  expect(trace.hashes.original).toBe(sha(bytes));
  if (variant === 'interrupted') {
    const failure = await subprocess(root, x, 'interrupt').then(
      () => null,
      e => e,
    );
    expect(failure?.code, failure?.stderr).toBe(86);
    trace.interruptExit = failure.code;
    trace.boundary = await read(path.join(root, 'interrupt.json'));
    expect(trace.boundary).toMatchObject({
      projectId: x,
      phase: 'beforePrimaryRename',
      backupHash: createHash('sha256').update(bytes).digest('hex'),
      nextStatus: 'interrupted',
    });
    expect(trace.boundary.pid).not.toBe(process.pid);
    expect(await fs.readFile(file, 'utf8')).toBe(bytes);
    expect(await fs.readFile(file + '.pre-pop', 'utf8')).toBe(bytes);
    trace.hashes.afterInterrupt = { primary: await fileHash(file), backup: await fileHash(file + '.pre-pop') };
  }
  const manifests = [];
  let committed;
  for (let i = 0; i < (variant === 'twice' ? 3 : 2); i++) {
    const reopened = new ProjectStore(root);
    const stops = reopened.subscribeCommitted(p => f.writes.push([p.id, p.nodes[0]?.text]));
    await reopened.initialize();
    expect(reopened.recoveryWarnings).toEqual([]);
    const current = await read(file);
    expect(current.nodes[1].popProjectPath).toBe('legacy/clip');
    expect(current.tasks[0].status).toBe('interrupted');
    if (committed) expect(current).toEqual(committed);
    committed = current;
    const recovery = new GenerationService(reopened, root, {
      openkinoSessionToken: () => 'offline-fixture',
      openkinoClientFactory: () => ({ submit: generate, poll: generate, download: generate }),
    });
    try {
      await recovery.checkCloudRecovery(true);
      expect(recovery.liveTaskIds().size).toBe(0);
    } finally {
      await recovery.dispose();
    }
    const actual = await manifest(reopened, reopened.snapshot(x), generate);
    manifests.push(actual);
    expect(actual).toEqual(expected);
    expect(reopened.currentId).toBe(f.y);
    expect(await fs.readFile(file + '.pre-pop', 'utf8')).toBe(bytes);
    trace.hashes.reopens.push({ primary: await fileHash(file), backup: await fileHash(file + '.pre-pop') });
    expect(trace.hashes.reopens.at(-1)).toEqual(trace.hashes.reopens[0]);
    stops();
    await reopened.runtimes.close();
  }
  expect(await fs.readFile(file + '.pre-pop', 'utf8')).toBe(bytes);
  const backup = await readProject(file + '.pre-pop');
  expect(backup.tasks[0].status).toBe('running');
  expect(backup.nodes[1].popProjectPath).toBe('legacy/clip');
  trace.manifests = manifests;
  trace.backup = [backup.id, backup.revision, backup.tasks[0].status];
  const isolated = path.join(root, 'restore');
  await fs.mkdir(path.join(isolated, 'projects'), { recursive: true });
  await fs.copyFile(file + '.pre-pop', filename(isolated, x));
  trace.hashes.restoreInput = await fileHash(filename(isolated, x));
  expect(trace.hashes.restoreInput).toBe(trace.hashes.original);
  const restored = new ProjectStore(isolated);
  await restored.initialize();
  expect(restored.recoveryWarnings).toEqual([]);
  expect(restored.list().map(p => p.id)).toEqual([x]);
  trace.restored = await manifest(restored, restored.snapshot(x), generate);
  trace.hashes.restored = await fileHash(filename(isolated, x));
  expect(trace.restored).toEqual(expected);
  await restored.runtimes.close();
  return {
    preserved: manifests.every(m => isDeepStrictEqual(m, expected)),
    reposts: requests.length,
    backupReadable: isDeepStrictEqual(trace.restored, expected),
  };
}

async function exercise(spec, f, trace) {
  const { store, x, y, check, probe, writes } = f;
  const { variant, count } = spec.params;
  const registry = store.runtimes;
  if (spec.group === 'R06') {
    expect(spec.phases).toEqual(['cloneLegacy', 'migrate', 'reopen', 'compareManifest']);
    return migrate(f, variant, trace);
  }
  expect(registry).toBeDefined();
  expect(ProjectRuntimeRegistry.forStore(store)).toBe(registry);
  await Promise.all([registry.disposeIdle(x), registry.disposeIdle(y)]);
  const watched = watch(store);
  trace.subscriptions = watched.log;
  if (spec.group === 'R01') {
    expect(spec.phases).toEqual(['concurrentAcquire', 'releaseAll']);
    const loads = vi.spyOn(store, 'snapshot');
    const [xs, other] = await Promise.all([
      Promise.all(Array.from({ length: count }, () => registry.acquire(x, 'turn'))),
      registry.acquire(y, 'window'),
    ]);
    expect(watched.active).toBe(2);
    trace.loadedIds = loads.mock.calls.map(([id]) => id);
    loads.mockRestore();
    expect(new Set(xs).size).toBe(count);
    expect(check(other, y).nodes[0].text).toBe('B0');
    trace.holders = [];
    for (const [i, item] of xs.entries()) {
      expect(item.runtime).toBe(xs[0].runtime);
      expect(item.runtime.instanceId).not.toBe(other.runtime.instanceId);
      expect(check(item, x).nodes[0].text).toBe('A0');
      trace.holders.push(registry.inspect(x).leases);
      expect(registry.inspect(x).leases).toBe(count - i);
      item.release();
    }
    expect(registry.inspect(y).leases).toBe(1);
    other.release();
    return {
      instancesCreatedX: trace.loadedIds.filter(id => id === x).length,
      instancesCreatedY: trace.loadedIds.filter(id => id === y).length,
      leasesX: registry.inspect(x).leases,
    };
  }
  if (spec.group === 'R02') {
    expect(spec.phases).toEqual(['failFirstCreate', 'retryAcquire']);
    const failure = Error('injected initial read failure');
    const load = vi.spyOn(store, 'snapshot').mockImplementationOnce(() => {
      throw failure;
    });
    const initial = await Promise.allSettled([registry.acquire(x, 'turn'), registry.acquire(x, 'window')]);
    expect(initial.map(r => r.reason)).toEqual([failure, failure]);
    expect(load).toHaveBeenCalledTimes(1);
    const retry = await Promise.all([registry.acquire(x, 'window'), registry.acquire(x, 'query')]);
    const attempts = load.mock.calls.filter(([id]) => id === x).length;
    expect(retry[0].runtime).toBe(retry[1].runtime);
    expect(registry.inspect(x).leases).toBe(2);
    expect(check(retry[0], x).nodes[0].text).toBe('A0');
    retry.forEach(lease => lease.release());
    return {
      initialRejects: initial.filter(r => r.status === 'rejected').length,
      activeX: watched.active,
      createAttemptsX: attempts,
    };
  }
  if (spec.group === 'R03') {
    expect(spec.phases).toEqual(['retainOne', 'advanceClock', 'releaseTwice', 'advanceClock']);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const lease = await registry.acquire(x, variant);
    const clock = async () => vi.advanceTimersByTimeAsync(registry.idleMs + 1);
    await clock();
    expect(registry.inspect(x).holders).toEqual([variant]);
    trace.whileHeld = registry.inspect(x);
    expect(check(lease, x).nodes[0].text).toBe('A0');
    const disposed = () => watched.log.filter(e => e === 'closed').length;
    const disposedWhileHeld = disposed();
    lease.release();
    lease.release();
    expect(registry.inspect(x).leases).toBe(0);
    trace.afterDoubleRelease = registry.inspect(x);
    await clock();
    trace.afterTimeout = registry.inspect(x);
    expect(registry.inspect(x).state).toBe('absent');
    expect(() => lease.read()).toThrow();
    return { disposedWhileHeld, disposeCount: disposed(), leasesX: registry.inspect(x).leases };
  }
  if (spec.group === 'R04') {
    expect(spec.phases).toEqual(['idleDispose', 'interleaveReacquire', 'commitAndDrain']);
    const prior = await registry.acquire(x, 'writer');
    const identity = prior.runtime.instanceId;
    const started = gate(),
      finish = gate();
    prior.onDispose(async () => {
      started.resolve();
      await finish.wait;
    });
    prior.release();
    const timeouts = [];
    const timeout = setTimeout(() => timeouts.push('blocked'), deadline);
    try {
      let closing;
      if (variant !== 'before') {
        closing = registry.disposeIdle(x);
        await started.wait;
        expect(registry.inspect(x).state).toBe('disposing');
        if (variant === 'after') {
          finish.resolve();
          await closing;
        }
      }
      trace.atReentry = registry.inspect(x).state;
      const win = registry.acquire(x, 'window');
      const writer = registry.acquire(x, 'writer');
      if (variant === 'before') {
        finish.resolve();
        await registry.disposeIdle(x);
        expect(watched.log).toEqual(['open']);
      } else if (variant === 'during') {
        await Promise.resolve();
        expect(watched.log.filter(e => e === 'open')).toHaveLength(1);
        finish.resolve();
        await closing;
      }
      const [view, active] = await Promise.all([win, writer]);
      expect(view.runtime).toBe(active.runtime);
      expect(active.runtime.instanceId).toBe(identity);
      expect(view.runtime === prior.runtime).toBe(variant === 'before');
      trace.reused = view.runtime === prior.runtime;
      trace.holders = registry.inspect(x).holders;
      const staleStart = writes.length;
      await expect(prior.commit(patch(probe, 'STALE'), () => {})).rejects.toThrow();
      const staleWrites = writes.length - staleStart;
      trace.afterRejectedStaleWrite = (await read(filename(f.root, x))).nodes[0].text;
      expect(trace.afterRejectedStaleWrite).toBe('A0');
      const validate = vi.fn(project => {
        if (project.id !== x || project.nodes[0].id !== probe.id || project.nodes[0].text !== 'A0')
          throw Error('wrong write target');
      });
      await active.commit(patch(probe, 'A1'), validate);
      expect(validate).toHaveBeenCalledOnce();
      expect(check(view, x).nodes[0].text).toBe('A1');
      expect((await read(filename(f.root, x))).nodes[0].text).toBe('A1');
      trace.persisted = (await read(filename(f.root, x))).nodes[0].text;
      await expect(active.commit(patch(probe, 'repeat'), validate)).rejects.toThrow('wrong write target');
      await expect(view.commit(patch(probe, 'not authorized'), validate)).rejects.toThrow();
      active.release();
      view.release();
      await registry.disposeIdle(x);
      expect(watched.active).toBe(0);
      return {
        maxWritableX: watched.peak,
        Xwrites: writes.filter(([id]) => id === x).length,
        timeouts: timeouts.length,
        staleWrites,
      };
    } finally {
      finish.resolve();
      clearTimeout(timeout);
    }
  }
  if (spec.group === 'R05') {
    expect(spec.phases).toEqual(['save', 'dispose', 'coldRead', 'restart', 'compareManifest']);
    const expected = await recordHistory(f, false);
    const first = await registry.acquire(x, 'writer');
    const notifications = [];
    first.subscribe(p => notifications.push(p.revision));
    await store.withSelection({ currentId: x }, () => saveReceipt(store, x, probe.id, f.generate));
    expect(notifications).toHaveLength(1);
    const live = await manifest(store, check(first, x), f.generate);
    expect(live).toEqual(expected);
    first.release();
    await registry.disposeIdle(x);
    const obsoleteLocks = registry.inspect(x).holders.filter(h => h === 'writer').length;
    const obsoleteSubscriptions = watched.active;
    const next = await registry.acquire(x, 'writer');
    expect(next.runtime).not.toBe(first.runtime);
    expect(next.runtime.instanceId).toBe(first.runtime.instanceId);
    const rebuilt = await manifest(store, check(next, x), f.generate);
    expect(rebuilt).toEqual(expected);
    const child = JSON.parse((await subprocess(f.root, x, 'read')).stdout);
    expect(child.pid).not.toBe(process.pid);
    const normalized = JSON.parse(JSON.stringify(expected));
    expect(child.result).toEqual(normalized);
    trace.processes = [process.pid, child.pid];
    trace.afterReadHolders = registry.inspect(x).holders;
    trace.manifests = [live, rebuilt, child.result];
    await next.commit(patch(probe, 'A2'), p => {
      expect(p.nodes[0].text).toBe('A1');
    });
    expect(notifications).toHaveLength(1);
    next.release();
    await registry.disposeIdle(x);
    return {
      manifestMatches: trace.manifests.filter(m => JSON.stringify(m) === JSON.stringify(normalized)).length,
      obsoleteLocks,
      obsoleteSubscriptions,
    };
  }
  throw Error('Unsupported runtime variant ' + spec.id);
}

it.each(design.cases)(
  '$id $title',
  async spec => {
    const root = await dataRoot();
    try {
      const f = await fixture(root);
      vi.stubGlobal('fetch', f.generate);
      const trace = { reads: f.reads, writes: f.writes };
      const facts = await exercise(spec, f, trace);
      const allowed = { R04: ['A1'], R05: ['A0', 'A1', 'A2'], R06: ['A0'] }[spec.group] ?? [];
      const global = await f.verify(allowed);
      expect(global).toStrictEqual(design.globalExpect);
      expect(facts).toStrictEqual(spec.expect);
      f.unsubscribe();
      await Promise.all([f.store.runtimes.disposeIdle(f.x), f.store.runtimes.disposeIdle(f.y)]);
      report({ id: spec.id, facts, global, trace });
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      await fs.rm(root, { force: true, recursive: true });
    }
  },
  deadline,
);

it('invalidates old in-flight writers before same-ID restore and rejects already released work', async () => {
  const root = await dataRoot();
  try {
    const f = await fixture(root);
    const { x, probe, store, writes } = f;
    const old = await store.runtimes.acquire(x, 'writer');
    const validate = vi.fn();
    const removing = store.trashProject(x, () => {});
    const restoring = store.restoreProject(x);
    const late = old.commit(patch(probe, 'old result'), validate);
    const queued = store.dispatch(patch(probe, 'queued result'), x);
    const results = await Promise.allSettled([removing, restoring, late, queued]);
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'fulfilled', 'rejected', 'rejected']);
    for (const r of results.slice(2)) expect(r.reason.message).toContain('expired');
    expect(() => old.read()).toThrow('expired');
    const next = await store.runtimes.acquire(x, 'writer');
    expect(next.runtime.instanceId).not.toBe(old.runtime.instanceId);
    await expect(store.runtimes.acquire(x, 'query', old.runtime.instanceId)).rejects.toThrow('expired');
    const abandoned = next.commit(patch(probe, 'released'), validate);
    next.release();
    await expect(abandoned).rejects.toThrow('expired');
    expect(validate).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    const before = (await read(filename(root, x))).nodes[0].text;
    expect(before).toBe('A0');
    await store.dispatch(patch(probe, 'A1'), x);
    expect(await f.verify(['A1'])).toStrictEqual(design.globalExpect);
    report({
      extra: 'same-id',
      projectId: x,
      newInstance: next.runtime.instanceId !== old.runtime.instanceId,
      results: results.map(r => r.reason?.message ?? r.status),
      oldValidations: validate.mock.calls.length,
      beforeFreshWrite: before,
      commits: [...writes],
      afterFreshWrite: (await read(filename(root, x))).nodes[0].text,
    });
    await store.runtimes.close();
  } finally {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('keeps a real queued write pinned until durable rename and retires it once', async () => {
  const root = await dataRoot();
  const entered = gate(),
    finish = gate();
  try {
    const f = await fixture(root);
    const { store, x, probe } = f;
    const registry = store.runtimes;
    await registry.disposeIdle(x);
    const rename = fs.rename;
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (to === filename(root, x)) {
        entered.resolve();
        await finish.wait;
      }
      return rename(from, to);
    });
    const pending = store.dispatch(patch(probe, 'A1'), x);
    await entered.wait;
    await registry.disposeIdle(x);
    const before = { ...registry.inspect(x), text: (await read(filename(root, x))).nodes[0].text };
    expect(registry.inspect(x).holders).toEqual(['writer']);
    expect((await read(filename(root, x))).nodes[0].text).toBe('A0');
    finish.resolve();
    await pending;
    const committed = registry.inspect(x);
    expect(registry.inspect(x).leases).toBe(0);
    await registry.disposeIdle(x);
    expect(registry.inspect(x).state).toBe('absent');
    expect((await read(filename(root, x))).nodes[0].text).toBe('A1');
    expect(await f.verify(['A1'])).toStrictEqual(design.globalExpect);
    report({
      extra: 'writer',
      before,
      committed,
      retired: registry.inspect(x),
      disk: (await read(filename(root, x))).nodes[0].text,
    });
    await registry.close();
  } finally {
    finish.resolve();
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  }
});

it.each(['io', 'mismatch'])('leaves the original intact if the upgrade backup fails (%s)', async reason => {
  const root = await dataRoot();
  try {
    const f = await fixture(root);
    await f.store.runtimes.close();
    const file = filename(root, f.x);
    const original = await read(file);
    original.nodes[0].fluxProjectPath = 'legacy/clip';
    const bytes = JSON.stringify(original, null, 2);
    await fs.writeFile(file, bytes);
    if (reason === 'io') {
      vi.spyOn(fs, 'link').mockRejectedValueOnce(Object.assign(Error('no space'), { code: 'ENOSPC' }));
    } else {
      await fs.writeFile(file + '.pre-pop', Buffer.alloc(Buffer.byteLength(bytes), 32));
    }
    const primary = await fs.stat(file);
    const reopen = new ProjectStore(root);
    await reopen.initialize();
    expect(reopen.recoveryWarnings).toHaveLength(1);
    expect(reopen.recoveryWarnings[0]).toContain(f.x);
    expect((await fs.stat(file)).ino).toBe(primary.ino);
    expect(await fs.readFile(file, 'utf8')).toBe(bytes);
    expect((await readProject(file)).nodes[0].text).toBe('A0');
    expect(reopen.currentId).toBe(f.y);
    expect((await fs.readdir(path.dirname(file))).filter(p => p.endsWith('.tmp'))).toEqual([]);
    if (reason === 'mismatch')
      expect(await fs.readFile(file + '.pre-pop')).toEqual(Buffer.alloc(Buffer.byteLength(bytes), 32));
    report({
      extra: 'backup-' + reason,
      before: sha(bytes),
      after: await fileHash(file),
      warnings: reopen.recoveryWarnings.length,
    });
    await reopen.runtimes.close();
  } finally {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('releases only the registered window reference across a round trip and close', async () => {
  const root = await dataRoot();
  try {
    const { store, x, y } = await fixture(root);
    const registry = store.runtimes;
    const selection = { currentId: x };
    const detach = registry.attachWindow(selection);
    const turn = await registry.acquire(x, 'turn');
    const token = () => store.withSelection(selection, () => store.navigationToken);
    const first = token();
    expect((await registry.readWindow(selection)).nodes[0].text).toBe('A0');
    await store.withSelection(selection, () => store.select(y));
    expect((await registry.readWindow(selection)).nodes[0].text).toBe('B0');
    const atY = registry.inspect(x).holders;
    expect(atY).toEqual(['turn']);
    expect(turn.read().nodes[0].text).toBe('A0');
    await store.withSelection(selection, () => store.select(x));
    expect((await registry.readWindow(selection)).nodes[0].text).toBe('A0');
    expect(token()).not.toBe(first);
    const returned = registry.inspect(x).holders;
    expect(returned).toEqual(['turn', 'window']);
    expect(registry.inspect(y).leases).toBe(0);
    detach();
    await expect(registry.readWindow(selection)).rejects.toThrow('expired');
    const after = registry.inspect(x).holders;
    expect(after).toEqual(['turn']);
    turn.release();
    await registry.close();
    report({ extra: 'window', atY, returned, after, final: registry.inspect(x) });
  } finally {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('fails closed on async validation and avoids recursive teardown deadlocks', async () => {
  const root = await dataRoot();
  try {
    const { store, x, writes, probe } = await fixture(root);
    const registry = store.runtimes;
    const active = await registry.acquire(x, 'writer');
    await expect(
      active.commit(patch(probe, 'unexpected'), async () => {
        throw Error('denied');
      }),
    ).rejects.toThrow('synchronously');
    const outcomes = [];
    active.onDispose(async () => {
      const results = await Promise.allSettled([
        registry.acquire(x, 'query'),
        registry.disposeIdle(x),
        store.flush(),
        store.dispatch(patch(probe, 'unexpected'), x),
      ]);
      outcomes.push(...results.map(r => r.reason?.message ?? r.status));
    });
    active.release();
    const cleanup = registry.disposeIdle(x);
    const external = registry.acquire(x, 'query');
    await cleanup;
    expect(outcomes).toEqual(Array(4).fill('Project runtime lease expired'));
    const replacement = await external;
    expect(replacement.read().nodes[0].text).toBe('A0');
    expect(writes).toEqual([]);
    replacement.release();
    await registry.close();
    report({ extra: 'cleanup', outcomes, writes });
  } finally {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  }
});
