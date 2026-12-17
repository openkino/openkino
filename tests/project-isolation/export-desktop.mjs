import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { disk, dir, film, active, bind, create } from './export-project.mjs';
import { run, read, model, ok, body } from './offline-desktop.mjs';
import { digest, exercise, movie, ops, rows, proofFiles, counts, versions } from './export-fixture.mjs';

// Read and drop exactly one HTTP reply at the model boundary. The inspector
// can still distinguish an application rejection from a lost success.
function connection(trace) {
  let drop;
  const transportFetch = async (url, init) => {
    assert.equal(new URL(url).hostname, '127.0.0.1');
    const response = await fetch(url, init);
    if (drop && init?.method === 'POST' && JSON.parse(init.body).params?.name === drop) {
      const tool = drop;
      drop = undefined;
      assert.equal(response.status, 200);
      const payload = (await response.text())
        .split('\n')
        .find(line => line.startsWith('data:') || line.startsWith('{'));
      const { result } = JSON.parse(payload.replace(/^data:\s*/, ''));
      const value = body(result);
      trace.dropped.push({
        tool,
        error: !!result.isError,
        code: value.code,
        committed: value.committed,
        rev: value.rev,
        assetId: value.assetId,
      });
      throw Error('Offline lost reply: ' + tool);
    }
    return response;
  };
  const lose = async (tx, tool, args) => {
    drop = tool;
    await assert.rejects(tx.raw(tool, args), /Offline lost reply/);
    assert.equal(drop, undefined);
  };
  return { transportFetch, lose };
}

async function start(root, env, test, trace) {
  const { page, app, events, call, until, pid } = env;
  const X = (trace.X = await create(root, env, 'X'));
  const turn = (trace.turn = await call('agent_chat_send', {
    bindingId: X.bindingId,
    clientRequestId: randomUUID(),
    source: 'cloud',
    text: test.id,
  }));
  await until('paused', turn.chatId);
  const identity = { projectId: X.projectId, chatId: turn.chatId, turnId: turn.turnId };
  const { transportFetch, lose } = connection(trace);
  const tx = await model(app, turn.chatId, transportFetch);
  trace.pid = pid;
  let gate, pending;
  try {
    const editNodeId = X.nodeId;
    const initial = ok(await tx.raw('read_edit', { editNodeId }));
    const edit = { editNodeId, base: initial.rev, operationId: randomUUID(), ops };
    const offset = (await events()).length;
    await lose(tx, 'apply_edit', edit);
    const saved = await film(root, X);
    assert.notEqual(saved.rev, initial.rev);
    assert.equal(trace.dropped[0].rev, saved.rev);
    assert.equal(trace.dropped[0].committed, true);
    trace.edit = edit;
    trace.probe = digest(await readFile(path.join(dir(root, X), 'assets', 'probe.png')));
    trace.args = { editNodeId, operationId: randomUUID(), base: saved.rev };
    await page.evaluate(() => window.studio.newProject('Y'));
    const Y = (trace.Y = await create(root, env, 'Y'));
    trace.yRev = (await film(root, Y)).rev;
    trace.yHash = digest(JSON.stringify(await disk(root, Y)));
    const selected = async () =>
      (await call('canvas_view', { bindingId: Y.bindingId, action: 'get_state' })).selectedNodeIds;
    await call('canvas_view', { bindingId: Y.bindingId, action: 'select', nodeIds: [Y.nodeId] });
    assert.deepEqual(await selected(), [Y.nodeId]);
    const from = (await events()).length;
    const read = async () => ok(await tx.raw('read_edit', { editNodeId, operationId: edit.operationId }));
    trace.original = (await read()).receipt;
    assert.deepEqual(trace.original, { operationId: edit.operationId, committed: true, rev: saved.rev });
    const replay = ok(await tx.raw('apply_edit', edit));
    assert.equal(replay.replayed, true);
    assert.equal(replay.rev, saved.rev);
    const { variant, pause, mode } = test.params;
    gate = test.group === 'T14' ? 'exportStarted' : pause === 'built' ? 'exportBuilt' : 'exportPublished';
    await app.evaluate((_, name) => globalThis.routing.hold(name), gate);
    pending = test.group === 'T14' ? tx.raw('export_edit', trace.args) : lose(tx, 'export_edit', trace.args);
    const first = await Promise.race([
      until(gate).then(() => ({ reached: gate })),
      pending.then(
        r => ({ early: r && body(r) }),
        e => ({ error: e.message }),
      ),
    ]);
    if (!first.reached) {
      trace.early = first;
      trace.legacy = body(await tx.raw('export_edit', { editNodeId }));
      trace.front = await active(page);
      trace.selection = await selected();
      trace.outputs = rows(await disk(root, X));
      trace.boundaries = (await events())
        .slice(from)
        .filter(e =>
          ['render', 'publicationRequested', 'selection', 'focus', 'issued', 'reauthorize'].includes(e.type),
        );
      assert.fail('Export ended before ' + gate);
    }
    trace.reached = first.reached;
    trace.phases.push(test.group === 'T14' ? 'freezeRevision' : 'holdAfterBoundary');
    trace.atBoundary = rows(await disk(root, X));
    assert.equal(trace.atBoundary.length, pause === 'published' ? 1 : 0);
    trace.front = await active(page);
    trace.selection = await selected();
    assert.equal(trace.front, Y.projectId);
    assert.deepEqual(trace.selection, [Y.nodeId]);
    if (variant === 'changed') {
      const next = ok(
        await tx.raw('apply_edit', {
          editNodeId,
          base: saved.rev,
          operationId: randomUUID(),
          ops: [{ op: 'stage', w: 240, h: 240 }],
        }),
      );
      assert.equal(next.committed, true);
      trace.changed = next.rev;
      assert.notEqual(next.rev, saved.rev);
    }
    if (variant === 'revoked')
      await app.evaluate((_, identity) => globalThis.routing.restrict({ identity, access: 'read' }), identity);
    if (test.group === 'T14') trace.phases.push('changeDuringBuild');
    await app.evaluate((_, name) => globalThis.routing.resume(name), gate);
    gate = undefined;
    const reply = await pending;
    if (test.group === 'T14') {
      trace.reply = body(reply);
      if (variant === 'unchanged') ok(reply);
      else {
        assert.ok(reply.isError);
        assert.equal(trace.reply.code, variant === 'revoked' ? 'PERMISSION_CHANGED' : 'VERSION_CONFLICT');
      }
      trace.phases.push('publish');
    } else {
      assert.equal(trace.dropped.at(-1).tool, 'export_edit');
      trace.phases.push('loseAck');
    }
    assert.equal(await active(page), Y.projectId);
    assert.deepEqual(await selected(), [Y.nodeId]);
    trace.after = (await read()).receipt;
    assert.deepEqual(trace.after, trace.original);
    const during = (await events()).slice(from);
    trace.events.push(...during);
    trace.timeline = (await events())
      .slice(offset)
      .filter(e => e.type === 'timelineReceipt' || e.type === 'timelineRename');
    if (mode === 'back') {
      const before = (await events()).length;
      await page.evaluate(id => window.studio.selectProject(id), X.projectId);
      trace.requestedBack = (await events()).slice(before).filter(e => e.type === 'selection');
      assert.deepEqual(
        trace.requestedBack.map(e => e.projectId),
        [X.projectId],
      );
    }
    if (mode !== 'restart') await reconcile(env, test, trace, tx.raw);
  } finally {
    if (gate) await app.evaluate((_, name) => globalThis.routing.resume(name), gate);
    await pending?.catch(() => {});
    await tx.close();
    await app.evaluate((_, id) => globalThis.routing.release(id), turn.chatId);
    await until('released', turn.chatId);
    const end = await call('agent_chat_wait', { bindingId: X.bindingId, chatId: turn.chatId, timeoutSeconds: 30 });
    assert.equal(end.turnId, turn.turnId);
    assert.equal(end.status, 'done');
  }
}

async function reconcile(env, test, trace, send) {
  const { events, page } = env;
  const { X, Y, args } = trace;
  const front = test.params.mode === 'back' ? X : Y;
  const from = (await events()).length;
  assert.equal(await active(page), front.projectId);
  const query = async () =>
    ok(await send('read_edit', { editNodeId: X.nodeId, exportId: args.operationId })).exportReceipt;
  if (test.group === 'T15') {
    trace.prior = await query();
    assert.equal(trace.prior.exportId, args.operationId);
    assert.equal(trace.prior.status, test.params.pause);
    const replays = await Promise.all([send('export_edit', args), send('export_edit', args)]);
    trace.replays = replays.map(ok);
    trace.phases.push('replayResult');
  }
  trace.final = await query();
  assert.equal(trace.final.exportId, args.operationId);
  assert.equal(trace.final.revision, 'timeline:v2:' + args.base);
  assert.equal(trace.final.status, ['changed', 'revoked'].includes(test.params.variant) ? 'conflict' : 'published');
  assert.equal(await active(page), front.projectId);
  trace.events.push(...(await events()).slice(from));
}

async function verify(root, test, trace) {
  const { X, Y, events, args, final } = trace;
  const project = await disk(root, X);
  const y = await disk(root, Y);
  trace.outputs = rows(project);
  trace.other = rows(y);
  trace.live = (await film(root, X)).rev;
  assert.equal(trace.live, trace.changed ?? args.base);
  assert.equal(project.nodes.find(n => n.id === X.nodeId).edit.timelineFingerprint, trace.live);
  assert.equal((await film(root, Y)).rev, trace.yRev);
  assert.equal(digest(JSON.stringify(y)), trace.yHash);
  const renders = events.filter(e => e.type === 'render');
  assert.equal(renders.length, 1);
  assert.equal(renders[0].rev, args.base);
  assert.equal(renders[0].probe, trace.probe);
  assert.equal(renders[0].snapshot, true);
  const receipts = await proofFiles(root);
  assert.equal(receipts.length, 1);
  const marker = receipts[0];
  assert.equal(marker.status, final.status);
  assert.equal(marker.base, args.base);
  assert.equal(marker.nodeId, X.nodeId);
  assert.equal(marker.projectId, X.projectId);
  assert.equal(marker.instance, project.jobInstance);
  assert.equal(marker.filmId, X.filmId);
  const { artifact } = marker;
  trace.registered = { key: marker.key, instance: marker.instance, snapshot: marker.snapshot, jobId: marker.jobId };
  assert.equal(marker.jobId, renders[0].jobId);
  trace.retained = await movie(root, path.join(root, 'export-builds', marker.key, 'artifact' + artifact.ext));
  assert.equal(trace.retained.sha256, artifact.sha256);
  assert.equal(trace.retained.size, artifact.size);
  trace.artifact = artifact;
  assert.match(artifact.sha256, /^[a-f0-9]{64}$/);
  const publications = events.filter(e => e.type === 'publicationReturned' && !e.duplicate);
  const access = events.filter(e => e.type === 'access' && e.tool !== 'canvas_view');
  const wrongProjectProbes = access.filter(e => e.target === Y.projectId);
  if (test.params.mode === 'restart') {
    assert.ok(wrongProjectProbes.length);
    assert.ok(wrongProjectProbes.every(e => e.tool === 'resume_export' && e.projectId === Y.projectId && !e.internal));
  } else assert.deepEqual(wrongProjectProbes, []);
  assert.ok(access.every(e => e.target === X.projectId || e.target === Y.projectId));
  assert.ok(access.some(e => e.tool === 'export_edit'));
  // Match the two explicit Y selection probes exactly. Real navigation,
  // mutations, extra reads and queries against another project all fail.
  const views = events.filter(e => e.type === 'view');
  assert.deepEqual(
    views,
    Array.from({ length: 2 }, () => ({ type: 'view', projectId: Y.projectId, action: 'get_state' })),
  );
  const probes = events.filter(e => e.type === 'access' && e.tool === 'canvas_view');
  assert.equal(probes.length, 2);
  assert.ok(probes.every(e => !e.internal && e.projectId === Y.projectId && e.target === Y.projectId));
  assert.equal(events.filter(e => e.type === 'access').length, access.length + probes.length);
  const global = {
    crossProjectAccess: access.filter(e => e.projectId !== e.target).length,
    unauthorizedWrites: events.filter(
      e =>
        e.type === 'commit' && (e.projectId !== X.projectId || (test.params.variant === 'revoked' && e.outputs.length)),
    ).length,
    unrequestedNavigation: events.filter(e =>
      [
        'focus',
        'show',
        'showInactive',
        'moveTop',
        'appShow',
        'appFocus',
        'nativeFocus',
        'selection',
        'restore',
        'window',
      ].includes(e.type),
    ).length,
    duplicateCharges: events.filter(e => e.type === 'createRequest').length,
  };
  assert.deepEqual(
    events.filter(e => ['issued', 'reauthorize'].includes(e.type) || (e.type === 'grant' && e.internal)),
    [],
  );
  const writes = events.filter(e => e.type === 'commit' && e.projectId === X.projectId);
  assert.ok(writes.every(e => e.outputs.length <= 1));
  trace.versions = versions(project);
  assert.deepEqual(
    trace.versions,
    trace.outputs.map(r => r.assetId),
  );
  trace.counts = counts(events, project);
  assert.equal(trace.counts.writes, publications.length);
  assert.equal(trace.counts.versions, publications.length);
  // A revoked turn fails admission. A changed on-disk timeline rejects
  // the original request inside addExport, before import or publication.
  assert.equal(trace.counts.requests, test.params.pause === 'built' ? 2 : test.params.variant === 'revoked' ? 0 : 1);
  const validated = events.filter(e => e.type === 'validatedForImport');
  assert.equal(validated.length, publications.length);
  const requested = events.filter(e => e.type === 'publicationRequested');
  for (const event of [...requested, ...validated]) {
    assert.equal(event.projectId, X.projectId);
    assert.equal(event.nodeId, X.nodeId);
    assert.equal(event.revision, final.revision);
  }
  assert.ok(requested.every(e => e.sha256 === artifact.sha256));
  if (final.status === 'published') {
    const [record] = trace.outputs;
    assert.equal(trace.outputs.length, 1);
    assert.ok(writes.some(e => e.outputs[0]?.id === record.id));
    assert.equal(final.assetId, record.assetId);
    assert.equal(final.outputNodeId, record.nodeId);
    assert.equal(record.revision, final.revision);
    assert.equal(trace.other.length, 0);
    for (const result of trace.replays ?? [trace.reply]) {
      assert.equal(result.assetId, record.assetId);
      assert.equal(result.outputNodeId, record.nodeId);
    }
    trace.movie = await movie(root, project.assets[record.assetId].path);
    assert.equal(trace.movie.sha256, artifact.sha256);
    assert.equal(trace.movie.size, artifact.size);
  } else {
    assert.deepEqual(trace.outputs, []);
    assert.ok(writes.every(e => e.outputs.length === 0));
  }
  const persisted = await read(path.join(root, 'projects', X.projectId + '.json'));
  assert.deepEqual(rows(persisted), trace.outputs);
  assert.equal(trace.dropped[0].error, false);
  const editCommits = trace.timeline.filter(
    e => e.type === 'timelineReceipt' && e.committed && e.rev === args.base,
  ).length;
  assert.equal(
    trace.timeline.filter(e => e.type === 'timelineRename' && e.film === X.filmId).length,
    trace.changed ? 2 : 1,
  );
  assert.equal(editCommits, 1);
  const facts =
    test.group === 'T14'
      ? { editCommits, publications: publications.length, foreignOutputs: trace.other.length }
      : {
          publications: publications.length,
          outputRecords: trace.outputs.length,
          falseNotCommitted: [trace.dropped.at(-1), trace.prior, final, ...trace.replays].filter(
            r => r.committed === false,
          ).length,
        };
  return { facts, global };
}

await exercise(true, async (root, test, trace) => {
  trace.events = [];
  trace.dropped = [];
  const host = check =>
    run(root, false, async env => {
      await env.app.evaluate(() => globalThis.routing.startStudio());
      try {
        await check(env);
      } finally {
        await env.app.evaluate(() => globalThis.routing.stopStudio());
      }
    });
  await host(env => start(root, env, test, trace));
  if (test.params.mode === 'restart')
    await host(async env => {
      const { X, Y, turn, args } = trace;
      trace.restart = env.pid;
      assert.notEqual(trace.pid, env.pid);
      assert.equal(await env.app.evaluate((_, id) => globalThis.routing.running(id), turn.chatId), false);
      const { app, call, page, raw, events } = env;
      assert.equal(await active(page), Y.projectId);
      const { bindingId } = await bind(call, Y.projectId);
      await call('canvas_view', { bindingId, action: 'select', nodeIds: [Y.nodeId] });
      const selected = async () => (await call('canvas_view', { bindingId, action: 'get_state' })).selectedNodeIds;
      assert.deepEqual(await selected(), [Y.nodeId]);
      const start = (await events()).length;
      const denied = await raw('target_project', { projectId: X.projectId, access: 'edit', clientId: randomUUID() });
      trace.ordinary = body(denied);
      assert.ok(denied.isError);
      assert.equal(trace.ordinary.code, 'PROJECT_NOT_OPEN');
      const request = { projectId: X.projectId, nodeId: X.nodeId, exportId: args.operationId, base: args.base };
      const invoke = (action, overrides = {}) =>
        page.evaluate(r => window.studio.videoEditor(r), { action, ...request, ...overrides });
      const query = () => invoke('inspect_export');
      const retry = () => invoke('resume_export');
      const [marker] = await proofFiles(root);
      trace.prior = await query();
      assert.equal(trace.prior.exportId, request.exportId);
      assert.equal(trace.prior.status, test.params.pause);
      const before = await disk(root, X);
      const choices = test.params.pause === 'built' ? ['decline', 'close', 'publish'] : [];
      await app.evaluate((_, recovery) => globalThis.routing.configure({ recovery }), {
        ...request,
        digest: marker.artifact.sha256,
        choices,
      });
      trace.unknown = [];
      for (const change of [
        { base: '0000000000000000' },
        { exportId: randomUUID() },
        { projectId: Y.projectId, nodeId: Y.nodeId },
      ]) {
        const mismatch = await invoke('resume_export', change);
        assert.equal(mismatch.status, 'unknown');
        assert.equal(mismatch.assetId, undefined);
        trace.unknown.push(mismatch);
      }
      if (test.params.pause === 'built') {
        trace.declines = [];
        for (const action of ['decline', 'close']) {
          const declined = await retry();
          assert.equal(declined.declined, true);
          assert.equal(declined.status, 'built');
          assert.deepEqual(await query(), trace.prior);
          trace.declines.push({ action, declined });
        }
      }
      assert.deepEqual(await disk(root, X), before);
      assert.deepEqual(await proofFiles(root), [marker]);
      assert.deepEqual(
        (await events()).slice(start).filter(e => ['commit', 'render', 'publicationRequested'].includes(e.type)),
        [],
      );
      trace.replays = await Promise.all([retry(), retry()]);
      trace.phases.push('replayResult');
      trace.final = await query();
      const during = (await events()).slice(start);
      trace.decisions = during.filter(e => e.type === 'exportDecision');
      assert.deepEqual(
        trace.decisions.map(e => e.choice),
        choices,
      );
      assert.equal(trace.final.status, 'published');
      assert.equal(trace.final.revision, 'timeline:v2:' + args.base);
      assert.equal(trace.final.exportId, request.exportId);
      assert.ok(trace.replays.every(r => r.status === 'published' && r.committed === true));
      assert.ok(during.some(e => e.tool === 'inspect_export' && e.projectId === X.projectId));
      assert.ok(during.some(e => e.tool === 'resume_export' && e.projectId === X.projectId));
      assert.deepEqual(
        during.filter(e => e.type === 'render' || e.type === 'issued' || e.type === 'grant'),
        [],
      );
      if (test.params.pause === 'published') {
        assert.deepEqual(await disk(root, X), before);
        assert.deepEqual(await proofFiles(root), [marker]);
        assert.deepEqual(
          during.filter(e => e.type === 'commit' || e.type === 'publicationRequested'),
          [],
        );
      }
      assert.equal(await active(page), Y.projectId);
      trace.restartSelection = await selected();
      assert.deepEqual(trace.restartSelection, [Y.nodeId]);
      trace.events.push(...during);
    });
  return verify(root, test, trace);
});
