import { inspectPlayback } from './playback.mjs';
import { spec } from './desktop.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pixels } from './pixels.mjs';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const read = (dir, file) => JSON.parse(readFileSync(join(dir, file + '.json')));
export function checkSend(item, o) {
  const {
    引用: {
      nodeIds: [a, b],
      replacementId: c,
    },
  } = spec.fixtures;
  const { scenario: s, fault } = item.params;
  const failures = [],
    check = (ok, k) => {
      if (!ok) failures.push(k);
    };
  const wire = o.wire,
    history = o.history.flat();
  check(o.unhandled.length === 0 && !o.errors.some(e => e.includes('TypeError')), 'exception');
  check(history.length === wire.length, 'history count');
  for (const [index, id] of o.chatIds.entries()) {
    const own = wire.filter(w => w.chatId === id);
    check(
      own.every(w => w.project === ['first', 'second'][index]),
      'cross write',
    );
    check(
      same(
        own.map(w => w.ids),
        o.history[index].map(m => m.ids),
      ),
      'history ids',
    );
    check(
      own.every((w, i) => w.prompt.includes(o.history[index][i]?.text)),
      'history text',
    );
  }
  for (const [index, id] of o.chatIds.entries())
    check(
      wire
        .filter(w => w.chatId === id)
        .every((w, i) =>
          same(
            o.history[index][i]?.images ?? [],
            w.images.map(([, h]) => h),
          ),
        ),
      'stored images',
    );
  if (fault) {
    check(wire.length === item.assertions.requests && o.status === 'blocked', 'invalid request');
    check(
      o.errors.some(e => e.includes(fault.includes('附件') ? 'image.png' : a)),
      'missing item identity',
    );
    check(
      same(o.retained.hashes, o.hashes) && same(o.retained.refs, [a, b]) && o.retained.text.includes('@A @B'),
      'retained draft',
    );
  } else {
    const expected = {
      FULL: [[a, b]],
      STEER: [[], [b]],
      PLAIN: [[], [b]],
      MEDIA: [[], [b]],
      CHANGE: [[a, b]],
      REPAIR: [[c]],
      UNKNOWN: [[b]],
      MULTI: [[a], [b]],
    }[s];
    const ordered = s === 'MULTI' ? [...wire].sort((x, y) => x.project.localeCompare(y.project)) : wire;
    check(
      same(
        ordered.map(x => x.ids),
        expected,
      ),
      'adapter ids',
    );
    check(
      same(
        ordered.map(x => x.images),
        expected.map((_, i) =>
          (s === 'MULTI' ? [o.hashes[i]] : ['STEER', 'PLAIN'].includes(s) || (s === 'MEDIA' && !i) ? [] : o.hashes).map(
            h => ['image/png', h],
          ),
        ),
      ),
      'adapter images',
    );
    check(
      history.every(m => m.request && m.documents) && new Set(history.map(m => m.request)).size === history.length,
      'request identities',
    );
    if (s === 'FULL')
      check(
        wire[0]?.prompt.endsWith('test @A @A @B') &&
          history[0]?.documents?.parts.filter(x => x.type === 'reference').length === 3,
        'mention order',
      );
    if (['STEER', 'PLAIN', 'MEDIA'].includes(s)) {
      check(o.running && !o.timeline.some(t => t.event === 'cancel'), 'interrupted');
      check(
        s === 'STEER'
          ? o.during === 2 && wire[1]?.kind === '_session/steering'
          : o.status === 'queued' && o.during === 1 && wire[1]?.kind === 'full',
        'routing',
      );
    }
    if (['CHANGE', 'REPAIR'].includes(s))
      check(
        !o.before &&
          o.status === 'blocked' &&
          o.timeline.some(x => x.event === 'confirm') &&
          o.errors.some(e => e.includes(a)),
        'repair confirmation',
      );
    if (s === 'CHANGE')
      check(
        history[0]?.documents && history[0].ids[0] === a && wire[0]?.prompt.includes('revised'),
        'revised snapshot',
      );
    if (s === 'UNKNOWN')
      check(o.pending === 'unknown' && o.replay === 'blocked' && o.recovered === 'accepted', 'reconciliation');
    if (s === 'MULTI') check(o.cross === 'blocked' && o.history.every(h => h.length === 1), 'isolation');
  }
  return failures;
}

function area(a, b) {
  if (!a || !b) return 0;
  return [0, 1].reduce((v, i) => v * Math.max(0, Math.min(a[i] + a[i + 2], b[i] + b[i + 2]) - Math.max(a[i], b[i])), 1);
}

export function checkVideo(item, log) {
  const { params: p, id } = item,
    f = spec.fixtures.视频,
    errors = [];
  const check = (ok, k) => {
    if (!ok) errors.push(k);
  };
  const get = tag => log.find(x => x.tag === tag),
    r = get('ready'),
    end = log.at(-1);
  const refs = p.refs ?? p.count;
  check(r.selected.includes('source') === (p.selected ?? true), 'selection');
  check(!!r.chip === !!refs && (!refs || (r.header && r.chip.label && r.chip.title)), 'title action');
  check(
    log.every(s => !s.errors.length),
    'unexpected alert',
  );
  const keyboard = id === 'R05-TAB';
  const trace = get('paused')?.playback ?? get(keyboard ? 'spacePlay' : 'play')?.playback;
  if (p.width || id === 'R05-VID' || keyboard) {
    const failure = inspectPlayback(trace, f, keyboard);
    check(!failure, 'clock');
    if (failure && failure !== 'clock') errors.push(failure);
    if (keyboard) {
      const play = get('spacePlay');
      check(
        get('tabChip')?.focusChip &&
          get('tabChip').visible &&
          get('tabPlay')?.focusPlay &&
          get('tabPlay').visible &&
          r.btn?.label &&
          r.chip?.label &&
          r.chip.label !== r.btn.label &&
          play?.events.some(e => e.trusted && e.e === 'click' && e.play),
        'keyboard',
      );
      check(
        log
          .filter(x => x.tag !== 'located')
          .every(
            x =>
              !x.chooser.length &&
              !x.preview &&
              x.camera === r.camera &&
              same(x.selected, r.selected) &&
              !x.events.some(e => e.e === 'click' && e.target === 'node-used-in'),
          ),
        'misdirected',
      );
      // A negative playback control must finish without navigating away.
      if (failure && end === play) return errors;
      const located = get('located');
      check(
        play?.media?.paused === false &&
          get('paused')?.media?.paused &&
          get('pause')?.events.some(e => e.trusted && e.e === 'click' && e.play),
        'keyboard pause',
      );
      check(
        located?.events.some(e => e.trusted && e.e === 'keydown' && e.key === ' ' && e.target === 'node-used-in') &&
          located.events.some(
            e => e.trusted && e.e === 'click' && e.target === 'node-used-in' && e.time >= trace?.at(-1).t,
          ),
        'keyboard locate',
      );
    }
  }
  if (p.width || id === 'R05-VID') {
    check(
      log.every(s => area(s.chip?.rect, s.player) === f.overlapCssPx2 && area(s.chip?.rect, s.edit) === 0),
      'overlap',
    );
    const hits = x => x?.hits.length === 5 && x.hits.every(v => v === true);
    check([r.btn, r.time, r.seek, ...r.tools, ...(r.chip ? [r.chip] : [])].every(hits), 'target');
    check(r.tools.length === ((p.selected ?? true) ? 5 : 2), 'controls');
    check(
      !log.some(x => x.chooser.length || x.selected.some(n => n.startsWith('edit')) || x.camera !== r.camera),
      'misdirected',
    );
    check(get('overPause')?.media?.paused === false && hits(get('overPause').btn), 'pause target');
    const pause = get('pause'),
      paused = get('paused');
    check(
      pause?.media?.paused &&
        paused?.media?.paused &&
        paused.t - pause.t >= f.pauseWaitMs &&
        Math.abs(paused.media.time - pause.media.time) <= f.maxPauseDriftSec,
      'pause',
    );
    check(Math.abs(get('seek')?.media?.time - f.durationSec / 2) <= 0.25, 'scrub');
    check(log.flatMap(s => s.events).filter(e => e.trusted && e.e === 'click' && e.play).length === 2, 'clicks');
    if (id === 'R05-VID' || (p.width < 500 && p.selected)) {
      check(get('mute')?.media?.muted !== pause?.media?.muted && get('rate')?.media?.rate === 2, 'mute/rate');
      check(
        get('shot')?.captures?.[0]?.size > 0 && get('preview')?.preview && get('preview').fullscreen,
        'capture/preview',
      );
    }
  } else if (id === 'R05-DEL')
    check(
      same(
        log.map(x => !!x.chip),
        [true, false, true, false],
      ) &&
        same(end.history, ['remove', 'undo', 'redo']) &&
        ['undo', 'redo'].every(tag =>
          get(tag).events.some(e => e.trusted && e.e === 'keydown' && e.key.toLowerCase() === 'z'),
        ),
      'relation history',
    );
  else if (id === 'R05-CLOSE')
    check(
      get('open')?.chooser.length === 2 && !end.chooser.length && r.camera === end.camera && end.focusChip,
      'escape focus',
    );
  else {
    check(
      same(end.selected, [id === 'R05-TWO' ? 'edit1' : 'edit0']) && !end.chooser.length && !end.preview,
      'target edit',
    );
    if (id === 'R05-TWO') check(new Set(get('locate')?.chooser).size === 2, 'choices');
  }
  return errors;
}
export function checkPaint(item, dir) {
  const { params: p } = item,
    fixture = spec.fixtures.绘制,
    errors = [];
  const check = (ok, k) => {
    if (!ok && !errors.includes(k)) errors.push(k);
  };
  const env = read(dir, 'env'),
    points = read(dir, 'points'),
    tiles = read(dir, 'tiles'),
    start = read(dir, 'start');
  const seen = pixels(dir, p.dpr ?? 2, fixture.pixels);
  const warnings = (readFileSync(join(dir, 'electron.log'), 'utf8').match(/tile memory limits exceeded/g) ?? []).length;
  const oom = tiles.assigns.filter(a => a[1] === false).length;
  check(
    tiles.assigns.some(a => typeof a[1] === 'boolean') &&
      tiles.tiles.some(t => t.budget && t.now.length) &&
      tiles.layers.length,
    'trace',
  );
  check(!oom && !warnings && !tiles.tiles.some(t => t.oom), 'budget');
  check(seen.badFrames === 0, 'pixels');
  check(
    env.dpr === (p.dpr ?? 2) && env.gpu.gpu_compositing === 'enabled' && env.gpu.rasterization === 'enabled',
    'gpu',
  );
  const target = p.zoom ?? 0.1;
  const zoom = read(dir, 'zoom');
  check(
    zoom.length === (p.route === '直开' ? 0 : fixture.stepsTo10 + (p.pairs ? 50 : target === 0.05 ? 8 : 0)),
    'zoom steps',
  );
  const camera = s =>
    s
      .match(/translate3d\((.*?)px, (.*?)px, .*?\) scale\((.*?)\)/)
      .slice(1)
      .map(Number);
  const [x, y] = fixture.cameraAt100,
    [u, v] = fixture.pivotCssPx,
    expected = [u + (x - u) * target, v + (y - v) * target, target];
  check(
    [start, ...points].every(point => camera(point.camera).every((x, i) => Math.abs(x - expected[i]) < 0.001)),
    'camera',
  );
  check(
    points.every(
      m => m.count === fixture.messageCount && m.text.length > 0 && m.body[3] > 0 && m.add && m.mention && m.send,
    ),
    'layout',
  );
  const events = points.flatMap(m => m.events),
    commits = events.filter(e => e[1] === 'compositionend');
  let p95;
  if (p.pairs) {
    const { times, camera } = read(dir, 'pan');
    const dt = times
      .slice(1)
      .map((t, i) => t - times[i])
      .sort((a, b) => a - b);
    check(times.at(-1) - times[0] > 9900 && new Set(camera).size > 100, 'pan path');
    check(dt.length > 0 && dt.every(t => t > 0) && times.length === camera.length, 'pan timestamps');
    p95 = dt[Math.ceil(dt.length * 0.95) - 1];
  } else {
    const verify = (m, raw) => {
      check(m.raw === raw, 'input');
      check(
        m.focus && m.selection[2] && m.selection[3] && m.selection[0] === (raw.endsWith('\n') ? 1 : raw.length),
        'selection',
      );
    };
    if (p.blurTimes) {
      check(
        points.filter(m => m.phase === 'blur' && !m.focus).length === p.blurTimes &&
          points.filter(m => m.phase === 'refocus' && m.focus).length === p.blurTimes,
        'focus',
      );
      for (const m of points.slice(-3)) verify(m, m.phase === 'commit' ? '中' : 'zhong');
    } else {
      let raw = '',
        n = 0;
      for (const [phase, count] of Object.entries(fixture.phaseSamples))
        for (let i = 0; i < count; i++) {
          const m = points[n++];
          check(m.phase === phase && m.i === i, 'phase');
          if (phase === 'typing') raw += 'abcdefghijklmn'[i % 14];
          if (phase === 'composition' && i % 4 === 3) raw += '中文';
          if (phase === 'enter') raw += i % 2 ? '换行' : '\n';
          if (phase === 'combined') raw += '同时'[i % 2];
          if (phase !== 'idle') verify(m, raw + (phase === 'composition' ? ['z', 'zh', 'zhong', ''][i % 4] : ''));
        }
      check(n === p.samples && points.length === n, 'samples');
      check(events.filter(e => e[1] === 'beforeinput' && e[2] === 'insertLineBreak' && e[4]).length === 4, 'newlines');
    }
    check(
      commits.length === (p.blurTimes ? 1 : 4) &&
        commits.every(e => e[3] === (p.blurTimes ? '中' : '中文')) &&
        events.filter(
          e => e[1] === 'input' && e[2] === 'insertCompositionText' && e[4] && e[3] === (p.blurTimes ? '中' : '中文'),
        ).length === commits.length &&
        events.filter(e => e[1] === 'compositionstart').length === commits.length,
      'composition',
    );
  }
  return {
    errors,
    p95,
    oom,
    warnings,
    assignments: tiles.assigns.length,
    samples: points.length,
    commits: commits.length,
    ...seen,
  };
}
export function checkComposer(item, log) {
  const s = item.params.scenario,
    first = log[0],
    last = log.at(-1),
    during = log.find(o => o.tag === 'during');
  const intents = last.calls.map(c => c.intent ?? c.method);
  if (!first.text.includes('Check') || intents.includes('cancel') || intents[0] !== 'stage')
    return ['composer admission'];
  if (['PLAIN', 'STEER', 'MEDIA'].includes(s)) {
    const queued = s !== 'STEER';
    const expected =
      s === 'MEDIA' ? ['stage', 'send'] : s === 'PLAIN' ? ['stage', 'steer', 'send'] : ['stage', 'steer'];
    if (
      !same(intents, expected) ||
      last.queue.length ||
      during.queue.length !== Number(queued) ||
      during.calls.some(c => c.intent === 'send') ||
      new Set(last.calls.map(c => c.id)).size !== 1
    )
      return ['queue order'];
    if (queued && !during.queue[0].includes('等待当前轮结束')) return ['waiting indication'];
  } else {
    if (
      !last.error ||
      !last.text.includes('Check') ||
      !same(last.refs, spec.fixtures.引用.nodeIds) ||
      last.images !== 2
    )
      return ['draft repair'];
    if (during && (during.queue.length !== 1 || log.at(-2).paused !== 'true')) return ['queue repair'];
  }
  return [];
}
