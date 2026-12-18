/* global q, qa, rect, center, mock, events, probe, viewVideo */
const armPlayback = require('./playback.cjs');
module.exports = async ({ test, run, wait, png, dump, click, move, down, up, key }) => {
  const { params: p, fixture: f, id } = test;
  const chip = '.node-used-in',
    btn = '[data-video-playback]',
    seek = '.video-controls input',
    player = '.video-player';
  const log = [];
  const begin = async (start, scope = player, stop = start) => {
    await run(armPlayback, start, scope, stop, f, test.playbackFault);
    if (id === 'R05-TAB') await key(' ', 32);
    else await click(start);
    return run('window.playback.progress()');
  };
  const finish = () => run('window.playback.finish()');
  await run(() => {
    window.events = [];
    for (const e of [
      'click',
      'pointerdown',
      'play',
      'playing',
      'waiting',
      'stalled',
      'error',
      'pause',
      'seeking',
      'keydown',
      'focus',
    ])
      document.addEventListener(
        e,
        event => {
          const time = performance.now();
          const t = event.target,
            b = t.closest?.('button,input');
          events.push({
            time,
            e,
            key: event.key,
            target: b?.className || t.localName,
            play: b?.hasAttribute('data-video-playback'),
            trusted: event.isTrusted,
          });
        },
        true,
      );
    window.viewVideo = video => {
      const style = getComputedStyle(video);
      const seek = q('.video-controls input');
      if (!seek) return null;
      const [x, y, width, height] = rect(seek);
      const zoom = width / seek.offsetWidth;
      const ratio = (seek.valueAsNumber - Number(seek.min)) / (Number(seek.max) - Number(seek.min));
      const middle = y + height / 2;
      // Probe the native range's thumb outside its much thinner layout box.
      let extent = 0;
      for (let i = -12; i <= 12; i++) {
        const px = x + ratio * width + i * zoom;
        for (let j = 1; j <= 12; j++) {
          if (
            document.elementFromPoint(px, middle - j * zoom) === seek ||
            document.elementFromPoint(px, middle + j * zoom) === seek
          )
            extent = Math.max(extent, j);
        }
      }
      const hidden = e => {
        for (; e; e = e.parentElement) {
          const cs = getComputedStyle(e);
          if (cs.display === 'none' || cs.visibility !== 'visible' || +cs.opacity === 0) return true;
        }
        return false;
      };
      return {
        box: rect(video),
        size: [video.videoWidth, video.videoHeight],
        fit: style.objectFit,
        position: style.objectPosition,
        zoom,
        ratio,
        extent,
        visible: !hidden(video) && !hidden(seek),
        dpr: devicePixelRatio,
      };
    };
    window.probe = el => {
      if (!el) return null;
      const [x, y, w, h] = rect(el),
        dx = Math.min(2, w / 2),
        dy = Math.min(2, h / 2);
      const hits = [
        center(el),
        [x + dx, y + dy],
        [x + w - dx, y + dy],
        [x + dx, y + h - dy],
        [x + w - dx, y + h - dy],
      ].map(([u, v]) => {
        const hit = document.elementFromPoint(u, v);
        return el.contains(hit) || hit?.className || hit?.localName || false;
      });
      return { rect: rect(el), hits, title: el.title, label: el.getAttribute('aria-label'), disabled: el.disabled };
    };
  });
  if (test.exportCard) {
    const selector = '.edit-node-cover .video-player';
    const [x, y] = await run(s => center(s), selector);
    await move(x, y);
    await wait(140);
    const button = selector + ' ' + btn;
    if (await begin(button, selector)) {
      await click(button);
      await wait(f.pauseWaitMs + 25);
    }
    dump('playback.json', await finish());
    await png('export');
    dump(
      'export.json',
      await run(() => {
        const v = q('.edit-node-cover video');
        return {
          size: [v.videoWidth, v.videoHeight],
          duration: v.duration,
          paused: v.paused,
          time: v.currentTime,
          fit: getComputedStyle(v).objectFit,
          rect: rect(v),
          box: rect('.edit-node-cover'),
          events: events.filter(e => e.play && e.trusted && e.e === 'click'),
        };
      }),
    );
    return;
  }
  const take = async (tag, playback) => {
    const data = await run(() => {
      const v = q('.video-player video'),
        button = q('[data-video-playback]'),
        chip = q('.node-used-in');
      return {
        t: performance.now(),
        node: rect('[data-node-id=source]'),
        selected: qa('.node.selected').map(e => e.dataset.nodeId),
        player: rect('.video-player'),
        title: rect('.node-title'),
        edit: rect('.node-title input'),
        chip: probe(chip),
        header: !!chip?.closest('.node-title'),
        btn: probe(button),
        time: probe(q('.video-controls span')),
        seek: probe(q('.video-controls input')),
        clocks: qa('.video-controls span')
          .filter(e => e.parentElement.classList.contains('video-controls'))
          .map(probe),
        ports: qa('[data-node-id=source] .node-port').map(probe),
        resize: probe(q('[data-node-id=source] .resize-handle')),
        badge: probe(q('[data-prompt-node=source] .prompt-generation-badge')),
        assetReady: rect('[data-node-id=source] .asset-ready'),
        view: v && viewVideo(v),
        tools: qa('.video-controls button,.video-top button').map(probe),
        media: v && {
          paused: v.paused,
          time: v.currentTime,
          rate: v.playbackRate,
          muted: v.muted,
          duration: v.duration,
        },
        camera: q('.canvas-camera').style.transform,
        chooser: qa('.canvas-edit-chooser .edit-card strong').map(e => e.title),
        focus: document.activeElement.className,
        visible: document.activeElement.matches(':focus-visible'),
        focusPlay: document.activeElement === button,
        focusChip: document.activeElement === chip,
        events: events.splice(0),
        errors: qa('[role=alert]').map(e => e.innerText),
        preview: !!q('.media-preview'),
        fullscreen: !!q('.media-preview.is-fullscreen'),
        captures: mock.captures,
        history: mock.history,
      };
    });
    log.push({ tag, ...data, playback });
    dump('video.json', log);
    return data;
  };
  const tabTo = async selector => {
    for (let i = 0; i < 45; i++) {
      await key('Tab', 9);
      if (await run(s => q(s) === document.activeElement, selector)) return true;
    }
    return false;
  };
  if (p.selected || p.count) await click('[data-node-id=source] .node-name');
  const [x, y, w, h] = await run(s => rect(s), player);
  await move(x + w * 0.46, y + h * 0.42);
  await wait(240);
  if (test.inject)
    await run(() => {
      const [x, y, width, height] = rect('[data-video-playback]'),
        el = document.createElement('button');
      Object.assign(el.style, {
        position: 'fixed',
        left: x + 'px',
        top: y + 'px',
        width: width + 'px',
        height: height + 'px',
        zIndex: 99999,
        opacity: 0,
      });
      el.className = 'fault-overlay';
      document.body.append(el);
    });
  await take('ready');
  await png('ready');
  if (id === 'R05-ONE' || id === 'R05-TWO') {
    await click(chip);
    const state = await take('locate');
    if (state.chooser.length) await click('.canvas-edit-chooser .edit-card:nth-child(2)');
    await wait(350);
    await take('located');
    await png('located');
    return;
  }
  if (id === 'R05-CLOSE' || id === 'R05-TAB') {
    await run('q(".node-title input")?.focus()');
    await tabTo(chip);
    await take('tabChip');
    if (id === 'R05-CLOSE') {
      await key(' ', 32);
      await take('open');
      await key('Escape', 27);
      await take('close');
      return;
    }
    await tabTo(btn);
    await take('tabPlay');
    const advanced = await begin(btn);
    await take('spacePlay', advanced ? undefined : await finish());
    await png('spacePlay');
    if (!advanced) return;
    await key(' ', 32);
    await take('pause');
    await wait(f.pauseWaitMs + 25);
    await take('paused', await finish());
    await run('q(".node-title input")?.focus()');
    await tabTo(chip);
    await key(' ', 32);
    await wait(350);
    await take('located');
    await png('located');
    return;
  }
  if (id === 'R05-DEL') {
    for (const tag of ['remove', 'undo', 'redo']) {
      if (tag === 'remove') await run(() => mock.removeSource());
      else await key('z', 90, tag === 'undo' ? 4 : 12);
      await wait(180);
      await take(tag);
    }
    return;
  }
  const advanced = await begin(btn);
  await take('play', advanced ? undefined : await finish());
  if (advanced) await take('playFrame');
  await png('play');
  if (!advanced) return;
  await move(x + w * 0.5, y + h * 0.45);
  await move(...(await run(s => center(s), btn)));
  await take('overPause');
  await click(btn);
  await take('pause');
  await wait(f.pauseWaitMs + 25);
  await take('paused', await finish());
  const [sx, sy, sw, sh] = await run(s => rect(s), seek);
  const start = sx + 0.19 * sw,
    end = sx + 0.5 * sw,
    mid = sy + sh / 2;
  await move(start, mid);
  await down(start, mid);
  await move(end, mid, 1);
  await up(end, mid);
  await wait(190);
  await take('seek');
  await png('seek');
  // Mask a single letter in the actual composite without moving the controls.
  if (!test.inject) {
    await run(() => {
      const v = q('.video-player video');
      const [x, y, w, h] = rect(v);
      const s = Math.min(w / v.videoWidth, h / v.videoHeight);
      const mark = document.createElement('div');
      mark.id = 'cover-letter';
      Object.assign(mark.style, {
        position: 'fixed',
        zIndex: 99999,
        pointerEvents: 'none',
        background: 'cyan',
        left: x + (w - v.videoWidth * s) / 2 + 240 * s + 'px',
        top: y + (h - v.videoHeight * s) / 2 + 209 * s + 'px',
        width: 19 * s + 'px',
        height: 24 * s + 'px',
      });
      document.body.append(mark);
    });
    await png('letter', undefined, { afterPaint: true });
    await run('q("#cover-letter").remove()');
  }
  if (id === 'R05-VID' || (p.selected && p.width < 500)) {
    await click('.video-top button');
    await take('mute');
    await click('.video-top button');
    await click('.playback-speed');
    await click('.ok-select-item:nth-child(6)');
    await take('rate');
    await click('.video-controls [data-video-action=capture]');
    await wait(350);
    await take('shot');
    const toggle = '[data-preview-playback]';
    const started = await begin('.video-controls [data-video-action=preview]', '.media-preview', toggle);
    await take('preview');
    await png('preview');
    if (started) {
      await click(toggle);
      await wait(f.pauseWaitMs + 25);
    }
    dump('preview-playback.json', await finish());
    const preview = await run(() => {
      const video = q('.media-preview video');
      return {
        paused: video.paused,
        rect: rect(video),
        size: [video.videoWidth, video.videoHeight],
        source: video.currentSrc === q('.video-player video').currentSrc,
        controls: rect('.preview-video-controls'),
        buttons: qa('.preview-video-controls button').map(probe),
        time: video.currentTime,
      };
    });
    dump('preview.json', preview);
  }
};
