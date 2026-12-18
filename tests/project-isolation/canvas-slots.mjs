// Seed the terminal state *between* isolated desktop launches. No model or
// platform request is needed to exercise clearing, persistence and reuse.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { profile, run, read } from './offline-desktop.mjs';
import { disposeProfile } from './fixture-process.js';

for (const failed of [[2], [1], [3], [1, 2, 3]]) {
  const root = await profile();
  const target = failed[0] - 1;
  const summary = 3 - failed.length + ' of 3 completed, failed #' + failed.join(', #');

  try {
    const id = await run(root, false, async ({ page, call }) => {
      await page.locator('.shell-tab-home[aria-current=page]').waitFor({ timeout: 5500 });
      const projectId = await page.evaluate(async () => {
        const p = await window.studio.loadProject();
        await window.studio.setRemoteEditAllowed(p.id, true);
        return p.id;
      });
      const { bindingId } = await call('target_project', { projectId, clientId: randomUUID(), access: 'edit' });
      for (let i = 0; i < 3; i++)
        await call('canvas_create_node', {
          bindingId,
          operationId: randomUUID(),
          kind: 'image',
          title: 'Item ' + (i + 1),
          x: 112 + 300 * i,
          y: 100,
        });
      return projectId;
    });
    assert.match(id, /^project-[a-f0-9-]+$/);
    assert.equal((await read(path.join(root, 'desktops.json'))).desktops[0].projectId, id);
    const file = path.join(root, 'projects', id + '.json');
    const p = await read(file);
    assert.equal(p.nodes.length, 3);
    for (const [i, node] of p.nodes.entries()) {
      const ok = !failed.includes(i + 1);
      if (ok) {
        const asset = 'asset-' + i;
        const name = asset + '.png';
        const image = path.join(root, name);
        await sharp({ create: { width: 64, height: 64, channels: 3, background: i ? 'blue' : 'red' } })
          .png()
          .toFile(image);
        p.assets[asset] = {
          id: asset,
          name,
          path: image,
          url: 'asset://' + asset,
          source: 'import',
          width: 64,
          height: 64,
          kind: 'image',
          createdAt: p.updatedAt,
        };
        node.assetId = asset;
      }
      p.tasks.push({
        id: 'item-' + i,
        nodeId: p.nodes[0].id,
        ...(i ? { resultNodeId: node.id } : {}),
        kind: 'image',
        config: node.config,
        referenceAssetIds: [],
        prompt: node.prompt ?? '',
        createdAt: p.updatedAt,
        updatedAt: p.updatedAt,
        progress: ok ? 100 : 0,
        batchId: 'item-0',
        batchSlot: { batchId: 'item-0', ordinal: i + 1, count: 3 },
        status: ok ? 'succeeded' : 'failed',
        jobPhase: ok ? 'completed' : 'failed',
        resultAssetIds: ok ? [node.assetId] : [],
        ...(!ok ? { error: 'Offline fixture failed' } : {}),
      });
    }
    p.revision++;
    await writeFile(file, JSON.stringify(p));
    const card = '[data-node-id="' + p.nodes[target].id + '"].node';
    await run(root, false, async ({ page }) => {
      page.setDefaultTimeout(5500);
      // Check the reloaded document independently of React. A fallback to the
      // previous project backup must not look like a missing notification.
      const restored = await page.evaluate(async () => {
        const current = await window.studio.loadProject();
        return { id: current.id, tasks: current.tasks };
      });
      assert.equal(restored.id, id);
      assert.deepEqual(restored.tasks, p.tasks);
      assert.equal(await page.evaluate(() => window.studio.restoreCanvas), true);
      const notice = page.locator('.canvas-new-results');
      try {
        await notice.getByText(summary).waitFor();
      } catch (error) {
        console.error(
          'Batch visibility',
          await page.getByTestId('canvas').evaluate(el => ({
            suspended: el.inert,
            cards: el.querySelectorAll('.node[data-node-id]').length,
            notices: el.querySelectorAll('.canvas-new-results').length,
            visible: el.querySelector('.canvas-new-results')?.checkVisibility(),
          })),
        );
        throw error;
      }
      // Explicit Home must hide the result, and returning to the project
      // must reveal the same unacknowledged batch without resubmission.
      await page.locator('.shell-tab-activate[aria-current=page]').waitFor();
      await page.locator('.shell-tab-home').click();
      await page.locator('[data-testid=canvas][inert]').waitFor({ state: 'attached' });
      assert.equal(await notice.count(), 0);
      await page.locator('.shell-tab-activate').click();
      await notice.getByText(summary).waitFor();
      // The browser tabs covered the first digit of the longest summary on
      // compact desktops. Check both ends of the text and both actions.
      if (failed.length === 3) {
        await page.setViewportSize({ width: 800, height: 700 });
        await page.waitForFunction(() => {
          const summary = document.querySelector('.canvas-new-results')?.getBoundingClientRect();
          const actions = document.querySelector('.top-actions')?.getBoundingClientRect();
          return summary && actions && summary.top > actions.bottom;
        });
        await page.setViewportSize({ width: 1024, height: 700 });
        await page.waitForFunction(() => {
          const summary = document.querySelector('.canvas-new-results')?.getBoundingClientRect();
          const actions = document.querySelector('.top-actions')?.getBoundingClientRect();
          return summary && actions && summary.top === actions.top;
        });
      }
      const status = notice.getByRole('status');
      assert.equal(await status.textContent(), summary);
      assert.equal(await notice.getByRole('button').count(), 2);
      const covered = await notice.evaluate(el =>
        Array.from(el.querySelectorAll('span, button')).flatMap(control => {
          const r = control.getBoundingClientRect();
          const visible = [r.left + 2, r.right - 2].every(x =>
            control.contains(document.elementFromPoint(x, r.top + r.height / 2)),
          );
          return visible && control.scrollWidth <= control.clientWidth ? [] : [control.textContent];
        }),
      );
      assert.deepEqual(covered, []);
      const slot = page.locator(card);
      for (const [i, node] of p.nodes.entries()) {
        const entry = page.locator('[data-node-id="' + node.id + '"].node');
        const button = entry.getByRole('button', { name: 'Clear slot' });
        if (failed.includes(i + 1)) {
          await entry.getByText('Result ' + (i + 1) + ' / 3').waitFor();
          await button.waitFor();
          const label = await entry.locator('.generation-slot').boundingBox();
          const error = await entry.locator('.node-error').boundingBox();
          assert(label && error && label.y + label.height <= error.y, JSON.stringify({ label, error }));
          for (const control of [button, entry.locator('.node-error')]) {
            assert(
              await control.evaluate(el => {
                const r = el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
              }),
              'Control covered by another surface',
            );
          }
        } else assert.equal(await button.count(), 0);
      }
      if (process.env.OPENKINO_CANVAS_SCREENSHOTS === '1') {
        await page
          .getByTestId('canvas')
          .screenshot({ path: 'tmp/canvas-screens/' + 'slots-' + failed.join('') + '.png' });
      }
      await slot.getByRole('button', { name: 'Clear slot' }).click();
      await slot.waitFor({ state: 'detached' });
      return { id: 'cleared' };
    });
    const after = await read(file);
    assert.equal(after.nodes[target].dismissedSlotTaskId, 'item-' + target);
    assert.deepEqual(after.tasks, p.tasks);
    assert.deepEqual(
      after.nodes.filter((_, i) => i !== target),
      p.nodes.filter((_, i) => i !== target),
    );
    await run(root, false, async ({ page, call, mainErrors }) => {
      await page.locator('.shell-tab-activate[aria-current=page]').waitFor({ timeout: 5500 });
      assert.equal(await page.locator(card).count(), 0);
      const { bindingId } = await call('target_project', { projectId: id, clientId: randomUUID(), access: 'edit' });
      await call('canvas_view', { bindingId, action: 'set_options', agentOpen: false });
      const box = await page.getByTestId('canvas').boundingBox();
      const x = box.x + p.nodes[target].x,
        y = box.y + p.nodes[target].y + 100;
      const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [x, y]);
      assert(!String(hit).includes('button'), String(hit));
      await page.mouse.dblclick(x, y);
      await page
        .locator('.create-menu button')
        .filter({ hasText: /^Image/ })
        .first()
        .click({ timeout: 4500 });
      await page.locator('.node-composer').waitFor({ timeout: 5000 });
      const q = await page.evaluate(() => window.studio.loadProject());
      assert.equal(q.nodes.length, 4);
      assert.deepEqual([q.nodes[3].x, q.nodes[3].y], [p.nodes[target].x, p.nodes[target].y]);
      assert.deepEqual(q.tasks, p.tasks);
      // The blank generation card validates its price asynchronously.
      const until = Date.now() + 5000;
      while (!mainErrors.length && Date.now() < until) await page.waitForTimeout(40);
      return {
        id: 'reused',
        dispatchConflicts: [
          "Error occurred in handler for 'studio:quoteGeneration': GenerationNotSubmittedError: 请填写提示词",
        ],
      };
    });
    console.log(JSON.stringify({ passed: 'slots-' + failed.join('') }));
  } finally {
    await disposeProfile(root);
  }
}
