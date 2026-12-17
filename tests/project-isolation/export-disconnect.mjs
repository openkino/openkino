// Drop the caller's actual loopback request. The original Electron and Studio
// processes stay alive until the task reaches a known terminal or staged state.
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, writeFile, rm, truncate, readdir } from 'node:fs/promises';
import path from 'node:path';
import { request } from 'node:http';
import { profile, run, descriptor, timeout, body } from './offline-desktop.mjs';
import { movie, ops, counts, proofFiles, rows, setupBrowser } from './export-fixture.mjs';
import { create, bind, disk } from './export-project.mjs';

async function exercise(root, { page, app, events, call, raw, pid, until }, variant) {
  await app.evaluate(() => globalThis.routing.startStudio());
  const closing = variant === 'cleanupHeld';
  const gate = closing || variant === 'exportPublished' ? variant : 'renderActive';
  const duringRender = gate !== 'exportPublished';
  const hold = path.join(root, closing ? 'hold-close' : 'hold-render');
  const trace = { id: 'disconnected-' + variant, pid, gate };
  let armed = false;

  async function release() {
    if (!armed) return;
    if (duringRender) await rm(hold, { force: true });
    else await app.evaluate((_, gate) => globalThis.routing.resume(gate), gate);
    armed = false;
  }

  let socket;
  try {
    const X = await create(root, { page, call }, 'X');
    const { projectId, nodeId, bindingId } = X;
    const initial = await call('read_edit', { bindingId });
    const edit = await call('apply_edit', {
      bindingId,
      editNodeId: nodeId,
      base: initial.rev,
      ops,
      operationId: randomUUID(),
    });
    assert.equal(edit.committed, true);
    const from = (await events()).length;
    const { url, token } = await descriptor(root, pid);
    assert.equal(new URL(url).hostname, '127.0.0.1');
    if (duringRender) await writeFile(hold, '1', { flag: 'wx' });
    else await app.evaluate((_, gate) => globalThis.routing.hold(gate), gate);
    armed = true;
    trace.sent = Date.now();
    // Own this one socket and close it explicitly. A fetch signal can
    // leave an already streaming SSE body alive after its headers arrive.
    const result = new Promise((resolve, reject) => {
      let received = false;
      const req = request(
        url,
        {
          method: 'POST',
          agent: false,
          headers: {
            authorization: 'Bearer ' + token,
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'x-openkino-client-session': randomUUID(),
          },
        },
        reply => {
          reply.on('error', e => {
            if (!trace.aborted) reject(e);
          });
          reply.on('end', () => {
            received = true;
          });
          reply.resume();
        },
      );
      const timer = setTimeout(() => req.destroy(Error('Disconnect deadline exceeded')), timeout);
      req.once('socket', s => {
        socket = s;
      });
      req.on('error', e => {
        if (!trace.aborted) reject(e);
      });
      req.once('close', () => {
        clearTimeout(timer);
        resolve({ closed: Date.now(), destroyed: socket?.destroyed, received });
      });
      req.end(
        JSON.stringify({
          id: 1,
          jsonrpc: '2.0',
          method: 'tools/call',
          params: { name: 'export_edit', arguments: { bindingId } },
        }),
      );
    });
    await Promise.race([
      until(gate),
      result.then(r => assert.fail('Unexpected response before ' + gate + ' ' + JSON.stringify(r))),
    ]);
    const [marker] = await proofFiles(root);
    assert.equal(marker.status, duringRender ? 'rendering' : 'built');
    trace.atBoundary = {
      jobId: marker.jobId,
      key: marker.key,
      status: marker.status,
      outputs: rows(await disk(root, X)),
    };
    assert.equal(trace.atBoundary.outputs.length, duringRender ? 0 : 1);
    const lookup = async () => (await call('read_edit', { bindingId })).exportReceipt;
    trace.inFlight = await lookup();
    assert.equal(trace.inFlight.status, duringRender ? 'rendering' : 'published');
    assert.ok(trace.inFlight.exportId);
    const key = createHash('sha256')
      .update(JSON.stringify(['timeline-export', projectId, trace.inFlight.exportId]))
      .digest('hex');
    assert.equal(marker.key, key);
    assert.ok(marker.jobId);
    assert.equal(trace.inFlight.revision, 'timeline:v2:' + edit.rev);
    assert.equal(socket.destroyed, false);
    trace.aborted = Date.now();
    socket.destroy();
    trace.transport = await result;
    assert.equal(trace.transport.destroyed, true);
    assert.equal(trace.transport.received, false);
    await until('requestDisconnected');
    trace.active = await app.evaluate(({ app }) => app.isReady());
    assert.equal(trace.active, true);
    if (closing) {
      trace.whileHeld = { receipt: await lookup(), disk: counts((await events()).slice(from), await disk(root, X)) };
      assert.deepEqual(trace.whileHeld.receipt, trace.inFlight);
      assert.deepEqual(trace.whileHeld.disk, { requests: 0, writes: 0, versions: 0 });
      const clock = await app.evaluate(() => globalThis.routing.exportClock);
      assert.ok(clock.some(e => e.stage === 'queue' && e.phase === 'finishing'));
      assert.ok(
        !clock.some(e =>
          [
            'renderCompleted',
            'registeringArtifact',
            'publicationRequested',
            'requestFinished',
            'stoppingStudio',
          ].includes(e.stage),
        ),
      );
    }
    await release();
    await until('requestFinished');
    trace.first = (await lookup()) ?? null;
    trace.beforeRetry = counts((await events()).slice(from), await disk(root, X));
    trace.marker = (await proofFiles(root))[0];
    trace.retainedFiles = await readdir(path.join(root, 'export-builds', marker.key));
    assert.deepEqual(trace.retainedFiles, ['artifact' + trace.marker.artifact.ext]);
    trace.finished = (await events()).slice(from).find(e => e.type === 'requestFinished');
    assert.equal(trace.finished.committed, !duringRender);
    assert.equal(trace.finished.error, duringRender);
    if (duringRender) assert.equal(trace.finished.code, 'BINDING_REVOKED');
    else assert.equal(trace.finished.exportId, trace.inFlight.exportId);
    if (['corrupt', 'changed', 'revoked'].includes(variant)) {
      assert.equal(trace.marker.status, 'built');
      assert.equal(trace.first.exportId, trace.inFlight.exportId);
      assert.deepEqual(trace.beforeRetry, { requests: 0, writes: 0, versions: 0 });
      if (variant === 'corrupt') {
        await truncate(path.join(root, 'export-builds', marker.key, 'artifact' + trace.marker.artifact.ext), 7);
      } else if (variant === 'changed') {
        const next = await call('apply_edit', {
          bindingId,
          editNodeId: nodeId,
          base: edit.rev,
          ops: [{ op: 'stage', w: 240, h: 240 }],
          operationId: randomUUID(),
        });
        assert.notEqual(next.rev, edit.rev);
        trace.revision = next.rev;
      } else {
        await page.evaluate(id => window.studio.revokeExternalAgent(id), bindingId);
        const denied = await raw('read_edit', { bindingId, exportId: trace.first.exportId });
        assert.ok(denied.isError);
        trace.denied = body(denied).code;
        assert.equal(trace.denied, 'BINDING_REVOKED');
      }
      const retry = await raw('export_edit', { bindingId, operationId: trace.first.exportId, base: edit.rev });
      trace.rejection = body(retry);
      assert.ok(retry.isError);
      assert.equal(
        trace.rejection.code,
        { corrupt: 'TOOL_FAILED', changed: 'VERSION_CONFLICT', revoked: 'BINDING_REVOKED' }[variant],
      );
      const [final] = await proofFiles(root);
      trace.final = { key: final.key, status: final.status, jobId: final.jobId };
      assert.equal(trace.final.key, marker.key);
      assert.equal(trace.final.jobId, marker.jobId);
      assert.equal(final.status, variant === 'changed' ? 'conflict' : variant === 'corrupt' ? 'invalid' : 'built');
      const observed = (await events()).slice(from);
      trace.counts = counts(observed, await disk(root, X));
      assert.equal(observed.filter(e => e.type === 'render').length, 1);
      assert.deepEqual(trace.counts, { requests: variant === 'revoked' ? 0 : 1, writes: 0, versions: 0 });
      return trace;
    }
    trace.replays = await Promise.all([
      call('export_edit', { bindingId }),
      call('export_edit', closing ? { bindingId, operationId: trace.first.exportId, base: edit.rev } : { bindingId }),
    ]);
    trace.final = (await lookup()) ?? null;
    const saved = await disk(root, X);
    const observed = (await events()).slice(from);
    trace.counts = counts(observed, saved);
    trace.renders = observed.filter(e => e.type === 'render');
    trace.outputs = rows(saved);
    const markers = await proofFiles(root);
    trace.records = markers.map(row => ({ key: row.key, jobId: row.jobId, status: row.status }));
    assert.equal(trace.renders.length, 1);
    assert.deepEqual(trace.counts, { requests: 1, writes: 1, versions: 1 });
    assert.equal(trace.records.length, 1);
    assert.equal(trace.marker.status, duringRender ? 'built' : 'published');
    assert.equal(trace.first.status, trace.marker.status);
    assert.equal(trace.first.revision, 'timeline:v2:' + edit.rev);
    assert.equal(trace.final.status, 'published');
    assert.equal(trace.first.exportId, trace.final.exportId);
    assert.equal(trace.inFlight.exportId, trace.final.exportId);
    assert.equal(trace.records[0].key, marker.key);
    assert.equal(trace.records[0].jobId, marker.jobId);
    assert.equal(trace.final.assetId, trace.outputs[0].assetId);
    assert.equal(trace.outputs.length, 1);
    for (const replay of trace.replays) {
      assert.equal(replay.assetId, trace.final.assetId);
      assert.equal(replay.exportId, trace.final.exportId);
      assert.equal(replay.committed, true);
    }
    assert.equal(trace.replays.filter(r => !r.duplicate).length, duringRender ? 1 : 0);
    assert.deepEqual(trace.beforeRetry, duringRender ? { requests: 0, writes: 0, versions: 0 } : trace.counts);
    const other = await bind(call, projectId);
    assert.equal((await call('read_edit', { bindingId: other.bindingId })).exportReceipt, undefined);
    const denied = await call('read_edit', { bindingId: other.bindingId, exportId: trace.final.exportId });
    assert.deepEqual(denied.exportReceipt, { status: 'unknown', exportId: trace.final.exportId });
    trace.movie = await movie(root, saved.assets[trace.final.assetId].path);
    assert.equal(trace.movie.sha256, trace.marker.artifact.sha256);
    return trace;
  } catch (e) {
    console.error(JSON.stringify({ ...trace, passed: false }));
    throw e;
  } finally {
    socket?.destroy();
    await release();
    await app.evaluate(() => globalThis.routing.stopStudio());
  }
}

await mkdir('.local-data', { recursive: true });
const failures = [];
const checks = ['renderActive', 'exportPublished', 'corrupt', 'changed', 'revoked'];
if (process.argv.slice(2).includes('cleanupHeld')) checks.push('cleanupHeld');
assert.ok(process.argv.slice(2).every(key => checks.includes(key)));

for (const gate of checks) {
  if (process.argv.length > 2 && !process.argv.slice(2).includes(gate)) continue;
  const root = await profile();
  try {
    await setupBrowser(root);
    const trace = await run(root, false, env => exercise(root, env, gate));
    console.log(JSON.stringify({ ...trace, passed: true }));
  } catch (e) {
    failures.push(gate);
    console.error(e);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
assert.deepEqual(failures, []);
