/* global q, qa, center */
// Observe Agent surfaces only. The synthetic canvas deliberately retains
// the restricted node, including its current title and media.
const chip = '[data-role=user] [data-testid=agent-message-reference]';

function inspect() {
  const areas = [
    '[data-role=user]',
    '.openkino-agent-composer',
    '[data-testid=agent-review]',
    '.reference-strip-preview',
    '.reference-hover-card',
    '[data-testid=agent-mention-menu]',
  ];
  const inspectRoot = el => ({
    text: el.innerText,
    attributes: [...el.querySelectorAll('[title],[aria-label],[alt]')]
      .flatMap(e => [e.title, e.ariaLabel, e.alt])
      .filter(Boolean),
    sources: [...el.querySelectorAll('img,video,source')].map(e => e.getAttribute('src')?.slice(0, 80)),
  });
  const draft = q('[data-testid=agent-input]')?.cloneNode(true);
  for (const icon of draft?.querySelectorAll('.prompt-reference-icon,[aria-hidden=true]') ?? []) icon.remove();
  const history = q('[data-role=user] [data-testid=agent-message-reference]');
  return {
    authored: draft?.textContent,
    session: q('[data-testid=agent-session]')?.dataset.sessionId,
    areas: areas.map(s => qa(s).map(inspectRoot)),
    thumbnail: !!history?.querySelector('img'),
    focus: history === document.activeElement,
    restrictedFrames: window.referenceFrames ?? [],
    draftImages: qa('.openkino-agent-composer .prompt-reference-chip img').length,
    choices: qa('[data-replacement]').map(e => e.dataset.replacement),
  };
}

exports.observe = async ({ run, c }, tag) => {
  const info = await run(inspect);
  const { root } = await c('DOM.getDocument');
  const { nodeId } = await c('DOM.querySelector', { nodeId: root.nodeId, selector: chip });
  if (nodeId) {
    const { nodes } = await c('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
    const [ax] = nodes;
    info.ax = {
      name: ax?.name?.value,
      description: ax?.description?.value,
      role: ax?.role?.value,
      ignored: ax?.ignored,
    };
  }
  return { ...info, tag };
};
exports.revoke = async ({ bench, test, run, take, wait }) => {
  const id = test.refs.nodeIds[0];
  if (test.variant === 'nodeLate') {
    bench.delayAccess();
    await bench.change({ type: 'patch_node', id, patch: { title: 'Earlier authorized' } });
    await run('mock.refresh()');
    await wait(100);
  }
  await run(() => {
    window.referenceFrames = [];
    window.trackReferences = true;
    const probe = () => {
      if (!window.trackReferences) return;
      const surfaces = qa(
        '[data-role=user],.openkino-agent-composer,[data-testid=agent-review],.reference-strip-preview,.reference-hover-card,[data-testid=agent-mention-menu]',
      );
      if (surfaces.some(el => /Restricted live title|restricted-body|private-fixture/.test(el.outerHTML)))
        window.referenceFrames.push(performance.now());
      requestAnimationFrame(probe);
    };
    probe();
  });
  bench.deny();
  await bench.change({
    type: 'patch_node',
    id,
    patch: { title: 'Restricted live title', ...(test.variant === 'nodeImage' ? {} : { text: 'restricted-body' }) },
  });
  await run('mock.refresh()');
  await take('revoked');
};
exports.interact = async (ctx, allow = false) => {
  const { run, move, click, wait, key, take } = ctx;
  await run(s => q(s)?.scrollIntoView({ block: 'nearest' }), chip);
  await wait(70);
  if (!(await run(s => !!q(s), chip))) return;
  const [x, y] = await run(s => center(q(s)), chip);
  await move(x, y);
  await wait(325);
  await take(allow ? 'authorizedHover' : 'restrictedHover');
  await click(x, y);
  await wait(260);
  await take(allow ? 'authorizedClick' : 'restrictedClick');
  await run(s => {
    document.activeElement?.blur();
    q(s)?.focus();
  }, chip);
  await take(allow ? 'authorizedFocus' : 'restrictedFocus', false);
  await key(' ', 32);
  await wait(260);
  await take(allow ? 'authorizedKey' : 'restrictedKey');
  await move(2, 2);
};
exports.after = async ctx => {
  const { test, bench, run, take, press, wait, key } = ctx;
  if (test.variant === 'nodeLate') {
    await wait(1700);
    await take('lateResult');
  }
  await exports.interact(ctx);
  await press('[data-testid=repair-reference]');
  await take('repairMenu');
  if (test.variant === 'nodeCancel') {
    await press('[data-replacement="' + test.refs.nodeIds[1] + '"]');
    await take('newDraft');
    await press('[data-testid=agent-input]');
    await key('Enter', 13);
    await wait(270);
    await take('newReview');
    await press('[data-testid=agent-back]');
    await take('kept');
  }
  await run(() => {
    window.trackReferences = false;
  });
  if (test.variant === 'nodeLate') {
    bench.allow();
    await bench.change({ type: 'patch_node', id: test.refs.nodeIds[0], patch: { title: 'renamed', text: 'body-A' } });
    await run('mock.refresh()');
    await press('[data-testid=agent-chat-switcher]');
    await wait(150);
    await press('[data-chat-id="' + bench.other + '"]');
    await wait(325);
    await take('otherScope');
    await exports.interact(ctx, true);
  }
};
