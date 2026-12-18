/* global q,qa,measure,trace,mock */
module.exports = async ({ test, run, bench, click, wait, png, dump, c, down, move, up }) => {
  const { params: p, variant, fixture: f } = test;
  const input = '[data-testid=agent-input]';
  const setup = async () => {
    await run(f => {
      const el = q('.openkino-agent-viewport'),
        chat = q('.openkino-agent-chat');
      const editor = q('[data-testid=agent-input]');
      const css = getComputedStyle(editor);
      editor.style.lineHeight =
        (editor.offsetHeight + f.deltaHeightPx - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom)) / 5 + 'px';
      // Calibrate a synthetic history and panel once, before any gestures.
      chat.style.height = chat.clientHeight + f.baseViewportHeight - el.clientHeight + 'px';
      chat.style.flex = 'none';
      el.scrollTop = el.scrollHeight;
    }, f);
    await wait(160);
    await run(f => {
      const el = q('.openkino-agent-viewport');
      const first = el.firstElementChild;
      first.style.marginTop = f.baseScrollHeight - el.scrollHeight + 'px';
      el.scrollTop = el.scrollHeight;
    }, f);
    for (let i = 0; i < 3; i++) {
      await wait(85);
      await run(f => {
        const el = q('.openkino-agent-viewport'),
          first = el.firstElementChild;
        first.style.marginTop =
          parseFloat(getComputedStyle(first).marginTop) + f.baseScrollHeight - el.scrollHeight + 'px';
        el.scrollTop = el.scrollHeight;
      }, f);
    }
    await wait(120);
  };
  await setup();
  await run(() => {
    const el = q('.openkino-agent-viewport');
    window.trace = { frames: [], writes: [], events: [], frame: 0, el };
    for (const type of ['wheel', 'scroll', 'compositionstart', 'compositionend', 'input', 'pointerdown', 'click'])
      window.addEventListener(
        type,
        e => {
          trace.events.push({
            type,
            t: performance.now(),
            frame: trace.frame,
            dy: e.deltaY,
            trusted: e.isTrusted,
            target: e.target?.closest?.('button')?.className || e.target?.className?.toString(),
          });
        },
        true,
      );
    const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    const write = (v, type, top) => {
      if (v.classList.contains('openkino-agent-viewport'))
        trace.writes.push({
          t: performance.now(),
          frame: trace.frame,
          type,
          top,
          original: v === el,
          connected: v.isConnected,
        });
    };
    Object.defineProperty(Element.prototype, 'scrollTop', {
      ...desc,
      set(n) {
        write(this, 'set', n);
        desc.set.call(this, n);
      },
    });
    for (const fn of ['scroll', 'scrollTo', 'scrollBy']) {
      const native = Element.prototype[fn];
      Element.prototype[fn] = function (...args) {
        write(this, fn, args[0]?.top ?? args[1]);
        return native.apply(this, args);
      };
    }
    window.measure = tag => {
      const view = q('.openkino-agent-viewport');
      if (!view) return;
      const top = view.getBoundingClientRect().top;
      const rects = qa('[data-testid=agent-message]').map(n => {
        const b = n.getBoundingClientRect();
        return {
          id: n.dataset.messageId ?? n.innerText.match(/Row\d+/)?.[0]?.replace(/^Row/, 'row-'),
          y: b.top - top,
          h: b.height,
        };
      });
      const e = q('[data-testid=agent-input]');
      const r = {
        t: performance.now(),
        tag,
        frame: trace.frame,
        session: q('[data-testid=agent-session]')?.dataset.sessionId,
        height: view.clientHeight,
        width: view.clientWidth,
        total: view.scrollHeight,
        top: view.scrollTop,
        input: e?.offsetHeight,
        queue: qa('[data-testid=agent-queued-message]').length,
        pics: qa('[data-testid=agent-turn-files] img').filter(n => n.naturalWidth).length,
        running: q('[data-testid=agent-panel]')?.dataset.running,
        approval: !!q('.openkino-agent-approval-choices'),
        fold: !!q('.openkino-agent-worked-header'),
        rects,
      };
      trace.frames.push(r);
      return r;
    };
    const observe = () => {
      trace.frame++;
      measure('frame');
      requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
  });
  const mark = async (tag, photo = false) => {
    const result = await run(tag => measure(tag), tag);
    if (photo) await png(tag);
    return result;
  };
  const wheel = async () => {
    await c('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 1300, y: 410, deltaY: -300, deltaX: 0 });
    await wait(210);
  };
  const grow = async () => c('Input.insertText', { text: 'one\ntwo\nthree\nfour\nfive' });
  const before = await mark('baseline');
  if (p.following === false) await wheel();
  const start = await mark('start', true);
  const act = p.action;
  if (act === 'NL' || act === 'IME') {
    await click(input);
    if (act === 'IME')
      await c('Input.imeSetComposition', { text: '拼音组字'.repeat(32), selectionStart: 5, selectionEnd: 5 });
    else await grow();
    if (variant === 'fault')
      await run(() => {
        const el = q('.openkino-agent-viewport');
        el.scrollTop = el.scrollHeight;
        trace.injected = true;
      });
  } else if (act === 'IMG') {
    await run(() => {
      mock.ready = true;
      mock.releaseImage?.();
    });
  } else if (act === 'W') {
    const x = await run(() => q('.agent-panel-resizer').getBoundingClientRect().left + 3);
    await move(x, 420);
    await down(x, 420);
    const end = x + (variant === 'wider' ? -100 : 60);
    await move(end, 420, 1);
    await up(end, 420);
  } else if (act === 'S' || act === 'BTN') {
    if (act === 'BTN') {
      bench.running(true);
      await wait(90);
    }
    await click(input);
    await c('Input.insertText', { text: 'fresh one' });
    await click('[data-testid=agent-send]');
    if (act === 'BTN') {
      await mark('queued', true);
      bench.running(false);
    }
    if (act === 'S') {
      const deadline = Date.now() + 2500;
      while (Date.now() < deadline && !(await run(() => !!q('.openkino-agent-approval-choice')))) await wait(25);
      await wait(80);
      await mark('approval', true);
      if (p.following) await click('.openkino-agent-approval-choice');
      else {
        // Resolve through the normal bridge without dragging a detached reader down.
        const { id } = bench.o.transport.find(e => e.part?.type === 'approval').part;
        await run(
          (id, chatId) => window.studio.agentInvoke({ method: 'resolveApproval', chatId, id, approved: true }),
          id,
          bench.chatId,
        );
      }
    }
    await wait(1000);
    if (variant === 'delete') {
      const first = start.rects.find(r => r.y + r.h > 0);
      await bench.remove(first.id);
    }
  } else if (p.burst) {
    await run(count => {
      const el = trace.el;
      window.addEventListener(
        'wheel',
        () => {
          const surface = q('.openkino-agent-composer-surface');
          surface.style.paddingTop = '48px';
          trace.burst = 0;
          const callback = [...mock.observers].find(([, x]) => x.rows.some(row => row.target === el));
          if (callback)
            for (let i = 0; i < count; i++) {
              const [self, { fn, rows }] = callback;
              fn(rows, self);
              trace.burst++;
            }
          trace.burstFrame = trace.frame;
        },
        { capture: true, once: true },
      );
    }, p.burst);
    await wheel();
  }
  await wait(210);
  await mark('changed', true);
  if (act === 'NL' || act === 'IME') {
    if (act === 'IME') await c('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
    else {
      await run(() => {
        const range = document.createRange();
        range.selectNodeContents(q('[data-testid=agent-input]'));
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      });
      await c('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', windowsVirtualKeyCode: 8 });
      await c('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', windowsVirtualKeyCode: 8 });
    }
    await wait(160);
  }
  if (p.burst) {
    await click('[data-testid=agent-chat-switcher]');
    await click('[data-chat-id="' + bench.other + '"]');
    await wait(130);
    await run(() => {
      trace.el.style.paddingTop = '90px';
    });
    await wait(120);
  } else if (!p.following) {
    await mark('preJump');
    if (await run(() => q('.openkino-agent-to-bottom')?.dataset.visible === 'true'))
      await click('.openkino-agent-to-bottom');
    await wait(260);
  }
  await mark('end', true);
  const data = await run(() => {
    const { el, ...out } = trace;
    return out;
  });
  dump('frames.json', data.frames);
  delete data.frames;
  dump('actions.json', { ...data, before });
};
