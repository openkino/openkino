/* global q,center */
module.exports = async ({ test, bench, c, press, keyboard, run, wait, key, take, file, open, reopen, exists }) => {
  const {
    params: { scenario: s },
    variant: v,
  } = test;
  const input = '[data-testid=agent-input]',
    ok = '[data-testid=agent-confirm]',
    cancel = '[data-testid=agent-back]';
  if (s === 'REOPEN') await reopen();
  if (s === 'IME') {
    if (v === 'file') await file(0);
    await press(input);
    if (v === 'ime') await c('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 });
    if (v === 'text') await c('Input.insertText', { text: 'existing' });
    if (v === 'menu') await press('[data-testid=agent-mention]');
  } else await press(input);
  await take('empty', false);
  await key('ArrowUp', 38);
  if (v === 'late') await c('Input.insertText', { text: 'new draft' });
  await wait(330);
  await take('restored');
  if (['IME', 'SCOPE'].includes(s)) return;
  if (s === 'MISS') await open('agent-attachment', 1, 'remaining');
  if (s === 'REF') await press('[data-testid=agent-send]');
  if (v === 'denied') {
    await press('[data-testid=repair-reference]');
    await take('choices');
  }
  if (s === 'REPAIR') {
    await press('[data-testid=agent-attachment] [data-testid=attachment-remove]');
    await press('[data-testid=repair-reference]');
    await press('[data-replacement="' + test.refs.nodeIds[1] + '"]');
    await take('repaired');
  }
  if (s === 'REPLACE') {
    await file(5, '文件选择', '[data-testid=attachment-replace]');
    await take('repaired');
  }
  if (v === 'edited') await c('Input.insertText', { text: ' revision' });
  if (v === 'approvedSteer' || v === 'steer') await press('[data-testid=agent-route-steer]');
  await run(s => q(s).focus(), input);
  await key('Enter', 13);
  await wait(300);
  if (v === 'en' && ['REPAIR', 'REPLACE', 'OLD'].includes(s)) {
    await take('firstReview');
    await press(cancel);
    await take('resume');
    await press(input);
    await key('Enter', 13);
    await wait(300);
  }
  await take('review');
  await bench.snap('review');
  if (s === 'ENTER') {
    for (let i = 0; i < 5; i++)
      await c('Input.dispatchKeyEvent', {
        type: 'rawKeyDown',
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        autoRepeat: true,
      });
    await key('Enter', 13);
    await take('repeat');
  } else if (s === 'BACK' || s === 'EDIT') {
    if (['scope', 'revision', 'intent', 'request', 'token', 'digest', 'send'].includes(v)) {
      await bench.stale(v, payload => run(async p => window.bench.agent(p), payload));
      await press(cancel);
      await take('edited');
      return;
    }
    if (v === 'chat') {
      bench.setChat(bench.other);
      await reopen(false);
    } else {
      await press(cancel);
      await press(input);
      if (v === 'reference') {
        await press('[data-testid=repair-reference]');
        await press('[data-replacement="' + test.refs.nodeIds[1] + '"]');
      } else if (v !== 'cancel') await c('Input.insertText', { text: 'changed' });
    }
    await take('edited');
    if (s === 'EDIT') await bench.stale(v);
  } else if (s === 'QUEUE' && ['queue', 'steer'].includes(v)) {
    await press(cancel);
    await take('unconfirmed');
  } else {
    if (v === 'deny' || v === 'delete') await bench.corrupt(v);
    if (v === 'node') {
      bench.deny();
      await bench.change({ type: 'patch_node', id: test.refs.nodeIds[0], patch: { title: 'Restricted live title' } });
      await run('mock.refresh()');
      await take('revoked');
    }
    if (s === 'DOUBLE') {
      if (await exists(ok)) {
        const [x, y] = await run(s => center(q(s)), ok);
        for (const clickCount of [1, 2])
          for (const type of ['mousePressed', 'mouseReleased'])
            await c('Input.dispatchMouseEvent', {
              x,
              y,
              type,
              clickCount,
              button: 'left',
              buttons: type === 'mousePressed' ? 1 : 0,
            });
      }
      await wait(400);
      bench.o.replayed = await bench.attempt(() => bench.replay());
    } else if (s === 'REOPEN') await keyboard(ok);
    else await press(ok);
    if (s === 'QUEUE') {
      await take('during');
      if (v === 'changedQueue') bench.deny();
      bench.release();
      await wait(500);
    }
  }
  await wait(340);
  await take('after');
};
