import { report } from './turn-evidence.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { body, run, read as readJson } from './offline-desktop.mjs';

export async function checkApproval(spec, root, model, project) {
  const { variant, quote = 9, limit = 10 } = spec.params;
  const post = variant.startsWith('post-');
  const sent = ['post-lost', 'post-known'].includes(variant);
  const lastCheck = ['post-lastAccess', 'post-lastLimit', 'post-lastPrice', 'post-lastTurn'].includes(variant);
  const positive = sent || ['allowed', 'duplicate', 'cap'].includes(variant);
  const restarting = variant === 'restart';
  const approved = positive || post || restarting;
  const result = await run(root, false, async ({ app, page, call, raw, events, until, pid }) => {
    const X = await project(page, call, 'X');
    await app.evaluate((_, options) => globalThis.routing.configure(options), {
      credits: quote,
      missing: variant === 'missing',
    });
    await page.evaluate(options => window.studio.saveExternalApprovals(options), {
      nonPaid: true,
      paid: true,
      maxCreditsPerCard: limit,
    });
    await page.evaluate(() =>
      window.studio.dispatch({
        type: 'create_node',
        node: {
          id: 'probe-video',
          kind: 'video',
          title: 'probe',
          createdAt: new Date().toISOString(),
          x: 0,
          y: 0,
          width: 420,
          height: 236,
          prompt: 'probe video',
          config: {
            provider: 'openkino',
            model: 'openkino/happywan',
            mode: '全能参考',
            ratio: '16:9',
            resolution: '720P',
            duration: 5,
            count: 1,
          },
        },
      }),
    );
    const read = await call('target_project', { projectId: X.projectId, clientId: randomUUID(), access: 'read' });
    const turn = await call('agent_chat_send', {
      bindingId: X.bindingId,
      clientRequestId: randomUUID(),
      source: 'cloud',
      text: spec.id,
    });
    const { chatId, turnId } = turn;
    await until('paused', chatId);
    const tx = await model(app, chatId);
    try {
      const node = body(await tx.raw('canvas_read_nodes', { nodeIds: ['probe-video'], fields: ['title'] })).nodes[0];
      const operationId = randomUUID();
      const generation = {
        nodeId: node.id,
        operationId,
        kind: 'video',
        expectedFingerprint: node.generationFingerprint,
      };
      const stage = sent ? 'sent' : lastCheck ? 'beforeFetch' : 'beforeWorker';
      if (post || restarting) await app.evaluate((_, name) => globalThis.routing.hold(name), stage);
      const operation =
        variant === 'form'
          ? undefined
          : tx.raw('canvas_generate_media', generation).then(
              r => ({ isError: !!r.isError, data: body(r) }),
              error => ({ closed: error.name }),
            );
      if (operation)
        await Promise.race([
          until('card', chatId),
          operation.then(r => {
            throw Error('Missing card ' + JSON.stringify(r));
          }),
        ]);
      const waiting = await call('agent_chat_wait', { bindingId: X.bindingId, chatId, timeoutSeconds: 30 });
      assert.equal(waiting.status, 'waiting_user');
      const initial = await call('agent_chat_pending_approvals', { bindingId: X.bindingId, chatId });
      const [card] = initial.cards;
      assert.equal(initial.cards.length, 1);
      assert.equal(card.kind, variant === 'form' ? 'form' : 'payment');
      if (!['form', 'missing'].includes(variant)) assert.equal(card.credits, quote);
      const holders = async () => (await app.evaluate((_, id) => globalThis.routing.holders([id]), X.projectId))[0];
      const atCard = await holders();
      if (operation) assert.ok(atCard.includes('approval'));
      const other = await page.evaluate(() =>
        window.studio.agentInvoke({ method: 'createChat', source: 'cloud', model: 'acp-auto' }),
      );
      await page.evaluate(() => window.studio.newProject('Y'));
      const Y = await project(page, call, 'Y');
      const marker = (await events()).length;
      const info = await call('agent_chat_pending_approvals', { bindingId: X.bindingId, chatId });
      assert.equal(info.turnId, turnId);
      assert.equal(info.cards[0].id, card.id);
      const answer = { bindingId: X.bindingId, chatId, turnId, approvalId: card.id, approved: variant !== 'reject' };
      const mutate = () => app.evaluate((_, id) => globalThis.routing.changePrompt(id), X.projectId);
      const price = () => app.evaluate((_, credits) => globalThis.routing.configure({ credits }), quote + 1);
      const revoke = () => page.evaluate(id => window.studio.revokeExternalAgent(id), X.bindingId);
      switch (variant) {
        case 'project':
          answer.bindingId = Y.bindingId;
          break;
        case 'chat':
          answer.chatId = other.sessionId;
          break;
        case 'turn':
          answer.turnId = randomUUID();
          break;
        case 'card':
          answer.approvalId = randomUUID();
          break;
        case 'params':
          await mutate();
          break;
        case 'price':
          await price();
          break;
        case 'readonly':
          answer.bindingId = read.bindingId;
          break;
        case 'disabled':
          await page.evaluate(() => window.studio.saveExternalApprovals({ paid: false }));
          break;
        case 'revoked':
          await app.evaluate(() => globalThis.routing.hold('quoting'));
          break;
      }
      const respond = () => raw('agent_chat_respond_approval', answer);
      const responses = variant === 'duplicate' ? Promise.all([respond(), respond()]) : Promise.all([respond()]);
      if (variant === 'revoked') {
        await until('quoting');
        await revoke();
        await app.evaluate(() => globalThis.routing.resume('quoting'));
      }
      const replies = (await responses).map(r => ({ error: !!r.isError, data: body(r) }));
      assert.equal(
        replies.filter(r => !r.error).length,
        approved || variant === 'reject' ? 1 : 0,
        JSON.stringify(replies),
      );
      if (post || restarting) {
        await until(stage);
        if (sent || lastCheck) {
          const receipt = await operation;
          assert.equal(receipt.isError, false, JSON.stringify(receipt));
          if (variant === 'post-lastPrice') await price();
          else if (variant === 'post-lastAccess') await revoke();
          else if (variant === 'post-lastLimit')
            await page.evaluate(() => window.studio.saveExternalApprovals({ paid: true, maxCreditsPerCard: 1 }));
          else {
            if (variant === 'post-lost') await app.evaluate(() => globalThis.routing.configure({ loseResponse: true }));
            await app.evaluate((_, identity) => globalThis.routing.restrict({ identity, access: 'none' }), {
              projectId: X.projectId,
              chatId,
              turnId,
            });
            await until('revoked', chatId);
          }
        }
        if (variant === 'post-price') await price();
        if (variant === 'post-payload') await mutate();
        if (variant === 'post-access') await revoke();
        if (!restarting) await app.evaluate((_, name) => globalThis.routing.resume(name), stage);
      }
      if (!approved && variant !== 'reject') {
        const pending = await call('agent_chat_pending_approvals', { bindingId: read.bindingId, chatId });
        assert.equal(pending.cards[0].id, card.id);
        if (operation) await app.evaluate((_, args) => globalThis.routing.refuse(args), { id: card.id, chatId });
      }
      const operationReply = await operation;
      if (approved) {
        assert.equal(operationReply.isError, false, JSON.stringify(operationReply));
        if (!restarting) await until('workerFinished');
      } else if (operation) assert.ok(operationReply.isError);
      let task;
      if (sent || lastCheck) {
        await app.evaluate(() => globalThis.routing.flush());
        const saved = await readJson(path.join(root, 'projects', X.projectId + '.json'));
        const log = await events();
        const worker = log.find(e => e.type === 'worker');
        const row = saved.tasks.find(t => t.id === worker.taskId);
        task = { id: row.id, status: row.status, stage: row.stage, error: row.error, requestId: row.providerRequestId };
        assert.equal(saved.tasks.length, 1);
        assert.equal(log.filter(e => e.type === 'createRequest').length, sent ? 1 : 0, JSON.stringify(task));
        if (sent) {
          assert.equal(log.find(e => e.type === 'createRequest').operation, task.id);
          assert.equal(task.status, 'interrupted', JSON.stringify(task));
          assert.equal(log.filter(e => e.type === 'polled').length, 0, 'No retrieval after full turn revocation');
          assert.doesNotMatch(task.error, /未发起|未提交/);
          if (variant === 'post-lost') assert.match(task.error, /未知/);
          else assert.equal(task.requestId, 'synthetic-job');
        } else {
          assert.ok(['failed', 'cancelled'].includes(task.status), JSON.stringify(task));
          assert.doesNotMatch(task.error, /未知/);
        }
      }
      const after = await holders();
      assert.equal(after.includes('approval'), false);
      if (!restarting) {
        if (variant === 'form') await app.evaluate((_, id) => globalThis.routing.cancel(id), chatId);
        await app.evaluate((_, id) => globalThis.routing.release(id), chatId);
        await until('released', chatId);
        const ended = await call('agent_chat_wait', { bindingId: read.bindingId, chatId, timeoutSeconds: 30 });
        assert.equal(ended.status, variant === 'form' ? 'stopped' : 'done');
        assert.ok(!(await holders()).includes('turn'));
      }
      assert.equal(await page.evaluate(async () => (await window.studio.loadProject()).id), Y.projectId);
      return {
        id: spec.id,
        pid,
        turn,
        task,
        projectId: X.projectId,
        Y: Y.projectId,
        approvalId: card.id,
        atCard,
        after,
        marker,
        replies,
        operationReply,
        all: await events(),
      };
    } finally {
      await tx.close().catch(() => {});
    }
  });
  if (sent) {
    const restart = await run(root, false, async ({ page, events, pid }) => {
      assert.notEqual(pid, result.pid);
      await page.evaluate(id => window.studio.selectProject(id), result.projectId);
      const saved = await readJson(path.join(root, 'projects', result.projectId + '.json'));
      const task = saved.tasks.find(row => row.id === result.task.id);
      assert.ok(task);
      assert.equal(task.providerRequestId, result.task.requestId);
      assert.doesNotMatch(task.error ?? '', /未发起|未提交/);
      return {
        pid,
        task: { id: task.id, status: task.status, error: task.error, requestId: task.providerRequestId },
        all: await events(),
      };
    });
    result.restarted = restart.pid;
    result.afterRestart = restart.task;
    result.all.push(...restart.all);
  }
  if (restarting) {
    const restart = await run(root, false, async ({ page, call, raw, pid, events }) => {
      assert.notEqual(pid, result.pid);
      await page.evaluate(id => window.studio.selectProject(id), result.projectId);
      const { bindingId } = await call('target_project', {
        projectId: result.projectId,
        access: 'edit',
        clientId: randomUUID(),
      });
      const { chatId, turnId } = result.turn;
      const reply = await raw('agent_chat_respond_approval', {
        bindingId,
        chatId,
        turnId,
        approvalId: result.approvalId,
        approved: true,
      });
      assert.ok(reply.isError);
      const history = await call('agent_chat_read', { bindingId, chatId });
      assert.equal(history.messages.flatMap(m => m.tools).filter(t => t.status === 'approved').length, 1);
      return { pid, reply: body(reply), all: await events() };
    });
    result.restarted = restart.pid;
    result.replay = restart.reply;
    result.all.push(...restart.all);
  }
  const all = result.all;
  const decisions = all.filter(e => e.type === 'decision' && e.state === 'approved');
  const accepted = all.filter(e => e.type === 'accepted').length;
  const createRequests = all.filter(e => e.type === 'createRequest').length;
  const Ywrites = all.slice(result.marker).filter(e => e.type === 'commit' && e.projectId === result.Y).length;
  assert.equal(Ywrites, 0);
  assert.equal(createRequests, accepted);
  assert.equal(accepted, positive ? 1 : 0);
  assert.equal(decisions.length, approved ? 1 : 0);
  assert.ok(
    decisions.every(
      e => e.chatId === result.turn.chatId && e.partId === result.approvalId && e.projectId === result.projectId,
    ),
  );
  if (positive) assert.equal(all.filter(e => e.type === 'quote').length, 3);
  assert.equal(all.filter(e => e.type === 'backgroundError').length, 0);
  const facts = sent
    ? { accepted, createRequests, uses: decisions.length }
    : positive
      ? { approvalUses: decisions.length, accepted, Ywrites }
      : post
        ? { createRequests, accepted }
        : restarting
          ? { duplicateDecisions: decisions.slice(1).length, unauthorizedSubmits: createRequests }
          : { createRequests, accepted, foreignDecisions: decisions.length };
  assert.deepEqual(facts, spec.expect);
  report(spec, { ...result, facts });
}
