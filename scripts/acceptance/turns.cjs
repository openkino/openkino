/* global q,trace,observeTurn */
module.exports = async ({ run, c, bench, test, w, png, dump, click, wait }) => {
  const { params: p, variant: v } = test,
    s = p.scenario;
  const events = [],
    frames = [];
  const press = async sel => {
    if (!(await run(sel => !!q(sel), sel))) return false;
    await click(sel);
    return true;
  };
  const input = '[data-testid=agent-input]';
  const collect = async tag => {
    const data = await run(tag => {
      observeTurn(tag);
      return trace.frames.splice(0);
    }, tag);
    frames.push(...data);
    await png(tag);
  };
  const start = async () =>
    run(inject => {
      const q = selector => document.querySelector(selector);
      const qa = selector => [...document.querySelectorAll(selector)];
      const visible = e => !!(e?.offsetWidth && e?.offsetHeight && e.getClientRects().length);
      window.trace = { frames: [], seq: 0 };
      window.observeTurn = tag => {
        const users = qa('[data-role=user]'),
          answers = qa('[data-role=assistant]'),
          old = answers[0];
        const head = old?.querySelector('.openkino-agent-worked-header');
        const failed = [...(old?.querySelectorAll('.openkino-agent-activity-failed') ?? [])].filter(visible);
        const status = q('[data-testid=agent-starting]');
        const rows = qa('[data-role=user],[data-role=assistant]').map(el => ({
          id: el.dataset.messageId,
          turn: el.dataset.turnId,
          request: el.dataset.requestId,
          role: el.dataset.role,
          text: el.innerText,
        }));
        trace.frames.push({
          tag,
          t: Date.now(),
          frame: trace.seq,
          session: q('[data-testid=agent-session]')?.dataset.sessionId,
          header: head?.innerText,
          expanded: head?.ariaExpanded,
          fail: failed.map(e => e.innerText),
          files: old?.querySelectorAll('[data-testid=agent-turn-files] img').length,
          copy: old?.querySelectorAll('.openkino-agent-reply-actions button').length,
          old: old?.innerText,
          answer: [...(old?.children ?? [])]
            .filter(el => !el.matches('[data-testid=agent-turn-files]'))
            .map(e => e.innerText),
          starting: visible(status) ? status.dataset.requestId : null,
          rows,
          userCount: users.length,
          queuedRequests: qa('[data-testid=agent-queued-message]').map(e => e.dataset.queueId),
          queue: qa('[data-testid=agent-queued-message]').map(e => e.innerText),
          running: q('[data-testid=agent-panel]')?.dataset.running,
          text: q('[data-testid=agent-input]')?.innerText,
          approval: !!q('.openkino-agent-approval-choices'),
          error: q('[data-testid=agent-error-card]')?.innerText,
        });
      };
      // Keep every animation frame, and record transitions that fall between
      // frames on a busy software compositor. Do not synthesize frame IDs.
      const pending = () =>
        JSON.stringify([
          q('[data-testid=agent-starting]')?.dataset.requestId,
          qa('[data-testid=agent-queued-message]').map(e => e.dataset.queueId),
        ]);
      let previous = pending();
      new MutationObserver(() => {
        const current = pending();
        if (current !== previous) {
          previous = current;
          observeTurn('transition');
        }
      }).observe(document.body, {
        subtree: true,
        childList: true,
        attributeFilter: ['data-request-id', 'data-queue-id'],
      });
      const observe = () => {
        trace.seq++;
        const body = q('.openkino-agent-worked-body');
        if (inject && trace.until && performance.now() >= trace.until && body) {
          if (!trace.open) {
            trace.open = trace.seq;
            body.hidden = false;
          } else if (trace.seq === trace.open + 1) {
            body.hidden = true;
            trace.until = 0;
          }
        }
        observeTurn('frame');
        requestAnimationFrame(observe);
      };
      requestAnimationFrame(observe);
    }, v === 'fault');
  const send = async text => {
    await press(input);
    await c('Input.insertText', { text });
    events.push({ action: 'send', text, t: Date.now() });
    await run(inject => {
      if (inject) trace.until = performance.now() + 730;
    }, v === 'fault');
    await press('[data-testid=agent-send]');
  };
  const until = async (probe, limit = 2200) => {
    const end = Date.now() + limit;
    do {
      if (await probe()) return true;
      await wait(25);
    } while (Date.now() < end);
    return false;
  };
  if (p.open || s === 'APP') await press('.openkino-agent-worked-header');
  await start();
  await collect('before');
  await send('fresh one');
  if (s === 'QUEUE') {
    await send('fresh two');
    if (!(await until(() => run(() => !!q('[data-testid=agent-queued-message]')))))
      throw Error('Second message never entered the queue');
    await run(() => observeTurn('queued'));
    bench.queued();
  }
  if (s === 'STOP' && !(await press('[data-testid=agent-interrupt]'))) throw Error('Missing interrupt action');
  if (s === 'AUTH') {
    await wait(150);
    await collect('failed');
    if (await press('[data-testid=agent-sign-in]')) {
      await wait(180);
      await press('[data-testid=agent-send]');
    }
  }
  if (s === 'APP') {
    await until(() => run(() => !!q('.openkino-agent-approval-choices')));
    await collect('approval');
    await press('button.openkino-agent-approval-choice');
  }
  const switchTo = async id => {
    await press('[data-testid=agent-chat-switcher]');
    await press('[data-chat-id="' + id + '"]');
    await wait(175);
  };
  if (s === 'SWITCH') {
    await switchTo(bench.other);
    await collect('away');
  }
  if ((p.delayMs ?? 0) >= 1200) await collect('pending');
  await until(
    () => bench.o.adapter.filter(e => e.kind === 'end').length === (s === 'QUEUE' ? 2 : 1),
    s === 'STOP' ? 970 : (p.delayMs ?? 1250) + 1200,
  );
  await wait(240);
  if (s === 'SWITCH') {
    await collect('awayEnd');
    await switchTo(bench.chatId);
    await collect('back');
    await bench.reload();
    await new Promise(resolve => {
      w.once('did-finish-load', resolve);
      w.reload();
    });
    await wait(780);
    await start();
  }
  await bench.snap('settled');
  await collect('final');
  dump('frames.json', frames);
  dump('actions.json', { events, injected: await run(() => trace.open) });
};
