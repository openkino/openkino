import assert from 'node:assert/strict';

export async function checkBlockedCorners({ page, canvas, add, view, waitForCount, mainErrors, emptyPrompt }) {
  await add('Offscreen', { x: 970, y: -650 });
  await waitForCount(1);
  const map = canvas.locator('svg.minimap');
  await map.waitFor();
  const before = (await view()).viewport;
  // Place opaque panels on all the real CSS anchors, independently of
  // the placement algorithm. Keep a record of transient moves as well.
  const changes = await map.evaluateHandle(el => {
    const host = el.closest('[data-testid=canvas]');
    const frame = host.getBoundingClientRect();
    for (const modifier of ['', 'minimap-right', 'minimap-top-right']) {
      const clone = el.cloneNode(false);
      clone.setAttribute('class', 'minimap ' + modifier);
      clone.style.visibility = 'hidden';
      el.parentElement.append(clone);
      const box = clone.getBoundingClientRect();
      clone.remove();
      const panel = document.createElement('div');
      panel.dataset.canvasOverlay = 'block';
      panel.dataset.testid = 'covered-corner';
      Object.assign(panel.style, {
        position: 'absolute',
        zIndex: '36',
        background: '#283c48',
        left: box.left - frame.left + 'px',
        top: box.top - frame.top + 'px',
        width: box.width + 'px',
        height: box.height + 'px',
      });
      host.append(panel);
    }
    const sides = [el.getAttribute('class')];
    const observer = new MutationObserver(() => {
      const next = el.getAttribute('class');
      if (sides.at(-1) !== next) sides.push(next);
    });
    observer.observe(el, { attributeFilter: ['class'] });
    return { sides, observer, el };
  });
  const box = await canvas.boundingBox();
  await page.mouse.dblclick(box.x + 145, box.y + 340);
  await page
    .locator('.create-menu button')
    .filter({ hasText: /^Image/ })
    .first()
    .click();
  await waitForCount(2);
  const editor = canvas.locator('.node-composer');
  const prompt = editor.locator('.prompt-editor');
  const deadline = Date.now() + 5000;
  while (!mainErrors.length && Date.now() < deadline) await page.waitForTimeout(25);
  assert.deepEqual(mainErrors, [emptyPrompt]);
  await prompt.click();
  assert(await prompt.evaluate(el => el.contains(document.activeElement)));
  const title = await canvas.locator('.node.selected > .node-title').boundingBox();
  for (const selector of ['.empty-node-upload', '.node-pin-only']) {
    const control = await canvas.locator(selector).boundingBox();
    assert(control.y + control.height <= title.y, selector + ' covers the title');
  }
  const submit = editor.locator('.generate-button');
  await submit.scrollIntoViewIfNeeded();
  assert(
    await submit.evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    }),
  );
  const panels = await page.getByTestId('covered-corner').all();
  assert.equal(panels.length, 3);
  const b = await editor.boundingBox();
  for (const panel of panels) {
    const r = await panel.boundingBox();
    assert(b.x + b.width <= r.x || r.x + r.width <= b.x || b.y + b.height <= r.y || r.y + r.height <= b.y);
  }
  const sides = await changes.evaluate(({ sides, observer, el }) => {
    observer.disconnect();
    return el.isConnected ? sides : [];
  });
  assert(sides.length > 0 && sides.length <= 2, JSON.stringify(sides));
  assert.deepEqual((await view()).viewport, before);
}

export async function checkTallSelection({ page, canvas, read, view, waitForCount }) {
  // The second card is below the fold. Off-screen neighbors constrain the
  // duplicate without requiring any changes to the original selection.
  const positions = [
    [126, 160],
    [126, 1360],
    [-330, 197],
    [2080, 194],
    [110, -240],
    [110, 1816],
  ];
  await page.evaluate(
    points =>
      window.studio.dispatch({
        type: 'batch',
        commands: points.map(([x, y], i) => ({
          type: 'create_node',
          node: {
            id: 'seed' + i,
            kind: 'image',
            title: 'fixture ' + i,
            x,
            y,
            width: i < 2 ? 240 : 160,
            height: i < 2 ? 176 : 160,
            createdAt: new Date().toISOString(),
          },
        })),
      }),
    positions,
  );
  await waitForCount(positions.length);
  const original = await read();
  await canvas.focus();
  await view('select', { nodeIds: ['seed0', 'seed1'] });
  const toolbar = canvas.locator('.multi-actions');
  await toolbar.waitFor();
  const before = (await view()).viewport;
  await page.keyboard.press('ControlOrMeta+d');
  await waitForCount(original.length + 2);
  const fit = page.getByRole('button', { name: 'Show entire group', exact: true });
  await fit.waitFor();
  const after = await read();
  assert.deepEqual(after.slice(0, original.length), original);
  const copies = after.slice(original.length);
  const selected = await view();
  assert.deepEqual(
    selected.selectedNodeIds,
    copies.map(n => n.id),
  );
  assert.equal(selected.viewport.zoom, before.zoom);
  assert.equal(copies[0].x, copies[1].x);
  assert.equal(copies[1].y - copies[0].y, 1200);
  const cards = copies.map(n => canvas.locator('.node[data-node-id="' + n.id + '"]'));
  const title = cards[0].locator('.node-title');
  const label = await title.boundingBox();
  const bar = await toolbar.boundingBox();
  assert(bar.y + bar.height <= label.y || bar.y >= label.y + label.height);
  assert(
    await cards[0].evaluate(el => {
      const r = el.querySelector('.node-title').getBoundingClientRect();
      const body = el.getBoundingClientRect();
      return (
        el.contains(document.elementFromPoint(r.x + 32, r.y + r.height / 2)) &&
        el.contains(document.elementFromPoint(body.x + body.width / 2, body.y + body.height / 2))
      );
    }),
  );
  await fit.click();
  await page.waitForFunction(ids => {
    const box = document.querySelector('[data-testid=canvas]').getBoundingClientRect();
    return ids.every(id => {
      const r = document.querySelector('.node[data-node-id="' + id + '"]')?.getBoundingClientRect();
      return r && r.x >= box.x && r.y >= box.y && r.right <= box.right && r.bottom <= box.bottom;
    });
  }, selected.selectedNodeIds);
  const fitted = (await view()).viewport;
  assert(fitted.zoom < before.zoom);
  // Keep the frame alive until the debounced viewport write has finished.
  const deadline = Date.now() + 5000;
  let saved;
  do {
    saved = await page.evaluate(async () => (await window.studio.loadProject()).viewport);
    if (saved.zoom === fitted.zoom) break;
    await page.waitForTimeout(25);
  } while (Date.now() < deadline);
  assert.deepEqual(saved, fitted);
  assert.deepEqual(await read(), after);
}
