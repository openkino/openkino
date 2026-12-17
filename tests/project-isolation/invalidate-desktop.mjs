import { report } from './turn-evidence.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { body, ok } from './offline-desktop.mjs';

export async function invalidate(spec, { app, page, call, events, until, pid, X, turn, tx, before, readProbe, disk }) {
  const readOnly = spec.id === 'R07-readOnly';
  const { reason, pause = 'queued' } = spec.params;
  const identity = { projectId: X.projectId, chatId: turn.chatId, turnId: turn.turnId };
  const { projectId, chatId } = identity;
  const write = () =>
    tx
      .raw('canvas_update_node', {
        nodeId: before.id,
        expectedVersion: before.version,
        operationId: randomUUID(),
        patch: { text: 'X1' },
      })
      .then(
        r => ({ error: !!r.isError, data: body(r) }),
        error => ({ closed: error.name }),
      );
  const finish = async () => {
    await app.evaluate((_, id) => globalThis.routing.release(id), chatId);
    await until('released', chatId);
    const state = await call('agent_chat_wait', { bindingId: X.bindingId, chatId, timeoutSeconds: 30 });
    assert.equal(state.turnId, turn.turnId);
    assert.equal(state.status, reason === 'stop' ? 'stopped' : 'done');
  };
  if (reason === 'delete') await page.evaluate(() => window.studio.newProject('Y'));
  const marker = (await events()).length;
  if (pause === 'queued') {
    await app.evaluate((_, id) => globalThis.routing.stageQueue(id), reason === 'delete' ? projectId : undefined);
    await until('queueBlocked');
  } else await app.evaluate(() => globalThis.routing.hold('beforeReply'));
  const pending = write();
  const barrier = pause === 'queued' ? 'queued' : 'beforeReply';
  await Promise.race([
    until(barrier),
    pending.then(r => {
      throw Error('Missed ' + barrier + JSON.stringify(r));
    }),
  ]);
  const checkpoint = (await disk(X)).nodes[0].text;
  assert.equal(checkpoint, pause === 'queued' ? 'X0' : 'X1');
  let Xread;
  if (readOnly || reason === 'revoke') {
    await app.evaluate((_, args) => globalThis.routing.restrict(args), {
      identity,
      access: readOnly ? 'read' : 'none',
    });
    if (readOnly) Xread = ok(await readProbe()).nodes[0].text;
  } else if (reason === 'close') {
    await app.evaluate(() => globalThis.routing.configure({ close: true }));
    assert.equal(await page.evaluate(id => window.studio.confirmProjectClose(id), projectId), true);
    await until('confirmed');
  } else if (reason === 'end') await finish();
  else if (reason === 'stop')
    await page.evaluate(chatId => window.studio.agentInvoke({ method: 'cancel', chatId }), chatId);
  else if (reason === 'expire') await app.evaluate((_, id) => globalThis.routing.expire(id), chatId);
  else if (reason === 'delete') {
    if (pause === 'committed') await app.evaluate((_, id) => globalThis.routing.recreate(id), projectId);
    else await app.evaluate(() => globalThis.routing.resume('queueBlocked'));
    assert.equal(await app.evaluate(() => globalThis.routing.restored()), true);
  } else throw Error(spec.id);
  if (!readOnly) await until('revoked', chatId);
  if (pause === 'committed' || reason !== 'delete')
    await app.evaluate(
      (_, name) => globalThis.routing.resume(name),
      pause === 'queued' ? 'queueBlocked' : 'beforeReply',
    );
  const reply = await pending;
  await until(pause === 'queued' ? 'rejected' : 'beforeReplyReleased');
  if (pause === 'queued') assert.ok(reply.closed || reply.error);
  if (reason === 'delete') await page.evaluate(id => window.studio.selectProject(id), projectId);
  const warm = (await events()).length;
  await page.evaluate(chatId => window.studio.agentInvoke({ method: 'prepareChat', chatId }), chatId);
  const warmed = (await events()).slice(warm).filter(e => e.type === 'prepare' && e.chatId === chatId);
  assert.ok(warmed.length && warmed.every(e => !e.endpoint));
  const retryMarker = (await events()).length;
  const stale = await write();
  assert.ok(stale.closed || stale.error);
  if (reason !== 'end') await finish();
  await app.evaluate(() => globalThis.routing.flush());
  const holders = (await app.evaluate((_, id) => globalThis.routing.holders([id]), projectId))[0];
  assert.ok(!holders.some(h => ['turn', 'writer', 'approval'].includes(h)));
  const all = await events(),
    during = all.slice(marker);
  const writes = es => es.filter(e => e.type === 'commit' && e.projectId === projectId).length;
  const saved = (await disk(X)).nodes[0].text;
  assert.equal(saved, checkpoint);
  assert.equal(all.filter(e => e.type === 'issued' && e.chatId === chatId).length, 1);
  assert.equal(all.filter(e => e.type === 'revoked' && e.chatId === chatId).length, 1);
  assert.equal(
    during.filter(e => e.type === 'createRequest' || (e.type === 'access' && e.internal && e.projectId !== projectId))
      .length,
    0,
  );
  const facts = readOnly
    ? { Xread, Xwrites: writes(during) }
    : {
        originalCommits: writes(all.slice(marker, retryMarker)),
        staleWrites: writes(all.slice(retryMarker)),
        grantRefreshes: during.filter(
          e => e.type === 'reauthorize' || e.type === 'issued' || (e.type === 'grant' && e.internal),
        ).length,
      };
  assert.deepEqual(facts, spec.expect);
  report(spec, { id: spec.id, pid, identity, marker, checkpoint, reply, stale, saved, holders, facts, all });
}
