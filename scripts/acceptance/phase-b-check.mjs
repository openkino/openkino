import { checkAllowed, checkRestricted } from './reference-check.mjs';
import { spec } from './desktop.mjs';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const color = hex =>
  hex
    .slice(1)
    .match(/../g)
    .map(x => parseInt(x, 16));
const colors = spec.fixtures.附件.colors.map(color);
import { fixtureReferences } from './phase-b.mjs';
import { checkVisible } from './visible-check.mjs';
export function checkB(item, v, o, ui) {
  const { params: p, id } = item,
    s = p.scenario;
  const errors = [],
    check = (value, key) => {
      if (!value) errors.push(key);
    };
  const [a, b] = fixtureReferences(spec.fixtures.引用, v).nodeIds;
  const entries = Object.fromEntries(ui.map(x => [x.tag, x]));
  const at = x => entries[x] ?? {};
  const seed = o.snapshots[0],
    init = o.snapshots.find(q => q.tag === 'initial'),
    end = o.snapshots.at(-1),
    before = init.requests;
  const last = end.messages.at(-1);
  const delivered = o.wire.slice(before),
    draft = at('restored'),
    review = at('review');
  const sent = delivered[0],
    images = sent?.images.map(x => x[1]),
    ids = sent?.ids;
  const first = o.hashes.slice(0, 2);
  const pathFree = !o.ipc.some(q => q.paths);
  check(ui.length && end.tag === 'final', 'observations');
  check(o.blocked?.length === 0 && !o.ipc.some(x => /upload|billing|charge/i.test(x.method)), 'external request');
  check(pathFree, 'paths exposed');
  for (const row of ui) {
    if (row.readiness) check(row.readiness.status === 'ready', row.tag + ' preview ' + row.readiness.status);
  }
  checkVisible({ item, v, at, check, init, colors, refs: fixtureReferences(spec.fixtures.引用, v) });
  if (id.startsWith('R02-')) {
    check(pathFree, 'paths exposed');
    if (p.method) {
      check(delivered.length === 1 && same(images, first), 'adapter images');
      check(
        end.messages.length === 1 &&
          same(
            last?.attachments?.map(f => f.actual),
            first,
          ),
        'stored bytes',
      );
      const cards = at('history').history;
      check(
        cards.length === 2 &&
          new Set(cards.map(x => x.id)).size === 2 &&
          cards.every((x, i) => x.id === last?.attachments?.[i]?.attachmentId && x.hash === first[i]),
        'attachment identity',
      );
      for (const [tag, source] of [
        ['input', at('draft').attachments],
        ['image', cards],
      ]) {
        check(
          same(
            source.map(x => x.img),
            colors,
          ),
          tag + ' thumbnails',
        );
        for (let i = 0; i < 2; i++) {
          const preview = at(tag + i).preview,
            back = at(tag + i + 'Back');
          check(
            preview &&
              preview.width > spec.fixtures.附件.sizePx[0] &&
              preview.id === source[i]?.id &&
              same(preview.color, colors[i]),
            tag + i + ' pixels',
          );
          check(
            at(tag + i).hitEvents?.some(x => x.type === 'click' && x.trusted && x.target === 'attachment-open') &&
              (!i || at(tag + i).hitEvents.some(x => x.type === 'keydown' && x.key === ' ' && x.trusted)),
            tag + i + ' trusted preview',
          );
          check(!back.preview && (tag === 'input' ? back.attachments : back.history)?.[i]?.focus, tag + i + ' focus');
        }
      }
      if (p.mode === '切回') check(!at('other').history.length, 'other chat');
      if (p.mode === '重启') check(o.snapshots.filter(x => x.tag === 'reopened').length >= 2, 'reopened');
    } else if (p.status) {
      const status = { 删除: 'missing', 截坏: 'corrupt', 同路径替换: 'changed', 撤权: 'denied' }[p.status];
      check(at('broken').history[0]?.status === status && !at('bad').preview, 'broken status');
      const good = at('good');
      check(
        good.readiness?.status === 'ready' &&
          good.preview?.id === at('broken').history[1]?.id &&
          same(good.preview?.color, colors[1]) &&
          !at('goodBack').preview &&
          at('goodBack').history[1]?.focus,
        'unaffected image',
      );
      check(
        draft.attachments?.[0]?.status === status && same(draft.attachments[1]?.img, colors[1]) && draft.send?.disabled,
        'restore failure',
      );
    } else if (p.kind) {
      const { rejected, valid } = o.access;
      check(
        !rejected.hash &&
          !!(rejected.error || rejected.status) &&
          !/(?:\/Users|\.png|\.json|\/tmp|attachments\/)/.test(rejected.error ?? ''),
        'unauthorized bytes',
      );
      check(valid.hash === first[1], 'own preview');
    } else if (p.types) {
      const hashes = [0, 2, 3, 4].map(i => o.hashes[i]);
      check(
        at('types').attachments[4]?.status === 'file' && at('types').attachments[5]?.status === 'mismatch',
        'MIME states',
      );
      check(
        at('blocked').wire === before &&
          delivered.length === 1 &&
          same(images, hashes) &&
          same(
            last?.attachments?.map(q => q.actual),
            hashes,
          ),
        'mime hashes',
      );
      check(
        same(
          sent?.images.map(v => v[0]),
          ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
        ),
        'MIME blocks',
      );
    } else {
      const n = at('first').history.length;
      const reads = o.ipc.filter(x => x.intent === 'preview');
      check(n === p.count && reads.length >= n && new Set(reads.map(x => x.file)).size === n, 'all read');
      check(
        at('first').active > 0 && at('first').active < n / 2 && at('first').active <= at('first').near,
        'lazy start',
      );
      const first = at('first');
      const allowed = new Set(first.nearIds);
      const loaded = first.history.filter(x => x.img);
      const initialReads = o.ipc.slice(0, first.calls).filter(x => x.intent === 'preview');
      check(
        allowed.size === first.near && loaded.length === first.active && loaded.every(x => allowed.has(x.id)),
        'initial thumbnail identities',
      );
      check(
        initialReads.length >= loaded.length && initialReads.every(x => allowed.has(x.file)),
        'initial preview requests',
      );
      check(
        ui.every(x => x.active * 64 * 64 * 4 <= p.cacheMiB * 1024 * 1024 && x.active <= x.near + 2),
        'cache',
      );
      check(at('closed').active === 0 && at('other').active === 0 && !at('other').history.length, 'release');
    }
  } else if (id.startsWith('R08-')) {
    const expected = { TEXT: [], SAME: [b], REPEAT: [a, a], MANY: [a, b], LEGACY: [a, b] }[s] ?? [a];
    const initial = at('references'),
      refs = initial.refs;
    check(
      same(
        refs.map(x => x.id),
        expected,
      ) && refs.every(q => q.inline === (s !== 'LEGACY')),
      'mention positions',
    );
    if (!['TEXT', 'LEGACY'].includes(s))
      check(
        same(o.wire[0]?.ids, [...new Set(expected)]) &&
          same(
            last?.document?.parts.filter(x => x.type === 'reference').map(x => x.sourceNodeId),
            expected,
          ),
        'context ids',
      );
    if (v === 'only')
      check(initial.user[0]?.trim() === spec.fixtures.引用.sameLabel && initial.refs[0].inline, 'mention-only body');
    if (v === 'compose')
      check(
        at('draft').mentions?.length === expected.length &&
          at('draft').text?.startsWith(spec.fixtures.引用.sameLabel + ' original') &&
          o.wire.length === 1 &&
          o.wire[0].text.endsWith(last.parts[0].text) &&
          at('references').hitEvents.some(e => e.trusted && e.target === 'agent-send'),
        'input via editor',
      );
    if (['DEL', 'UNDO'].includes(s))
      check(refs[0]?.disabled && refs[0]?.text.includes(spec.fixtures.引用.sameLabel), 'deleted label');
    if (s === 'RENAME') checkAllowed(at, check, a);
    if (s === 'RENAME')
      check(refs[0]?.text.includes(spec.fixtures.引用.sameLabel) && refs[0]?.title?.includes('renamed'), 'rename');
    if (s === 'UNDO') check(!at('restored').refs[0]?.disabled, 'undo');
    if (s === 'TEXT' || s === 'LEGACY')
      check(initial.user[0] === 'old ' + spec.fixtures.引用.sameLabel, 'legacy original');
    expected.forEach((key, i) => {
      check(same(at('locate' + i).selected, s === 'DEL' ? [] : [key]), 'locate ' + i);
      if (!['DEL', 'LEGACY'].includes(s)) check(at('hover' + i).hover?.includes('body-' + key), 'hover ' + i);
    });
  } else if (id.startsWith('R09-')) {
    const accepted = ['approvedQueue', 'approvedSteer'].includes(v) ? 1 : item.assertions.accepted;
    const reviewIndex = ui.findIndex(x => x.tag === 'review');
    const precount = reviewIndex < 0 ? ui.at(-1) : review;
    check(
      precount.wire === before &&
        !precount.queue?.length &&
        !o.ipc.slice(0, precount.calls).some(x => ['send', 'stage', 'confirm', 'steer'].includes(x.intent)),
      'early send',
    );
    check(delivered.length === accepted, 'accepted count');
    const staged = o.snapshots.find(q => q.tag === 'review');
    if (staged) check(same(init.attachmentFiles, staged.attachmentFiles), 'premature attachment copy');
    if (!accepted && !['chat'].includes(v) && s !== 'RACE')
      check(same(init.attachmentFiles, end.attachmentFiles), 'orphan attachment');
    if (s === 'RACE') check(end.attachmentFiles.length === init.attachmentFiles.length, 'failed delivery cleanup');
    if (s === 'IME' || s === 'SCOPE') {
      check(
        !draft.mentions?.length &&
          draft.attachments?.length === (v === 'file' ? 1 : 0) &&
          !draft.text?.includes('original'),
        'restore guard',
      );
      if (v === 'late' || v === 'text')
        check(draft.text?.includes(v === 'late' ? 'new draft' : 'existing'), 'late input');
    } else {
      const old = init.messages.at(-1);
      check(
        draft.text?.includes(s === 'OLD' ? 'old' : 'original') &&
          draft.attachments?.length === (old.attachments?.length ?? 0),
        'draft materials',
      );
      check(
        draft.mentions?.length === (old.document?.parts.filter(x => x.type === 'reference').length ?? 0),
        'draft mentions',
      );
      if (['MISS', 'REF', 'REPAIR', 'REPLACE'].includes(s))
        check(draft.issues?.length >= (s === 'REPAIR' ? 2 : 1) && draft.send?.disabled, 'itemized');
      if (s === 'MISS') check(same(at('remaining').preview?.color, colors[1]), 'remaining');
      if (['MISS', 'REF'].includes(s))
        check(!review.review && !o.ipc.some(x => x.intent === 'confirm'), 'invalid disabled');
      else
        check(
          (!!review.review && review.focus === 'agent-back' && review.previewText?.includes('original')) ||
            (s === 'OLD' && review.previewText?.includes('old') && review.focus === 'agent-back'),
          'explicit review',
        );
      if (s === 'ENTER')
        check(
          !o.ipc.some(x => x.intent === 'confirm') && at('repeat').wire === before && !at('repeat').queue.length,
          'early send',
        );
      if (s === 'BACK')
        check(
          !at('edited').review && at('edited').text?.includes('changed') && at('edited').attachments?.length === 2,
          'cancel retained',
        );
      if (s === 'EDIT') check(o.stale?.ok === false && !!o.stale.error, 'stale receipt');
      if (s === 'DOUBLE')
        check(
          o.replayed?.ok &&
            o.replayed.result === 'accepted' &&
            at('after').hitEvents.some(e => e.type === 'click' && e.trusted && e.target === 'agent-confirm'),
          'trusted confirmation and replay',
        );
      if (s === 'RACE' && v.startsWith('node')) checkRestricted(at, check, v, o, a, b, init);
      if (s === 'RACE' && (v === 'afterStage' || v === 'beforeAdapter')) {
        const chip = at('after').refs.find(r => r.id === a);
        check(chip?.disabled && !chip.title && chip.text.includes('无权读取'), 'denied without a version change');
        check(
          o.ipc.some(q => q.intent === 'send' && q.error?.includes('Reference access denied')),
          'host send refusal',
        );
      }
      if (s === 'RACE' && v !== 'nodeCancel')
        check(
          at('after').issues?.some(q =>
            v === 'deny' ? q.includes('Content or access changed') : q.includes('内容或读取权限已变化'),
          ),
          'localized error',
        );
      if (v === 'edited') check(review.review?.includes('revision'), 'edited preview');
      if (s === 'RACE')
        check(
          at('after').issues?.length > 0 &&
            at('after').attachments?.length === 2 &&
            !/\/Users|Error:|unavailable/i.test(at('after').body),
          'late failure',
        );
      if (s === 'QUEUE')
        check(
          accepted
            ? at('during').wire === (v === 'approvedSteer' ? before + 1 : before)
            : v === 'changedQueue'
              ? !!at('after').queue?.length
              : !at('unconfirmed').queue?.length,
          'running turn',
        );
      if (accepted) {
        const wanted = s === 'REPAIR' ? [b] : [...new Set(old.references?.map(r => r.nodeId))];
        const hashes =
          s === 'REPAIR'
            ? [first[1]]
            : s === 'REPLACE'
              ? [o.hashes[5], first[1]]
              : (old.attachments?.map(q => q.actual) ?? []);
        check(
          same(ids, wanted) && same(images, hashes) && sent?.cid === init.chatId && sent?.pid === init.projectId,
          'adapter payload',
        );
        check(
          same(last?.attachments?.map(x => x.actual) ?? [], hashes) &&
            end.messages.length === init.messages.length + 1 &&
            last?.clientRequestId &&
            at('after').user?.length === end.messages.length,
          'history once',
        );
        check(
          sent?.text.includes(s === 'OLD' ? 'old' : 'original') && o.ipc.some(q => q.intent === 'confirm'),
          'confirmed',
        );
        const ticket = o.ipc.filter(q => q.intent === 'review').at(-1),
          confirmation = o.ipc.find(q => q.intent === 'confirm'),
          submission = o.ipc.find(q => ['send', 'steer'].includes(q.intent));
        const route = v === 'approvedQueue' ? 'queue' : v === 'approvedSteer' ? 'steer' : 'send';
        check(
          ticket?.origin === old.id &&
            confirmation?.revision === ticket?.revision &&
            [ticket, confirmation, submission].every(
              x =>
                x?.request === last?.clientRequestId && x?.route === route && x?.digest && x.digest === ticket.digest,
            ),
          'review binding',
        );
        const original = old.document
          ? old.document.parts
              .map(x => (x.type === 'text' ? x.text : x.label))
              .join('')
              .trim()
          : old.parts[0].text;
        check(
          sent?.text.endsWith(original) &&
            ticket?.text === original &&
            old.parts[0].text === original &&
            review.previewText === original &&
            last?.parts[0]?.text === original &&
            same(ticket.files?.map(x => x[2]) ?? [], hashes) &&
            sent?.images.every(x => x[0] === 'image/png') &&
            same(end.messages.slice(0, init.messages.length), init.messages) &&
            end.attachmentFiles.length === init.attachmentFiles.length + hashes.length,
          'content and copies',
        );
        if (v === 'approvedSteer') check(sent?.kind === '_session/steering', 'steered');
      }
    }
  } else {
    const opened = at('opened'),
      menu = at('menu'),
      start = seed.target;
    const opts = menu.menu ?? [];
    check(
      o.models.length >= 3 && ['claude', 'codex', 'antigravity'].every(cli => o.models.some(m => m.cli === cli)),
      'registered',
    );
    check(end.model === seed.model && !!opened.agent && opened.agent === ui.at(-1).agent, 'agent changed');
    if (id.startsWith('R03-')) {
      check(!o.jobs.length, 'generated');
      check(o.writes.length === (item.assertions.writes ?? 0), 'implicit write');
      if (id !== 'R03-CON')
        check(
          end.target.text === start.text && end.target.x === start.x && same(end.edges, seed.edges),
          'migration side effect',
        );
      if (p.provider) {
        check(!opened.alert && same(end.target, start) && at('return').config, 'browse');
        check(
          o.snapshots.some(q => q.tag === 'away' && q.projectId !== seed.projectId) &&
            end.projectId === seed.projectId &&
            !at('otherProject').config,
          'switch projects',
        );
        check(
          o.models.every(m => opts.some(q => q.id === m.id)),
          'registered menu',
        );
        check(
          opts.some(q => q.name.includes('Mock')) === id.includes('DEV') && o.dev === id.includes('DEV'),
          'environment',
        );
        if (/OLD|UNK/.test(id))
          check(
            (p.lang === 'en' ? /choose|select/i : /请选择|重新选择/).test(opened.config) && !opened.enabled,
            'localized migration',
          );
        if (/VALID|EMPTY/.test(id)) check(opened.model?.text?.includes('Codex'), 'default');
      }
      if (id.includes('OLD') || id === 'R03-GUARD')
        check(o.guards.length === 3 && o.guards.every(x => !x.ok), 'production guard');
      if (p.decision) {
        check(at('choice').writes === 0, 'before decision');
        if (id === 'R03-OK')
          check(
            end.target.config.model === 'local/codex/text' &&
              at('return').model?.text?.includes('Codex') &&
              same(o.snapshots.find(q => q.tag === 'undo')?.target.config, start.config) &&
              !at('undo').enabled &&
              at('redo').model?.text?.includes('Codex'),
            'save and undo',
          );
        else
          check(
            same(start.config, end.target.config) && (id !== 'R03-CON' || end.target.title === 'concurrent'),
            'unchanged',
          );
        if (id === 'R03-ERR' || id === 'R03-CON')
          check(
            (v === 'en' ? /unavailable|have changed/i : /不可用|已变化|已更改/).test(at('decided').body) &&
              !/Error invoking|TEXT_ADMISSION_|studio:dispatch/.test(at('decided').body),
            'repair reason',
          );
      }
    } else {
      if (p.cli) {
        const target = o.models.find(m => m.cli === v),
          opt = opts.find(m => m.id === target?.id);
        const conflict = p.media.includes('图片');
        check(opt && opt.disabled === conflict && (!conflict || opt.reason?.includes('图片')), 'option');
        check(at('preflight').enabled === p.enabled && (p.enabled || !!at('preflight').reason), 'eligibility');
      }
      if (['CHECK', 'CANCEL', 'FIX'].includes(s))
        check(
          at('problems').panel?.focus &&
            at('problems').panel?.first &&
            at('problems').panel?.text?.includes(v === 'en' ? 'images' : '图片'),
          'panel focus',
        );
      if (s === 'CANCEL') check(at('cancel').check?.focus && same(seed.edges, end.edges), 'cancel');
      const enabled = p.enabled || s === 'FIX';
      check(o.jobs.length === Number(!!enabled), 'jobs');
      if (enabled)
        check(
          o.jobs[0]?.config.model === 'local/' + (p.cli ? v : 'codex') + '/text' &&
            same(
              o.jobs[0].references.map(e => e.sourceNodeId),
              [a],
            ),
          'job inputs',
        );
      if (enabled)
        check(
          o.jobs[0]?.cli === (p.cli ? v : 'codex') &&
            o.jobs[0]?.prompt === '[参考文本 1]\nbody-' + a &&
            o.terminal === 'succeeded' &&
            o.jobs[0].references.every(r => !r.assetId) &&
            o.admission.length === 1,
          'offline text adapter',
        );
      if (s !== 'FIX')
        check(
          same(
            seed.edges,
            end.edges.filter(e => e.target === 'target'),
          ),
          'preserve',
        );
      if (p.cli && !p.media.includes('图片'))
        check(
          end.target.config.model === 'local/' + v + '/text' && seed.target.config.model !== end.target.config.model,
          'model selected',
        );
      if (p.cli && !p.media.includes('图片'))
        check(at('choice').panel?.text && at('choice').writes === 0, 'selection before save');
      if (s === 'STALE')
        check(
          at('preflight').enabled &&
            o.admission.length === 1 &&
            o.admission[0].error === 'TEXT_ADMISSION_offline' &&
            o.status.some(x => !x.ready) &&
            (v === 'en' ? /unavailable|refresh/i : /不可用|刷新/).test(at('result').body) &&
            !/Error invoking|TEXT_ADMISSION_|studio:dispatch/.test(at('result').body),
          'CLI recheck',
        );
    }
  }
  return [...new Set(errors)];
}
export function injectB(item, v, host, frames) {
  const ui = structuredClone(frames),
    o = structuredClone(host);
  const find = tag => ui.find(q => q.tag === tag);
  const reason = {
    'R02-F11': 'image1 pixels',
    'R03-OLDEN': 'implicit write',
    'R08-SAME': 'locate 0',
    'R09-ENTER': 'early send',
    'R11-CHECK': 'panel focus',
  }[item.id];
  if (item.id === 'R02-F11') find('image1').preview = structuredClone(find('image0').preview);
  if (item.id === 'R03-OLDEN')
    o.writes.push({
      at: find('opened').at,
      command: { type: 'patch_node', patch: { config: { model: 'local/codex/text' } } },
    });
  if (item.id === 'R08-SAME') find('locate0').selected = [spec.fixtures.引用.nodeIds[0]];
  if (item.id === 'R09-ENTER') find('repeat').queue.push(find('review').text);
  if (item.id === 'R11-CHECK') find('problems').panel = null;
  return { reason, caught: checkB(item, v, o, ui), ui, o };
}
