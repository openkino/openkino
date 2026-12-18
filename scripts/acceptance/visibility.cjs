// Executed in the isolated test window. Measure individual glyphs, not just
// the card: Chromium still returns text ranges for ellipsized characters.
function measure(area) {
  const panel = document.querySelector('.openkino-agent-chat');
  const root = document.querySelector(area);
  if (!root) return null;
  const box = el => el.getBoundingClientRect();
  const detail = el => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const glyphs = [];
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const parent = t.parentElement;
      const range = document.createRange();
      for (let i = 0; i < t.length; i++) {
        if (!/[\p{L}\p{N}]/u.test(t.data[i])) continue;
        range.setStart(t, i);
        range.setEnd(t, i + 1);
        const { x, y, right, bottom, width, height } = box(range);
        const hit = document.elementFromPoint(x + width / 2, y + height / 2);
        let reason = width && height && parent.contains(hit) ? '' : 'covered';
        for (let e = parent; e; e = e.parentElement) {
          const cs = getComputedStyle(e);
          if (+cs.opacity === 0 || cs.visibility !== 'visible') reason = 'hidden';
          if (cs.display === 'inline') continue;
          const r = box(e);
          if (
            (cs.overflowX !== 'visible' && (x < r.x - 1 || right > r.right + 1)) ||
            (cs.overflowY !== 'visible' && (y < r.y - 1 || bottom > r.bottom + 1))
          )
            reason = 'clipped';
          if (cs.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth) reason = 'ellipsized';
        }
        glyphs.push({ letter: t.data[i], x, y, right, bottom, reason });
      }
    }
    const actions = [...el.querySelectorAll('button,label')].map(btn => {
      const { x, y, width, height } = box(btn);
      const hit = [
        [0.5, 0.5],
        [0.25, 0.5],
        [0.75, 0.5],
        [0.5, 0.25],
        [0.5, 0.75],
      ].every(([u, v]) => width && height && btn.contains(document.elementFromPoint(x + width * u, y + height * v)));
      return { name: btn.dataset.testid || btn.innerText, hit };
    });
    const img = el.querySelector('img');
    const thumbnail = img && box(img);
    return {
      thumbnail: thumbnail && { x: thumbnail.x + thumbnail.width / 2, y: thumbnail.y + thumbnail.height / 2 },
      text: el.innerText,
      source: el.dataset.sourceId ?? el.dataset.attachmentId,
      actions,
      glyphs,
    };
  };
  const list = selector => [...root.querySelectorAll(selector)].map(detail);
  const b = box(root);
  const crop = { x: Math.max(0, Math.floor(b.x) - 4), y: Math.max(0, Math.floor(b.y) - 4) };
  crop.width = Math.min(innerWidth, Math.ceil(b.right) + 4) - crop.x;
  crop.height = Math.min(innerHeight, Math.ceil(b.bottom) + 4) - crop.y;
  return {
    crop,
    width: panel?.getBoundingClientRect().width,
    files: list('[data-testid=agent-attachment],[data-testid=agent-message-attachment],[data-review-file]'),
    lines: list('.agent-restored > div,[data-review-ref],.composer-blocker'),
    controls: list('footer,.openkino-agent-user-actions'),
    bubble: list('.openkino-agent-user-bubble'),
    time: list('time'),
    secret: [
      root.innerText,
      ...[...root.querySelectorAll('[title],[aria-label]')].map(e => e.title + ' ' + e.ariaLabel),
    ]
      .join(' ')
      .includes('Restricted live title'),
  };
}

// Use the exact same composited frame as the full screenshot. Check ink in
// every measured character cell and retain the weakest contrast and misses.
exports.inspect = async ({ test: { id, params: p, viewport }, dump, run }, tag, frame) => {
  let area;
  if (id.startsWith('R02-') && ['history', 'broken'].includes(tag)) area = '[data-role=user]';
  if (
    (p.status || /^R09-(MISS|REPAIR|REF|REPLACE|OLD|RACE)$/.test(id)) &&
    ['restored', 'repaired', 'resume', 'choices', 'after'].includes(tag)
  ) {
    if (tag !== 'after' || id === 'R09-RACE') area = '.openkino-agent-composer';
  }
  if (tag === 'revoked') area = '[data-testid=agent-review]';
  if (/^R09-(REPAIR|REPLACE|OLD)$/.test(id) && ['review', 'firstReview'].includes(tag))
    area = '[data-testid=agent-review]';
  if (/^R03-|^R11-CHECK/.test(id) && ['opened', 'return', 'undo', 'problems'].includes(tag)) area = '.node-composer';
  if (!area) return;
  const result = await run(measure, area);
  if (!result) return;
  const image = require('sharp')(frame.toPNG({ scaleFactor: frame.getScaleFactors().at(-1) }));
  const { width: w, height: h } = await image.metadata();
  const scaleFactor = w / viewport[0];
  if (scaleFactor !== h / viewport[1]) throw Error('Unexpected bitmap size');
  const { x, y, width, height } = result.crop;
  const region = image.extract({
    left: x * scaleFactor,
    top: y * scaleFactor,
    width: width * scaleFactor,
    height: height * scaleFactor,
  });
  dump(tag + '-detail.png', await region.clone().png().toBuffer());
  const bytes = await region.ensureAlpha().raw().toBuffer();
  for (const list of Object.values(result).filter(Array.isArray))
    for (const row of list) {
      if (row.thumbnail) {
        const px = Math.floor((row.thumbnail.x - x) * scaleFactor),
          py = Math.floor((row.thumbnail.y - y) * scaleFactor);
        const offset = 4 * (py * width * scaleFactor + px);
        row.thumbnail.rgb = [...bytes.subarray(offset, offset + 3)];
      }
      const missed = [];
      let minimum = 255;
      for (const g of row.glyphs) {
        let lo = 255,
          hi = 0;
        for (
          let y = Math.max(0, Math.floor(g.y * scaleFactor));
          y < Math.min(h, Math.ceil(g.bottom * scaleFactor));
          y++
        )
          for (
            let x = Math.max(0, Math.floor(g.x * scaleFactor));
            x < Math.min(w, Math.ceil(g.right * scaleFactor));
            x++
          ) {
            const i =
              4 *
              ((y - result.crop.y * scaleFactor) * result.crop.width * scaleFactor + x - result.crop.x * scaleFactor);
            if (i < 0 || i + 3 >= bytes.length) continue;
            const light = Math.round((bytes[i] + 2 * bytes[i + 1] + bytes[i + 2]) / 4);
            lo = Math.min(lo, light);
            hi = Math.max(hi, light);
          }
        minimum = Math.min(minimum, hi - lo);
        if (g.reason || hi - lo < 28) missed.push({ ...g, contrast: hi - lo });
      }
      row.ink = { count: row.glyphs.length, minimum, missed };
      delete row.glyphs;
    }

  return result;
};
