/* global q, qa, rect, mock */
const path = require('node:path'),
  fs = require('node:fs');
module.exports = async ({ test, run, c, w, wait, png, dump, dir, contentTracing, beginDrain, layers }) => {
  const { params: p, fixture: f } = test;
  // Carry the source machine's identity with the first frame, including
  // when the capture is replayed by a non-macOS worker.
  const build =
    process.platform === 'darwin'
      ? require('node:child_process').execFileSync('/usr/bin/sw_vers', ['-buildVersion'], { encoding: 'utf8' }).trim()
      : 'unknown';
  const renderer = [process.platform, process.arch, build, process.versions.electron].join('/');
  await wait(450);
  const panel = { x: 1127, y: 0, width: 385, height: 949 };
  await run(() => {
    const v = q('.openkino-agent-viewport'),
      root = q('[data-testid=agent-input]'),
      msg = qa('[data-testid=agent-message]'),
      one = msg[11].querySelector('.openkino-agent-text'),
      events = [];
    for (const type of [
      'beforeinput',
      'input',
      'compositionstart',
      'compositionupdate',
      'compositionend',
      'focus',
      'blur',
    ])
      root.addEventListener(type, e => events.push([performance.now(), type, e.inputType, e.data, e.isTrusted]));
    window.read = () => {
      const sel = getSelection();
      return {
        at: performance.now(),
        vr: rect(v),
        body: rect(one),
        bar: rect('.agent-panel'),
        add: rect('[data-testid=agent-add]'),
        mention: rect('[data-testid=agent-mention]'),
        send: rect('[data-testid=agent-send]') || rect('[data-testid=agent-interrupt]'),
        editor: rect(root),
        input: root.innerText,
        raw: root.textContent,
        html: root.innerHTML,
        scroll: [v.scrollTop, v.clientHeight, v.scrollHeight],
        focus: document.activeElement === root,
        selection: [sel.anchorOffset, sel.focusOffset, sel.isCollapsed, root.contains(sel.anchorNode)],
        count: msg.length,
        text: one.innerText,
        events: events.splice(0),
        camera: q('.canvas-camera').style.transform,
      };
    };
    window.root = root;
  });
  const zoomEvents = [];
  const wheel = async (z, n) => {
    for (let i = 0; i < n; i++) {
      await run(
        ([x, y], dy) => {
          const cv = q('.canvas');
          cv.dispatchEvent(
            new WheelEvent('wheel', {
              clientX: x + rect(cv)[0],
              clientY: y + rect(cv)[1],
              ctrlKey: true,
              deltaY: dy,
              bubbles: true,
              cancelable: true,
            }),
          );
        },
        f.pivotCssPx,
        -Math.log(z) / n / 0.002,
      );
      await wait(17);
      zoomEvents.push(await run('({at:performance.now(),camera:q(".canvas-camera").style.transform})'));
    }
  };
  if (p.route !== '直开') {
    await wheel(0.1, f.stepsTo10);
    if (p.zoom === 0.05) await wheel(0.5, 8);
  }
  await wait(850);
  const start = await run('read()');
  dump('start.json', start);
  const reference = test.id === 'mask-reference';
  const initial = await png('start', panel, { afterPaint: reference });
  const d = p.dpr ?? 2,
    frames = [],
    shots = [],
    { deflateRawSync } = require('node:zlib');
  const fd = fs.openSync(path.join(dir, 'frames.bin'), 'w');

  function record(im, kind) {
    const encodeStart = Date.now();
    const a = im.toBitmap(),
      b = Buffer.allocUnsafe(a.length / 4);
    for (let i = 0; i < b.length; i++) b[i] = a[i * 4 + 1];
    const zip = deflateRawSync(b, { level: 1 });
    frames.push({
      renderer: frames.length ? undefined : renderer,
      kind,
      encodeStart,
      t: Date.now(),
      size: b.length,
      len: zip.length,
    });
    fs.writeSync(fd, zip);
  }

  // Capture the same idle surface before subscribing, typing or tracing.
  // Do not accept a partial frame, retry for cleaner pixels, or emit results.
  if (reference) {
    try {
      record(initial, 'point');
      if (d !== 2 || frames[0].size !== panel.width * panel.height * d * d) throw Error('Incomplete mask reference');
      dump('frames.json', frames);
    } finally {
      fs.closeSync(fd);
    }
    return;
  }

  function subscribe() {
    w.beginFrameSubscription(im =>
      record(im.crop({ x: panel.x * d, y: 0, width: panel.width * d, height: panel.height * d }), 'continuous'),
    );
  }

  const trace = async () => {
    await contentTracing.startRecording({
      included_categories: ['cc', 'disabled-by-default-cc.debug'],
      recording_mode: 'record-until-full',
    });
  };
  // Stop at the same checkpoint, but never block the next input on Chromium
  // draining the trace while continuous frames are still arriving.
  const tracePath = path.join(dir, 'tiles.trace');
  let flush, layerSnapshot;
  const stop = () => {
    layerSnapshot = layers().map(l => [l.layerId, l.width, l.height, l.paintCount]);
    flush = contentTracing.stopRecording(tracePath).then(
      () => null,
      error => error,
    );
  };
  const saveTiles = async () => {
    if (!flush) throw Error('Missing tile trace');
    const error = await flush;
    if (error) throw error;
    const { traceEvents } = JSON.parse(fs.readFileSync(tracePath));
    const assigns = traceEvents
      .filter(e => e.name === 'TileManager::AssignGpuMemoryToTiles')
      .map(e => [e.ts, e.args.had_enough_memory_to_schedule_tiles_needed_now]);
    const tiles = traceEvents
      .filter(e => e.args?.snapshot?.active_tiles?.length)
      .map(e => {
        const s = e.args.snapshot,
          m = s.tile_manager_basic_state;
        return {
          at: e.ts,
          oom: m.did_oom_on_last_assign,
          budget: m.global_state.hard_memory_limit_in_bytes,
          now: s.active_tiles
            .filter(t => t.combined_priority.priority_bin === 'NOW')
            .map(t => [t.layer_id, t.contents_scale, t.has_resource, t.content_rect]),
        };
      });
    dump('tiles.json', { assigns, tiles, layers: layerSnapshot });
    fs.unlinkSync(tracePath);
  };
  const text = text => c('Input.insertText', { text });
  const compose = text =>
    c('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  const snap = async (phase, i, inputStart) => {
    const inputDone = Date.now();
    await wait(20);
    const readStart = Date.now();
    const state = await run('read()');
    const captureStart = Date.now();
    const im = await w.capturePage(panel, { stayHidden: true, stayAwake: true });
    shots.push({
      phase,
      i,
      frame: frames.length,
      timing: { inputStart, inputDone, readStart, captureStart, captureEnd: Date.now() },
      ...state,
    });
    record(im, 'point');
    if (i === 0) dump(phase + '.png', im.toPNG());
  };
  if (p.pairs) {
    const pan = async ms => {
      const dispatch = (type, x, y) =>
        c('Input.dispatchMouseEvent', { type, button: 'middle', buttons: type === 'mouseReleased' ? 0 : 4, x, y });
      await dispatch('mousePressed', 450, 400);
      await run(() => {
        // A queued warm-up callback must never append to the next measurement.
        const pan = { times: [], camera: [] };
        window.pan = pan;

        function step(t) {
          if (!pan.stop) {
            pan.times.push(t);
            pan.camera.push(q('.canvas-camera').style.transform);
            requestAnimationFrame(step);
          }
        }

        requestAnimationFrame(step);
      });
      const begin = Date.now();
      while (Date.now() - begin < ms) {
        const t = (Date.now() - begin) / 1000;
        await dispatch('mouseMoved', 450 + 300 * Math.sin(t * Math.PI), 400 + 180 * Math.sin(2 * t * Math.PI));
        await wait(6);
      }
      await dispatch('mouseReleased', 450, 400);
      return run('pan.stop=true;pan');
    };

    await pan(1000);
    subscribe();
    dump('pan.json', await pan(10000));
    w.endFrameSubscription();
    await trace();
    await wheel(10, 25);
    await wait(850);
    await wheel(0.1, 25);
    await wait(350);
    await snap('after', 0);
    stop();
  } else {
    await run(() => {
      const times = (window.paintClock = []);

      function tick(t) {
        times.push([performance.timeOrigin + t, Date.now()]);
        if (window.paintClock) requestAnimationFrame(tick);
      }

      requestAnimationFrame(tick);
    });
    subscribe();
    if (p.blurTimes) {
      await trace();
      await run('root.focus()');
      for (let i = 0; i < p.blurTimes; i++) {
        await run('root.blur()');
        await snap('blur', i);
        await run('root.focus()');
        await snap('refocus', i);
      }
      await compose('zhong');
      await snap('ime', 0);
      await run('mock.stream()');
      await snap('stream', 0);
      await text('中');
      await snap('commit', 0);
      stop();
    } else {
      for (const [phase, n] of Object.entries(f.phaseSamples)) {
        for (let i = 0; i < n; i++) {
          const inputStart = Date.now();
          if (phase === 'focus' && !i) {
            await trace();
            await run('root.focus()');
          }
          if (phase === 'typing') await text('abcdefghijklmn'[i % 14]);
          if (phase === 'composition') await (i % 4 === 3 ? text('中文') : compose(['z', 'zh', 'zhong'][i % 4]));
          if (phase === 'enter') {
            if (i % 2) await text('换行');
            else
              for (const type of ['keyDown', 'keyUp'])
                await c('Input.dispatchKeyEvent', {
                  type,
                  key: 'Enter',
                  code: 'Enter',
                  text: type === 'keyDown' ? '\r' : '',
                  modifiers: 8,
                  windowsVirtualKeyCode: 13,
                });
          }
          if (['canvas', 'combined'].includes(phase)) await run(i => mock.tick(i), i);
          if (['stream', 'combined'].includes(phase)) await run('mock.stream()');
          if (phase === 'combined') await text('同时'[i % 2]);
          await snap(phase, i, inputStart);
          if (phase === 'focus' && i === 2) stop();
        }
      }
    }
    w.endFrameSubscription();
    dump(
      'renderer-clock.json',
      await run(() => {
        const times = window.paintClock;
        delete window.paintClock;
        return times;
      }),
    );
  }
  dump('zoom.json', zoomEvents);
  fs.closeSync(fd);
  dump('frames.json', frames);
  dump('points.json', shots);
  beginDrain();
  await saveTiles();
};
