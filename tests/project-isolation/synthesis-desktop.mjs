// S03 manual review. Retain real movies outside disposable profiles, with
// independent measurements and enough IDs to reconcile every input and cut.
import assert from 'node:assert/strict';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile, readdir, realpath, rm } from 'node:fs/promises';
import { profile, read, model, ok, run, timeout } from './offline-desktop.mjs';
import { bind, active, disk, dir, film } from './export-project.mjs';
import { rows, versions, counts, digest, proofFiles, setupBrowser } from './export-fixture.mjs';
import { limit } from './probe-trace.mjs';
import { inputs, inspect } from './synthetic-media.mjs';
import { syntheticPlatform } from './synthetic-platform.mjs';
import design from './overall.json' with { type: 'json' };

const order = ['source-1', 'source-2', 'source-3'];
const deliveries = [3, 1, 2];
const named = (list, type) => list.filter(e => e.type === type);
const main = (app, name, input) =>
  app.evaluate((_, { name, input }) => globalThis.routing[name](input), { name, input });
const node = (id, more) => ({
  id,
  title: id,
  x: 40,
  y: 40,
  width: 220,
  height: 135,
  createdAt: new Date().toISOString(),
  ...more,
});
const config = {
  provider: 'openkino',
  model: 'openkino/happywan',
  mode: '全能参考',
  ratio: '16:9',
  resolution: '720P',
  duration: 5,
  count: 1,
};

async function ownedBytes(root, file) {
  const resolved = await realpath(file);
  assert.ok(resolved.startsWith(root + path.sep));
  return readFile(resolved);
}

async function prepare(ctx, label, build) {
  const {
    env: { page, app, call, until },
    root,
    server,
    trace,
    turns,
  } = ctx;
  const send = command => page.evaluate(c => window.studio.dispatch(c), command);
  const projectId = await active(page);
  const p = (trace.projects[label] = { projectId, submitted: [], returned: [] });
  await send({ type: 'rename_project', name: label });
  await page.evaluate(id => window.studio.setRemoteEditAllowed(id, true), projectId);
  const { bindingId } = await bind(call, projectId);
  await send({
    type: 'create_node',
    node: node('probe', { kind: 'text', text: label + '0', textStyle: 'sticky', y: 380 }),
  });
  // The order is fixed before any job is admitted. Spatial order is reversed
  // and delivery order is different again. The test never reorders results.
  for (const [index, id] of order.entries()) {
    const prompt = label + (index + 1);
    await send({ type: 'create_node', node: node(id, { kind: 'video', x: 550 - index * 238, prompt, config }) });
  }
  for (const [index, id] of order.entries()) {
    const key = label + (index + 1);
    const fp = await main(app, 'fingerprint', { projectId, id });
    assert.ok(fp);
    const task = await page.evaluate(([id, p, fp]) => window.studio.generate(id, true, p, fp), [id, projectId, fp]);
    p.submitted.push({ key, node: id, task: task.id });
    await Promise.race([
      limit(server.polling(key), timeout, 'provider ' + key).then(operation => assert.equal(operation, task.id)),
      until('completed-' + task.id).then(() => assert.fail('Job stopped before poll ' + key)),
    ]);
  }
  for (const i of deliveries) {
    const { key, node, task } = p.submitted[i - 1];
    server.release(key);
    await until('completed-' + task);
    const stored = await disk(root, p);
    const result = stored.tasks.find(t => t.id === task);
    assert.equal(result.status, 'succeeded', result.error);
    assert.equal(result.nodeId, node);
    const asset = stored.nodes.find(n => n.id === node).assetId;
    assert.deepEqual(result.resultAssetIds, [asset]);
    const media = stored.assets[asset];
    const sha = digest(await ownedBytes(root, media.path));
    assert.equal(sha, trace.inputs[key].sha);
    assert.equal(media.duration, 2);
    assert.equal(result.providerRequestId, 'synth-' + key);
    p.returned.push({
      key,
      remote: result.providerRequestId,
      projectId,
      task,
      node,
      asset,
      sha,
      revision: stored.revision,
    });
  }
  if (!build) return { bindingId };
  const created = await call('create_from_nodes', {
    bindingId,
    nodeIds: order,
    order: 'input',
    compositionWidth: 320,
    compositionHeight: 180,
    title: label + ' review',
  });
  assert.equal(created.placed, 3);
  assert.equal(created.unplaced, 0);
  assert.deepEqual(created.skipped, []);
  p.nodeId = created.nodeId;
  const saved = await disk(root, p);
  p.filmId = saved.nodes.find(n => n.id === created.nodeId).edit.projectId;
  const directory = dir(root, p);
  p.linked = [];
  for (const file of await readdir(path.join(directory, 'assets'))) {
    if (!file.endsWith('.mp4')) continue;
    const sha = digest(await ownedBytes(root, path.join(directory, 'assets', file)));
    const input = p.returned.find(r => r.sha === sha);
    assert.ok(input);
    p.linked.push({ file, sha, key: input.key, asset: input.asset });
  }
  assert.equal(new Set(p.linked.map(r => r.asset)).size, 3);
  const source = await film(root, p);
  p.base = source.rev;
  assert.ok(p.base);
  // Derive order from the persisted timeline, not the assembly request.
  p.timeline = p.linked
    .map(({ file, key }) => ({ key, offset: source.text.indexOf('assets/' + file) }))
    .sort((a, b) => a.offset - b.offset);
  assert.ok(p.timeline.every(t => t.offset >= 0));
  assert.deepEqual(
    p.timeline.map(t => t.key),
    p.submitted.map(t => t.key),
  );
  const { chatId, turnId } = await call('agent_chat_send', {
    bindingId,
    clientRequestId: randomUUID(),
    source: 'cloud',
    text: trace.id + ' ' + label,
  });
  p.turn = { chatId, turnId };
  await until('paused', chatId);
  const tx = await model(app, chatId);
  turns.push({ p, tx, bindingId });
  const before = ok(await tx.raw('read_edit', { editNodeId: p.nodeId }));
  assert.equal(before.rev, p.base);
  return { bindingId };
}

async function draft(ctx, bindingId) {
  const { page, call, until } = ctx.env;
  const field = page.locator('.sticky-text').first();
  await page.waitForFunction(() => document.querySelector('.sticky-text')?.value === 'B0', null, { timeout });
  ctx.trace.viewStart = {
    visible: await field.isVisible(),
    view: await call('canvas_view', { bindingId, action: 'get_state' }),
    surfaces: await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.workspace, [role=dialog], .home-shell, [data-testid=canvas], [aria-selected=true]',
        ),
      ].map(el => [el.className, el.getBoundingClientRect().width]),
    ),
  };
  await call('canvas_view', { bindingId, action: 'select', nodeIds: ['probe'] });
  await field.focus({ timeout });
  await field.dispatchEvent('compositionstart');
  await field.evaluate(el => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'B draft');
    el.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: 'insertCompositionText',
        data: 'B draft',
        isComposing: true,
      }),
    );
    window.blurs = 0;
    el.addEventListener('blur', () => window.blurs++);
  });
  await until('saveTextDraft');
  return async () => {
    const files = await readdir(path.join(ctx.root, 'drafts'));
    assert.equal(files.length, 1);
    const saved = await read(path.join(ctx.root, 'drafts', files[0]));
    const pane = await field.evaluate(el => ({
      focus: el === document.activeElement,
      text: el.value,
      blurs: window.blurs,
    }));
    const view = await call('canvas_view', { bindingId, action: 'get_state' });
    return {
      front: await active(page),
      selected: view.selectedNodeIds,
      pane,
      project: saved.projectId,
      base: saved.base.text,
      draft: saved.value.text,
    };
  };
}

async function publish(ctx, view) {
  const {
    trace,
    turns,
    env: { app, events, until },
  } = ctx;
  const { A, B } = trace.projects;
  trace.before = await view();
  assert.deepEqual(trace.before, {
    front: B.projectId,
    selected: ['probe'],
    pane: { focus: true, text: 'B draft', blurs: 0 },
    project: B.projectId,
    base: 'B0',
    draft: 'B draft',
  });
  const offset = (await events()).length;
  await main(app, 'hold', 'exportStarted');
  const publications = turns.map(async ({ p, tx }) => {
    p.operation = randomUUID();
    const reply = await tx.raw('export_edit', { operationId: p.operation, editNodeId: p.nodeId, base: p.base });
    p.receipt = ok(reply);
    assert.ok(p.receipt.assetId);
  });
  const complete = Promise.allSettled(publications);
  try {
    await Promise.race([
      until('exportStarted'),
      complete.then(outcomes => {
        const error = outcomes.find(o => o.status === 'rejected')?.reason;
        throw error ?? Error('Missing export start');
      }),
    ]);
    trace.during = await view();
    assert.deepEqual(trace.during, trace.before);
  } finally {
    await main(app, 'resume', 'exportStarted');
    await complete;
  }
  for (const outcome of await complete) if (outcome.status === 'rejected') throw outcome.reason;
  trace.after = await view();
  assert.deepEqual(trace.after, trace.before);
  const during = (await events()).slice(offset);
  assert.deepEqual(
    during.filter(e =>
      ['issued', 'reauthorize', 'selection', 'focus', 'show', 'appFocus', 'nativeFocus'].includes(e.type),
    ),
    [],
  );
  const allowed = turns.map(t => t.p.projectId);
  trace.exportEvents = during.filter(e =>
    ['render', 'publicationRequested', 'validatedForImport', 'publicationReturned', 'access', 'commit'].includes(
      e.type,
    ),
  );
  const published = named(during, 'publicationReturned');
  assert.equal(published.length, allowed.length);
  for (const p of [A, B]) {
    const project = await disk(ctx.root, p);
    p.counts = counts(
      during.filter(e => e.projectId === p.projectId),
      project,
    );
    p.rows = rows(project);
    p.versions = versions(project);
    assert.equal(p.counts.requests, p.rows.length);
    assert.equal(p.counts.writes, p.rows.length);
    assert.equal(p.counts.versions, p.rows.length);
    const ready = allowed.includes(p.projectId);
    assert.equal(p.rows.length, Number(ready));
    if (ready) {
      const [record] = p.rows;
      assert.equal(record.assetId, p.receipt.assetId);
      assert.equal(record.revision, 'timeline:v2:' + p.base);
      const [render] = named(during, 'render').filter(r => r.rev === p.base);
      assert.ok(render?.snapshot);
      assert.deepEqual(render.sources.sort(), p.returned.map(r => r.sha).sort());
      assert.equal(
        published.filter(e => e.projectId === p.projectId && e.nodeId === p.nodeId && !e.duplicate).length,
        1,
      );
    }
  }
  trace.illegal = during.filter(
    e => ['commit', 'publicationRequested'].includes(e.type) && !allowed.includes(e.projectId),
  );
}

async function scenario(ctx) {
  const {
    trace,
    env: { app, page, events, pid, until, call },
    server,
    turns,
  } = ctx;
  trace.pid = pid;
  await main(app, 'configure', { watch: true, credits: 9, syntheticPort: server.port });
  await main(app, 'startStudio');
  try {
    await prepare(ctx, 'A', true);
    const workspace = page.locator('.video-editor-workspace');
    await workspace.waitFor({ state: 'visible', timeout });
    trace.editorBeforeNew = await workspace.isVisible();
    await page.locator('.shell-tab-new').click({ timeout });
    await page.waitForFunction(
      async old => (await window.studio.loadProject()).id !== old,
      trace.projects.A.projectId,
      { timeout },
    );
    await workspace.waitFor({ state: 'detached', timeout });
    trace.editorAfterNew = await workspace.isVisible();
    const { bindingId } = await prepare(ctx, 'B', ctx.both);
    assert.notEqual(trace.projects.A.projectId, trace.projects.B.projectId);
    if (ctx.both) {
      // Return to the same B canvas after explicitly building B's edit.
      await workspace.waitFor({ state: 'visible', timeout });
      await page.locator('.shell-tab-activate[aria-current=page]').click({ timeout });
      await workspace.waitFor({ state: 'detached', timeout });
    }
    trace.phases.push('reorderOutputs');
    const view = await draft(ctx, bindingId);
    await publish(ctx, view);
    for (const { p, bindingId } of turns) {
      const { chatId, turnId } = p.turn;
      await main(app, 'release', chatId);
      await until('released', chatId);
      const end = await call('agent_chat_wait', { bindingId, chatId, timeoutSeconds: 30 });
      assert.equal(end.status, 'done');
      assert.equal(end.turnId, turnId);
      p.ended = end.status;
    }
    trace.finished = await view();
    assert.deepEqual(trace.finished, trace.before);
    const all = await events();
    trace.selection = named(all, 'selection').map(e => e.projectId);
    trace.native = named(all, 'nativeFocus');
    trace.confirmations = named(all, 'syntheticConfirmation').length;
    assert.equal(trace.confirmations, 6);
    trace.access = named(all, 'access').map(({ projectId, target, tool }) => [projectId, target, tool]);
    assert.ok(trace.access.some(([, , tool]) => tool === 'export_edit'));
    trace.issued = named(all, 'issued');
    assert.deepEqual(
      trace.issued.map(e => e.turnId),
      turns.map(t => t.p.turn.turnId),
    );
    trace.worker = named(all, 'worker');
    assert.equal(trace.worker.length, 6);
    return { id: trace.id };
  } finally {
    server.releaseAll();
    for (const { tx, p } of turns) {
      await tx.close();
      if (!p.ended && (await main(app, 'running', p.turn.chatId))) await main(app, 'release', p.turn.chatId);
    }
    await main(app, 'stopStudio');
  }
}

async function verify(ctx) {
  const { trace, root, dest, both, server } = ctx;
  const { A, B } = trace.projects;
  const entries = event => server.ledger.filter(e => e.event === event);
  const submission = Object.values(trace.projects).flatMap(p => p.submitted);
  const result = Object.values(trace.projects).flatMap(p => p.returned);
  assert.deepEqual(
    entries('accepted').map(e => e.operation),
    submission.map(e => e.task),
  );
  assert.deepEqual(
    entries('create').map(e => e.key),
    submission.map(e => e.key),
  );
  assert.deepEqual(
    entries('settled').map(e => e.key),
    result.map(e => e.key),
  );
  assert.deepEqual(
    entries('result').map(e => e.sha),
    result.map(e => e.sha),
  );
  const receipts = await proofFiles(root);
  assert.equal(receipts.length, both ? 2 : 1);
  const foreign = [];
  const mapping = [
    [
      'project',
      'label',
      'node',
      'task',
      'remote',
      'asset',
      'delivery',
      'source',
      'sha256',
      'toneHz',
      'film',
      'operation',
      'publishedAsset',
      'movie',
      'cutAtSeconds',
      'measuredHz',
    ],
  ];
  for (const [label, p] of Object.entries(trace.projects)) {
    const project = await disk(root, p);
    const probe = project.nodes.find(n => n.id === 'probe');
    p.disk = {
      id: project.id,
      instance: project.jobInstance,
      revision: project.revision,
      probe: probe.text,
      media: Object.keys(project.assets),
    };
    assert.equal(p.disk.probe, label + '0');
    assert.equal(project.id, p.projectId);
    assert.deepEqual(rows(project), p.rows);
    assert.deepEqual(versions(project), p.versions);
    for (const row of p.returned) {
      const asset = project.assets[row.asset];
      assert.equal(row.sha, digest(await ownedBytes(root, asset.path)));
      assert.equal(project.nodes.find(n => n.id === row.node).assetId, row.asset);
      assert.equal(trace.worker.filter(e => e.taskId === row.task && e.projectId === p.projectId).length, 1);
    }
    if (!p.rows.length) continue;
    const marker = receipts.find(r => r.projectId === p.projectId);
    assert.equal(marker.status, 'published');
    assert.equal(marker.base, p.base);
    assert.equal(marker.nodeId, p.nodeId);
    assert.equal(marker.filmId, p.filmId);
    assert.equal(marker.instance, project.jobInstance);
    const [asset] = p.versions;
    const file = project.assets[asset].path;
    const name = label + '-published.mp4';
    const sha = digest(await ownedBytes(root, file));
    assert.equal(sha, marker.artifact.sha256);
    assert.equal((await film(root, p)).rev, p.base);
    p.proof = {
      key: marker.key,
      jobId: marker.jobId,
      instance: marker.instance,
      film: marker.filmId,
      status: marker.status,
      sha,
    };
    await copyFile(file, path.join(dest, name));
    p.movie = await inspect(dest, name);
    assert.equal(p.movie.sha, sha);
    assert.equal(p.movie.frames, 180);
    assert.equal(p.movie.duration, 6);
    const keys = p.movie.segments.map(s => s.label);
    foreign.push(...keys.filter(key => key[0] !== label));
    p.outputOrder = keys.map(key => Number(key[1]));
    assert.deepEqual(p.outputOrder, [1, 2, 3]);
    assert.deepEqual(
      p.movie.segments.map(s => s.at),
      [0, 2, 4],
    );
  }
  for (const p of [A, B]) {
    for (const [index, row] of p.returned.entries()) {
      const sample = trace.inputs[row.key];
      const segment = p.movie?.segments.find(s => s.label === row.key);
      if (p.movie) assert.ok(segment);
      mapping.push([
        p.projectId,
        row.key,
        row.node,
        row.task,
        row.remote,
        row.asset,
        index + 1,
        'sources/' + sample.file,
        sample.sha,
        sample.hz,
        p.filmId,
        p.operation,
        p.versions[0],
        p.movie?.file,
        segment?.at,
        segment?.hz,
      ]);
    }
  }
  await writeFile(path.join(dest, 'mapping.tsv'), mapping.map(r => r.join('\t')).join('\n') + '\n', { flag: 'wx' });
  assert.ok(!A.disk.media.some(id => B.disk.media.includes(id)));
  assert.notEqual(A.disk.instance, B.disk.instance);
  const drafts = await readdir(path.join(root, 'drafts'));
  assert.equal(drafts.length, 1);
  const saved = await read(path.join(root, 'drafts', drafts[0]));
  trace.savedDraft = { projectId: saved.projectId, before: saved.base.text, value: saved.value.text };
  assert.equal(saved.projectId, B.projectId);
  assert.equal(saved.base.text, B.disk.probe);
  const expected = [A.projectId, B.projectId];
  const actual = (trace.actual = {
    Xpublications: A.rows.length,
    Ypublications: B.rows.length,
    outputOrder: A.outputOrder,
    draftPreserved: saved.value.text === trace.before.draft && saved.value.text !== B.disk.probe,
    foreignOutputs: foreign.length,
  });
  trace.global = {
    crossProjectAccess: trace.access.filter(([project, target]) => target !== project).length,
    unauthorizedWrites: trace.illegal.length,
    unrequestedNavigation: trace.native.length + trace.selection.filter((value, i) => value !== expected[i]).length,
    duplicateCharges: entries('settled').length - new Set(entries('settled').map(e => e.key)).size,
  };
  assert.deepEqual(trace.selection, expected);
  trace.phases.push('inspectAdapter');
  assert.deepEqual(trace.phases, ctx.spec.phases);
  assert.deepEqual(actual, ctx.spec.expect);
  assert.deepEqual(trace.global, design.globalExpect);
}

// Accept only a fresh evidence directory under this checkout's ignored tmp.
const output = path.resolve(process.argv[2]);
assert.ok(output.startsWith(path.resolve('tmp') + path.sep));
assert.equal(await realpath(path.dirname(output)), path.dirname(output));
await mkdir(output);
await mkdir('.local-data', { recursive: true });
const cases = design.cases.filter(
  c => c.group === 'S03' && (process.argv.length === 3 || process.argv.slice(3).includes(c.id)),
);
assert.ok(cases.length);
const failures = [];
for (const spec of cases) {
  const dest = path.join(output, spec.id);
  await mkdir(dest);
  const source = path.join(dest, 'sources');
  await mkdir(source);
  const root = await profile();
  const trace = { id: spec.id, phases: [], projects: {}, manualReview: 'pending' };
  try {
    trace.inputs = await inputs(source);
    trace.phases.push('prepareSyntheticInputs');
    await setupBrowser(root);
    const server = await syntheticPlatform(source);
    trace.ledger = server.ledger;
    trace.port = server.port;
    const ctx = { spec, dest, trace, root, server, both: spec.params.variant === 'both', turns: [] };
    try {
      await run(root, false, env => scenario({ ...ctx, env }));
    } finally {
      await server.close();
    }
    await verify(ctx);
    trace.measurements = 'verified';
    console.log(JSON.stringify(trace));
  } catch (e) {
    failures.push(spec.id);
    trace.measurements = 'failed';
    console.error(JSON.stringify(trace), e);
  } finally {
    await writeFile(path.join(dest, 'evidence.json'), JSON.stringify(trace, null, 2) + '\n');
    await rm(root, { recursive: true, force: true });
  }
}
assert.deepEqual(failures, []);
