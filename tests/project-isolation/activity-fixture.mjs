import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFile, readdir, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { model, read, ok, body, timeout } from './offline-desktop.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const textNode = (id, text, x = 0) => ({
  id,
  kind: 'text',
  title: id,
  text,
  x,
  y: 0,
  width: 240,
  height: 170,
  createdAt: new Date().toISOString(),
  ...(text
    ? { textStyle: 'sticky' }
    : {
        prompt: 'offline probe',
        config: {
          provider: 'local_cli',
          model: 'local/codex/text',
          mode: '标准',
          ratio: '文本',
          resolution: '文本',
          duration: 0,
          count: 1,
        },
      }),
});
const videoNode = () => ({
  id: 'probe-video',
  kind: 'video',
  title: 'Preview',
  x: 380,
  y: 220,
  width: 420,
  height: 236,
  createdAt: new Date().toISOString(),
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
});
export async function fixture(spec, root, env, exercise) {
  const { app, page, events, until, pid, call } = env;
  const { variant } = spec.params;
  const ui = spec.group === 'U01';
  const turns = [],
    jobs = [],
    endpoints = [];
  const record = { id: spec.id, pid, variant, phases: [], shots: [] };
  const main = (name, input) => app.evaluate((_, { name, input }) => globalThis.routing[name](input), { name, input });
  const current = () => page.evaluate(async () => (await window.studio.loadProject()).id);
  const draw = async name => {
    const dest = process.env.OPENKINO_ACTIVITY_SCREENSHOTS;
    if (!dest) return;
    const folder = path.resolve(dest);
    assert.ok(folder.startsWith(path.resolve('tmp') + path.sep));
    await mkdir(folder, { recursive: true });
    const file = spec.id + '-' + name + '.png';
    const mask = page.getByText(/[\w.]+@[\w.]+|[/]Users[/]|file:[/][/]|Bearer /);
    const buffer = await page.screenshot({ path: path.join(folder, file), mask: [mask], timeout });
    record.shots.push({ file, sha256: sha(buffer) });
  };
  const dispatch = command => page.evaluate(cmd => window.studio.dispatch(cmd), command);
  const disk = async p => {
    const file = await readFile(path.join(root, 'projects', p.projectId + '.json'));
    const project = JSON.parse(file);
    assert.equal(project.id, p.projectId);
    const { projectId, chatId, turnId } = p;
    const transcript = await readFile(
      path.join(root, 'agent', 'projects', projectId, 'chats', chatId, 'transcript.jsonl'),
      'utf8',
    ).catch(e => {
      if (e.code !== 'ENOENT') throw e;
      return '';
    });
    // Read complete transcript records directly from disk, including individual
    // part appends/updates. A pending card in an earlier line can be obsolete.
    const messages = new Map();
    for (const line of transcript.split('\n').slice(0, -1).filter(Boolean)) {
      const entry = JSON.parse(line);
      if ('retracted' in entry) entry.retracted.forEach(id => messages.delete(id));
      else if ('part' in entry) messages.get(entry.messageId)[entry.index] = entry.part;
      else messages.set(entry.id, entry.parts);
    }
    const cards = Array.from(messages.values())
      .flat()
      .filter(c => c.type === 'approval')
      .map(({ id, kind, state, cancellationReason }) => ({
        id,
        kind,
        state,
        ...(cancellationReason ? { cancellationReason } : {}),
      }));
    return {
      projectId,
      chatId,
      turnId,
      digest: sha(file),
      name: project.name,
      revision: project.revision,
      nodes: project.nodes.map(n => [n.id, n.text]),
      tasks: project.tasks.map(t => ({
        id: t.id,
        status: t.status,
        phase: t.jobPhase,
        request: t.providerRequestId,
        result: t.resultText,
      })),
      transcriptSha256: sha(transcript),
      cards,
    };
  };
  const probe = async (label, withTask, withPayment = false) => {
    const projectId = await current();
    await dispatch({ type: 'rename_project', name: label });
    await page.evaluate(id => window.studio.setRemoteEditAllowed(id, true), projectId);
    const { bindingId } = await call('target_project', { projectId, clientId: randomUUID(), access: 'edit' });
    const node = n => dispatch({ type: 'create_node', node: n });
    await node({ ...textNode('probe', label + '0', 90), y: 378 });
    if (withTask) {
      const work = textNode('work', '', 380);
      // Distinct provider slots allow both real workers to run at the gate.
      if (label === 'B') work.config.model = 'local/claude/text';
      await node(work);
    }
    if (withPayment) await node(videoNode());
    const { turnId, chatId } = await call('agent_chat_send', {
      bindingId,
      source: 'cloud',
      clientRequestId: randomUUID(),
      text: spec.id + ' ' + label,
    });
    turns.push(chatId);
    await until('paused', chatId);
    const item = { projectId, bindingId, turnId, chatId, instance: await main('instance', projectId) };
    if (withTask) {
      const job = await main('startText', { projectId, nodeId: 'work' });
      item.taskId = job.id;
      jobs.push({ projectId, taskId: job.id });
      await until('task-' + job.id);
      assert.equal((await disk(item)).tasks.find(t => t.id === job.id).status, 'running');
    }
    return item;
  };
  const showDraft = async Y => {
    const field = page.locator('.sticky-text').first();
    await page.waitForFunction(() => document.querySelector('.sticky-text')?.value === 'B0', null, { timeout });
    await call('canvas_view', { bindingId: Y.bindingId, action: 'select', nodeIds: ['probe'] });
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
    });
    await until('saveTextDraft');
  };
  const view = async Y => {
    const selected = (await call('canvas_view', { bindingId: Y.bindingId, action: 'get_state' })).selectedNodeIds;
    const [file] = await readdir(path.join(root, 'drafts'));
    const draft = file && (await read(path.join(root, 'drafts', file)));
    const field = await page
      .locator('.sticky-text')
      .first()
      .evaluate(el => ({ value: el.value, focused: el === document.activeElement }));
    return {
      front: await current(),
      selected,
      field,
      projectId: draft?.projectId,
      base: draft?.base.text,
      saved: draft?.value.text,
    };
  };
  const waiting = async p => {
    const { bindingId, chatId } = p;
    const answer = await call('agent_chat_pending_approvals', { bindingId, chatId });
    assert.equal(answer.turnId, p.turnId);
    assert.equal(answer.cards.length, 1);
    return answer.cards[0];
  };
  const refuse = async (p, onCard) => {
    const { chatId, bindingId, turnId } = p;
    const label = 'step-' + randomUUID();
    await main('requestProbe', { chatId, label });
    const wait = await call('agent_chat_wait', { bindingId, chatId, timeoutSeconds: 30 });
    assert.equal(wait.status, 'waiting_user');
    const card = await waiting(p);
    assert.equal(card.kind, 'permission');
    await until('delivered-' + card.id);
    await onCard?.(card);
    await call('agent_chat_respond_approval', { bindingId, chatId, turnId, approvalId: card.id, approved: false });
    assert.deepEqual(await main('probeAnswer', label), { value: false });
    return { chatId, turnId, id: card.id, wait: wait.status };
  };
  const end = async p => {
    const { chatId, bindingId, turnId } = p;
    await main('release', chatId);
    await until('released', chatId);
    const state = await call('agent_chat_wait', { bindingId, chatId, timeoutSeconds: 30 });
    assert.equal(state.turnId, turnId);
    if (variant !== 'off') await until('delivered-' + turnId);
    return state.status;
  };
  const finish = async p => {
    await main('resume', 'task-' + p.taskId);
    return main('finishText', { taskId: p.taskId, projectId: p.projectId });
  };
  let payment;
  try {
    assert.equal(timeout, 30000);
    await main('configure', { activity: true, watch: true, credits: 9, receivedText: variant === 'mixed' });
    await page.evaluate(() => window.studio.saveExternalApprovals({ nonPaid: true, paid: false }));
    const enabled = variant !== 'off';
    await page.evaluate(() => window.studio.saveTurnWebhook({ enabled: true, url: 'https://activity.invalid/turn' }));
    if (!enabled) await page.evaluate(() => window.studio.saveTurnWebhook({ enabled: false }));
    record.webhook = await page.evaluate(() => window.studio.getTurnWebhook());
    assert.deepEqual(record.webhook, { enabled, configured: true });
    const X = (record.X = await probe('A', ui || spec.group === 'T18' || ['later', 'off'].includes(variant), ui));
    if (ui) {
      const tx = await model(app, X.chatId);
      endpoints.push(tx);
      const node = ok(await tx.raw('canvas_read_nodes', { nodeIds: ['probe-video'], fields: ['title'] })).nodes[0];
      payment = tx
        .raw('canvas_generate_media', {
          nodeId: node.id,
          operationId: randomUUID(),
          kind: 'video',
          expectedFingerprint: node.generationFingerprint,
        })
        .then(
          r => ({ error: !!r.isError, data: body(r) }),
          e => ({ closed: e.name }),
        );
      await Promise.race([
        until('card', X.chatId),
        payment.then(result => assert.fail('no payment card ' + JSON.stringify(result))),
      ]);
      record.payment = await waiting(X);
      assert.equal(record.payment.credits, 9);
      assert.equal(record.payment.kind, 'payment');
      await until('delivered-' + record.payment.id);
    }
    await page.evaluate(() => window.studio.newProject('B'));
    const Y = (record.Y = await probe('B', ui));
    assert.notEqual(X.projectId, Y.projectId);
    if (ui) {
      await showDraft(Y);
      await page.evaluate(() => {
        window.draftBlur = [];
        document.activeElement.addEventListener('blur', () => window.draftBlur.push(performance.now()));
      });
      record.view = await view(Y);
      assert.deepEqual(record.view, {
        front: Y.projectId,
        selected: ['probe'],
        field: { value: 'B draft', focused: true },
        projectId: Y.projectId,
        base: 'B0',
        saved: 'B draft',
      });
    }
    record.before = await Promise.all([disk(X), disk(Y)]);
    assert.deepEqual(
      record.before.map(p => p.nodes.find(n => n[0] === 'probe')[1]),
      ['A0', 'B0'],
    );
    record.start = (await events()).length;
    await exercise({
      spec,
      root,
      env,
      X,
      Y,
      main,
      current,
      draw,
      view,
      disk,
      waiting,
      refuse,
      end,
      finish,
      payment,
      record,
      tx: endpoints[0],
    });
    record.after = await Promise.all([disk(X), disk(Y)]);
    record.front = await current();
    if (ui) {
      record.viewAfter = await view(Y);
      record.blurs = await page.evaluate(() => window.draftBlur);
    }
    record.all = await events();
    return record;
  } finally {
    let timer;
    try {
      await Promise.race([
        main('settleActivity', { jobs, turns }).then(() => payment),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('Activity teardown deadline exceeded')), timeout);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      for (const tx of endpoints) await tx.close();
    }
  }
}
