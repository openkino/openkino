import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { readProjectFilm } from '../../packages/film/studio/server/film.mjs';
import { run, profile, read, body, ok } from './offline-desktop.mjs';

async function crash(root, point) {
  const out = path.join(root, 'writer.cjs');
  await build({
    entryPoints: ['tests/project-isolation/timeline-child.js'],
    outfile: out,
    platform: 'node',
    target: 'node22',
    bundle: true,
    packages: 'external',
    format: 'cjs',
    define: { 'import.meta.env.DEV': 'false', __OPENKINO_DISTRIBUTION__: 'false', __STUDIO_NATIVE_BUILD__: '{}' },
  });
  const child = spawn(process.execPath, [out, root, point], {
    env: {
      HOME: root,
      TMPDIR: root,
      USERPROFILE: root,
      PATH: '/usr/bin:/bin',
      NODE_PATH: path.resolve('node_modules'),
    },
    timeout: 5000,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const signal = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (_, signal) => resolve(signal));
  });
  assert.equal(signal, 'SIGKILL');
  const event = await read(path.join(root, 'boundary.json'));
  assert.equal(event.pid, child.pid);
  assert.equal(event.point, point);
  assert.equal(event.card, event.args.base);
  assert.equal(event.stage.w, point === 'pre' ? 1920 : 1280);
  assert.equal(event.rev === event.card, point === 'pre');
  console.log(JSON.stringify({ signal, ...event }));
  return event;
}

async function restart(root, event, later) {
  const { point, projectId, filmId, args } = event;
  const { operationId, editNodeId } = args;
  const film = () => readProjectFilm(path.join(root, 'films', filmId));
  const card = async () =>
    (await read(path.join(root, 'projects', projectId + '.json'))).nodes.find(n => n.id === editNodeId).edit
      .timelineFingerprint;
  const committed = point !== 'pre';
  return run(root, false, async ({ app, page, call, raw, pid, events }) => {
    assert.notEqual(pid, event.pid);
    if (later) assert.notEqual(pid, later.pid);
    assert.equal((await page.evaluate(() => window.studio.loadProject())).id, projectId);
    const before = await film();
    assert.equal(before.rev, later?.rev ?? event.rev);
    assert.equal(await card(), before.rev);
    await app.evaluate(() => globalThis.routing.startStudio());
    try {
      await page.evaluate(id => window.studio.setRemoteEditAllowed(id, true), projectId);
      const { bindingId } = await call('target_project', { projectId, clientId: randomUUID(), access: 'edit' });
      const query = await call('read_edit', { bindingId, editNodeId, operationId });
      const retry = await raw('apply_edit', { bindingId, ...args });
      const after = await film();
      const renames = (await events()).filter(e => e.type === 'timelineRename');
      console.log(
        JSON.stringify({
          point,
          pid,
          afterManual: Boolean(later),
          query: query.receipt,
          reply: body(retry),
          before: before.rev,
          after: after.rev,
          card: await card(),
          renames,
        }),
      );
      assert.equal(query.rev, before.rev);
      assert.equal(query.receipt.operationId, operationId);
      assert.equal(query.receipt.committed, committed);
      if (committed) {
        assert.equal(query.receipt.rev, event.rev);
        assert.equal(ok(retry).replayed, true);
        assert.equal(ok(retry).rev, event.rev);
        assert.equal(ok(retry).committed, true);
      } else {
        assert.equal(retry.isError, true);
        assert.equal(body(retry).committed, false);
      }
      assert.equal(after.text, before.text);
      assert.equal(await card(), before.rev);
      assert.deepEqual(renames, []);
      if (!later) {
        await page.evaluate(
          ({ projectId, nodeId }) =>
            window.studio.videoEditor({ action: 'set_ratio', projectId, nodeId, ratio: '1:1' }),
          { projectId, nodeId: editNodeId },
        );
        const manual = await film();
        assert.notEqual(manual.rev, after.rev);
        assert.equal(manual.doc.stage.w, manual.doc.stage.h);
        assert.equal(await card(), manual.rev);
        return { pid, rev: manual.rev };
      }
    } finally {
      await app.evaluate(() => globalThis.routing.stopStudio());
    }
  });
}

await mkdir('.local-data', { recursive: true });
let failed = 0;
for (const point of ['pre', 'post', 'receipt']) {
  const root = await profile();
  try {
    const event = await crash(root, point);
    const manual = await restart(root, event);
    await restart(root, event, manual);
  } catch (error) {
    console.error(point, error);
    failed++;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
assert.equal(failed, 0);
