// Run after building the OpenKino production bundle. All media and HTTP results are local.
import { expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { withOfflineCanvas } from './offline-canvas.mjs';

await withOfflineCanvas(false, async (page, root, capture) => {
  const fixture = name => path.join(root, name);
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=640x360:rate=10:duration=5',
    '-c:v',
    'libx264',
    fixture('clip.mp4'),
  ]);
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-sseof',
    '-0.1',
    '-i',
    fixture('clip.mp4'),
    '-frames:v',
    '1',
    fixture('tail.png'),
  ]);
  await page.evaluate(async () => {
    await window.studio.dispatch({
      type: 'create_node',
      node: {
        id: 'tail-video',
        kind: 'video',
        title: 'HappyWan',
        createdAt: new Date().toISOString(),
        x: 0,
        y: 0,
        width: 420,
        height: 236,
        prompt: 'Offline tail frame fixture',
        config: {
          provider: 'openkino',
          model: 'openkino/happywan',
          mode: '全能参考',
          ratio: '16:9',
          resolution: '720P',
          duration: 5,
          count: 1,
        },
      },
    });
    await window.studio.dispatch({ type: 'set_viewport', viewport: { x: 200, y: 165, zoom: 1 } });
  });
  await page.reload();
  const project = () => page.evaluate(() => window.studio.loadProject());
  await page.locator('[data-node-id="tail-video"]').click();
  await page.locator('.spec-trigger').click();
  const settings = page.locator('.hosted-parameters');
  await settings.locator('summary').click();
  const toggle = settings.locator('button[id$="return_last_frame"]');
  await toggle.click();
  await page.getByRole('menuitem', { name: 'On', exact: true }).click();
  await expect(toggle).toHaveText('On');
  await capture('tail-enabled');
  await settings.getByRole('button', { name: 'Apply settings' }).click();
  await expect.poll(async () => (await project()).nodes[0].config.parameters.return_last_frame).toBe(true);
  await page.locator('.generate-button').click();
  await expect
    .poll(async () => (await project()).tasks.map(task => task.status), { timeout: 20000 })
    .toEqual(['succeeded']);
  await page.reload();
  await page.getByTestId('canvas').waitFor();
  const { nodes, assets, edges, tasks } = await project();
  const source = nodes.find(node => node.id === 'tail-video');
  const frame = nodes.find(node => node.kind === 'image');
  expect(edges).toContainEqual(expect.objectContaining({ source: source.id, target: frame.id, role: 'derived' }));
  expect(tasks[0].resultAssetIds).toEqual([source.assetId]);
  expect(assets[frame.assetId].kind).toBe('image');
  expect(await readFile(assets[frame.assetId].path)).toEqual(await readFile(fixture('tail.png')));
  const image = page.locator(`[data-node-id="${frame.id}"] img`).first();
  await expect(image).toBeVisible();
  await image.evaluate(el => el.decode());
  await expect(page.locator(`[data-prompt-node="${frame.id}"]`)).toHaveCount(0);
  await capture('tail-result');
  await writeFile(fixture('canvas.json'), JSON.stringify({ nodes, edges, assets, tasks }, null, 2));
  console.log('PASS: persisted video and derived last-frame image', source.id, frame.id);
});
