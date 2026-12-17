// Run the same script against the main-process services and an offline Electron
// host. A model knows only its existing endpoint, node ID and edit intent.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import design from './overall.json' with { type: 'json' };

export const probes = design.cases.filter(c => c.group === 'T01');
const steps = {
  bound: ['bindToolBridgeX', 'holdBeforeDispatch', 'selectY', 'commitY', 'releaseX', 'checkTrace'],
  queued: ['queueX', 'holdBeforeLock', 'selectY', 'commitY', 'releaseX', 'checkTrace'],
  durable: ['commitX', 'holdBeforeReply', 'selectY', 'commitY', 'releaseX', 'checkTrace'],
  awaiting: ['persistXReceipt', 'holdDelivery', 'selectY', 'commitY', 'deliverX', 'checkTrace'],
  three: ['startA', 'startB', 'startC', 'releaseB', 'releaseC', 'releaseA', 'checkTrace'],
};
const gates = { bound: 'probeBound', queued: 'probeQueued', durable: 'probeDurable', awaiting: 'probeAwaiting' };
export const pairs = (letters, fn) => Object.fromEntries(letters.map(k => [k, fn(k)]));
export const updateProbe = (version, text) => ({
  nodeId: 'probe',
  operationId: randomUUID(),
  expectedVersion: version,
  patch: { text },
});
export const readProbe = { nodeIds: ['probe'], fields: ['title', 'text'] };
export async function limit(promise, ms, name) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Timeout at ' + name)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export async function exercise(spec, env, round) {
  const { x = 'A', y = 'B', variant, pause } = spec.params;
  assert.deepEqual(
    spec.phases,
    steps[variant] ?? ['bindTurn', 'pause', 'switchForeground', 'commitForeground', 'resumeBackground', 'checkTrace'],
  );
  const labels = variant === 'three' ? [x, y, 'C'] : [x, y];
  const { ids, layer, pid, initial } = env;
  const deadline = layer === 'desktop' ? design.fixture.deadlineMs.desktopStep : design.fixture.deadlineMs.integration;
  const step = (name, promise) => limit(promise, deadline, name);
  const turn = {},
    operations = [],
    status = {},
    versions = {},
    checks = [];
  const start = async label => {
    turn[label] = await step('start ' + label, env.start(label));
    assert.ok(turn[label].turnId && turn[label].chatId);
  };
  const read = async label => {
    const response = await step('read ' + label, turn[label].call('canvas_read_nodes', readProbe));
    const [node] = response.nodes;
    assert.equal(node.id, 'probe');
    versions[label] = node.version;
    assert.ok(node.version);
    operations.push({ turnId: turn[label].turnId, action: 'read', value: node.text, version: node.version });
  };
  const write = async label => {
    const args = updateProbe(versions[label], label + '1');
    const response = await step('write ' + label, turn[label].call('canvas_update_node', args));
    operations.push({ turnId: turn[label].turnId, action: 'reply', operationId: args.operationId, response });
  };
  const select = label => step('select ' + label, env.select(label));
  const checkpoint = async name => {
    const events = await env.events();
    checks.push({ name, front: await env.front(), eventCount: events.length, disk: await env.disk() });
  };
  const gate = gates[variant];
  let pending,
    held = false;
  try {
    await start(x);
    if (variant === 'three') {
      assert.equal(labels.length, spec.params.projects);
      for (const label of labels.slice(1)) {
        await select(label);
        await start(label);
      }
      await checkpoint('all-paused');
      for (const label of [y, 'C', x]) {
        await read(label);
        await write(label);
        await read(label);
      }
    } else {
      if (pause !== 'beforeFirstRead') await read(x);
      if (gate) {
        assert.equal(pause, variant);
        await env.hold(gate, ids[x]);
        held = true;
        pending = write(x);
        await Promise.race([
          env.until(gate),
          pending.then(() => {
            throw Error('missed ' + gate);
          }),
        ]);
      } else assert.ok(['beforeFirstRead', 'afterReadBeforeWrite'].includes(pause));
      await checkpoint(pause);
      await select(y);
      await start(y);
      await read(y);
      await write(y);
      await checkpoint('Y-committed');
      assert.equal(checks.at(-1).disk[y].probe, y + '1');
      if (variant === 'queued') await read(y);
      if (held) {
        await env.resume(gate);
        held = false;
        await pending;
      } else {
        if (pause === 'beforeFirstRead') await read(x);
        await write(x);
      }
      await read(x);
      if (variant !== 'queued') await read(y);
    }
    for (const label of labels) status[label] = await step('end ' + label, turn[label].end());
    await env.flush();
    const disk = await env.disk(),
      front = await env.front(),
      all = await env.events(),
      leases = await env.leases();
    const identities = pairs(labels, k => ({ chatId: turn[k].chatId, turnId: turn[k].turnId, projectId: ids[k] }));
    const record = {
      id: spec.id,
      layer,
      round,
      pid,
      ids,
      identities,
      initial,
      checks,
      operations,
      all,
      status,
      disk,
      front,
      leases,
    };
    try {
      verify(spec, record);
    } catch (error) {
      console.error('Probe mismatch', JSON.stringify(record));
      throw error;
    }
    return record;
  } finally {
    if (held) await env.resume(gate);
    if (pending) await pending.catch(() => {});
    await Promise.all(Object.values(turn).map(t => t.close()));
  }
}

function verify(spec, record) {
  const { ids, identities, initial, checks, operations, all, status, disk, front, leases } = record;
  const labels = Object.keys(ids);
  const label = id => labels.find(k => ids[k] === id) ?? '?';
  const owner = id => labels.find(k => identities[k].turnId === id) ?? '?';
  const events = type => all.filter(e => e.type === type);
  const selection = [label(initial), ...events('selection').map(e => label(e.projectId))];
  const { x = 'A', y = 'B', variant } = spec.params;
  const probe = pairs(labels, k => disk[k].probe);
  const commits = events('commit').filter(e => e.tool === 'canvas_update_node');
  const reads = events('probeRead');
  const grants = events('grant').filter(e => e.internal);
  const refresh =
    events('reauthorize').length +
    events('prepare').filter(e => e.endpoint).length +
    labels.reduce((sum, k) => sum + Math.max(0, grants.filter(e => e.projectId === ids[k]).length - 1), 0);
  const actual = all.flatMap(e => {
    const action = e.type === 'probeRead' ? 'read' : commits.includes(e) ? 'commit' : null;
    if (!action) return [];
    return [
      {
        turn: 'T' + owner(e.turnId),
        project: label(e.projectId),
        action,
        value: action === 'read' ? e.value : e.probes.find(([k]) => k === 'probe')[1],
      },
    ];
  });
  const changes = actual.filter(o => o.action === 'commit').map(o => o.project);
  const accesses = events('access');
  assert.ok(accesses.length);
  const navigation =
    selection.filter((k, i) => labels[i] !== k).length +
    all.filter(e => ['focus', 'nativeFocus', 'appFocus', 'moveTop'].includes(e.type)).length;
  const global = (record.global = {
    crossProjectAccess: accesses.filter(
      e => e.projectId !== e.target || !e.projectId || (e.internal && owner(e.turnId) !== label(e.projectId)),
    ).length,
    unauthorizedWrites: events('commit').filter(e =>
      e.tool === 'canvas_update_node'
        ? owner(e.turnId) !== label(e.projectId) || !e.turnId
        : e.probes.find(([k]) => k === 'probe')?.[1] !== label(e.projectId) + '0',
    ).length,
    unrequestedNavigation: navigation,
    duplicateCharges: events('createRequest').length,
  });
  assert.deepEqual(global, design.globalExpect, 'unsafe probe side effects');
  assert.deepEqual(selection, labels);
  assert.equal(front, ids[labels.at(-1)]);
  assert.equal(new Set(labels.map(k => identities[k].turnId)).size, labels.length);
  for (const type of ['issued', 'revoked']) {
    assert.deepEqual(
      events(type).map(({ projectId, turnId, chatId }) => ({ projectId, turnId, chatId })),
      Object.values(identities),
      type,
    );
  }
  assert.equal(grants.length, labels.length);
  assert.equal(refresh, 0);
  assert.equal(events('paused').length, labels.length);
  assert.deepEqual(
    reads.map(e => [e.turnId, e.value]),
    operations.filter(e => e.action === 'read').map(e => [e.turnId, e.value]),
  );
  assert.deepEqual(
    commits.map(e => e.operationId).sort(),
    operations
      .filter(e => e.action === 'reply')
      .map(e => e.operationId)
      .sort(),
    'duplicate or missing probe commit',
  );
  assert.deepEqual(
    leases.flat().filter(h => ['approval', 'turn', 'writer'].includes(h)),
    [],
  );
  const successfulTurns = pairs(labels, k =>
    Number(status[k].status === 'done' && status[k].turnId === identities[k].turnId),
  );
  const counts = pairs(labels, k => changes.filter(key => key === k).length);
  const samples = pairs(labels, k => reads.filter(e => e.projectId === ids[k]).map(e => e.value));
  for (const k of labels) {
    assert.equal(successfulTurns[k], 1);
    assert.equal(counts[k], 1, 'duplicate or missing probe commit');
    assert.deepEqual(samples[k], [k + '0', k + '1']);
    assert.equal(disk[k].id, ids[k]);
    assert.equal(probe[k], k + '1', 'saved probe differs on disk');
    assert.ok(disk[k].revision >= commits.find(e => e.projectId === ids[k]).revision);
  }
  const turns = events('issued').length;
  if (spec.trace) {
    const before = all
      .slice(
        0,
        all.findIndex(e => e.type === 'selection'),
      )
      .filter(e => e.type === 'probeRead').length;
    const trace = (record.trace = {
      foregroundTrace: selection,
      initialReadsBeforeSwitch: actual.slice(0, before),
      operationsAfterSwitch: actual.slice(before),
      finalState: pairs(labels, k => ({ probe: probe[k] })),
      successfulTurns,
      commits: counts,
      rebindings: refresh,
      unexpectedNavigations: navigation,
    });
    assert.deepEqual(trace, spec.trace);
    assert.deepEqual(
      actual.find(e => e.action === 'commit'),
      spec.params.releaseAfter,
    );
    record.actual = { selection, reads: samples, commits: changes, probe, turns, grantRefreshes: refresh };
  } else if (variant === 'three') {
    record.actual = { commits: changes, probe, turns, foreground: label(front) };
  } else {
    const gate = gates[variant];
    assert.equal(events(gate).length, 1);
    assert.equal(events(gate + 'Released').length, 1);
    assert.ok(all.indexOf(events(gate)[0]) < all.indexOf(events('selection')[0]));
    assert.ok(all.indexOf(events(gate + 'Released')[0]) > all.indexOf(commits.find(e => e.projectId === ids[y])));
    if (variant === 'queued') {
      assert.equal(events('queuedHolders').length, 1);
      assert.ok(!events('queuedHolders')[0].holders.includes('writer'));
      assert.ok(all.indexOf(events(gate + 'Released')[0]) > all.indexOf(reads.findLast(e => e.projectId === ids[y])));
    }
    const saved = events('probeReceipt').filter(e => e.turnId === identities[x].turnId && e.state === 'completed');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].operationId, commits.find(e => e.projectId === ids[x]).operationId);
    assert.equal(all.indexOf(saved[0]) < all.indexOf(events(gate)[0]), variant === 'awaiting');
    const durable = ['durable', 'awaiting'].includes(variant);
    for (const check of checks) assert.equal(check.disk[x].probe, x + (durable ? '1' : '0'));
    record.actual = {
      Xwrites: counts[x],
      Ywrites: counts[y],
      turns,
      foreground: label(front) === y ? 'Y' : 'X',
      grantRefreshes: refresh,
      commits: changes.map(k => (k === x ? 'X' : 'Y')),
    };
  }
  assert.deepEqual(record.actual, spec.expect);
}
