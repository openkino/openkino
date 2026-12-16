import { _electron, expect } from '@playwright/test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export async function withOfflineCanvas(agentOpen, run) {
  const root = await mkdtemp(path.join(tmpdir(), 'openkino-e2e-'));
  const session = path.join(root, 'session.json');
  await writeFile(session, JSON.stringify({ access_token: 'offline-test-token' }));
  console.log('Isolated test profile:', root);
  const app = await _electron.launch({
    args: ['tests/e2e/offline-main.cjs', '--no-external-control'],
    env: {
      ...process.env,
      STUDIO_HIDDEN_ACCEPTANCE: '1',
      STUDIO_EXTERNAL_CONTROL: '0',
      STUDIO_DATA_DIR: root,
      OPENKINO_E2E_SESSION_FILE: session,
      VITE_DEV_SERVER_URL: '',
    },
  });
  app.process().stderr.pipe(process.stderr);
  try {
    const page = await app.firstWindow();
    page.on('pageerror', error => console.error(error));
    page.on('console', message => {
      if (['error', 'warning'].includes(message.type())) console.error(message.text());
    });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
    await page.getByTestId('canvas').waitFor({ state: 'attached' });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.evaluate(
      agentOpen =>
        sessionStorage.setItem(
          'openkino.window-navigation.v2',
          JSON.stringify({ homeOpen: false, agentOpen, homeSection: 'home', tabs: [] }),
        ),
      agentOpen,
    );
    await page.reload();
    await page.getByTestId('canvas').waitFor();
    const capture = async name => {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      expect(
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(win => win.isFocused())),
      ).toBe(false);
      await page.screenshot({ path: path.join(root, name + '.png') });
    };
    await run(page, root, capture);
  } finally {
    await app.close();
  }
}
