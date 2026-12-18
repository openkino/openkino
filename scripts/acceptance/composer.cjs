/* global mock, q, qa */
module.exports = async ({ test, run, png, click, wait, dump }) => {
  const records = [];
  const save = async tag => {
    const state = await run(() => ({
      t: performance.now(),
      text: q('[data-testid=agent-input]').innerText,
      refs: qa('.prompt-reference-chip').map(e => e.dataset.promptReference),
      images: qa('[data-testid=agent-attachment] img').length,
      queue: qa('[data-testid=agent-queued-message]').map(e => e.innerText),
      paused: q('[data-testid=agent-queue-strip]')?.dataset.paused,
      error: q('.openkino-agent-error-card')?.innerText,
      calls: mock.calls,
    }));
    records.push({ tag, ...state });
    dump('composer.json', records);
  };
  const running = test.id !== 'R10-DRAFTDEL';
  await run(
    ({ running, params, files }) => {
      mock.setRun(running);
      if (!running) mock.dropFirst();
      if (['PLAIN', 'STEER'].includes(params.scenario)) return;
      const dt = new DataTransfer(),
        canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = files.sizePx;
      for (const [i, color] of files.colors.entries()) {
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        dt.items.add(
          new File(
            [Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), ch => ch.charCodeAt(0))],
            files.sameNames[i],
            { type: 'image/png' },
          ),
        );
      }
      q('.openkino-agent-chat').dispatchEvent(
        new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }),
      );
    },
    { ...test, running },
  );
  await wait(260);
  await save('draft');
  await click('[data-testid=agent-send]');
  await wait(130);
  await save('submitted');
  if (running) {
    if (test.id === 'R10-QUEUEDEL') await run('mock.dropFirst()');
    if (['MEDIA', 'PLAIN', 'STEER'].includes(test.params.scenario)) await click('[data-testid=agent-queue-steer]');
    await save('during');
    await run('mock.setRun(false)');
    await wait(280);
    await save('after');
    if (await run('!!q("[data-testid=agent-queue-edit]")')) await click('[data-testid=agent-queue-edit]');
  }
  await save('final');
  await png('composer');
};
