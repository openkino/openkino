const leaks = /Restricted live title|restricted-body|private-fixture/;
export function checkAllowed(at, check, id) {
  for (const tag of ['authorizedHover', 'authorizedClick', 'authorizedFocus', 'authorizedKey']) {
    const row = at(tag);
    const ref = row.refs?.find(r => r.id === id);
    check(ref && !ref.disabled && ref.title === 'renamed', tag + ' authorized title');
    const ax = row.agentView?.ax;
    check(
      ax?.role === 'button' && ax.name === ref?.text && (ax.description === 'renamed' || ax.name === 'renamed'),
      tag + ' accessible history',
    );
    if (tag === 'authorizedHover') check(row.hover?.includes('body-' + id), 'authorized preview');
    if (tag === 'authorizedFocus') check(row.agentView?.focus, 'keyboard focus');
    if (['authorizedClick', 'authorizedKey'].includes(tag)) {
      check(
        row.selected?.includes(id) &&
          row.hitEvents.some(e => e.type === 'click' && e.trusted && e.target === 'agent-message-reference'),
        tag + ' trusted activation',
      );
    }
  }
}

export function checkRestricted(at, check, v, o, a, b, init) {
  const tags = [
    'revoked',
    'after',
    'restrictedHover',
    'restrictedClick',
    'restrictedFocus',
    'restrictedKey',
    'repairMenu',
  ];
  if (v === 'nodeImage') check(at('review').agentView?.thumbnail, 'image positive control');
  if (v === 'nodeLate') tags.push('lateResult');
  if (v === 'nodeCancel') tags.push('newDraft', 'newReview', 'kept');
  for (const tag of tags) {
    const row = at(tag),
      view = row.agentView;
    const refs = row.refs?.filter(r => r.id === a);
    check(
      refs?.length && refs.every(r => r.text.includes('示例') && !r.title && r.disabled),
      tag + ' historical label only',
    );
    check(
      view && !leaks.test(JSON.stringify(view.areas)) && !leaks.test(JSON.stringify(view.ax)),
      tag + ' no private metadata',
    );
    check(view && !view.restrictedFrames.length, tag + ' no transient disclosure');
    check(view && !view.thumbnail && !view.draftImages && !view.focus, tag + ' no restricted thumbnail or focus');
    check(view?.ax && view.ax.role !== 'button' && !view.choices.includes(a), tag + ' inactive reference');
    check(!row.hover && !row.selected?.includes(a), tag + ' no hover or locate');
    check(row.wire === init.requests && !row.queue.length, tag + ' no delivery');
  }
  check(at('revoked').review === at('review').review, 'frozen review');
  check(at('after').issues?.some(x => x.includes('无权读取')) && at('after').send?.disabled, 'explicit denial');
  check(
    at('after').agentView?.authored === at('restored').agentView?.authored &&
      at('after').agentView?.authored?.includes('original') &&
      at('after').attachments?.length === 2 &&
      at('after').attachments.every((x, i) => x.id === at('restored').attachments[i].id),
    'retain draft',
  );
  check(at('repairMenu').agentView?.choices.includes(b), 'allowed repair');
  check(
    at('restrictedClick').hitEvents?.some(e => e.type === 'click' && e.trusted) &&
      at('restrictedKey').hitEvents?.some(e => e.key === ' ' && e.trusted),
    'trusted blocked gestures',
  );
  const confirmations = o.ipc.filter(q => q.intent === 'confirm');
  if (v === 'nodeCancel') {
    check(
      !confirmations.length &&
        new Set(o.ipc.filter(q => q.intent === 'review').map(q => q.request)).size === 2 &&
        o.ipc.some(q => q.intent === 'discard' && q.request === o.ipc.find(x => x.intent === 'review')?.request),
      'cancel requires fresh review',
    );
    check(
      at('newReview').review?.includes('示例 · ' + b) && at('newReview').focus === 'agent-back' && !at('kept').review,
      'review replacement then cancel',
    );
  } else
    check(
      confirmations.length === 1 && confirmations[0].error?.includes('Reference access denied'),
      'real host rejection',
    );
  const reads = o.ipc.filter(q => q.intent === 'referenceAccess');
  if (v === 'nodeLate') {
    const delayed = reads.find(q => q.delayed);
    check(
      delayed &&
        !delayed.denied?.includes(a) &&
        reads.some(q => q.denied?.includes(a) && q.completed < delayed.completed),
      'out-of-order approval',
    );
    check(
      at('otherScope').agentView?.session !== init.chatId &&
        at('otherScope').text === '' &&
        !at('otherScope').attachments.length,
      'other chat independent',
    );
    checkAllowed(at, check, a);
  }
}
