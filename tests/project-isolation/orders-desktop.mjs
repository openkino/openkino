// S01. A real, independent desktop dies with three different durable receipts.
// This parent keeps the original provider and its append-only ledger alive.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { platform, digest } from './job-platform.js';
import { bind, active, disk, dir } from './export-project.mjs';
import { rows, versions, counts, setupBrowser, proofFiles } from './export-fixture.mjs';
import { profile, read, body, ok, timeout, run } from './offline-desktop.mjs';
import { limit } from './probe-trace.mjs';
import { open } from './pause-desktop.mjs';
import design from './overall.json' with { type: 'json' };

const media = ['image-1', 'image-2', 'image-3'];
const logOf = (events, type) => events.filter(e => e.type === type);
const mainCall = app => (name, input) =>
  app.evaluate((_, { name, input }) => globalThis.routing[name](input), { name, input });
const send = (page, cmd) => page.evaluate(c => window.studio.dispatch(c), cmd);
const node = (id, more) => ({
  id,
  title: id,
  x: 20,
  y: 20,
  width: 240,
  height: 170,
  createdAt: new Date().toISOString(),
  ...more,
});
const probe = (page, text) => send(page, { type: 'create_node', node: node('probe', { kind: 'text', text }) });
const getProbe = p => p.nodes.find(n => n.id === 'probe').text;
const byKey = (server, event) => server.ledger.filter(r => r.event === event);

async function state(root, trace, server) {
  const p = await disk(root, trace.X);
  assert.equal(p.id, trace.X.projectId);
  assert.equal(getProbe(p), 'A0');
  assert.equal(p.tasks.length, 3);
  const tasks = [];
  for (const [i, id] of trace.tasks.entries()) {
    const task = p.tasks.find(t => t.id === id);
    assert.equal(task.nodeId, media[i]);
    const { jobInstance, createdAt, providerRequestId: remote, status, jobPhase: phase } = task;
    const key = digest(JSON.stringify([p.id, jobInstance, id, createdAt]));
    const receipt = await read(path.join(root, 'generation-requests', key + '.json'));
    assert.equal(receipt.key, key);
    assert.equal(receipt.requestId, remote);
    if (remote) assert.equal(remote, 'remote-' + (i + 1));
    const asset = p.nodes.find(n => n.id === task.nodeId).assetId;
    let sha;
    if (status === 'succeeded') {
      assert.ok(asset && remote);
      assert.deepEqual(task.resultAssetIds, [asset]);
      const { path: file } = p.assets[asset];
      assert.ok(file.startsWith(root + path.sep));
      sha = digest(await readFile(file));
      assert.equal(sha, digest(server.blobs.get(remote)));
    } else assert.equal(asset, undefined);
    tasks.push({ id, remote, status, phase, asset, sha, key });
  }
  return { revision: p.revision, tasks, versions: versions(p), nodes: p.nodes.map(n => n.id) };
}

async function seed(root, env, trace, server) {
  const { page, app, pid, call, until, interrupt } = env;
  const main = mainCall(app);
  await main('configure', { watch: true });
  const projectId = await active(page);
  await send(page, { type: 'rename_project', name: 'A' });
  await page.evaluate(id => window.studio.setRemoteEditAllowed(id, true), projectId);
  const { bindingId } = await bind(call, projectId);
  await probe(page, 'A0');
  const { chatId, turnId } = await call('agent_chat_send', {
    bindingId,
    source: 'cloud',
    clientRequestId: randomUUID(),
    text: trace.id,
  });
  await until('paused', chatId);
  trace.X = { projectId, bindingId, chatId, turnId };
  const file = path.join(root, 'input.png');
  await sharp({ create: { width: 128, height: 128, channels: 3, background: 'red' } })
    .png()
    .toFile(file);
  const { nodeIds } = await page.evaluate(input => window.studio.importFiles(input), {
    projectId,
    operationId: randomUUID(),
    paths: [file],
  });
  assert.equal(nodeIds.length, 1);
  const config = {
    provider: 'openkino',
    model: 'openkino/nano-banana-3',
    mode: '标准',
    ratio: '1:1',
    resolution: '1K',
    duration: 0,
    count: 1,
  };
  for (const [i, id] of media.entries()) {
    await send(page, {
      type: 'create_node',
      node: node(id, { kind: 'image', prompt: 'A' + (i + 1), x: 350 + i * 260, config }),
    });
    await send(page, {
      type: 'connect',
      edge: { id: 'input-' + i, source: nodeIds[0], target: id, role: 'reference' },
    });
  }
  for (const id of media) {
    const fp = await main('fingerprint', { projectId, id });
    assert.ok(fp);
    const task = await page.evaluate(([id, p, fp]) => window.studio.generate(id, true, p, fp), [id, projectId, fp]);
    trace.tasks.push(task.id);
    if (id === media[1]) assert.equal(await limit(server.holding, timeout, 'order in progress'), 'remote-2');
    else await until('completed-' + task.id);
  }
  await page.evaluate(() => window.studio.newProject('B'));
  const Y = (trace.Y = { projectId: await active(page) });
  assert.notEqual(Y.projectId, projectId);
  await probe(page, 'B0');
  await send(page, { type: 'patch_node', id: 'probe', patch: { text: 'B1' } });
  await main('flush');
  trace.before = await state(root, trace, server);
  const [ready, accepted, unknown] = trace.before.tasks;
  assert.equal(ready.status, 'succeeded');
  assert.equal(accepted.remote, 'remote-2');
  assert.equal(accepted.status, 'running');
  assert.equal(unknown.status, 'interrupted');
  assert.equal(unknown.phase, 'submit_unknown');
  assert.equal(unknown.remote, undefined);
  const other = await disk(root, Y);
  assert.equal(getProbe(other), 'B1');
  trace.guard = digest(JSON.stringify(other));
  const { active: turns } = await main('scopes', [projectId, Y.projectId]);
  trace.turns = turns;
  assert.deepEqual(
    turns.map(t => t.turnId),
    [turnId],
  );
  assert.equal(await active(page), Y.projectId);
  trace.phases.push('staggerThree');
  return { pid, interrupted: await interrupt('threeOrders') };
}

async function oldScope(env, trace, expected) {
  const { X, Y } = trace;
  const { raw, page, app, events } = env;
  const main = mainCall(app);
  assert.equal(await active(page), expected);
  assert.equal(await main('running', X.chatId), false);
  assert.deepEqual((await main('scopes', [X.projectId, Y.projectId])).active, []);
  assert.equal(logOf(await events(), 'issued').length, 0);
  const old = await raw('target_project', { projectId: X.projectId, access: 'read', bindingId: X.bindingId });
  assert.ok(old.isError);
  assert.equal(body(old).code, 'BINDING_REVOKED');
  return body(old).code;
}

async function restart(root, env, trace, server, recover) {
  const { X, Y, tasks } = trace;
  const { app, page, pid, until, call, raw, events } = env;
  const main = mainCall(app);
  await main('configure', { watch: true });
  await until('scanDone');
  await until('completed-' + tasks[1]);
  if (recover) await until('completed-' + tasks[2]);
  await main('flush');
  trace.stale = await oldScope(env, trace, Y.projectId);
  trace.reconciled = await state(root, trace, server);
  const stages = trace.reconciled.tasks;
  assert.deepEqual(stages[0], trace.before.tasks[0]);
  assert.equal(stages[1].status, 'succeeded');
  if (recover) assert.equal(stages[2].status, 'succeeded');
  else assert.deepEqual(stages[2], trace.before.tasks[2]);
  assert.equal(digest(JSON.stringify(await disk(root, Y))), trace.guard);
  const activity = await page.evaluate(() => window.studio.listProjectActivity());
  const item = activity.find(a => a.projectId === X.projectId);
  assert.deepEqual(item.turns, []);
  trace.jobs = item.jobs;
  assert.equal(item.jobs.length, 3);
  for (const task of stages) {
    const job = item.jobs.find(j => j.id === task.id);
    assert.equal(job.status, task.status);
    assert.equal(job.jobPhase, task.phase);
  }
  if (!recover) {
    await open(page);
    const row = page.locator(
      '[data-project="' + X.projectId + '"] [data-job="' + tasks[2] + '"][data-status="confirm"]',
    );
    await row.waitFor({ state: 'visible', timeout });
    trace.unconfirmed = await row.textContent();
    assert.match(trace.unconfirmed, /Submission unconfirmed/);
    assert.equal(await row.locator('button').count(), 0);
    await page.getByTestId('task-center-toggle').click({ timeout });
  }
  trace.phases.push('interruptAndRecover');
  await page.evaluate(id => window.studio.selectProject(id), X.projectId);
  const { bindingId } = await bind(call, X.projectId);
  assert.notEqual(bindingId, X.bindingId);
  if (recover) await main('startStudio');
  try {
    const answer = await raw('create_from_nodes', {
      bindingId,
      nodeIds: media,
      unplacedNodeIds: media,
      order: 'input',
      compositionWidth: 320,
      compositionHeight: 180,
      title: 'probe edit',
    });
    if (!recover) {
      assert.ok(answer.isError);
      trace.blocked = body(answer);
      assert.match(JSON.stringify(trace.blocked), /unplacedNodeIds.*image-3/);
      assert.deepEqual(await state(root, trace, server), trace.reconciled);
      assert.deepEqual(await proofFiles(root), []);
      assert.equal(logOf(await events(), 'render').length, 0);
      return { pid, events: await events() };
    }
    return await publish(root, env, trace, bindingId, ok(answer));
  } catch (e) {
    if (recover) await main('stopStudio').catch(() => {});
    throw e;
  }
}

async function publish(root, env, trace, bindingId, created) {
  const { app, pid, until, call, raw, events, interrupt } = env;
  const { X } = trace;
  const main = mainCall(app);
  trace.created = created;
  assert.equal(created.placed, 0);
  assert.equal(created.unplaced, 3);
  assert.deepEqual(created.skipped, []);
  const editNodeId = created.nodeId;
  X.filmId = (await disk(root, X)).nodes.find(n => n.id === editNodeId).edit.projectId;
  const folder = path.join(dir(root, X), 'assets');
  const hashes = new Map();
  for (const name of await readdir(folder))
    if (name.endsWith('.png')) hashes.set(digest(await readFile(path.join(folder, name))), name);
  assert.equal(hashes.size, 3);
  const clips = trace.reconciled.tasks.map(({ sha }, i) => {
    assert.ok(hashes.has(sha));
    return {
      op: 'insert',
      clip: { src: 'assets/' + hashes.get(sha), time: [0, 0.4] },
      at: i * 0.4,
      track: i === 0 ? { insert: 0 } : 0,
    };
  });
  const initial = await call('read_edit', { bindingId, editNodeId });
  const edit = await call('apply_edit', {
    bindingId,
    editNodeId,
    base: initial.rev,
    operationId: randomUUID(),
    ops: [{ op: 'stage', w: 320, h: 180 }, ...clips],
  });
  assert.ok(edit.rev && edit.rev !== initial.rev);
  const request = (trace.request = {
    projectId: X.projectId,
    nodeId: editNodeId,
    base: edit.rev,
    exportId: randomUUID(),
  });
  await main('hold', 'exportPublished');
  let killed;
  try {
    const pending = raw('export_edit', { bindingId, editNodeId, base: edit.rev, operationId: request.exportId }).then(
      r => ({ value: body(r) }),
      e => ({ lost: e.name, code: e.code }),
    );
    await Promise.race([
      until('exportPublished'),
      pending.then(result => assert.fail('Missed interruption ' + JSON.stringify(result))),
    ]);
    const cold = await disk(root, X);
    const [proof] = await proofFiles(root);
    trace.saved = {
      status: proof.status,
      sha: proof.artifact.sha256,
      versions: versions(cold),
      revision: cold.revision,
    };
    assert.equal(proof.status, 'built');
    assert.equal(rows(cold).length, 1);
    assert.deepEqual(counts(await events(), cold), { requests: 1, writes: 1, versions: 1 });
    await main('stopStudio');
    killed = await interrupt('published');
    trace.transport = await pending;
    assert.ok(trace.transport.lost);
    assert.equal(trace.transport.code, -32000, 'Original MCP connection closed without a reply');
    return { pid, interrupted: killed };
  } finally {
    if (!killed) await main('resume', 'exportPublished');
  }
}

async function audit(root, env, trace) {
  const { app, page, pid, events, until } = env;
  const main = mainCall(app);
  const { X, request, saved } = trace;
  await until('scanDone');
  trace.staleAgain = await oldScope(env, trace, X.projectId);
  await main('startStudio');
  try {
    const before = await disk(root, X);
    assert.equal(before.revision, saved.revision);
    const query = action => page.evaluate(r => window.studio.videoEditor(r), { action, ...request });
    const first = await query('inspect_export');
    trace.replays = [first, ...(await Promise.all([query('resume_export'), query('resume_export')]))];
    for (const replay of trace.replays) {
      assert.equal(replay.status, 'published');
      assert.equal(replay.committed, true);
      assert.equal(replay.exportId, request.exportId);
      assert.equal(replay.duplicate, true);
      assert.equal(replay.assetId, saved.versions[0]);
      assert.equal(replay.version, 1);
      assert.equal(replay.revision, 'timeline:v2:' + request.base);
    }
    const after = await disk(root, X);
    assert.deepEqual(after, before);
    assert.deepEqual(versions(after), saved.versions);
    assert.equal(rows(after).length, 1);
    const { path: file } = after.assets[saved.versions[0]];
    assert.ok(file.startsWith(root + path.sep));
    const sha = digest(await readFile(file));
    assert.equal(sha, saved.sha);
    const video = execFileSync(
      '/opt/homebrew/bin/ffmpeg',
      ['-nostdin', '-v', 'error', '-xerror', '-i', file, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
      { env: { HOME: root, TMPDIR: root, PATH: '/usr/bin:/bin' }, timeout: 5000, maxBuffer: 8 * 1024 * 1024 },
    );
    const stride = 320 * 180 * 3;
    assert.equal(video.length, 36 * stride);
    const green = Array.from({ length: 36 }, (_, i) => video[i * stride + (90 * 320 + 160) * 3 + 1]);
    trace.movie = { sha, green };
    green.forEach((v, i) => assert.ok(Math.abs(v - (1 + Math.floor(i / 12)) * 23) <= 6, JSON.stringify(green)));
    const observed = await events();
    assert.deepEqual(
      observed.filter(e => ['render', 'publicationRequested', 'worker', 'commit'].includes(e.type)),
      [],
    );
    return { pid, events: observed };
  } finally {
    await main('stopStudio');
  }
}

async function exercise(spec, root, server, trace) {
  const recover = spec.params.variant === 'recover';
  const hosts = [];

  async function launch(mode, scenario) {
    await writeFile(path.join(root, 'offline-orders.json'), JSON.stringify({ id: spec.id, port: server.port, mode }));
    const host = await run(root, false, env => scenario(root, env, trace, server, recover));
    assert.ok(!hosts.some(h => h.pid === host.pid));
    const observed = host.interrupted?.events ?? host.events;
    hosts.push({ pid: host.pid, events: observed });
    if (host.interrupted) {
      const { point, pid, owner, exit, stoppedAt } = host.interrupted;
      trace.stops.push({ point, pid, owner, exit, stoppedAt });
    }
  }

  await launch('start', seed);
  trace.cold = await state(root, trace, server);
  assert.deepEqual(trace.cold, trace.before);
  if (recover) await setupBrowser(root);
  await launch('restart', restart);
  if (recover) await launch('audit', audit);
  trace.final = await state(root, trace, server);
  assert.deepEqual(trace.final.tasks, trace.reconciled.tasks);
  assert.equal(digest(JSON.stringify(await disk(root, trace.Y))), trace.guard);
  const events = hosts.flatMap(h => h.events);
  assert.deepEqual(
    logOf(events, 'issued').map(e => e.turnId),
    [trace.X.turnId],
  );
  assert.deepEqual(
    logOf(events, 'access').filter(e => e.target && e.target !== trace.X.projectId),
    [],
  );
  assert.ok(logOf(events, 'access').some(e => e.tool === 'create_from_nodes' && e.target === trace.X.projectId));
  assert.deepEqual(
    logOf(events, 'worker').filter(e => e.projectId !== trace.X.projectId),
    [],
  );
  assert.deepEqual(
    logOf(hosts[0].events, 'worker').map(e => e.taskId),
    trace.tasks,
  );
  assert.deepEqual(
    logOf(hosts[1].events, 'worker')
      .map(e => e.taskId)
      .sort(),
    trace.tasks.slice(1, recover ? 3 : 2).sort(),
  );
  assert.equal(logOf(events, 'publicationReturned').length, recover ? 1 : 0);
  assert.equal(logOf(events, 'validatedForImport').length, recover ? 1 : 0);
  const accepted = byKey(server, 'accepted');
  const settled = byKey(server, 'settled');
  assert.deepEqual(
    accepted.map(a => a.key),
    trace.tasks,
  );
  assert.deepEqual(
    byKey(server, 'lostAck').map(a => a.key),
    [trace.tasks[2]],
  );
  assert.deepEqual(
    byKey(server, 'lookup').map(a => a.key),
    recover ? [trace.tasks[2]] : [],
  );
  const delivered = trace.final.tasks.filter(t => t.status === 'succeeded').map(t => t.remote);
  assert.deepEqual(settled.map(e => e.requestId).sort(), delivered);
  assert.deepEqual(
    byKey(server, 'result')
      .map(e => e.requestId)
      .sort(),
    delivered,
  );
  for (const ref of delivered) {
    const parts = byKey(server, 'download').filter(r => r.requestId === ref);
    assert.equal(parts.length, 2);
    assert.deepEqual(
      parts.map(e => e.offset),
      [0, parts[0].size],
    );
    assert.equal(parts[0].size + parts[1].size, server.blobs.get(ref).length);
  }
  const p = await disk(root, trace.X);
  const publishes = (trace.publishes = counts(hosts[1].events, p));
  assert.equal(publishes.requests, publishes.versions);
  assert.equal(publishes.writes, publishes.versions);
  assert.equal(logOf(events, 'render').length, publishes.versions);
  if (recover) assert.deepEqual(logOf(events, 'render')[0].sources.sort(), trace.final.tasks.map(t => t.sha).sort());
  trace.phases.push('checkPublication');
  trace.hosts = hosts.map(h => ({
    pid: h.pid,
    selection: logOf(h.events, 'selection').map(e => e.projectId),
    workers: logOf(h.events, 'worker'),
    scans: logOf(h.events, 'startupScan'),
    issued: logOf(h.events, 'issued'),
    tools: [...new Set(logOf(h.events, 'access').map(e => e.tool))],
    nativeFocus: logOf(h.events, 'nativeFocus').length,
  }));
  const A = trace.X.projectId,
    B = trace.Y.projectId;
  const selections = [[A, B], [B, A], [A]];
  const unrequested = trace.hosts.filter(
    (h, i) => JSON.stringify(h.selection) !== JSON.stringify(selections[i]) || h.nativeFocus > 0,
  );
  trace.global = {
    crossProjectAccess: events.filter(e => e.type === 'access' && e.target && e.target !== e.projectId).length,
    unauthorizedWrites: hosts
      .slice(1)
      .flatMap(h => logOf(h.events, 'commit'))
      .filter(e => e.projectId !== A).length,
    unrequestedNavigation: unrequested.length,
    duplicateCharges: settled.length - new Set(settled.map(e => e.requestId)).size,
  };
  trace.facts = {
    createRequests: byKey(server, 'create').length,
    accepted: accepted.length,
    unknown: trace.final.tasks.filter(t => t.phase === 'submit_unknown').length,
    publications: rows(p).length,
  };
  assert.deepEqual(trace.phases, spec.phases);
  assert.deepEqual(trace.facts, spec.expect);
  assert.deepEqual(trace.global, design.globalExpect);
}

await mkdir('.local-data', { recursive: true });
const cases = design.cases.filter(
  c => c.group === 'S01' && (process.argv.length === 2 || process.argv.slice(2).includes(c.id)),
);
assert.ok(cases.length);
const failures = [];
for (const spec of cases) {
  const root = await profile();
  const server = await platform(spec.id);
  const trace = { id: spec.id, phases: [], tasks: [], ledger: server.ledger, port: server.port, stops: [] };
  try {
    try {
      await exercise(spec, root, server, trace);
    } finally {
      await server.close();
    }
    console.log(JSON.stringify({ ...trace, passed: true }));
  } catch (error) {
    failures.push(spec.id);
    console.error(JSON.stringify({ ...trace, passed: false }), error);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
assert.deepEqual(failures, []);
