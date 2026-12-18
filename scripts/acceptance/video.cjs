/* global q, qa, rect, center, mock, events, probe */
module.exports = async ({ test, run, wait, png, dump, click, move, down, up, key }) => {
  const { params: p, fixture: f, id } = test;
  const chip = '.node-used-in',
    btn = '[data-video-playback]',
    seek = '.video-controls input',
    player = '.video-player';
  const log = [];
  await run(() => {
    window.events = [];
    for (const e of ['click', 'pointerdown', 'play', 'pause', 'seeking', 'keydown', 'focus'])
      document.addEventListener(
        e,
        event => {
          const t = event.target,
            b = t.closest?.('button,input');
          events.push({
            time: performance.now(),
            e,
            key: event.key,
            target: b?.className || t.localName,
            play: b?.hasAttribute('data-video-playback'),
            trusted: event.isTrusted,
          });
        },
        true,
      );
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
  const take = async tag => {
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
    log.push({ tag, ...data });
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
    await key(' ', 32);
    await wait(520);
    await take('spacePlay');
    await run('q(".node-title input")?.focus()');
    await tabTo(chip);
    await key(' ', 32);
    await wait(350);
    await take('located');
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
  await click(btn);
  let sample = await take('play');
  while (sample.media && !sample.media.paused && sample.media.time < 0.5 && sample.t - log[0].t < f.playWaitMs - 100) {
    await wait(80);
    sample = await take('playing');
  }
  await png('play');
  if (!sample.media) return;
  await move(x + w * 0.5, y + h * 0.45);
  await move(...(await run(s => center(s), btn)));
  await take('overPause');
  await click(btn);
  await take('pause');
  await wait(f.pauseWaitMs + 25);
  await take('paused');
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
  if (id === 'R05-VID') {
    const [left, top, width, height] = await run('rect(".video-player")');
    const sub = await png('subtitle', {
      x: Math.round(left + 0.12 * width),
      y: Math.round(top + 0.58 * height),
      width: Math.floor(0.76 * width),
      height: Math.floor(0.09 * height),
    });
    const pixels = sub.toBitmap();
    let cyan = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 170 && pixels[i + 1] > 170 && pixels[i + 2] < 80) cyan++;
    await take('subtitle');
    log.at(-1).subtitle = (cyan * 4) / pixels.length;
    await click('.video-top button');
    await take('mute');
    await click('.video-top button');
    await click('.playback-speed');
    await click('.ok-select-item:nth-child(6)');
    await take('rate');
    await click('.video-controls button:nth-last-child(2)');
    await wait(350);
    await take('shot');
    await click('.video-controls button:last-child');
    await wait(350);
    await take('preview');
    await png('preview');
  }
};
