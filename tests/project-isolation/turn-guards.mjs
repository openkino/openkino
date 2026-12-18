// Additional race checks supplement the v3 matrix. Each gate is held in the
// isolated host, never in the user's application.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { run } from './offline-desktop.mjs';
import { checkApproval } from './approval-desktop.mjs';

export const guards = ['admission', 'warming', 'lastAccess', 'lastTurn', 'lastPrice', 'lastLimit', 'lost', 'known'];
export async function checkGuard(id, root, project, model) {
  if (id !== 'admission' && id !== 'warming') {
    const sent = ['lost', 'known'].includes(id);
    return checkApproval(
      {
        id,
        params: { variant: 'post-' + id },
        expect: sent ? { accepted: 1, createRequests: 1, uses: 1 } : { accepted: 0, createRequests: 0 },
      },
      root,
      model,
      project,
    );
  }
  await run(root, false, async ({ app, page, pid, events, call, until }) => {
    const { projectId, bindingId } = await project(page, call, 'X');
    await page.evaluate(() => window.studio.dispatch({ type: 'rename_project', name: 'Start race test project' }));
    const { sessionId: chatId } = await page.evaluate(() =>
      window.studio.agentInvoke({ method: 'createChat', source: 'cloud', model: 'acp-auto' }),
    );
    const hold = name => app.evaluate((_, name) => globalThis.routing.hold(name), name);
    const resume = name => app.evaluate((_, name) => globalThis.routing.resume(name), name);
    const marker = (await events()).length;
    await hold(id);
    if (id === 'admission') {
      const starting = app.evaluate((_, chatId) => globalThis.routing.startEarly(chatId), chatId);
      await until('admission');
      await app.evaluate((_, chatId) => globalThis.routing.cancel(chatId), chatId);
      await resume(id);
      const outcome = await Promise.race([
        starting.then(() => 'stopped'),
        until('paused', chatId).then(() => 'started'),
      ]);
      if (outcome === 'started') {
        await app.evaluate((_, chatId) => globalThis.routing.release(chatId), chatId);
        await starting;
      }
      assert.equal(outcome, 'stopped');
    } else {
      const warm = page.evaluate(chatId => window.studio.agentInvoke({ method: 'prepareChat', chatId }), chatId);
      await until('warming');
      await hold('attachments');
      const turn = await call('agent_chat_send', { bindingId, chatId, clientRequestId: randomUUID(), text: id });
      await until('attachments');
      await app.evaluate((_, chatId) => globalThis.routing.cancel(chatId), chatId);
      await until('revoked', chatId);
      await resume('warming');
      await warm;
      await resume('attachments');
      const state = await call('agent_chat_wait', { bindingId, chatId, timeoutSeconds: 30 });
      assert.equal(state.status, 'stopped');
      assert.equal(state.turnId, turn.turnId);
    }
    const holders = (await app.evaluate((_, id) => globalThis.routing.holders([id]), projectId))[0];
    assert.ok(!holders.some(h => h === 'turn' || h === 'approval'));
    const all = await events(),
      during = all.slice(marker);
    assert.ok(!during.some(e => e.type === 'prepare' && e.endpoint));
    const count = type => during.filter(e => e.type === type).length;
    assert.equal(count('issued'), count('revoked'));
    const facts = { modelStarts: count('paused'), writes: count('commit'), posts: count('createRequest') };
    assert.deepEqual(facts, { modelStarts: 0, writes: 0, posts: 0 });
    console.log(JSON.stringify({ id, pid, chatId, projectId, marker, holders, all, facts }));
  });
}
