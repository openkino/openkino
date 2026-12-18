module.exports = async ({ test, bench, press, keyboard, run, wait, key, take, reopen, exists }) => {
  const { id, variant: v, params: p } = test;
  const pick = '[data-node-id=target] .node-name';
  const opt = '[data-model-id="local/' + (p.cli ? v : 'codex') + '/text"]';
  const show = async () => {
    await press(pick);
    await wait(200);
    await take('opened');
  };
  await show();
  if (id === 'R03-GUARD') {
    await bench.guards();
    return;
  }
  if (p.provider || p.decision || p.cli || p.scenario === 'STALE') {
    await press(/OLD|UNK/.test(id) ? '[data-testid=text-check]' : '.model-trigger');
    await wait(180);
    await take('menu');
    if (p.provider) {
      if (p.provider === '旧模拟') await bench.guards();
      await key('Escape', 27);
      await bench.switchProject(true);
      await reopen(false);
      await take('otherProject');
      await bench.switchProject(false);
      await reopen();
      await press(pick);
      await take('return');
      return;
    }
    if (p.scenario === 'STALE') {
      await key('Escape', 27);
      await wait(100);
    } else {
      await press(opt);
      await take('choice');
      if (id === 'R03-CON') await bench.change({ type: 'patch_node', id: 'target', patch: { title: 'concurrent' } });
      await press(id === 'R03-NO' ? '[data-testid=text-cancel]' : '[data-testid=text-save]');
      await wait(220);
      await take('decided');
    }
    if (p.decision) {
      if (id === 'R03-OK') {
        await bench.change({ type: 'undo' });
        await run('mock.refresh()');
        await bench.snap('undo');
        await take('undo');
        await bench.change({ type: 'redo' });
        await run('mock.refresh()');
        await take('redo');
      }
      await reopen();
      await press(pick);
      await take('return');
      return;
    }
  } else {
    await press((await exists('[data-testid=text-check]')) ? '[data-testid=text-check]' : '.composer-blocker button');
    await take('problems');
    if (p.scenario === 'CHECK') return;
    await press('[data-testid=text-manage]');
    await take('manage');
    if (p.scenario === 'CANCEL') {
      await press('[data-testid=text-cancel]');
      await take('cancel');
      return;
    }
    await press('[data-testid=remove-media]');
    await press('[data-testid=text-save]');
    await wait(220);
  }
  await take('preflight');
  if (p.scenario === 'STALE') bench.setReady(false);
  await keyboard('.generate-button');
  await wait(360);
  await take('activate');
  if (await exists('[role=dialog] .primary')) await press('[role=dialog] .primary');
  await wait(250);
  await take('result');
};
