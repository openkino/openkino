/* global mock,q,qa,rect,measure,clock,trace,step */
module.exports = async ({ test, run, c, wait, dump, png, click, key }) => {
  const { board: b, variant: v, id } = test;
  const real = v === 'real';
  const send = async (type, [x, y], buttons, modifiers = 0) =>
    c('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      buttons,
      button: type === 'mouseMoved' && !buttons ? 'none' : 'left',
      clickCount: type === 'mouseMoved' ? 0 : 1,
      modifiers,
    });
  const point = (xy, mods = 0) => send('mouseMoved', xy, 1, mods);
  const down = (xy, mods = 0) => send('mousePressed', xy, 1, mods);
  const up = xy => send('mouseReleased', xy, 0);
  await run(() => {
    window.trace = { frames: [], events: [], pointer: [], id: 0 };
    for (const kind of [
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointercancel',
      'lostpointercapture',
      'gotpointercapture',
    ])
      window.addEventListener(
        kind,
        e => {
          trace.pointer = [e.clientX, e.clientY];
          trace.id = e.pointerId;
          if (kind === 'pointerup' && trace.done) {
            clock.now = performance.now();
            measure('release', clock.now);
          }
          trace.events.push({
            kind,
            wall: performance.now(),
            pointer: trace.pointer,
            shift: e.shiftKey,
            trusted: e.isTrusted,
            hit: e.target.className?.toString(),
            target: e.target.closest?.('[data-testid=canvas]') ? 'canvas' : e.target.tagName,
            node: e.target.closest?.('[data-node-id]')?.dataset.nodeId,
          });
        },
        true,
      );
  });
  if (test.params.event || id === 'R04-SHIFT') await click(665, 771);
  const init = async () =>
    run(real => {
      const request = requestAnimationFrame.bind(window),
        cancel = cancelAnimationFrame.bind(window);
      const callbacks = new Map();
      window.clock = { now: performance.now(), request, callbacks };
      let seq = -1;
      if (!real) {
        window.requestAnimationFrame = fn => {
          callbacks.set(--seq, fn);
          return seq;
        };
        window.cancelAnimationFrame = n => (n < 0 ? callbacks.delete(n) : cancel(n));
      }
      window.measure = (tag, t = clock.now) => {
        const el = q('[data-testid=canvas]'),
          camera = q('.canvas-camera');
        const m = camera ? new DOMMatrix(getComputedStyle(camera).transform) : null;
        const prev = trace.frames.at(-1);
        const { projectId, ids, viewport } = mock.committed;
        const r = {
          tag,
          t,
          wall: performance.now(),
          pointer: trace.pointer,
          canvas: rect(el),
          rail: rect('.left-toolbar'),
          box: rect('.selection-box'),
          cam: m ? [m.e, m.f, m.a] : prev?.cam,
          project: projectId,
          viewport,
          ids,
          painted: qa('.node.selected').map(n => n.dataset.nodeId),
          mounted: !!el,
          captured: !!el?.hasPointerCapture(trace.id),
          pending: callbacks.size,
          autopan: [...callbacks.values()].filter(fn => fn.name === 'panMarquee').length,
        };
        trace.frames.push(r);
        return r;
      };
      window.step = (tag, dt = 0) => {
        clock.now += dt;
        for (const n of [...callbacks.keys()]) {
          const fn = callbacks.get(n);
          callbacks.delete(n);
          if (fn) fn(clock.now);
        }
        return measure(tag);
      };
      measure('init');
    }, real);
  const snap = (tag, dt) => run((tag, dt) => step(tag, dt), tag, dt ?? 0);
  const many = async (tag, n, ms) =>
    run(
      (tag, n, ms) => {
        for (let i = 0; i < n; i++) step(tag, ms);
      },
      tag,
      n,
      ms,
    );
  let end = b.end;
  const cleanup = async () => {
    const out = await run(() => ({
      frames: trace.frames,
      events: trace.events,
      frozen: trace.frozen,
      picker: trace.picker,
      picked: trace.picked,
      commands: mock.commands,
    }));
    dump('frames.json', out.frames);
    delete out.frames;
    dump('actions.json', out);
  };
  try {
    if (id === 'R04-PAN') {
      await click(385, 298);
      await init();
      if (v === 'space')
        await c('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
      if (v === 'pick') {
        await click('[data-node-id=t0] .derive-button');
        await run(() => {
          trace.picker =
            !!q('.reference-picker-toolbar,.input-reference-toolbar,.input-reference-overlay,[data-input-reference]') ||
            !!q('[class*=input-reference]');
        });
      }
      const start = v === 'move' ? [385, 298] : v === 'click' ? end : b.start;
      await down(start);
      await snap('down');
      if (v !== 'click') await point(end);
      await wait(60);
      await snap('edge');
      await many('hold', 30, 16);
      await wait(45);
      await snap('held');
      await png('held');
      await up(end);
      if (v === 'space')
        await c('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
      if (v === 'pick') {
        await wait(100);
        await click(502, 298);
        await run(() => {
          trace.picked =
            mock.commands.some(r => JSON.stringify(r).includes('t1')) ||
            !!q('.input-reference-selected,[aria-checked=true],.reference-node-selected');
        });
      }
    } else {
      await init();
      const mod = id === 'R04-SHIFT' ? 8 : 0;
      await send('mouseMoved', b.start, 0);
      await down(b.start, mod);
      await point([b.start[0] + 1, b.start[1]], mod);
      await wait(40);
      await snap('down');
      if (real)
        await run(() => {
          const observe = t => {
            if (trace.done) return;
            if (q('.selection-box')) {
              if (!clock.start) {
                clock.start = t;
                measure('edge', t);
              } else if (!clock.half && t - clock.start >= 500) {
                clock.half = t;
                measure('half', t);
              } else measure('hold', t);
            }
            clock.request(observe);
          };
          clock.request(observe);
        });
      await point(end, mod);
      if (real) {
        await wait(550);
        await png('held');
        await run(
          ms =>
            new Promise(resolve => {
              const wait = t => {
                if (!clock.start || t - clock.start < ms) {
                  clock.request(wait);
                  return;
                }
                trace.done = true;
                clock.now = t;
                measure('held', t);
                resolve();
              };
              clock.request(wait);
            }),
          b.hold,
        );
      } else {
        await wait(45);
        await snap('edge');
        if (v === 'fault') {
          await run(() => {
            trace.frozen = true;
            clock.callbacks.clear();
          });
        }
        const ms = 1000 / b.hz;
        if (id === 'R04-POS' || id === 'R04-RATE') {
          await many('hold', b.hz, ms);
          if (v === 'background') await snap('background', 750);
        } else {
          await many('hold', 29, ms);
          await snap('half', ms);
          if (id === 'R04-SHIFT') {
            await run(() => {
              q('.agent-panel').style.width = '481px';
              document.documentElement.style.setProperty('--agent-panel-width', '481px');
            });
            await wait(70);
            await snap('resize', ms);
            await many('hold', 12, ms);
          }
          if (id === 'R04-REV' || id === 'R04-OUT' || id === 'R04-SHIFT') {
            end = [560, 490];
            await point(end);
            await wait(40);
            await snap('turn', ms);
            await many('center', 3, ms);
            if (id === 'R04-REV') {
              end = [900, 51];
              await point(end);
              await wait(45);
              await many('reverse', 75, ms);
            }
          }
          if (b.hold > 500) await many('hold', Math.round((b.hold - 500) / ms), ms);
        }
        await snap('held');
      }
      if (!real) await png('held');
      if (test.params.event) {
        if (id === 'R04-ESC') await key('Escape', 27);
        if (id === 'R04-CANCEL')
          await run(() =>
            q('[data-testid=canvas]').dispatchEvent(
              new PointerEvent('pointercancel', { bubbles: true, pointerId: trace.id }),
            ),
          );
        if (id === 'R04-LOSE') await run(() => q('[data-testid=canvas]').releasePointerCapture(trace.id));
        if (id === 'R04-BLUR') await run(() => window.dispatchEvent(new Event('blur')));
        if (id === 'R04-SWITCH') await run(() => mock.switchBoard());
        if (id === 'R04-UNMOUNT') await run(() => mock.root.unmount());
        if (id === 'R04-LOSE') await point([end[0] - 1, end[1]]);
      } else await up(end);
    }
    await wait(90);
    await snap('stop', 17);
    await many('idle', 3, 17);
    if (test.params.event) {
      await point([650, 560]);
      await up([650, 560]);
      await wait(80);
      await snap('postMove', 17);
    }
    await png('released');
  } finally {
    await cleanup();
  }
};
