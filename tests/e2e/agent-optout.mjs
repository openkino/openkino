// After the OpenKino production build: node tests/e2e/agent-optout.mjs
import { expect } from '@playwright/test';
import { withOfflineCanvas } from './offline-canvas.mjs';
import { existsSync } from 'node:fs';
import path from 'node:path';

await withOfflineCanvas(true, async (page, root, capture) => {
  await expect(page.getByTestId('agent-panel')).toBeVisible({ timeout: 15000 });
  const chatId = await page.getByTestId('agent-session').getAttribute('data-session-id');
  await page.evaluate(id => window.studio.agentInvoke({ method: 'prepareChat', chatId: id }), chatId);
  expect(await page.evaluate(async () => (await window.studio.externalAgentStatus()).state)).toBe('disabled');
  expect(existsSync(path.join(root, 'desktop-control/connection.json'))).toBe(false);
  console.log('PASS: internal chat prepared with external control disabled');
  await capture('agent');
});
