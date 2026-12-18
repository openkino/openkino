/* global q,qa,mock,center */
const previewReady = require('./preview-ready.cjs');
const { createHash } = require('node:crypto');
module.exports = async ctx => {
  const { test, run, wait, dump, png, click, bench, key, c } = ctx;
  const { id, params: p, variant: v } = test;
  const ui = [];
  const exists = s => run(s => !!q(s), s);
  const press = async s => {
    if (!(await exists(s))) return false;
    await run(s => q(s).scrollIntoView({ block: 'nearest' }), s);
    await wait(40);
    await click(s);
    return true;
  };
  const keyboard = async (s, k = ' ', code = 32) => {
    if (!(await exists(s))) return false;
    await run(s => q(s).focus(), s);
    await key(k, code);
    return true;
  };
  const take = async (tag, shot = true, readiness) => {
    await wait(95);
    const row = await run(tag => {
      const list = (s, f) => qa(s).map(f);
      const visible = e =>
        !!(
          e &&
          e.getClientRects().length &&
          e.offsetWidth &&
          e.offsetHeight &&
          getComputedStyle(e).visibility === 'visible'
        );
      const btn = s => {
        const b = q(s);
        return !visible(b)
          ? null
          : {
              text: b.innerText,
              disabled: b.disabled || b.ariaDisabled === 'true',
              label: b.ariaLabel,
              title: b.title,
              focus: b === document.activeElement,
              hit: b.contains(document.elementFromPoint(...center(b))),
            };
      };
      const image = e => {
        if (!e?.naturalWidth) return null;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(e, 0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const nearCards = qa('[data-testid=agent-message-attachment]').filter(e => {
        const sc = e.closest('.openkino-agent-viewport') ?? document.body;
        const r = e.getBoundingClientRect(),
          v = sc.getBoundingClientRect();
        return r.bottom >= v.top - v.height && r.top <= v.bottom + v.height;
      });
      const details = e => ({
        id: e.dataset.attachmentId,
        hash: e.dataset.digest,
        text: e.innerText,
        img: image(e.querySelector('img')),
        status: e.dataset.status,
        focus: e.contains(document.activeElement),
        label: e.querySelector('button')?.ariaLabel,
      });
      const refs = list(
        '[data-role=user] [data-testid=agent-message-reference],[data-role=user] .openkino-agent-inline-reference',
        e => ({
          id: e.dataset.nodeId,
          text: e.innerText,
          disabled: e.disabled || e.dataset.deleted === 'true',
          inline: !!e.closest('.openkino-agent-user-bubble'),
          title: e.title,
        }),
      );
      const preview = q('[data-testid=agent-preview]');
      const generate = q('.generate-button');
      const panel = q('[data-testid=text-problems]');
      const review = q('[data-testid=agent-review]');
      return {
        tag,
        t: performance.now(),
        at: Date.now(),
        text: q('[data-testid=agent-input]')?.innerText,
        refs,
        history: list('[data-testid=agent-message-attachment]', details),
        attachments: list('[data-testid=agent-attachment]', details),
        mentions: list('.openkino-agent-composer .prompt-reference-chip', e => e.dataset.promptReference),
        issues: list('[data-testid=agent-issue]', e => e.innerText),
        error: q('.openkino-agent-error-card')?.innerText,
        preview: visible(preview)
          ? {
              color: image(preview.querySelector('img')),
              id: preview.dataset.attachmentId,
              width: preview.querySelector('img')?.getBoundingClientRect().width,
            }
          : null,
        near: nearCards.length,
        nearIds: nearCards.map(el => el.dataset.attachmentId),
        active: mock.active.size,
        focus: document.activeElement.dataset.testid,
        previewText: q('.agent-review-text')?.innerText,
        review: visible(review) ? review.innerText : null,
        send: btn('[data-testid=agent-send]'),
        queue: list('[data-testid=agent-queued-message]', e => e.innerText),
        user: list('[data-role=user] .openkino-agent-user-bubble', e => e.innerText),
        selected: list('.node.selected', e => e.dataset.nodeId),
        hover: q('.reference-hover-card')?.innerText,
        agent: q('[data-testid=agent-model-select]')?.innerText,
        config: q('.node-composer')?.innerText,
        alert: q('.node-composer .composer-error')?.innerText,
        model: btn('.model-trigger'),
        menu: list('.model-menu button', e => ({
          id: e.dataset.modelId,
          name: e.innerText,
          disabled: e.disabled || e.ariaDisabled === 'true',
          reason: e.title,
        })),
        enabled: !!generate && !generate.disabled && generate.ariaDisabled !== 'true',
        reason: generate?.ariaLabel,
        panel: visible(panel)
          ? {
              text: panel.innerText,
              focus: panel.contains(document.activeElement),
              first: document.activeElement === panel.querySelector('[data-conflict]'),
            }
          : null,
        dialog: q('[role=dialog]')?.innerText?.slice(0, 480),
        check: btn('[data-testid=text-check]'),
        body: document.body.innerText.slice(-1024),
        hitEvents: window.observed.splice(0),
      };
    }, tag);
    if ((id === 'R09-RACE' && v.startsWith('node')) || id === 'R08-RENAME' || (id === 'R09-REF' && v === 'denied')) {
      row.agentView = await require('./reference-window.cjs').observe(ctx, tag);
    }
    if (shot) {
      const frame = await png(tag, undefined, { afterPaint: true });
      row.detail = await require('./visibility.cjs').inspect(ctx, tag, frame);
    }
    ui.push({
      ...row,
      readiness,
      wire: bench.o.wire.length,
      calls: bench.o.ipc.length,
      jobs: bench.o.jobs.length,
      writes: bench.o.writes.length,
    });
    dump('ui.json', ui);
    return row;
  };
  const observe = async () =>
    run(() => {
      window.observed = [];
      for (const type of ['keydown', 'click', 'paste', 'drop', 'change', 'compositionstart'])
        document.addEventListener(
          type,
          e =>
            window.observed.push({
              type: e.type,
              trusted: e.isTrusted,
              key: e.key,
              repeat: e.repeat,
              target: e.target.closest?.('button,input')?.dataset.testid,
            }),
          true,
        );
    });
  const reopen = async (reload = true) => {
    if (reload) await bench.reload();
    // Fresh renderer and transcript service. The outer profile remains isolated.
    const ready = new Promise(r => ctx.w.once('did-finish-load', r));
    ctx.w.reload();
    await ready;
    await wait(900);
    await run(() => {
      const q = s => document.querySelector(s),
        qa = s => [...document.querySelectorAll(s)],
        rect = e => {
          const r = (typeof e === 'string' ? q(e) : e).getBoundingClientRect();
          return [r.x, r.y, r.width, r.height];
        },
        center = e => {
          const [x, y, w, h] = rect(e);
          return [x + w / 2, y + h / 2];
        };
      Object.assign(window, { q, qa, rect, center });
    });
    await observe();
  };
  const file = async (index, method = '文件选择', selector = '[data-testid=agent-attachment-input]') => {
    if (method === '文件选择') {
      if (!(await exists(selector))) return false;
      const root = (await c('DOM.getDocument')).root.nodeId;
      const { nodeId } = await c('DOM.querySelector', { nodeId: root, selector });
      await c('DOM.setFileInputFiles', { nodeId, files: [bench.filePath(index)] });
    } else {
      await run(
        ({ f, method }) => {
          const dt = new DataTransfer();
          dt.items.add(new File([Uint8Array.from(atob(f.data), ch => ch.charCodeAt(0))], f.name, { type: f.mimeType }));
          if (method === '粘贴')
            q('[data-testid=agent-input]').dispatchEvent(
              new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
            );
          else
            q('.openkino-agent-chat').dispatchEvent(
              new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }),
            );
        },
        { f: typeof index === 'number' ? bench.files[index] : index, method },
      );
    }
    await wait(180);
    return true;
  };
  const open = async (which, i, tag) => {
    const sel = '[data-testid=' + which + ']:nth-child(' + (i + 1) + ') [data-testid=attachment-open]';
    const attachmentId = await run(s => q(s)?.closest('[data-attachment-id]')?.dataset.attachmentId, sel);
    const activated = i % 2 === 0 ? await press(sel) : await keyboard(sel);
    const readiness = activated ? await run(previewReady, attachmentId) : undefined;
    await take(tag, true, readiness);
    await key('Escape', 27);
    await take(tag + 'Back', false);
  };
  await observe();
  await wait(250);
  const tools = { ...ctx, ui, take, press, keyboard, file, exists, open, reopen };
  if (/^R(03|11)-/.test(id)) return require('./model-window.cjs')(tools);
  if (id.startsWith('R09-')) return require('./history-window.cjs')(tools);
  if (id.startsWith('R08-')) {
    if (['compose', 'only'].includes(v)) {
      await press('[data-testid=agent-input]');
      if (v !== 'only') await c('Input.insertText', { text: test.refs.sameLabel + ' original ' });
      for (const [n, nodeId] of bench.refsFor().entries()) {
        await press('[data-testid=agent-mention]');
        const selector = '[data-testid=agent-mention-menu] [role=option]';
        await take('mention' + n);
        await press(selector + ':nth-of-type(' + (test.refs.nodeIds.indexOf(nodeId) + 1) + ')');
        if (v !== 'only') await c('Input.insertText', { text: ' end' + n + ' ' });
      }
      await take('draft');
      await press('[data-testid=agent-send]');
      await wait(420);
    }
    if (p.scenario === 'LEGACY') await reopen();
    await take('references');
    if (id === 'R08-RENAME') await require('./reference-window.cjs').interact(tools, true);
    if (p.scenario === 'UNDO') {
      await bench.change({ type: 'undo' });
      await run('mock.refresh()');
      await take('restored');
    }
    const count = await run("qa('[data-role=user] [data-testid=agent-message-reference]').length");
    for (let i = 0; i < count; i++) {
      const [x, y] = await run(i => center(qa('[data-role=user] [data-testid=agent-message-reference]')[i]), i);
      await ctx.move(x, y);
      await wait(310);
      await take('hover' + i, false);
      await click(x, y);
      await wait(330);
      await take('locate' + i);
    }
    return;
  }
  const draft = 'agent-attachment',
    history = 'agent-message-attachment';
  if (p.method) {
    for (let i = 0; i < p.count; i++) await file(i, p.method);
    if (v === 'caption') {
      await press('[data-testid=agent-input]');
      await c('Input.insertText', { text: 'Picture caption' });
    }
    await take('draft');
    for (let i = 0; i < p.count; i++) await open(draft, i, 'input' + i);
    await press('[data-testid=agent-send]');
    await wait(500);
    await bench.snap('sent');
    if (p.mode === '切回') {
      bench.setChat(bench.other);
      await reopen(false);
      await take('other');
      bench.setChat(bench.chatId);
      await reopen(false);
    }
    if (p.mode === '重启') await reopen();
    const [x, y] = await run(() => center(q('[data-role=user] time')));
    await ctx.move(x, y);
    await wait(200);
    await take('history');
    for (let i = 0; i < p.count; i++) await open(history, i, 'image' + i);
  } else if (p.status) {
    await take('broken');
    await open(history, 0, 'bad');
    await open(history, 1, 'good');
    await press('[data-testid=agent-input]');
    await key('ArrowUp', 38);
    await take('restored');
  } else if (p.kind) {
    const call = async args =>
      run(async args => {
        try {
          return await window.bench.agent(args);
        } catch (e) {
          return { error: String(e) };
        }
      }, args);
    const chat = (await call({ method: 'listChats' }))[0],
      msg = chat.messages.find(x => x.role === 'user');
    const valid = {
      method: 'submission',
      intent: 'preview',
      ...bench.scoped(),
      messageId: msg.id,
      attachmentId: msg.attachments[1].attachmentId,
      scope: msg.attachments[1].scope,
    };
    const bad = { ...valid, attachmentId: msg.attachments[0].attachmentId };
    if (id === 'R02-USER') bench.setAccount('changed');
    if (id === 'R02-CHAT') bad.chatId = bench.other;
    if (id === 'R02-PROJ') bad.projectId = bench.second;
    if (v === 'outside') {
      bad.attachmentId = '../outside';
      bad.path = '/invalid';
    }
    if (v === 'message') bad.messageId = 'another';
    const summarize = res => ({
      error: res?.error,
      status: res?.status,
      hash: res?.data && createHash('sha256').update(Buffer.from(res.data, 'base64')).digest('hex'),
    });
    const rejected = summarize(await call(bad));
    bench.setAccount('sample');
    bench.o.access = { rejected, valid: summarize(await call(valid)) };
    await take('scope');
  } else if (p.types) {
    for (const i of [0, 2, 3, 4]) await file(i, '拖入');
    await file({ name: 'file.bin', mimeType: 'application/octet-stream', data: 'AAEC' }, '拖入');
    await file({ ...bench.files[0], mimeType: 'image/jpeg', name: 'fake.jpg' }, '拖入');
    await take('types');
    await press('[data-testid=agent-send]');
    await take('blocked');
    for (const i of [6, 5])
      await press('[data-testid=agent-attachment]:nth-child(' + i + ') [data-testid=attachment-remove]');
    await press('[data-testid=agent-send]');
    await wait(520);
    await take('sent');
  } else if (p.cacheMiB) {
    await take('first');
    for (let j = p.count - 1; j >= 0; j -= 3) {
      await run(i => qa('[data-testid=agent-message-attachment]')[i]?.scrollIntoView({ block: 'center' }), j);
      await wait(110);
      await take('scroll' + j, false);
    }
    await take('last');
    await press('.openkino-agent-collapse');
    await take('closed');
    bench.setChat(bench.other);
    await reopen(false);
    await take('other');
  }
};
