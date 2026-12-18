/* global q,rect,canvasProps,center,qa,projectKey */
const armPlayback = require('./playback.cjs');
module.exports = ctx => {
  const { o, ids, run, take, wait, press, move, down, up, key, c, spec, other, scenario, primary } = ctx;
  const wheel = (x, y, deltaX, deltaY, modifiers = 0) =>
    c('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY, modifiers });
  const cam = () => run('canvasProps().viewport');
  const zoom = async (target, steps, tag) => {
    const [x, y] = spec.fixtures.绘制.pivotCssPx;
    const top = spec.fixtures.选区.canvasCssPx[1];
    const start = await cam();
    const delta = -Math.log(target / start.zoom) / steps;
    const dy = delta / (Math.abs(delta) < 0.08 ? 0.01 : 0.002);
    for (let j = 0; j < steps; j++) {
      await wheel(x, y + top, 0, dy, 2);
      await wait(32);
    }
    await wait(340);
    const v = await cam();
    await wheel(x, y + top, v.x, v.y);
    await wait(380);
    (o.zooms ??= []).push({ tag, start, steps, target, v, actual: await cam() });
    await take(tag);
  };
  const tab = async pid => {
    const n = await run(id => qa('.shell-tab').findIndex(e => projectKey(e) === id), pid);
    await press('.shell-tab-activate', n);
    await wait(560);
  };
  const marquee = async (switching = false) => {
    const b = ids.layout;
    o.layout = b;
    await run(() => {
      const drag = (window.drag = { frames: [], events: [] });
      let id;
      for (const type of ['pointerdown', 'pointermove', 'pointerup', 'lostpointercapture', 'gotpointercapture'])
        window.addEventListener(
          type,
          e => {
            id = e.pointerId;
            drag.events.push({ type, at: performance.now(), x: e.clientX, y: e.clientY, trusted: e.isTrusted });
          },
          true,
        );
      const tick = t => {
        const cv = q('.canvas'),
          cp = canvasProps(),
          m = cv && new DOMMatrix(getComputedStyle(q('.canvas-camera')).transform);
        drag.frames.push({
          t,
          pid: cp?.project.id,
          viewport: cp?.viewport,
          stored: cp?.project.viewport,
          ids: cp?.selection,
          cam: m && [m.e, m.f, m.a],
          box: rect('.selection-box'),
          captured: id && cv?.hasPointerCapture(id),
        });
        drag.frame = requestAnimationFrame(tick);
      };
      tick(performance.now());
    });
    await move(...b.start);
    await down(...b.start);
    await wait(70);
    await move(...b.end, 1);
    await wait(210);
    if (switching) {
      await run(
        pid =>
          qa('.shell-tab')
            .find(e => projectKey(e) === pid)
            .querySelector('.shell-tab-activate')
            .focus(),
        other,
      );
      await key(' ', 32);
      await wait(650);
    } else await wait(b.hold - 210);
    await take('held');
    await up(...b.end);
    await wait(330);
    o.drag = await run(() => {
      cancelAnimationFrame(window.drag.frame);
      return window.drag;
    });
    await take('released');
  };
  const play = async () => {
    const f = spec.fixtures.视频,
      scope = '.node[data-node-id=source] .video-player',
      btn = scope + ' [data-video-playback]',
      seek = scope + ' .video-controls input',
      chip = '.node[data-node-id=source] .node-used-in';
    await press('.node[data-node-id=source] .node-name');
    const [x, y] = await run(s => center(s), scope);
    await move(x, y);
    await wait(290);
    const sample = async tag => {
      const v = await run(scope => {
        const el = q(scope + ' video');
        return {
          time: el?.currentTime,
          paused: el?.paused,
          src: el?.currentSrc?.split(':')[0],
          size: [el?.videoWidth, el?.videoHeight],
          rect: rect(el),
          chip: rect('.node-used-in'),
          name: rect('.node[data-node-id=source] .node-title input'),
          toolbar: rect('.node-toolbar'),
          controls: rect(scope + ' .video-controls'),
          choices: qa('.canvas-edit-chooser .edit-card strong').map(e => e.title),
        };
      }, scope);
      (o.media ??= []).push({ tag, ...v });
      await take(tag);
    };
    await sample('ready');
    await run(armPlayback, btn, scope, btn, f);
    await press(btn);
    const advanced = await run('window.playback.progress()');
    await sample('play');
    if (!advanced) {
      o.playback = await run('window.playback.finish()');
      return;
    }
    await press(btn);
    await sample('pause');
    await wait(f.pauseWaitMs + 25);
    await sample('paused');
    o.playback = await run('window.playback.finish()');
    const [sx, sy, sw, sh] = await run(s => rect(s), seek);
    const a = sx + sw * 0.19,
      mid = sx + sw * 0.5,
      my = sy + sh / 2;
    await move(a, my);
    await down(a, my);
    await move(mid, my, 1);
    await up(mid, my);
    await wait(230);
    await sample('seek');
    await press(chip);
    await sample('chooser');
    await press('.canvas-edit-chooser .edit-card:nth-child(2)');
    await wait(600);
    await take('located');
  };
  return { zoom, marquee, play, tab, wheel, primary, scenario };
};
