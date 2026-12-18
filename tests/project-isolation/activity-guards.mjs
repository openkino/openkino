// Run after the normal v3 desktop rows. These cases intentionally send
// invalid requests or hold real IPC replies past an account/access change.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { set } from './pause-desktop.mjs';
import { fixture } from './activity-fixture.mjs';
import { profile, run, timeout, read, ok, body } from './offline-desktop.mjs';

const writes = ['writeOK', 'writeFailure', 'writeRevoke', 'writePolicy'];
const checks = [
  'account',
  'revoke',
  'downgrade',
  'delegate',
  'accepted',
  'concurrent',
  'success',
  'unknown',
  'price',
  'params',
  'mismatch',
  'expired',
  'decline',
];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const named = (events, type) => events.filter(e => e.type === type);
const video = (root, ...params) =>
  execFileSync('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-nostdin', '-xerror', ...params], {
    maxBuffer: 2 * 1024 * 1024,
    cwd: root,
    env: { HOME: root, TMPDIR: root, PATH: '/usr/bin:/bin' },
    timeout,
  });
const frames = page =>
  page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

async function exercise({ spec, env, root, X, Y, record, main, draw, payment, finish, tx, disk }) {
  const { page, until, events } = env;
  const v = spec.params.variant;
  const center = page.getByTestId('task-center');
  const region = center.locator('[data-project="' + X.projectId + '"]');
  const card = region.locator('[data-approval="' + record.payment.id + '"]');
  const approve = card.locator('[data-action="approve"]');
  const list = () => page.evaluate(() => window.studio.listProjectActivity());
  const tryAct = request =>
    page.evaluate(async request => {
      try {
        await window.studio.actOnProjectActivity(request);
        return { acted: true };
      } catch (error) {
        return { refusal: error.message };
      }
    }, request);
  const reject = async request => {
    const actual = await tryAct(request);
    assert.ok(actual.refusal && !actual.acted, JSON.stringify(actual));
    record.rejections.push({ request, actual });
  };
  record.rejections = [];
  await page.getByTestId('task-center-toggle').click({ timeout });
  await approve.waitFor({ state: 'visible', timeout });
  record.initial = await list();
  const source = record.initial.find(p => p.projectId === X.projectId);
  const target = record.initial.find(p => p.projectId === Y.projectId);
  const original = source.turns[0].cards[0];
  assert.equal(original.id, record.payment.id);
  assert.equal(original.credits, 9);
  assert.ok(original.fingerprint);
  const { projectId, chatId, turnId } = X;
  const identity = { projectId, chatId, turnId };
  const request = {
    ...identity,
    instanceId: source.instanceId,
    action: 'approve',
    approvalId: original.id,
    fingerprint: original.fingerprint,
  };
  const cancel = { projectId, instanceId: source.instanceId, action: 'cancel', taskId: X.taskId };
  const holders = async () => (await main('holders', [X.projectId]))[0];
  record.atCard = await holders();
  assert.equal(record.atCard.filter(h => h === 'approval').length, 1);
  await draw('original');
  if (['account', 'revoke', 'downgrade'].includes(v)) {
    // Keep an actual old result in the IPC transport, plus a genuine
    // invalidation in transit from the same turn. Never prompt the foreground Y chat.
    await page.evaluate(() => {
      window.oldEvents = [];
      window.unsubscribeOld = window.studio.onProjectActivity(n => window.oldEvents.push(n));
    });
    await main('configure', { pauseSignals: true });
    await main('requestProbe', { chatId: X.chatId, label: 'before-reset' });
    await until('activityBuffered');
    const notice = named((await events()).slice(record.start), 'activitySignal').at(-1).notice;
    assert.equal(notice.instanceId, source.instanceId);
    await main('configure', { pauseSignals: false });
    await main('hold', 'reading');
    await page.evaluate(() => {
      window.reply = window.studio.listProjectActivity().then(
        data => ({ data }),
        error => ({ refusal: error.message }),
      );
    });
    await until('reading');
    await page.getByTestId('task-refresh').click({ timeout });
    await frames(page);
    const oldReads = named((await events()).slice(record.start), 'activityRead');
    assert.ok(
      oldReads
        .at(-1)
        .snapshot.find(p => p.projectId === X.projectId)
        ?.turns[0].cards.some(c => c.id === record.payment.id),
    );
    record.beforeChangeHolders = await holders();
    assert.equal(record.beforeChangeHolders.filter(h => h === 'approval').length, 2);
    await main('hold', 'quoting');
    await approve.click({ timeout });
    await until('quoting');
    if (v === 'account') {
      await main('changeActivityAccount', true);
      const account = await page.evaluate(() => window.studio.platformAuth({ action: 'google-poll' }));
      assert.equal(account.email, 'other@example.invalid');
    } else await main('restrict', { identity, access: v === 'revoke' ? 'none' : 'read' });
    record.changedAt = (await events()).length;
    record.onChangeHolders = await holders();
    // The tool releases its approval leases before the concurrent quote
    // returns. A read-only turn is still live and can inspect its own X.
    if (v === 'downgrade') {
      assert.ok(!record.onChangeHolders.includes('approval') && record.onChangeHolders.includes('turn'));
      const result = await payment;
      assert.equal(result.error, true);
      record.abandoned = result;
      assert.equal(result.data.code, 'PERMISSION_CHANGED');
      assert.equal(result.data.committed, false);
      record.readAfter = ok(await tx.raw('canvas_read_nodes', { nodeIds: ['probe'], fields: ['text'] })).nodes[0].text;
      assert.equal(record.readAfter, 'A0');
      const denied = await tx.raw('canvas_update_node', {
        nodeId: 'probe',
        operationId: randomUUID(),
        patch: { text: 'denied' },
      });
      assert.ok(denied.isError);
      record.deniedAfter = body(denied);
      assert.equal(record.deniedAfter.code, 'PERMISSION_CHANGED');
      await main('requestProbe', { chatId: X.chatId, label: 'after-downgrade' });
      const answer = await main('probeAnswer', 'after-downgrade');
      assert.ok(answer.error);
      record.newRequest = answer;
      record.finalHolders = await holders();
      assert.deepEqual(record.finalHolders, ['turn']);
    }
    await main('resume', 'reading');
    await main('resume', 'quoting');
    record.oldReply = await page.evaluate(() => window.reply);
    await until('activityRefused');
    await frames(page);
    record.afterChange = await list();
    await page.evaluate(() => {
      window.newEvents = [];
      window.unsubscribeNew = window.studio.onProjectActivity(n => window.newEvents.push(n));
    });
    await main('deliver', [notice.eventId]);
    await frames(page);
    record.history = await page.evaluate(() => ({
      old: window.oldEvents,
      current: window.newEvents,
      visible: document.querySelector('[data-testid=task-center]')?.innerText,
    }));
    await draw('after-change');
    await reject(request);
    if (v === 'account') {
      await reject(cancel);
      await main('changeActivityAccount', false);
      await frames(page);
      record.originalAgain = await list();
      assert.notEqual(record.originalAgain.find(p => p.projectId === X.projectId)?.instanceId, source.instanceId);
      await reject(request);
      await reject(cancel);
      assert.deepEqual(record.afterChange, []);
      assert.deepEqual(
        record.originalAgain.map(p => p.turns),
        [[], []],
      );
    } else {
      const project = record.afterChange.find(p => p.projectId === X.projectId);
      assert.ok(project.jobs.some(j => j.id === X.taskId && j.status === 'running'));
      if (v === 'revoke') assert.deepEqual(project.turns, []);
      else {
        assert.deepEqual(project.turns[0].cards, []);
        assert.equal(project.turns[0].canStop, false);
      }
    }
    await page.evaluate(() => {
      window.reconnected = [];
      window.unsubscribeNow = window.studio.onProjectActivity(n => window.reconnected.push(n));
    });
    const completed = await finish(X);
    assert.equal(completed.status, 'succeeded');
    await frames(page);
    record.delivery = await page.evaluate(() => {
      window.unsubscribeNow();
      window.unsubscribeOld();
      window.unsubscribeNew();
      return { old: window.oldEvents, current: window.newEvents, reconnected: window.reconnected };
    });
    assert.ok(
      record.delivery.reconnected.some(
        n =>
          n?.instanceId ===
          (record.originalAgain ?? record.afterChange).find(p => p.projectId === X.projectId).instanceId,
      ),
    );
  } else if (v === 'delegate') {
    // The external approver and the actor that requested the payment
    // are different. Downgrade the dormant connection while it is answering.
    const { bindingId } = X;
    await page.evaluate(() =>
      window.studio.saveExternalApprovals({ paid: true, nonPaid: true, maxCreditsPerCard: 10 }),
    );
    const pending = () => env.call('agent_chat_pending_approvals', { bindingId, chatId });
    const respond = () =>
      env.raw('agent_chat_respond_approval', { bindingId, chatId, turnId, approvalId: original.id, approved: true });
    record.beforeDelegate = await pending();
    assert.equal(record.beforeDelegate.cards[0].approvable, true);
    await main('hold', 'quoting');
    const attempting = respond();
    await until('quoting');
    try {
      await page.evaluate(id => window.studio.setExternalAgentAccess(id, 'read'), bindingId);
    } finally {
      await main('resume', 'quoting');
    }
    const denied = await attempting;
    assert.ok(denied.isError);
    record.delegateRejection = body(denied);
    assert.equal(record.delegateRejection.code, 'BINDING_REVOKED');
    record.afterDelegate = await pending();
    assert.equal(record.afterDelegate.turnId, undefined);
    assert.deepEqual(record.afterDelegate.cards, [
      { id: original.id, kind: 'payment', paid: true, credits: 9, approvable: false },
    ]);
    const refused = await respond();
    assert.ok(refused.isError);
    record.delegateReplay = body(refused);
    assert.equal(record.delegateReplay.code, 'PROJECT_NOT_OPEN');
    assert.equal((await main('turnStatus', X)).status, 'waiting_user');
    record.stillHeld = await holders();
    assert.equal(record.stillHeld.filter(h => h === 'approval').length, 1);
    assert.deepEqual((await disk(X)).cards, [{ id: original.id, kind: 'payment', state: 'pending' }]);
    assert.deepEqual((await list()).find(p => p.projectId === X.projectId).turns[0].cards, [original]);
    assert.ok(await approve.isEnabled());
    assert.deepEqual(named((await events()).slice(record.start), 'createRequest'), []);
    await draw('delegate-lost-access');
    await approve.click({ timeout });
    await until('accepted');
    const result = await payment;
    assert.equal(result.error, false);
    const task = await main('finishText', { projectId, taskId: result.data.task.id });
    record.result = { taskId: task.id, status: task.status, phase: task.jobPhase };
    assert.equal(task.status, 'failed');
    await reject(request);
    record.finalHolders = await holders();
    assert.ok(!record.finalHolders.includes('approval'));
  } else if (writes.includes(v)) {
    await main('configure', { failAnswer: v === 'writeFailure' });
    await main('hold', 'savingAnswer');
    await approve.click({ timeout });
    await until('savingAnswer');
    try {
      await reject(request);
      record.duringWrite = { holders: await holders(), cards: (await disk(X)).cards };
      assert.deepEqual(record.duringWrite.cards, [{ id: original.id, kind: 'payment', state: 'pending' }]);
      assert.equal(record.duringWrite.holders.filter(h => h === 'approval').length, 1);
      assert.ok(
        !(await events())
          .slice(record.start)
          .some(e => ['decision', 'activityActed', 'createRequest', 'accepted'].includes(e.type)),
      );
      if (v === 'writePolicy') {
        record.paused = await set(page, root, true);
        await draw('paused');
        record.resumed = await set(page, root, false);
      }
      if (v === 'writeRevoke') await main('restrict', { identity, access: 'read' });
    } finally {
      await main('resume', 'savingAnswer');
    }
    record.operation = await payment;
    if (v === 'writeOK') {
      await until('accepted');
      assert.equal(record.operation.error, false);
      const task = await main('finishText', { projectId, taskId: record.operation.data.task.id });
      record.result = { taskId: task.id, status: task.status, phase: task.jobPhase };
      assert.equal(task.status, 'failed');
    } else {
      await until('cancelSaved', chatId);
      assert.equal(record.operation.error, true);
      assert.equal((await disk(X)).cards[0].state, 'cancelled');
      if (v === 'writeRevoke' || v === 'writePolicy') assert.equal(record.operation.data.code, 'PERMISSION_CHANGED');
    }
    await reject(request);
    record.finalHolders = await holders();
    assert.ok(!record.finalHolders.includes('approval'));
  } else if (v === 'accepted') {
    await main('hold', 'sent');
    await approve.click({ timeout });
    await until('sent');
    await until('accepted');
    const result = await payment;
    assert.equal(result.error, false);
    await main('restrict', { identity, access: 'read' });
    await main('resume', 'sent');
    const task = await main('finishText', { projectId, taskId: result.data.task.id });
    record.result = { taskId: task.id, status: task.status, phase: task.jobPhase };
    assert.equal(task.status, 'failed');
    await reject(request);
    record.finalHolders = await holders();
    assert.ok(!record.finalHolders.includes('approval'));
    assert.equal((await main('turnStatus', X)).status, 'running');
  } else if (v === 'mismatch') {
    for (const changes of [
      { projectId: Y.projectId },
      { instanceId: target.instanceId },
      { chatId: Y.chatId },
      { turnId: Y.turnId },
      { approvalId: randomUUID() },
      { fingerprint: 'f'.repeat(64) },
      { action: 'cancel', taskId: Y.taskId },
      { credits: 0 },
    ])
      await reject({ ...request, ...changes });
    await reject({ ...cancel, taskId: Y.taskId });
    await reject({
      action: 'stop',
      projectId: X.projectId,
      instanceId: source.instanceId,
      chatId: Y.chatId,
      turnId: Y.turnId,
    });
  } else if (v === 'price' || v === 'params') {
    if (v === 'price') await main('configure', { credits: 11 });
    else await main('changePrompt', X.projectId);
    await approve.click({ timeout });
    await until('activityRefused');
    await center.getByRole('alert').waitFor({ state: 'visible', timeout });
    await reject(request);
  } else if (v === 'expired' || v === 'decline') {
    const action = v === 'expired' ? 'stop' : 'deny';
    await region.locator('[data-action="' + action + '"]').click({ timeout });
    await until('decision', X.chatId);
    await until('activityActed');
    await reject(request);
  } else {
    assert.ok(['concurrent', 'success', 'unknown'].includes(v));
    await main('configure', { success: v === 'success', loseResponse: v === 'unknown' });
    await main('hold', 'quoting');
    await approve.click({ timeout });
    await until('quoting');
    await Promise.all([reject(request), reject(request)]);
    await main('resume', 'quoting');
    await until('activityActed');
    await until('accepted');
    record.operation = await payment;
    assert.equal(record.operation.error, false);
    const taskId = record.operation.data.task.id;
    const task = await main('finishText', { projectId: X.projectId, taskId });
    record.result = {
      taskId,
      status: task.status,
      requestId: task.providerRequestId,
      assets: task.resultAssetIds,
      phase: task.jobPhase,
      error: task.error,
    };
    await reject(request);
    const phase = v === 'unknown' ? 'confirm' : task.status;
    const row = region.locator('[data-job="' + taskId + '"][data-status="' + phase + '"]');
    await row.waitFor({ state: 'visible', timeout });
    record.rendered = await row.evaluate(el => ({
      status: el.dataset.status,
      text: el.textContent,
      actions: el.querySelectorAll('button').length,
    }));
    assert.equal(record.rendered.status, phase);
    assert.equal(record.rendered.actions, 0);
    assert.equal(task.status, v === 'success' ? 'succeeded' : v === 'unknown' ? 'interrupted' : 'failed');
    if (v === 'unknown') {
      assert.equal(task.jobPhase, 'submit_unknown');
      assert.equal(task.providerRequestId, undefined);
      assert.match(record.rendered.text, /Submission unconfirmed/);
    }
    if (v === 'success') {
      const project = await read(path.join(root, 'projects', X.projectId + '.json'));
      assert.equal(task.resultAssetIds.length, 1);
      const asset = project.assets[task.resultAssetIds[0]];
      assert.equal(asset.kind, 'video');
      assert.equal(project.nodes.find(n => n.id === 'probe-video').assetId, asset.id);
      const file = path.resolve(root, 'assets', asset.path);
      assert.ok(file.startsWith(path.resolve(root, 'assets') + path.sep));
      const bytes = await readFile(file);
      const decoded = video(root, '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-');
      record.proof = { sha256: sha(bytes), bytes: bytes.length, frames: decoded.length / (320 * 180 * 3) };
      assert.equal(record.proof.frames, 10);
      assert.equal(record.proof.sha256, sha(await readFile(path.join(root, 'fixture.mp4'))));
    }
  }
  if (v === 'accepted' || v === 'delegate' || v === 'writeOK') {
    const row = region.locator('[data-job="' + record.result.taskId + '"][data-status="failed"]');
    await row.waitFor({ state: 'visible', timeout });
    record.rendered = await row.evaluate(el => ({
      status: el.dataset.status,
      text: el.textContent,
      actions: el.querySelectorAll('button').length,
    }));
  }
  await frames(page);
  record.latest = await list();
  await draw('final');
  const refused = named((await events()).slice(record.start), 'activityRefused');
  record.hostErrors = env.mainErrors;
  record.dispatchConflicts = refused.map(
    e => "Error occurred in handler for 'studio:activity:act': " + e.kind + ': ' + e.message.split('\n')[0],
  );
  record.refusals = refused.map(e => e.message);
  for (const { actual } of record.rejections)
    assert.ok(record.refusals.some(message => actual.refusal.includes(message)));
}

function check(r) {
  const events = r.all.slice(r.start);
  const variant = r.variant;
  const passed = ['concurrent', 'success', 'unknown', 'delegate', 'accepted', 'writeOK'].includes(variant);
  const reset = ['account', 'revoke', 'downgrade'].includes(variant);
  const rows = name => named(events, name);
  const accepted = rows('accepted');
  const approvals = rows('decision').filter(e => e.state === 'approved');
  const requests = rows('createRequest');
  if (variant === 'writePolicy') {
    assert.deepEqual(
      rows('writePolicy').map(e => e.paused),
      [true, false],
    );
    assert.equal(r.latest.find(p => p.projectId === r.X.projectId).turns[0].readOnly, true);
    assert.deepEqual(r.latest.find(p => p.projectId === r.X.projectId).turns[0].cards, []);
  }
  if (variant === 'writeRevoke' || variant === 'writePolicy') {
    // The append was already in flight at revocation. Its cancellation
    // follows it in the transcript. No success acknowledgment or order.
    assert.deepEqual(
      rows('decision').map(e => e.state),
      ['approved', 'cancelled'],
    );
    assert.equal(r.after[0].cards[0].cancellationReason, 'access_changed');
  } else assert.equal(approvals.length, Number(passed));
  assert.equal(requests.length, Number(passed));
  assert.equal(accepted.length, Number(passed));
  assert.equal(
    rows('activityRefused').length,
    r.rejections.length +
      Number(reset || ['params', 'price', 'writeFailure', 'writeRevoke', 'writePolicy'].includes(variant)),
  );
  assert.equal(rows('activityActed').length, Number(passed || ['expired', 'decline'].includes(variant)));
  assert.ok(r.rejections.length);
  assert.deepEqual(
    events.filter(e =>
      ['focus', 'nativeFocus', 'moveTop', 'appFocus', 'appShow', 'show', 'selection'].includes(e.type),
    ),
    [],
  );
  assert.equal(r.front, r.Y.projectId);
  assert.deepEqual(r.blurs, []);
  assert.deepEqual(r.viewAfter, r.view);
  assert.deepEqual(r.after[1].tasks, r.before[1].tasks);
  assert.ok(rows('commit').every(commit => commit.projectId === r.X.projectId));
  assert.ok(r.all.filter(e => e.type === 'access').every(e => e.projectId === e.target));
  if (reset) {
    assert.deepEqual(r.oldReply, { refusal: 'Activity access changed' });
    assert.equal(r.delivery.reconnected.filter(Boolean).length, 1);
    assert.deepEqual(r.history.old, [null]);
    assert.deepEqual(r.history.current, []);
    assert.deepEqual(r.delivery.old, [null]);
    assert.ok(!r.history.visible.includes('Approve once'));
    if (variant === 'account') assert.deepEqual(r.delivery.current, [null]);
    assert.equal(r.after[0].tasks[0].status, 'succeeded');
    if (variant === 'downgrade') {
      assert.match(r.history.visible, /Read only/);
      assert.equal(r.after[0].cards.length, 2);
      assert.ok(
        r.after[0].cards.every(card => card.state === 'cancelled' && card.cancellationReason === 'access_changed'),
      );
      assert.deepEqual(
        rows('decision').map(e => e.state),
        ['cancelled', 'cancelled'],
      );
      assert.equal(r.afterChange.find(p => p.projectId === r.X.projectId).turns[0].status, 'running');
      assert.equal(rows('card').length, 1);
    }
  }
  if (passed) {
    assert.equal(approvals[0].partId, r.payment.id);
    assert.ok(events.indexOf(approvals[0]) < events.indexOf(requests[0]));
    assert.equal(accepted[0].operation, requests[0].operation);
    assert.equal(accepted[0].credits, r.payment.credits);
    assert.deepEqual(r.after[0].cards, [{ id: r.payment.id, kind: 'payment', state: 'approved' }]);
    assert.equal(r.after[0].tasks.length, 2);
    assert.equal(r.after[0].tasks.find(t => t.id === r.result.taskId).status, r.result.status);
    assert.equal(
      r.latest.find(p => p.projectId === r.X.projectId).jobs.find(t => t.id === r.result.taskId).status,
      r.result.status,
    );
    assert.equal(rows('activityDownload').length, Number(variant === 'success'));
    if (variant === 'unknown') {
      assert.equal(rows('polled').length, 0);
      assert.equal(r.after[0].tasks.find(t => t.id === r.result.taskId).phase, 'submit_unknown');
    } else assert.ok(rows('polled').length);
    assert.equal(rows('completedRemote').length, Number(variant === 'success'));
    if (variant === 'success') assert.equal(rows('activityDownload')[0].digest, r.proof.sha256);
  } else {
    assert.equal(r.after[0].tasks.length, 1);
    assert.equal(rows('worker').length, 0);
    if (!reset && variant !== 'params') assert.deepEqual(r.before[0].tasks, r.after[0].tasks);
  }
}

const selected = process.argv.slice(2);
assert.ok(selected.every(name => checks.includes(name) || writes.includes(name)));
const failed = [];
for (const variant of selected.length ? selected : checks) {
  const spec = { group: 'U01', id: 'guard-' + variant, params: { variant } };
  const root = await profile();
  let result;
  try {
    if (variant === 'success')
      video(
        root,
        '-f',
        'lavfi',
        '-i',
        'color=c=purple:s=320x180:r=10:d=1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        'fixture.mp4',
      );
    result = await run(root, false, env => fixture(spec, root, env, exercise));
    check(result);
    console.log(JSON.stringify({ ...result, passed: true }));
  } catch (e) {
    if (result) console.log(JSON.stringify({ ...result, passed: false }));
    console.error(spec.id, e);
    failed.push(spec.id);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
assert.deepEqual(failed, []);
