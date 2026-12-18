import { checkBlockedCorners, checkTallSelection } from './canvas-overlays.mjs';
import { model, ok, profile, run } from './offline-desktop.mjs';
import { disposeProfile } from './fixture-process.js';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
const cases = [
  'double',
  'right',
  'sticky',
  'reduced',
  'keyboard',
  'toolbar',
  'upperFirst',
  'lowerFirst',
  'overlay',
  'agent',
  'explicit',
  'late',
  'bottom',
  'narrow',
  'narrowShort',
  'interrupted',
  'modal',
  'duplicate',
  'blockedCorners',
  'tallSelection',
];
for (const mode of process.argv.length > 2 ? process.argv.slice(2) : cases) {
  assert(cases.includes(mode));
  const root = await profile();
  try {
    await run(root, false, async ({ app, page, call, mainErrors, until }) => {
      page.setDefaultTimeout(6000);
      const sticky = mode === 'sticky' || mode === 'reduced' || mode === 'keyboard';
      if (mode === 'reduced') {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        assert(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
      }
      const projectId = await page.evaluate(async () => {
        const p = await window.studio.loadProject();
        await window.studio.setRemoteEditAllowed(p.id, true);
        return p.id;
      });
      const { bindingId } = await call('target_project', { projectId, clientId: randomUUID(), access: 'edit' });
      const view = (action = 'get_state', args = {}) => call('canvas_view', { bindingId, action, ...args });
      const add = (title, extra = {}) =>
        call('canvas_create_node', { bindingId, operationId: randomUUID(), kind: 'image', title, ...extra });
      const read = () =>
        page.evaluate(async () =>
          (await window.studio.loadProject()).nodes.map(({ id, x, y, width, height, kind, title }) => ({
            id,
            x,
            y,
            width,
            height,
            kind,
            title,
          })),
        );
      const waitForCount = async count => {
        const deadline = Date.now() + 6000;
        while ((await read()).length !== count) {
          assert(Date.now() < deadline, 'Expected ' + count + ' persisted nodes in ' + mode);
          await page.waitForTimeout(25);
        }
      };
      const canvas = page.getByTestId('canvas');
      const get = async () => {
        const { viewport: v, selectedNodeIds } = await view();
        const b = await canvas.boundingBox();
        const nodes = await read();
        const dom = await page.evaluate(() =>
          Object.fromEntries(
            [...document.querySelectorAll('.node[data-node-id]')].map(e => {
              const a = e.getBoundingClientRect(),
                r = document.querySelector('[data-testid=canvas]').getBoundingClientRect();
              return [e.dataset.nodeId, [a.left - r.left, a.top - r.top, a.width, a.height]];
            }),
          ),
        );
        return {
          v,
          b,
          nodes: nodes.map(({ id, ...n }) => {
            const x = n.x * v.zoom + v.x,
              y = n.y * v.zoom + v.y,
              right = x + n.width * v.zoom,
              bottom = y + n.height * v.zoom;
            return {
              ...n,
              rect: [x, y, right, bottom],
              selected: selectedNodeIds.includes(id),
              dom: dom[id] ?? null,
              visible: x < b.width && y < b.height && right > 0 && bottom > 0,
            };
          }),
        };
      };
      await view('set_options', { agentOpen: false });
      assert.equal((await read()).length, 0);
      const narrow = mode === 'narrow' || mode === 'narrowShort';
      const emptyPrompt =
        "Error occurred in handler for 'studio:quoteGeneration': GenerationNotSubmittedError: 请填写提示词";
      const overlayCase = mode === 'blockedCorners' || mode === 'tallSelection';
      if (narrow || overlayCase) {
        // Hosted desktops have different work areas and native window chrome.
        // Force both the no-pan and minimum-pan geometry on every host.
        const chrome = await canvas.evaluate(el => innerHeight - el.clientHeight);
        const height = mode === 'narrowShort' ? 629 : 722;
        await page.setViewportSize({ width: 1152, height: height + chrome });
        await page.waitForFunction(h => document.querySelector('[data-testid=canvas]').clientHeight === h, height);
      }
      if (overlayCase) {
        if (mode === 'blockedCorners') {
          await checkBlockedCorners({ page, canvas, add, view, waitForCount, mainErrors, emptyPrompt });
        } else {
          await checkTallSelection({ page, canvas, read, view, waitForCount });
        }
        if (process.env.OPENKINO_CANVAS_SCREENSHOTS === '1') {
          await canvas.screenshot({ path: 'tmp/canvas-screens/' + mode + '.png' });
        }
        return { id: mode, dispatchConflicts: mode === 'blockedCorners' ? [emptyPrompt] : [] };
      }
      const order = mode === 'upperFirst' || mode === 'lowerFirst';
      if (order) {
        const p = [
          { x: 120, y: 150 },
          { x: 120, y: 1630 },
        ];
        if (mode === 'lowerFirst') p.reverse();
        await add('First', p[0]);
        await add('Other', p[1]);
      } else await add('First', { x: 120, y: 150 });
      await page.waitForTimeout(310);
      const original = await get();
      const b = original.b;
      const cx = narrow ? 140 : Math.round(b.width * 0.46),
        cy = mode === 'bottom' ? b.height - 150 : Math.round(b.height * 0.48);
      const x = cx + b.x,
        y = cy + b.y;
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, 1450);
      await page.waitForTimeout(350);
      const before = await get();
      assert.equal(before.nodes.filter(n => n.visible).length, order ? 1 : 0);
      const requested = {
        x: Math.round((cx - before.v.x) / before.v.zoom),
        y: Math.round((cy - before.v.y) / before.v.zoom - 100),
      };
      if (mode === 'agent') await add('Second');
      else if (mode === 'late') {
        await page.waitForTimeout(3250);
        await add('Second', { x: 100, y: 3800 });
      } else if (mode === 'explicit') await add('Second', requested);
      else {
        if (['double', 'overlay', 'bottom', 'narrow', 'narrowShort', 'interrupted', 'modal'].includes(mode) || order)
          await page.mouse.dblclick(x, y);
        if (mode === 'right') await page.mouse.click(x, y, { button: 'right' });
        const toolbar = sticky || ['toolbar', 'duplicate'].includes(mode);
        if (mode === 'keyboard') {
          await page.locator('.create-button').first().focus();
          await page.keyboard.press('Enter');
        } else if (toolbar) await page.locator('.create-button').first().click();
        const choices = page.locator(toolbar ? '.add-node-item' : '.create-menu button:has(strong)');
        await choices.first().waitFor();
        const labels = await choices.locator('strong').allTextContents();
        const choice = sticky || mode === 'duplicate' ? 0 : labels.findIndex(s => /^(Image|图片|图像)$/i.test(s));
        assert.ok(choice >= 0);
        if (mode === 'overlay')
          await canvas.evaluate(
            (el, { cx, cy }) => {
              const panel = document.createElement('div');
              panel.dataset.canvasOverlay = 'block';
              panel.style.cssText =
                'position:absolute;inset:0 auto auto 0;width:230px;height:270px;pointer-events:none';
              el.appendChild(panel);
              panel.style.transform = 'translate(' + cx + 'px,' + (cy - 150) + 'px)';
            },
            { cx, cy },
          );
        if (narrow || mode === 'modal')
          await canvas.evaluate((el, modal) => {
            const panel = document.createElement('div');
            panel.dataset.canvasOverlay = modal ? 'modal' : 'block';
            panel.style.cssText = 'position:absolute;inset:0 0 0 440px;pointer-events:none';
            el.appendChild(panel);
          }, mode === 'modal');
        if (mode === 'interrupted') {
          await choices.nth(choice).evaluate(button => {
            button.click();
            // User input arrives before native dispatch can answer.
            window.dispatchEvent(new PointerEvent('pointerdown'));
          });
        } else if (mode === 'keyboard') {
          await choices.nth(choice).focus();
          await page.keyboard.press('Enter');
        } else await choices.nth(choice).click();
        if (mode === 'modal') {
          await page.getByText('Collapse a panel to make room for editing.').waitFor();
          assert.deepEqual(await get(), before);
          return { id: mode };
        }
      }
      await waitForCount(order ? 3 : 2);
      // Persistence precedes the animation frame that fits the composer.
      // A hidden desktop may still be showing its initial full-width editor.
      if (narrow) {
        await page
          .waitForFunction(() => {
            const editor = document.querySelector('.node-composer');
            return editor?.checkVisibility() && editor.style.maxHeight === '160px';
          })
          .catch(async error => {
            const editor = await page
              .locator('.node-composer')
              .first()
              .evaluateAll(items =>
                items.map(item => ({ rect: item.getBoundingClientRect().toJSON(), style: item.getAttribute('style') })),
              );
            console.error({ mode, canvas: await canvas.boundingBox(), editor });
            throw error;
          });
      } else await page.waitForTimeout(560);
      const after = await get();
      const added = after.nodes.at(-1);
      const dy = mode === 'narrowShort' ? -13 : 0;
      assert.deepEqual(after.v, { ...before.v, y: before.v.y + dy }, mode);
      if (narrow) {
        assert.equal(b.height, dy ? 629 : 722);
        assert(Math.abs(added.y * before.v.zoom + before.v.y - (cy - 100)) <= 1);
      }
      assert.deepEqual(
        after.nodes.slice(0, -1).map(({ x, y, width, height }) => [x, y, width, height]),
        before.nodes.map(({ x, y, width, height }) => [x, y, width, height]),
      );
      assert.equal(added.selected, !['agent', 'explicit', 'late', 'interrupted'].includes(mode));
      if (mode !== 'late') {
        assert(added.visible && added.dom);
        const [left, top, w, h] = added.dom;
        assert(left >= 0 && top >= 0 && left + w <= b.width && top + h <= b.height);
        if (sticky || ['duplicate', 'toolbar', 'agent'].includes(mode)) {
          assert(Math.abs(left + w / 2 - b.width / 2) <= 1);
          assert(Math.abs(top + h / 2 - b.height / 2) <= 1);
        } else if (mode === 'overlay') {
          assert(left + w <= cx || left >= cx + 230 || top + h <= cy - 150 || top >= cy + 120);
        } else {
          assert(Math.abs(left - cx) <= 1);
          if (mode === 'bottom') {
            // This point is 18px inside the toolbar clearance on the reference
            // desktop. Derive the nearest legal y from the live toolbar.
            const bar = await page.locator('.viewport-tools').boundingBox();
            assert(bar && left + b.x < bar.x + bar.width && left + w + b.x > bar.x);
            assert(Math.abs(top - Math.min(cy - h / 2, bar.y - b.y - h - 12)) <= 1);
          } else assert(Math.abs(top - dy - cy + 100) <= 1);
        }
      }
      if (mode === 'bottom' || narrow) {
        const editor = await page.locator('.node-composer').boundingBox();
        assert(editor);
        const [left, top, w, h] = added.dom;
        if (mode === 'narrowShort') {
          const bar = await page.locator('.viewport-tools').boundingBox();
          assert(bar);
          // Neither side can fit. Below needs 13px of pan, above needs more.
          assert.equal(editor.height, 160);
          assert.equal(editor.y - (b.y + top + h), 12);
          assert.equal(bar.y - (editor.y + editor.height), 12);
        }
        assert(editor.x >= b.x && editor.y >= b.y && editor.y + editor.height <= b.y + b.height);
        assert(editor.x + editor.width <= b.x + (narrow ? 440 : b.width));
        assert(
          editor.x + editor.width <= left + b.x ||
            editor.x >= left + w + b.x ||
            editor.y + editor.height <= top + b.y ||
            editor.y >= top + h + b.y,
        );
      }
      if (process.env.OPENKINO_CANVAS_SCREENSHOTS === '1') {
        await page.getByTestId('canvas').screenshot({ path: 'tmp/canvas-screens/' + mode + '.png' });
      }
      if (narrow) {
        // A visible composer can still have a zero-height textbox when controls wrap.
        // Let the initial empty quote finish so the test also covers its feedback.
        const deadline = Date.now() + 5000;
        while (!mainErrors.length && Date.now() < deadline) await page.waitForTimeout(25);
        assert.deepEqual(mainErrors, [emptyPrompt]);
        const prompt = page.locator('.node-composer .prompt-editor');
        const lineFits = () =>
          prompt.evaluate(el => {
            const field = el.getBoundingClientRect();
            const body = el.closest('.composer-content').getBoundingClientRect();
            const panel = el.closest('.node-composer').getBoundingClientRect();
            const top = Math.max(field.top, body.top, panel.top);
            const bottom = Math.min(field.bottom, body.bottom, panel.bottom);
            const line = parseFloat(getComputedStyle(el).lineHeight);
            return bottom - top >= line && el.contains(document.elementFromPoint(field.left + 16, top + line / 2));
          });
        assert(await lineFits(), 'compact composer must show at least one line of input');
        const map = await page.locator('svg.minimap').boundingBox();
        const panel = await page.locator('.node-composer').boundingBox();
        assert(map && panel);
        // The header floats over the canvas. A visible line of text alone
        // doesn't guarantee the reference row is clear of its controls.
        const controls = page.locator(
          '.workspace :is(.project-chip, .app-browser-tabs, .top-actions-capsule, .empty-node-upload, .node-pin-only):visible',
        );
        const boxes = await controls.evaluateAll(items =>
          items.map(el => ({
            name: el.classList[0],
            rect: el.getBoundingClientRect().toJSON(),
          })),
        );
        assert(boxes.some(b => b.name === 'project-chip'));
        for (const { name, rect } of boxes) {
          assert(
            rect.right <= panel.x ||
              rect.bottom <= panel.y ||
              rect.x >= panel.x + panel.width ||
              rect.y >= panel.y + panel.height,
            name + ' overlaps the compact composer',
          );
        }
        const expand = page.locator('.node-composer .composer-enlarge');
        assert(
          await expand.evaluate(el => {
            const box = el.getBoundingClientRect();
            const parent = el.closest('.node-composer').getBoundingClientRect();
            return (
              box.left >= parent.left &&
              box.right <= parent.right &&
              el.getAttribute('aria-label') &&
              el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
            );
          }),
          'full-screen prompt control must remain named and clickable without scrolling',
        );
        assert(
          map.x + map.width <= panel.x ||
            panel.x + panel.width <= map.x ||
            map.y + map.height <= panel.y ||
            panel.y + panel.height <= map.y,
          'the minimap must clear the compact composer',
        );
        await prompt.click();
        assert(await prompt.evaluate(el => el === document.activeElement));
        // Match the offline quote fixture, without submitting a generation.
        const text = 'Offline tail frame fixture';
        await page.keyboard.insertText(text);
        assert.equal(await prompt.innerText(), text);
        assert(await lineFits(), 'the character counter must leave the input usable');
        const submit = page.locator('.node-composer .generate-button');
        await submit.scrollIntoViewIfNeeded();
        assert(
          await submit.evaluate(el => {
            const box = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          }),
          'the submit button must be reachable by scrolling inside the compact editor',
        );

        assert.deepEqual((await get()).v, after.v);
        assert.deepEqual(await page.evaluate(async () => (await window.studio.loadProject()).tasks), []);
        // After changing sides, the minimap must use the same origin for painting
        // and pointer input. A single CSS pixel here can span many world units.
        const pin = page.locator('svg.minimap [data-minimap-node-id]').first();
        const target = await pin.evaluate(rect => {
          const box = rect.getBoundingClientRect();
          const x = Math.round(box.left + box.width / 2);
          const y = Math.round(box.top + box.height / 2);
          const world = new DOMPoint(x, y).matrixTransform(rect.getScreenCTM().inverse());
          return { x, y, worldX: world.x, worldY: world.y };
        });
        await page.mouse.click(target.x, target.y);
        await page.waitForFunction(
          ({ worldX, worldY }) => {
            const camera = document.querySelector('[data-canvas-world]');
            const canvas = camera.closest('[data-testid=canvas]');
            const point = new DOMPoint(worldX, worldY).matrixTransform(
              new DOMMatrix(getComputedStyle(camera).transform),
            );
            return Math.abs(point.x - canvas.clientWidth / 2) <= 1 && Math.abs(point.y - canvas.clientHeight / 2) <= 1;
          },
          target,
          { timeout: 5000 },
        );
        const navigated = await get();
        assert.equal(navigated.v.zoom, after.v.zoom);
        assert(Math.abs(target.worldX * navigated.v.zoom + navigated.v.x - navigated.b.width / 2) <= 1);
        assert(Math.abs(target.worldY * navigated.v.zoom + navigated.v.y - navigated.b.height / 2) <= 1);
      }
      if (mode === 'late') {
        assert.equal(added.visible, false);
        assert.deepEqual(mainErrors, []);
        await page.getByRole('button', { name: 'View batch', exact: true }).click();
        // The click starts a draft flush and a native project read. Wait for
        // the renderer to commit the locate before querying the MCP snapshot.
        await page.locator('.canvas-new-results').waitFor({ state: 'detached' });
        const selectedCard = canvas.locator('.node.selected[data-node-id]');
        await selectedCard.waitFor();
        assert.equal(await selectedCard.getAttribute('data-node-id'), (await read()).at(-1).id);
        const located = await get();
        assert(located.nodes.at(-1).visible && located.nodes.at(-1).selected);
        // An empty image composer validates its quote on a 350 ms debounce.
        // Keep it open until that one rejection, even on fast hosts.
        await page.locator('.node-composer').waitFor();
        const deadline = Date.now() + 5000;
        while (!mainErrors.length && Date.now() < deadline) await page.waitForTimeout(25);
        assert.deepEqual(mainErrors, [emptyPrompt]);
        assert.deepEqual(await page.evaluate(async () => (await window.studio.loadProject()).tasks), []);
        await page.locator('[aria-label^="Jump back"]').click();
        await selectedCard.waitFor({ state: 'detached' });
        const returned = await get();
        assert.deepEqual(returned.v, before.v);
        assert(!returned.nodes.some(n => n.selected));
      }
      if (mode === 'agent') {
        // A turn reads the window and writes via a separate project binding.
        // The topmost node is offscreen, so the project-only fallback would miss.
        const { chatId, turnId } = await call('agent_chat_send', {
          bindingId,
          clientRequestId: randomUUID(),
          source: 'cloud',
          text: 'Check insertion in the current view',
        });
        await until('paused', chatId);
        const agent = await model(app, chatId);
        try {
          const state = ok(await agent.raw('canvas_view', { action: 'get_state' }));
          assert.deepEqual(state.viewport, before.v);
          assert(!('insertionArea' in state));
          const args = { operationId: randomUUID(), kind: 'image', title: 'Third' };
          const created = ok(await agent.raw('canvas_create_node', args));
          const replay = ok(await agent.raw('canvas_create_node', args));
          assert(replay.replayed && replay.result.operationId === args.operationId);
          const saved = await read();
          assert.equal(saved.length, 3);
          assert.equal(saved[2].id, created.nodeId);
          const current = await get();
          assert.deepEqual(current.v, before.v);
          assert(current.nodes[2].visible && !current.nodes[2].selected);
        } finally {
          await agent.close();
          await app.evaluate((_, id) => globalThis.routing.release(id), chatId);
          await until('released', chatId);
          const reply = await call('agent_chat_wait', { bindingId, chatId, timeoutSeconds: 30 });
          assert.equal(reply.turnId, turnId);
          assert.equal(reply.status, 'done');
        }
      }
      if (mode === 'duplicate') {
        await canvas.focus();
        await page.keyboard.press('ControlOrMeta+d');
        await waitForCount(3);
        const result = await get();
        const sibling = result.nodes[2];
        assert.deepEqual(result.v, after.v);
        assert.equal(result.nodes[1].x, added.x);
        assert.equal(result.nodes[1].y, added.y);
        assert(sibling.visible && sibling.x >= added.x + added.width && sibling.y === added.y);
      }
      if (sticky) {
        await page.keyboard.press('Escape');
        assert.equal((await read()).length, 2);
        await canvas.focus();
        await page.keyboard.press('ControlOrMeta+z');
        await waitForCount(1);
        await page.keyboard.press('ControlOrMeta+Shift+z');
        await waitForCount(2);
        assert.deepEqual(
          (await read()).map(n => [n.x, n.y]),
          after.nodes.map(n => [n.x, n.y]),
        );
      }
      await page.locator('[aria-label="Fit canvas 1"]').click();
      await page.waitForTimeout(350);
      const fit = await get();
      assert(fit.nodes.every(n => n.visible));
      return {
        id: mode,
        dispatchConflicts:
          order || ['right', 'double', 'toolbar', 'overlay', 'bottom', 'narrow', 'narrowShort', 'late'].includes(mode)
            ? [emptyPrompt]
            : [],
      };
    });
  } finally {
    await disposeProfile(root);
  }
  console.log(JSON.stringify({ passed: mode }));
}
