// After the OpenKino production build: node tests/e2e/agent-optout.mjs
import { _electron, expect } from '@playwright/test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = await mkdtemp(path.join(tmpdir(), 'openkino-optout-'));
const session = path.join(root, 'session.json');
await writeFile(session, JSON.stringify({access_token: 'offline-test-token'}));
const app = await _electron.launch({
  args: ['tests/e2e/offline-main.cjs', '--no-external-control'],
  env: {...process.env, STUDIO_HIDDEN_ACCEPTANCE: '1', STUDIO_EXTERNAL_CONTROL: '0',
    STUDIO_DATA_DIR: root, OPENKINO_E2E_SESSION_FILE: session, VITE_DEV_SERVER_URL: ''},
});
app.process().stderr.pipe(process.stderr);
try {
  const page = await app.firstWindow();
  await page.getByTestId('canvas').waitFor({state: 'attached'});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.evaluate(() => sessionStorage.setItem('openkino.window-navigation.v2',
    JSON.stringify({homeOpen: false, agentOpen: true, homeSection: 'home', tabs: []})));
  await page.reload();
  await expect(page.getByTestId('agent-panel')).toBeVisible({timeout: 15000});
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(win => win.isFocused()))).toBe(false);
  const chatId = await page.getByTestId('agent-session').getAttribute('data-session-id');
  await page.evaluate(id => window.studio.agentInvoke({method: 'prepareChat', chatId: id}), chatId);
  expect(await page.evaluate(async () => (await window.studio.externalAgentStatus()).state)).toBe('disabled');
  expect(existsSync(path.join(root, 'desktop-control/connection.json'))).toBe(false);
  console.log('PASS: internal chat prepared with external control disabled');
} finally {
  await app.close();
}
