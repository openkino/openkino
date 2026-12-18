export function checkReading({ host, frames, log, item, variant, check, f }) {
  const p = item.params;
  const at = t => frames.find(r => r.tag === t);
  const base = at('baseline'),
    start = at('start'),
    changed = at('changed'),
    end = at('end');
  const gap = r => r.total - r.top - r.height;
  const first = r => r.rects.find(x => x.y + x.h > 0 && x.y < r.height);
  const close = (l, r) => Math.abs(l - r) <= f.epsilonCssPx;
  const actions = log.events;
  const visible = start.rects.filter(q => q.y + q.h > 0 && q.y < start.height);
  const reference = r => visible.find(q => r.rects.some(x => x.id === q.id));
  const retained = r => r.rects.find(x => x.id === reference(r)?.id);
  check(!host.blocked.length, 'offline');
  check(onStage('start', 'changed') > 2, 'frame coverage');

  function onStage(a, b) {
    return at(b).frame - at(a).frame;
  }

  check(
    base.height === f.baseViewportHeight && base.total === f.baseScrollHeight && close(gap(base), 0),
    'fixed baseline',
  );
  const on = frames.filter(r => r.tag === 'frame' && r.t >= start.t && r.session === start.session);
  const writes = new Map();
  for (const w of log.writes) writes.set(w.frame, 1 + (writes.get(w.frame) ?? 0));
  const peak = Math.max(0, ...writes.values());
  check(peak <= (item.assertions.maxWritesPerFrame ?? 1), 'extra writes');
  if (p.burst) {
    check(
      log.burst === p.burst && actions.some(e => e.type === 'wheel' && e.trusted && e.frame === log.burstFrame),
      '20 notifications',
    );
    check(changed.top < start.top - 200 && gap(changed) > 200, 'wheel priority');
    const switchFrame = frames.find(r => r.session === end.session);
    check(
      start.session !== end.session &&
        end.top === 0 &&
        !log.writes.some(w => !w.connected || (w.original && w.frame > switchFrame.frame)),
      'chat cleanup',
    );
  } else {
    const jump = actions.find(e => e.type === 'click' && e.target?.includes('to-bottom'));
    if (!p.following)
      check(
        close(base.top - start.top, 300) && actions.some(e => e.type === 'wheel' && e.trusted) && !!jump,
        'reader action',
      );
    if (p.action === 'NL')
      check(
        base.height - changed.height === f.deltaHeightPx && changed.total === base.total && end.height === base.height,
        'line growth and shrink',
      );
    if (p.action === 'IME')
      check(
        actions.some(e => e.type === 'compositionstart') &&
          changed.height < start.height &&
          end.height === start.height,
        'composition',
      );
    if (p.action === 'IMG') check(changed.pics > start.pics && changed.total > start.total, 'image loaded');
    if (p.action === 'W')
      check(
        (variant === 'wider' ? changed.width > start.width : changed.width < start.width) &&
          changed.total !== start.total,
        'reflow',
      );
    if (variant === 'above') check(changed.top > start.top + 100, 'image above reader');
    if (p.action === 'BTN')
      check(at('queued')?.queue === 1 && changed.queue === 0 && !changed.running?.includes('true'), 'queued');
    if (p.action === 'S')
      check(
        at('approval')?.approval &&
          !changed.approval &&
          host.adapter.filter(x => x.kind === 'approval').length === 1 &&
          changed.fold &&
          on.some(r => r.running === 'true') &&
          new Set(on.map(r => r.total)).size > 3,
        'stream fold',
      );
    if (variant === 'delete') check(!changed.rects.some(q => q.id === visible[0].id), 'anchor deleted');
    let mutation = start.frame;
    for (const [i, r] of on.entries()) {
      const prev = on[i - 1] ?? start;
      if (r.height !== prev.height || r.total !== prev.total || r.width !== prev.width) mutation = r.frame;
      if (r.frame - mutation < f.settleFrames) continue;
      if (jump && r.frame <= jump.frame + 1 && r.frame >= jump.frame) continue;
      if (p.following || (jump && r.frame > jump.frame)) check(close(gap(r), 0), 'lost tail');
      else {
        const anchor = reference(r);
        // Only after deletion may a formerly offscreen predecessor fill
        // the gap above the surviving anchor. Its original y must not move.
        const actual = variant === 'delete' && anchor === visible[1] ? retained(r) : first(r);
        check(anchor && actual?.id === anchor.id && close(actual.y, anchor.y), 'reader displaced');
      }
    }
    check(close(gap(end), 0), 'final bottom');
  }
  return {
    initial: [base.total, base.height, base.top],
    after: [changed.total, changed.height, changed.top],
    gap: gap(changed),
    peak,
    anchor: first(start),
    newAnchor: first(changed),
    retained: retained(changed),
    injected: log.injected,
  };
}
