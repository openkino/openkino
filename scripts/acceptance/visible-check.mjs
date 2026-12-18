const reasons = {
  删除: ['找不到文件', 'File missing'],
  截坏: ['图片损坏', 'Damaged image'],
  同路径替换: ['内容已变化', 'Contents changed'],
  撤权: ['无权读取', 'No access'],
  old: ['旧附件，请核对内容', 'Check this older attachment'],
};
export function checkVisible({ item: { id, params: p }, v, at, check, init, refs, colors }) {
  const en = v === 'en' || (id === 'R09-RACE' && v === 'deny') || p.lang === 'en';
  const visible = (row, key) => {
    check(row?.ink.count && !row.ink.missed.length, key + ' glyph visibility');
    check(
      row?.actions.every(b => b.hit),
      key + ' hit targets',
    );
  };
  const color = (row, expected, key) =>
    check(
      expected.every((n, i) => Math.abs(n - row?.thumbnail?.rgb?.[i]) <= 2),
      key + ' composite thumbnail',
    );
  const compliant = (row, key, pattern) => {
    visible(row, key);
    check(pattern.test(row?.text ?? ''), key + ' label');
  };
  if (p.method) {
    const m = at('history').detail;
    check(m?.time.length === 1 && m.time[0].text && m.files.length === 2, 'message identity and time');
    visible(m?.time[0], 'message time');
    m?.files.forEach((row, i) => {
      visible(row, 'history ' + i);
      color(row, colors[i], 'history ' + i);
    });
    if (v === 'caption')
      check(m?.bubble[0]?.text === 'Picture caption' && m.controls[0]?.actions.length, 'caption controls');
    else check(m?.bubble.length === 0 && !m.controls.some(x => x.actions.length), 'no empty body or copy');
    return;
  }
  if (id.startsWith('R03-') && !id.includes('DEV')) {
    for (const tag of ['opened', 'return', 'undo', 'decided', 'choice', 'menu']) {
      const r = at(tag);
      if (!r.tag) continue;
      check(
        !/开发|模拟|调试|debug|simulation|mock|development/i.test(
          [r.config, r.reason, r.alert, r.model?.title, r.dialog, ...r.menu.map(x => x.name)].join(' '),
        ),
        tag + ' exposes internal model',
      );
      if ((/OLD|UNK/.test(id) && ['opened', 'return'].includes(tag)) || tag === 'undo') {
        const line = r.detail?.lines[0];
        compliant(line, tag, en ? /unavailable/i : /不可用/);
        check(
          r.detail?.lines.length === 1 &&
            line?.actions.length === 1 &&
            r.check?.hit &&
            r.check.text === (en ? 'Choose model' : '选择模型'),
          tag + ' migration action',
        );
      }
    }
    if (/OLD|UNK/.test(id))
      check(
        at('menu').hitEvents.some(e => e.trusted && e.target === 'text-check'),
        'choose from guidance',
      );
    return;
  }
  if (id === 'R11-CHECK') {
    visible(at('problems').detail?.lines[0], 'localized settings');
    if (v === 'en')
      check(
        /\bImage 1\b/.test(at('problems').panel?.text) && !at('problems').panel?.text.includes('图片'),
        'localized generated media label',
      );
    if (v === 'custom') check(at('problems').panel?.text.includes('图片 1 · 我的标题'), 'preserve user title');
    return;
  }
  const s = p.scenario;
  if (!(p.status || /^R09-(MISS|REF|REPAIR|REPLACE|OLD|RACE)$/.test(id))) return;
  if (v === 'denied') {
    const ref = at('restored').refs[0];
    check(
      ref?.disabled && ref.text.includes(refs.sameLabel) && !ref.title?.includes('Restricted live title'),
      'restricted transcript',
    );
  }
  const old = s === 'OLD';
  const reason = p.status || (old ? 'old' : ['MISS', 'REPAIR', 'REPLACE'].includes(s) ? '删除' : null);
  const invalidRef = ['REF', 'REPAIR'].includes(s);
  const source = at('restored').history;
  const originalIDs = init.messages.at(-1).attachments.map(q => q.attachmentId);
  if (!old)
    check(
      originalIDs.every((key, i) => key && key === source[i]?.id),
      'persisted identities',
    );
  const original = init.messages.at(-1).attachments;
  const ordinal = i => (en ? 'File ' + (i + 1) : '附件 ' + (i + 1));
  const files = (tag, expected, problem, editor) => {
    const detail = at(tag).detail;
    check(detail?.files.length === expected.length, tag + ' file count');
    expected.forEach((i, index) => {
      const row = detail?.files[index],
        key = tag + ' file ' + (i + 1);
      visible(row, key);
      check(row?.text.includes(ordinal(i)) && row.text.includes(original[i].name), key + ' ordinal and name');
      check(row?.source === source[i]?.id && !!row?.source, key + ' stable identity');
      if (problem && (!i || old)) {
        check(row?.text.includes(reasons[problem][Number(en)]), key + ' reason');
        if (!old && editor) check(!row?.text.includes(en ? 'Kept' : '保留'), key + ' marked pending');
      }
      if (!problem || old || i) color(row, s === 'REPLACE' && !i ? [153, 17, 186] : colors[i], key);
      if (editor)
        check(
          row?.actions.some(x => x.name === 'attachment-remove') &&
            row.actions.some(x => x.name === (en ? 'Replace' : '补选')),
          key + ' options',
        );
    });
  };
  if (p.status) files('broken', [0, 1], reason, false);
  if (s === 'RACE') {
    if (v === 'node') {
      const changed = at('revoked').detail,
        panel = at('after').detail;
      check(changed && !changed.secret && at('revoked').review === at('review').review, 'immutable confirmation');
      const ref = panel?.lines[1];
      visible(ref, 'denied after review');
      check(
        ref?.text.includes(refs.sameLabel) && ref.text.includes('无权读取') && !panel.secret,
        'private label after review',
      );
    }
    if (v === 'delete' || v === 'deny') files('after', [0, 1], v === 'delete' ? '删除' : '撤权', true);
    return;
  }
  const summary = (tag, available, pending) => {
    const panel = at(tag).detail;
    check(Math.round(panel?.width) === 381, tag + ' native sidebar');
    const line = panel?.lines[0];
    visible(line, tag + ' summary');
    check(
      line?.text.includes(en ? available + ' available' : available + ' 个可用附件') &&
        line?.text.includes(en ? pending + ' to resolve' : pending + ' 项待处理'),
      tag + ' counts',
    );
    if (old) check(line?.text.includes(en ? '2 to verify' : '2 项待核对'), tag + ' unverified count');
    check(!panel?.secret, tag + ' private title');
  };
  const invalidFile = reason && !old ? 1 : 0;
  summary('restored', 2 - invalidFile, invalidFile + Number(invalidRef));
  files('restored', [0, 1], reason, true);
  if (invalidRef) {
    const ref = at('restored').detail?.lines[1];
    visible(ref, 'historical reference');
    check(
      ref?.text.includes(refs.sameLabel) &&
        ref.text.includes(v === 'denied' ? '无权读取' : en ? 'Deleted' : '已删除') &&
        ref.actions.length === 2,
      'named unavailable reference',
    );
    if (v === 'denied') check(at('choices').detail && !at('choices').detail.secret, 'private choices');
  }
  if (!['REPAIR', 'REPLACE', 'OLD'].includes(s)) return;
  const expected = s === 'REPAIR' ? [1] : [0, 1];
  const kept = en ? 'Kept' : '保留',
    replaced = en ? 'Replaced' : '已替换';
  const membership = (tag, editor) => {
    const panel = at(tag).detail;
    files(tag, expected, old ? 'old' : null, editor);
    expected.forEach((i, index) => {
      const row = panel?.files[index];
      check(row?.text.includes(!i && s === 'REPLACE' ? replaced : kept), tag + ' disposition ' + i);
    });
    if (editor) summary(tag, expected.length, 0);
    else {
      const text = at(tag).review;
      const changes = panel?.lines.map(x => x.text).join(' ');
      check(changes?.includes(refs.sameLabel), tag + ' standalone node name');
      if (s === 'REPAIR')
        check(
          changes?.includes(refs.nodeIds[0].slice(-6)) && changes.includes(refs.nodeIds[1].slice(-6)),
          tag + ' distinguish same name nodes',
        );
      check(
        text?.includes(refs.sameLabel) && !refs.nodeIds.some(k => k.length > 10 && text.includes(k)),
        tag + ' reference label',
      );
      if (s === 'REPAIR') {
        const line = panel?.lines.find(x => x.text.includes(ordinal(0)) && x.text.includes(en ? 'Removed' : '已移除'));
        visible(line, tag + ' removed file');
        check(line?.source === source[0]?.id && line?.text.includes(original[0].name), tag + ' removed identity');
      }
      for (const line of panel?.lines ?? []) visible(line, tag + ' reference/change');
      visible(panel?.controls[0], tag + ' confirmation');
    }
  };
  if (!old) membership('repaired', true);
  if (en) {
    membership('firstReview', false);
    check(!at('resume').review && at('resume').wire === init.requests, 'cancel without delivery');
    membership('resume', true);
  }
  membership('review', false);
}
