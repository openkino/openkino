import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
export function inspectLegacy(log, check) {
  const step = k => log.steps.find(x => x.tag === k),
    before = step('selected'),
    start = before?.legacy;
  check(
    start?.config.provider === 'mock' &&
      before?.edges.some(e => e.source === 'picture') &&
      before?.selection.includes('legacy'),
    'legacy fixture',
  );
  check(
    step('settings')?.controls.some(([k, d]) => k === 'text-manage' && !d),
    'inaccessible media conflict',
  );
  check(
    step('removal')?.controls.some(([k, d]) => k === 'text-save' && !d) && step('removal').edges.length === 2,
    'premature edit',
  );
  check(step('removed')?.legacy.config.provider === 'mock' && step('removed')?.edges.length === 1, 'remove image only');
  check(
    step('chosen')?.legacy.config.provider === 'mock' &&
      step('chosen')?.controls.some(([k, d]) => k === 'text-save' && !d),
    'explicit choice',
  );
  const after = step('saved');
  check(
    after?.legacy.config.model === 'local/codex/text' &&
      after.legacy.config.provider === 'local_cli' &&
      after.edges.length === 1 &&
      after.edges[0].source === 'A' &&
      after.modelId === before.modelId &&
      JSON.stringify({ ...after.legacy, config: start.config }) === JSON.stringify(start),
    'migration scope',
  );
  check(
    !log.ipc.some(e => e.channel === 'studio:generate') && !log.blocked.some(k => k.includes('generations')),
    'unrequested generation',
  );
}
export function inspectSteer(log, check) {
  const queued = log.steps.find(x => x.tag === 'queued');
  check(
    queued?.controls.some(([id, d]) => id === 'agent-queue-steer' && !d) &&
      queued.requests === log.wire.filter(x => x.kind === 'full' && x.at <= queued.at).length,
    'in-flight submission lost',
  );
  const steer = log.wire.find(x => x.kind === '_session/steering');
  check(
    steer?.ids.join() === 'B' &&
      steer.text.endsWith('Add 示例') &&
      steer.pid === queued?.pid &&
      steer.cid === queued?.cid,
    'missing B at steering endpoint',
  );
}
import { spec, journeys } from './registry.mjs';
import { inspectPlayback } from './playback.mjs';
import sharp from 'sharp';

import { isDeepStrictEqual as same } from 'node:util';
const at = (log, k) => log.steps.find(x => x.tag === k);
const allEvents = log => log.steps.flatMap(s => s.events);
const intents = log =>
  log.ipc
    .map(x => x.intent)
    .filter(x => ['stage', 'send', 'steer', 'confirm', 'review', 'restore', 'discard'].includes(x));
const noPost = (log, s) =>
  s.requests === 0 &&
  !intents({ ...log, ipc: log.ipc.slice(0, s.ipc) }).some(x => ['stage', 'send', 'steer', 'confirm'].includes(x));
const sameFiles = (log, w, indices) =>
  same(
    w?.images,
    indices.map(n => ['image/png', log.samples[n]]),
  );
const scope = (s, w) => s.cid === w?.cid && s.pid === w?.pid;
const noLoss = (before, after) => before.messages.every((m, i) => same(m, after.messages[i]));
const point = (log, name, idx, check) => {
  const file = log.previews?.find(e => e.tag === name)?.data;
  const f = spec.fixtures.附件;
  check(
    file?.url === 'blob' &&
      same([file.width, file.height], f.sizePx) &&
      file.rect[2] > 64 &&
      same(
        file.pixel.slice(0, 3),
        (f.colors[idx] ?? '#9911ba')
          .slice(1)
          .match(/../g)
          .map(x => parseInt(x, 16)),
      ),
    'preview ' + name,
  );
};

function inspectDelay(log, check) {
  const start = log.transport.find(t => t.delay === 1650),
    frames = log.frames;
  check(
    start?.resumed - start?.at >= 1650 &&
      frames?.[0]?.at <= start?.at &&
      frames.at(-1).at >= start.resumed &&
      frames.some(r => r.start === start.request),
    'delayed acknowledgement',
  );
  check(
    frames?.length > 2 &&
      frames.every(r => r.cid === start.cid && r.expanded === 'false' && r.failed === 0 && r.answer),
    'old turn exposed',
  );
}

function inspectVideo(log, check) {
  const f = spec.fixtures.视频;
  const failure = inspectPlayback(log.playback, f);
  check(!failure, 'media clock ' + failure);
  const get = tag => log.media.find(x => x.tag === tag);
  const [play, pause, paused, seek, chooser] = ['play', 'pause', 'paused', 'seek', 'chooser'].map(get);
  check(
    !play.paused &&
      play.time >= f.minimumTimeIncreaseSec &&
      pause.paused &&
      paused.paused &&
      Math.abs(pause.time - paused.time) <= f.maxPauseDriftSec &&
      seek.paused &&
      Math.abs(seek.time - f.durationSec / 2) < 0.15,
    'play/pause/seek',
  );
  check(
    log.media.every(m => same(at(log, m.tag).selection, ['source'])) &&
      same(chooser.choices, ['剪辑 1', '剪辑 2']) &&
      same(at(log, 'located').selection, ['edit1']),
    'second edit only',
  );
  check(
    [play, pause, seek].every(
      m =>
        m.src === 'studio-media' &&
        same(m.size, [640, 360]) &&
        m.toolbar &&
        m.toolbar[1] + m.toolbar[3] <= m.chip[1] &&
        m.chip[1] + m.chip[3] <= m.rect[1] &&
        m.controls[1] > m.rect[1] + (m.rect[3] * 246) / 360,
    ),
    'production toolbar clearance',
  );
}

function inspectBox(log, check, switching) {
  const b = log.layout,
    active = log.drag.frames.filter(r => r.box && r.pid === at(log, 'opened').pid),
    f = spec.fixtures.选区;
  const events = log.drag.events;
  const down = events.findIndex(e => e.type === 'pointerdown'),
    up = events.findIndex(e => e.type === 'pointerup');
  const moves = events.slice(down + 1, up).filter(e => e.type === 'pointermove');
  check(
    events.every(e => e.trusted) &&
      down >= 0 &&
      up > down &&
      moves.length === 1 &&
      same([moves[0].x, moves[0].y], b.end),
    'single edge move',
  );
  check(
    active[0]?.ids.length === f.countAtEdge && active.length > 3 && active.at(-1).cam[0] < active[0].cam[0],
    'edge movement',
  );
  const [x, y] = b.start,
    [end, bottom] = b.end,
    top = f.canvasCssPx[1];
  const [x0, y0, z0] = active[0].cam,
    wx = (x - x0) / z0,
    wy = (y - y0 - top) / z0;
  let drift = 0;
  for (const r of active) {
    const [dx, dy, z] = r.cam,
      l = dx + wx * z,
      t = dy + top + wy * z;
    const expected = b.nodes
      .filter(
        n =>
          dx + n.x * z < end &&
          dx + (n.x + n.width) * z > l &&
          top + dy + n.y * z < bottom &&
          top + dy + (n.y + n.height) * z > t,
      )
      .map(n => n.id);
    check(same([...r.ids].sort(), expected.sort()), 'selection geometry');
    drift = Math.max(drift, ...r.box.map((v, i) => Math.abs(v - [l, t, end - l, bottom - t][i])));
    check(Math.abs(z - b.zoom) < 0.00001 && r.captured, 'capture or zoom');
  }
  check(drift <= f.anchorErrorCssMax, 'anchor drift');
  if (!switching)
    check(
      events[up].at - moves[0].at >= b.hold &&
        ['held', 'released'].every(k => {
          const ids = at(log, k).selection;
          return ids.length === f.minCountAtHold && ids.includes('target') && !ids.includes('guard');
        }),
      'missing nineteenth',
    );
  else {
    const id = at(log, 'other').pid,
      frames = log.drag.frames.filter(x => x.pid === id);
    check(
      frames.length > 5 &&
        frames.every(r => !r.box && !r.ids.length && same(r.cam, frames[0].cam)) &&
        at(log, 'held').pid === id,
      'switch pan leak',
    );
  }
  return { frames: active.length, drift };
}

async function inspectInk(log, dir, check, inject = false) {
  const stats = [];
  for (const frame of log.paint) {
    const { data, info } = await sharp(join(dir, frame.file)).greyscale().raw().toBuffer({ resolveWithObject: true });
    const d = spec.environment.dpr;
    const count = (x, y, w, h) => {
      let ink = 0;
      for (let j = Math.ceil(y * d); j < (y + h) * d; j++)
        for (let i = Math.ceil(x * d); i < (x + w) * d; i++) if (data[j * info.width + i] > 95) ink++;
      return ink;
    };
    if (inject && frame === log.paint[0]) {
      const y = frame.g[0][2];
      data.fill(0, Math.floor(y * d) * info.width, Math.ceil((y + 21) * d) * info.width);
    }
    const glyphs = frame.g.map(([, x, y, w, h]) => count(x, y, w, h));
    const buttons = frame.buttons.map(([x, y, w, h]) => count(x - 1127, y, w, h));
    const min = Math.min(...glyphs);
    check(
      info.width === 385 * d &&
        info.height === 949 * d &&
        min >= 20 &&
        buttons.every(n => n >= 20) &&
        frame.g.some(g => g[5]) &&
        frame.g.some(g => !g[5]),
      'missing pixels ' + frame.file,
    );
    stats.push({ file: frame.file, glyphs: glyphs.length, min, buttons });
  }
  return stats;
}

function inspectBusy(log, check) {
  const p = log.paint,
    up = p.find(x => x.tag === 'up'),
    line = p.find(x => x.tag === 'newline');
  const input = p.filter(x => x.tag === 'composition');
  const events = allEvents(log);
  check(
    input.length === 12 &&
      input.every((x, i) => x.update === 'Frame ' + i) &&
      p.every(x => x.focus && Math.abs(x.zoom - 0.1) < 1e-5) &&
      events.some(e => e.type === 'compositionstart' && e.trusted) &&
      events.some(e => e.type === 'compositionend' && e.data === '中文输入') &&
      events.some(e => e.type === 'input' && e.trusted && e.data === '中文输入') &&
      at(log, 'composed').input === '画布检查中文输入',
    'ime',
  );
  check(
    line.editor[3] > input[0].editor[3] &&
      line.text === '画布检查中文输入\n' + '换行测试'.repeat(12) &&
      Math.abs(line.bottom) <= 2 &&
      at(log, 'cleared').input === '',
    'newline follow',
  );
  check(
    up.bottom > 100 &&
      p.filter(x => x.tag === 'reading').length === 6 &&
      p.slice(p.indexOf(up)).every(r => r.first === up.first && Math.abs(r.offset - up.offset) <= 2) &&
      events.some(e => e.type === 'wheel' && e.trusted && e.x > 1127),
    'reader anchor',
  );
  check(
    log.transport.some(e => e.text && e.at > input[0].at && e.at < input.at(-1).at) &&
      log.transport.some(e => e.text && e.at > up.at),
    'stream overlap',
  );
}

export async function inspectJourney(folder, item, logsOverride) {
  const scenario = item.params.scenario,
    errors = [];
  const check = (ok, k) => {
    if (!ok && !errors.includes(k)) errors.push(k);
  };
  const sessions = journeys[scenario];
  const logs =
    logsOverride ??
    Array.from({ length: sessions }, (_, i) => {
      const f = join(folder, 'boot' + i, 'host.json');
      return existsSync(f) ? JSON.parse(readFileSync(f)) : null;
    });
  const [first, second, cold] = logs;
  const stats = { scenario, errors, boots: logs.length, requests: logs.map(x => x?.wire.length) };
  const pack = scenario === 'PACK';
  for (const [i, log] of logs.entries()) {
    check(log?.packaged && log?.hidden && !log.errors.length, 'boot ' + i);
    if (!log) continue;
    const start = at(log, 'opened');
    check(
      log.scenario === scenario &&
        log.i === i &&
        log.gpu.gpu_compositing === 'enabled' &&
        log.gpu.rasterization === 'enabled' &&
        start?.lang === spec.environment.locale &&
        same(start.canvas, spec.fixtures.选区.canvasCssPx) &&
        same(start.viewport, spec.environment.viewportCssPx),
      'scope ' + i,
    );
    check(
      log.steps.every(x => existsSync(join(folder, 'boot' + i, x.tag + '.png')) && x.pid === x.storeId) &&
        log.clicks.every(c => c.hit && !c.disabled) &&
        allEvents(log).some(x => x.trusted && x.type === 'click'),
      'interaction ' + i,
    );
    check(
      log.wire.every(w => scope(start, w)) &&
        log.ipc.every(e => e.channel !== 'studio:generate') &&
        log.blocked.every(p => !/generations|uploads|quotes/.test(p)),
      'unexpected outbound ' + i,
    );
    if (log.zooms)
      check(
        log.zooms.every(
          x =>
            Math.abs(x.target - x.actual.zoom) < 0.00001 && Math.abs(x.actual.x) < 0.01 && Math.abs(x.actual.y) < 0.01,
        ),
        'camera',
      );
  }
  if (logs.some(x => !x || x.errors.length)) return stats;
  const start = at(first, 'opened');
  const post = (log, w, text, ids, images) =>
    check(
      w?.kind === 'full' && same(w.ids, ids) && sameFiles(log, w, images) && w.text.endsWith(text),
      'wrong payload ' + text,
    );
  if (pack || scenario === 'LEGACY') {
    inspectLegacy(first, check);
    check(
      same(at(first, 'saved').legacy, at(second, 'opened').legacy) &&
        same(at(first, 'saved').edges, at(second, 'opened').edges),
      'migration persistence',
    );
    if (!pack) {
      point(second, 'history', 0, check);
      check(
        noLoss(start, at(second, 'history')) &&
          at(second, 'history').body.includes('A history') &&
          logs.every(l => l.wire.length === 0),
        'legacy chat',
      );
    }
  }
  if (pack || scenario === 'BUSY' || scenario === 'PLAY') {
    check(
      first.zooms[0].steps === spec.fixtures.绘制.stepsTo10 &&
        first.zooms[0].start.zoom === 1 &&
        first.zooms[0].target === 0.1,
      'continuous zoom',
    );
  }
  if (pack || scenario === 'BUSY') {
    inspectBusy(first, check);
    stats.paint = await inspectInk(first, join(folder, 'boot0'), check, !!logsOverride && scenario === 'BUSY');
    post(first, first.wire[0], 'Stream begin', [], []);
    if (!pack) check(first.wire.length === 1, 'extra request');
  }
  if (pack || ['BUSY', 'SWITCH'].includes(scenario)) stats.box = inspectBox(first, check, scenario === 'SWITCH');
  if (pack || scenario === 'PLAY') {
    inspectVideo(first, check);
    if (!pack) check(!first.wire.length, 'media sent');
  }
  if (pack || scenario === 'SEND') {
    const log = pack ? first : second;
    inspectDelay(log, check);
    inspectSteer(log, check);
    const end = at(log, pack ? 'steered' : 'finished');
    const m = end.messages.filter(x => x.role === 'user').slice(-2);
    check(
      m[0].turn === m[1].turn &&
        m[0].request !== m[1].request &&
        same(m[1].refs, ['B']) &&
        m[1].text === 'Add 示例' &&
        m[0].images.length === 2 &&
        m[0].images.every(([n, h], i) => n === 'image.png' && h === log.samples[i]),
      'steer ownership',
    );
    stats.delayFrames = log.frames.length;
    if (!pack) {
      for (const l of logs) post(l, l.wire[0], 'First post 示例', ['A'], [0, 1]);
      check(
        first.wire.length === 1 &&
          second.wire.length === 2 &&
          noLoss(at(first, 'sent'), end) &&
          first.wire[0].turn !== second.wire[0].turn &&
          scope(start, second.wire[0]),
        'two distinct turns',
      );
      check(
        noPost(second, at(second, 'review')) &&
          same(intents(second), ['restore', 'review', 'confirm', 'send', 'stage', 'steer']),
        'review before send',
      );
    }
  }
  if (scenario === 'SWITCH') {
    const b = at(first, 'other'),
      away = at(first, 'away'),
      recover = at(first, 'betaRestore'),
      returned = at(first, 'returned');
    const t = first.transport.find(x => x.delay === 1650);
    check(
      t?.at < at(first, 'held').at &&
        t.resumed > at(first, 'held').at &&
        t.resumed - t.at >= 1650 &&
        first.wire.length === 1,
      'delayed switch',
    );
    post(first, first.wire[0], 'Alpha delay 示例', ['A'], [0]);
    check(
      start.pid !== b.pid &&
        start.cid !== b.cid &&
        b.pid === away.pid &&
        same(b.messages, away.messages) &&
        recover.input === 'B history' &&
        recover.restored.includes('1 个可用附件') &&
        recover.messages.at(-2).images[0][1] === first.samples[1] &&
        !first.ipc.some(e => e.cid === b.cid && ['stage', 'send', 'confirm', 'steer'].includes(e.intent)),
      'mixed project',
    );
    check(
      returned.pid === start.pid &&
        returned.cid === start.cid &&
        !returned.selection.length &&
        returned.messages.at(-1).text.includes('End of Alpha') &&
        returned.messages.at(-2).images[0][1] === first.samples[0] &&
        !returned.restored,
      'missing A return',
    );
  }
  if (pack) {
    point(first, 'first', 0, check);
    point(first, 'second', 1, check);
    post(first, first.wire[1], 'Two images 示例 示例', ['A', 'B'], [0, 1]);
    post(first, first.wire[3], 'Next board 示例 示例', ['A', 'B'], [0, 1]);
    check(
      first.wire.length === 4 &&
        at(first, 'deferred').requests === 3 &&
        noLoss(at(first, 'postedQueue'), at(second, 'opened')),
      'image fallback',
    );
    const blocked = at(second, 'blocked'),
      review = at(second, 'review'),
      again = at(second, 'reviewAgain');
    check(
      blocked.restored.includes('2 项待处理') &&
        blocked.issues.some(x => x.includes('找不到文件')) &&
        blocked.issues.some(x => x.includes('已删除')) &&
        blocked.controls.some(([s, d]) => s === 'agent-send' && d),
      'missing item bypass',
    );
    check(
      ['附件 1 · 已替换', '附件 2 · 保留', '示例 · A', '示例 · C', '已移除引用 · 示例 · B'].every(x =>
        review.review.includes(x),
      ) &&
        again.review === review.review &&
        !at(second, 'cancelled').review,
      'replacement identities',
    );
    check(
      noPost(second, again) &&
        same(intents(second), ['restore', 'review', 'review', 'discard', 'review', 'confirm', 'send']) &&
        second.wire.length === 1 &&
        cold.wire.length === 0,
      'cancel or duplicate',
    );
    post(second, second.wire[0], 'Next board 示例 示例', ['A', 'C'], [5, 1]);
    for (const l of [second, cold]) {
      const b = at(l, 'other'),
        a = at(l, 'final');
      check(
        b.pid !== start.pid &&
          b.cid !== start.cid &&
          a.pid === start.pid &&
          a.cid === start.cid &&
          same(b.messages, at(l, 'otherAgain').messages) &&
          b.messages.length === start.messages.length &&
          b.messages.at(-2).text === 'B history' &&
          same(a.messages, at(second, 'confirmed').messages) &&
          same(a.legacy, at(first, 'saved').legacy),
        'project isolation after reboot',
      );
      point(l, 'otherImage', 1, check);
      point(l, 'keptImage', 5, check);
    }
    check(
      same(at(second, 'final').messages, at(cold, 'opened').messages) && !intents(cold).length,
      'replayed after restart',
    );
  }
  return stats;
}
// Mutate just one recorded observation. These diagnostics stay within X01,
// independent of the eleven mandatory v1 controls in their R parents.
export async function checkJourneys(folder, item) {
  const { scenario } = item.params;
  const actual = await inspectJourney(folder, item);
  if (actual.errors.length) return actual;
  const logs = Array.from({ length: actual.boots }, (_, i) =>
    JSON.parse(readFileSync(join(folder, 'boot' + i, 'host.json'))),
  );
  const [first, second] = logs;
  const mutations = {
    BUSY: [
      'missing pixels ink0.png',
      () => {
        /* Mask the first painted line in inspectInk. */
      },
    ],
    PLAY: [
      'second edit only',
      () => {
        at(first, 'located').selection = ['edit0'];
      },
    ],
    SEND: [
      'missing B at steering endpoint',
      () => {
        second.wire[1].ids = [];
      },
    ],
    LEGACY: [
      'inaccessible media conflict',
      () => {
        at(first, 'settings').controls = [];
      },
    ],
    SWITCH: [
      'switch pan leak',
      () => {
        first.drag.frames.find(x => x.pid === at(first, 'other').pid).box = [1, 1, 1, 1];
      },
    ],
    PACK: [
      'cancel or duplicate',
      () => {
        at(second, 'reviewAgain').requests++;
      },
    ],
  };
  const [reason, inject] = mutations[scenario];
  inject();
  const caught = (await inspectJourney(folder, item, logs)).errors;
  if (!caught.includes(reason)) actual.errors.push('missed journey control ' + reason);
  return { ...actual, diagnostic: { reason, caught } };
}
