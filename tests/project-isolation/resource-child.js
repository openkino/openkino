import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile, writeFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import path from 'node:path';
import { ProjectStore } from '../../apps/desktop/main/canvas/storage';
import { GenerationService } from '../../apps/desktop/main/generation/providers';
import { createNode } from '../../packages/shared/domain/domain';
import { limit } from './probe-trace.mjs';
import design from './overall.json';
import './fixture-network.cjs';

const [, , root, id] = process.argv;
assert.equal(process.env.HOME, root);
assert.equal(process.env.TMPDIR, root);
assert.match(path.basename(root), /^runtime-load-/);
const spec = design.cases.find(c => c.id === id && c.group === 'S02');
const trace = { id, pid: process.pid, phases: [], writes: [], access: [], navigation: [], submissions: [] };
const wait = (action, label) => limit(action, design.fixture.deadlineMs.integration, label);
const disk = async project => JSON.parse(await readFile(path.join(root, 'projects', project + '.json'), 'utf8'));
const store = new ProjectStore(root);
const registry = store.runtimes;
const owner = new AsyncLocalStorage();
const context = (project, operation) => owner.run(project, operation);
const value = (p, key = 'probe') => p.nodes.find(n => n.id === key).text;
const text = (id, content) => ({ ...createNode('text'), id, title: id, text: content });
const add = node => ({ type: 'create_node', node });
const patch = next => ({ type: 'patch_node', id: 'probe', patch: { text: next } });

function audit() {
  trace.initialSelection = store.currentId;
  for (const method of ['get', 'snapshot']) {
    const visit = store[method].bind(store);
    store[method] = (...args) => {
      const p = visit(...args);
      trace.access.push([owner.getStore(), p.id, method]);
      return p;
    };
  }
  // Observe actual changes to the selected project, not onChange callbacks
  // (a legitimate foreground write also calls onChange).
  const descriptor = Object.getOwnPropertyDescriptor(ProjectStore.prototype, 'currentId');
  Object.defineProperty(store, 'currentId', {
    get: descriptor.get,
    set(next) {
      trace.navigation.push([this.currentId, next]);
      descriptor.set.call(this, next);
    },
  });
}

function recordWrites() {
  return store.subscribeCommitted(p => {
    trace.writes.push({ owner: owner.getStore(), project: p.id, revision: p.revision, probe: value(p) });
  });
}

function resources(ids) {
  const rows = ids.map(key => registry.inspect(key));
  return {
    idleInstances: registry.entries.size,
    idleLeases: rows.reduce((sum, r) => sum + r.leases, 0),
    orphanQueues: store.writers.size,
    orphanListeners:
      store.commitListeners.size +
      registry.invalidations.size +
      [...registry.entries.values()].reduce((sum, r) => sum + r.listeners.size, 0),
  };
}

const refs = [];

function track(kind, object) {
  refs.push([kind, new WeakRef(object)]);
}

async function retained() {
  // V8 keeps WeakRef targets until the end of a turn. Run collection from
  // a distinct event-loop turn, with the store and its caches still live.
  await setImmediate();
  globalThis.gc();
  await setImmediate();
  globalThis.gc();
  return refs.filter(([, ref]) => ref.deref() !== undefined).map(([name]) => name);
}

async function openWindow(project, label, batch) {
  const selection = { currentId: project };
  const detach = registry.attachWindow(selection);
  const doc = await registry.readWindow(selection);
  const reader = await registry.acquire(project, 'query');
  const writer = await registry.acquire(project, 'writer');
  assert.equal(reader.runtime, writer.runtime);
  const disposed = Promise.withResolvers();
  const notifications = [];
  const observe = p => {
    notifications.push([p.id, value(p)]);
  };
  reader.subscribe(observe);
  writer.onDispose(disposed.resolve);
  track('selection', selection);
  track('listener', observe);
  track('runtime', reader.runtime);
  track('reader', reader);
  track('writer', writer);
  track('entry', registry.entries.get(project));
  assert.deepEqual(registry.inspect(project).holders, ['window', 'query', 'writer']);
  const before = label + (batch - 1),
    after = label + batch;
  assert.equal(doc.id, project);
  if (batch > 1) assert.equal(value(doc), before);
  const command = batch === 1 ? add(text('probe', after)) : patch(after);
  const saved = await writer.commit(command, p => {
    assert.equal(p.id, project);
    assert.equal(p.revision, doc.revision);
  });
  assert.equal(value(reader.read()), after);
  assert.equal(value(await registry.readWindow(selection)), after);
  assert.deepEqual(notifications, [[project, after]]);
  return {
    marker: after,
    revision: saved.revision,
    disposed: disposed.promise,
    close() {
      reader.release();
      assert.equal(registry.entries.get(project).listeners.size, 0);
      writer.release();
      detach();
    },
  };
}

async function batch(ids, n) {
  const stop = recordWrites();
  const windows = await Promise.all(
    ids.map((project, i) => context(project, () => openWindow(project, 'P' + i + '/', n))),
  );
  const record = { n, windows: windows.length, subscriptions: store.commitListeners.size, loaded: resources(ids) };
  trace.batches.push(record);
  assert.equal(record.loaded.idleLeases, ids.length * 3);
  assert.equal(record.loaded.idleInstances, ids.length);
  assert.equal(record.subscriptions, ids.length + 1);
  await Promise.all(
    ids.map(async (project, i) => {
      const p = await disk(project);
      assert.equal(p.id, project);
      assert.equal(value(p), windows[i].marker);
      assert.equal(p.revision, windows[i].revision);
    }),
  );
  record.cold = windows.map(w => [w.marker, w.revision]);
  const closing = performance.now();
  for (const w of windows) w.close();
  await Promise.all(windows.map(w => w.disposed));
  await setImmediate();
  await store.flush();
  stop();
  record.elapsedMs = performance.now() - closing;
  record.after = resources(ids);
  assert.ok(ids.every(project => registry.inspect(project).state === 'absent'));
  assert.deepEqual(record.after, { idleInstances: 0, idleLeases: 0, orphanQueues: 0, orphanListeners: 0 });
  return record;
}

async function churn() {
  const ids = [];
  for (let i = 0; i < spec.params.projects; i++) ids.push((await wait(store.create('P' + i), 'seed ' + i)).id);
  assert.equal(new Set(ids).size, spec.params.projects);
  trace.originalIdleMs = registry.idleMs;
  registry.idleMs = 50;
  trace.testIdleMs = registry.idleMs;
  trace.batches = [];
  trace.phases.push('driveResourceLoad');
  audit();
  for (let n = 1; n <= spec.params.batches; n++) {
    const report = await wait(batch(ids, n), 'batch ' + n);
    report.retained = await wait(retained(), 'inspect ' + n);
    assert.deepEqual(report.retained, []);
    assert.equal(trace.writes.length, n * ids.length);
  }
  trace.phases.push('drain');
  trace.actual = resources(ids);
  trace.checked = refs.length;
  assert.equal(refs.length, ids.length * spec.params.batches * 6);
  trace.phases.push('inspectRetention');
}

async function run() {
  try {
    await wait(store.initialize(), 'store initialize');
    if (spec.params.variant === 'churn') await churn();
    else await fair();
    assert.ok(trace.access.length > 0);
    assert.equal(store.currentId, trace.initialSelection);
    trace.global = {
      crossProjectAccess: trace.access.filter(([project, actual]) => project !== actual).length,
      unauthorizedWrites: trace.writes.filter(w => w.project !== w.owner).length,
      unrequestedNavigation: trace.navigation.length,
      duplicateCharges: trace.submissions.length - new Set(trace.submissions).size,
    };
  } finally {
    await writeFile(path.join(root, 'trace.json'), JSON.stringify(trace));
    await store.flush();
    await registry.close();
  }
}

void run();

// Exercise the actual per-CLI FIFO and store. Only the process which would
// execute a local model is replaced with a script controlled by signals.
async function fair() {
  const config = {
    provider: 'local_cli',
    model: 'local/codex/text',
    mode: '标准',
    ratio: '文本',
    resolution: '文本',
    duration: 0,
    count: 1,
  };
  const service = new GenerationService(store, root);
  const project = {},
    windows = {},
    queue = new Map(),
    detach = [],
    active = new Set();
  const events = (trace.events = []);
  const enter = (name, extra = {}) => events.push({ name, at: performance.now(), ...extra });
  const started = (trace.started = []);
  const slot = () => service.localCliSlots.get('codex');
  let peak = 0;
  const scripts = ['A0', 'B0', 'A1', 'A2', 'A3', 'A4'];
  for (const label of ['A', 'B']) {
    const p = await store.create(label);
    project[label] = p.id;
    const view = (windows[label] = { currentId: p.id });
    detach.push(registry.attachWindow(view));
    const work = scripts
      .filter(s => s.startsWith(label))
      .map(name => {
        queue.set(name, {
          ready: Promise.withResolvers(),
          release: Promise.withResolvers(),
          nodeId: 'work-' + name.slice(1),
        });
        return add({ ...text(queue.get(name).nodeId, ''), prompt: name, config });
      });
    await store.dispatch({ type: 'batch', commands: [add(text('probe', label + '0')), ...work] }, p.id);
  }
  audit();
  const stop = recordWrites();
  service.localCliTextAdapter = model => {
    assert.equal(model, config.model);
    return {
      cli: 'codex',
      async run(request) {
        const key = request.prompt,
          gate = queue.get(key);
        assert.equal(owner.getStore(), project[key[0]]);
        request.beforeSubmit();
        assert.ok(!active.has(key));
        active.add(key);
        trace.submissions.push(request.taskId);
        peak = Math.max(peak, active.size);
        started.push(key);
        enter('start', { key, task: request.taskId, concurrency: active.size });
        gate.ready.resolve(request.taskId);
        try {
          await wait(gate.release.promise, 'script ' + key);
          return { text: 'result ' + key, requestId: 'synthetic-' + key };
        } finally {
          assert.ok(active.delete(key));
          enter('finish', { key, concurrency: active.size });
        }
      },
    };
  };
  const admit = async name => {
    const key = name[0],
      gate = queue.get(name);
    const task = await wait(
      context(project[key], () => store.withSelection(windows[key], () => service.generate(gate.nodeId, true))),
      'admit ' + name,
    );
    gate.task = task.id;
    enter('admitted', { key: name, task: task.id, active: slot().active, waiting: slot().waiters.length });
  };
  const ready = async name => {
    const gate = queue.get(name);
    const taskId = await wait(gate.ready.promise, 'start ' + name);
    assert.equal(taskId, gate.task);
    assert.deepEqual([...active], [name]);
  };
  const finish = async name => {
    const gate = queue.get(name);
    enter('release', { key: name, waiting: slot().waiters.length });
    gate.release.resolve();
    const task = await wait(
      context(project[name[0]], () => service.waitForTask(gate.task, project[name[0]])),
      'complete ' + name,
    );
    assert.equal(task.status, 'succeeded', task.error);
    assert.equal(task.resultText, 'result ' + name);
    const p = await disk(project[name[0]]);
    assert.equal(value(p, gate.nodeId), task.resultText);
    enter('saved', { key: name, revision: p.revision, output: task.resultText });
  };
  try {
    trace.phases.push('driveResourceLoad');
    await admit('A0');
    await ready('A0');
    await admit('B0');
    assert.equal(slot().waiters.length, 1);
    await admit('A1');
    await admit('A2');
    assert.equal(slot().waiters.length, 3);
    const { B } = project;
    const before = await disk(B);
    assert.equal(value(before), 'B0');
    const waiting = before.tasks.find(t => t.id === queue.get('B0').task);
    assert.equal(waiting.status, 'queued');
    const submitted = await wait(
      context(B, () => store.withSelection(windows.B, () => store.dispatch(patch('B1'), B, before.revision, true))),
      'ordinary edit',
    );
    const after = await disk(B);
    assert.equal(value(after), 'B1');
    assert.equal(after.revision, submitted.revision);
    assert.equal(after.revision, before.revision + 1);
    assert.deepEqual(after.tasks, before.tasks);
    assert.deepEqual(started, ['A0']);
    assert.equal(slot().waiters.length, 3);
    trace.ordinary = {
      before: before.revision,
      after: after.revision,
      probe: value(after),
      queued: waiting.id,
      waiting: slot().waiters.length,
    };
    enter('manual', trace.ordinary);
    trace.phases.push('drain');
    await finish('A0');
    await ready('B0');
    assert.deepEqual(started, ['A0', 'B0']);
    await admit('A3');
    await finish('B0');
    await ready('A1');
    await admit('A4');
    for (const name of scripts.slice(2)) {
      await ready(name);
      await finish(name);
    }
    assert.deepEqual(started, scripts);
    assert.equal(trace.submissions.length, scripts.length);
    assert.equal(slot().active, false);
    assert.equal(slot().waiters.length, 0);
    assert.equal(service.jobs.size, 0);
    assert.equal(store.writers.size, 0);
    const X = await disk(project.A),
      Y = await disk(project.B);
    assert.equal(value(X), 'A0');
    assert.equal(value(Y), 'B1');
    assert.equal(Y.tasks.length, 1);
    assert.equal(X.tasks.length, scripts.length - 1);
    assert.equal(value(Y, 'work-0'), 'result B0');
    assert.equal(Y.tasks[0].id, waiting.id);
    assert.equal(peak, 1);
    let previous = 'B0';
    const ordinary = trace.writes.filter(w => {
      if (w.project !== B || w.probe === previous) return false;
      previous = w.probe;
      return true;
    });
    assert.deepEqual(
      ordinary.map(w => w.revision),
      [submitted.revision],
    );
    trace.phases.push('inspectRetention');
    trace.final = {
      queue: slot().waiters.length,
      active: slot().active,
      peak,
      outputs: [X, Y].map(p => ({
        project: p.id,
        revision: p.revision,
        probe: value(p),
        tasks: p.tasks.map(t => [t.id, t.nodeId, t.status, t.resultText]),
      })),
    };
    trace.actual = { Ycompleted: Y.tasks[0].status === 'succeeded', exceededLimit: peak > 1, Ywrites: ordinary.length };
  } finally {
    for (const gate of queue.values()) gate.release.resolve();
    await wait(Promise.allSettled([...service.jobs.values()].map(job => job.completion)), 'worker cleanup');
    stop();
    for (const close of detach) close();
  }
}
