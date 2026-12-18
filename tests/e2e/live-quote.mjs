// Run only against a completed production build. All gateway responses are local fixtures.
import { requireIsolatedJob } from '../../scripts/acceptance/desktop-session.mjs';
import { _electron, expect } from '@playwright/test';
import { mkdtemp, writeFile, appendFile, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

requireIsolatedJob();
const out = process.env.LIVE_QUOTE_OUTPUT;
if (!out) throw Error('LIVE_QUOTE_OUTPUT is required');
const root = await mkdtemp(path.join(tmpdir(), 'openkino-quote-e2e-'));
const session = path.join(root, 'session.json');
await writeFile(session, JSON.stringify({ access_token: 'offline-test-token' }));
await writeFile(path.join(out, 'console.txt'), `Profile: ${root}\n`);
const log = text => appendFile(path.join(out, 'console.txt'), text + '\n');
const app = await _electron.launch({
  args: [
    'tests/e2e/live-quote-main.cjs',
    '--no-external-control',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
  ],
  env: {
    ...process.env,
    STUDIO_HIDDEN_ACCEPTANCE: '1',
    STUDIO_EXTERNAL_CONTROL: '0',
    STUDIO_DATA_DIR: root,
    OPENKINO_E2E_SESSION_FILE: session,
    VITE_DEV_SERVER_URL: '',
  },
});
app.process().stderr.on('data', data => void log(`stderr: ${data}`));
const steps = [];
try {
  const page = await app.firstWindow();
  page.on('pageerror', error => void log(`pageerror: ${error.stack}`));
  page.on('console', message => {
    if (['error', 'warning'].includes(message.type())) void log(`${message.type()}: ${message.text()}`);
  });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
  await page.getByTestId('canvas').waitFor({ state: 'attached' });
  await page.evaluate(() =>
    sessionStorage.setItem(
      'openkino.window-navigation.v2',
      JSON.stringify({ homeOpen: false, agentOpen: false, homeSection: 'home', tabs: [] }),
    ),
  );
  await page.reload();
  await page.getByTestId('canvas').waitFor();
  await page.evaluate(async () => {
    const base = { createdAt: new Date().toISOString(), x: 0, y: 0, width: 420, height: 236 };
    const video = {
      provider: 'openkino',
      model: 'openkino/happywan',
      mode: '全能参考',
      ratio: '16:9',
      resolution: '720P',
      duration: 5,
      count: 1,
    };
    const image = {
      provider: 'openkino',
      model: 'openkino/kling-image-4',
      mode: '标准',
      ratio: '1:1',
      resolution: '2K',
      duration: 0,
      count: 2,
    };
    for (const node of [
      { ...base, id: 'quote-video', kind: 'video', title: 'HappyWan', prompt: 'Offline video quote', config: video },
      {
        ...base,
        x: 600,
        id: 'quote-image',
        kind: 'image',
        title: 'Kling Image',
        prompt: 'Offline image quote',
        config: image,
      },
      {
        ...base,
        x: 600,
        y: 400,
        id: 'quote-error',
        kind: 'image',
        title: 'Quote error',
        prompt: 'quote-error',
        config: image,
      },
    ])
      await window.studio.dispatch({ type: 'create_node', node });
    await window.studio.dispatch({ type: 'set_viewport', viewport: { x: 200, y: 165, zoom: 1 } });
  });
  await page.reload();
  await page.getByTestId('canvas').waitFor();
  const cdp = await page.context().newCDPSession(page);
  const capture = async name => {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(win => win.isFocused()))).toBe(
      false,
    );
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(out, name), Buffer.from(data, 'base64'));
  };
  for (const [id, expected, file] of [
    ['quote-video', '≈ 12.3 credits', '01-video.png'],
    ['quote-image', '≈ 12.3 credits', '02-image.png'],
    ['quote-error', 'Quote HTTP 400: gateway quote rejected', '03-error.png'],
  ]) {
    const node = page.locator(`[data-node-id="${id}"]`);
    await node.click();
    await expect(page.locator('.generation-billing')).toHaveText(expected, { timeout: 20000 });
    await capture(file);
    steps.push(
      `| ${steps.length + 1} | ${id} | ${expected} | ${await page.locator('.generation-billing').innerText()} | ${file} | PASS |`,
    );
    if (id === 'quote-video') {
      const quoteCount = async () =>
        (await readFile(path.join(root, 'quote-ipc.log'), 'utf8')).trim().split('\n').length;
      expect(await quoteCount()).toBe(1);
      const editor = page.locator('.node-composer .prompt-editor');
      for (const prompt of ['Rain', 'Rain at dawn', 'Rain at dawn in Paris']) {
        await editor.fill(prompt);
        await expect
          .poll(() =>
            page.evaluate(
              async () => (await window.studio.loadProject()).nodes.find(n => n.id === 'quote-video').prompt,
            ),
          )
          .toBe(prompt);
        // Let both draft autosave and the subsequent quote debounce expire.
        await page.waitForTimeout(500);
        expect(await quoteCount()).toBe(1);
      }
      for (const [patch, count] of [
        [{ duration: 10 }, 2],
        [{ resolution: '1080P' }, 3],
      ]) {
        await page.evaluate(async patch => {
          const node = (await window.studio.loadProject()).nodes.find(n => n.id === 'quote-video');
          await window.studio.dispatch({
            type: 'patch_node',
            id: node.id,
            patch: { config: { ...node.config, ...patch } },
          });
        }, patch);
        await expect.poll(quoteCount).toBe(count);
        await expect(page.locator('.generation-billing')).toHaveText(expected);
        await page.waitForTimeout(500);
        expect(await quoteCount()).toBe(count);
      }
      console.log('PASS: three saved prompt edits +0 quotes, duration +1, resolution +1');
    }
  }
  const project = await page.evaluate(() => window.studio.loadProject());
  expect(project.tasks).toEqual([]);
  let forbidden = false;
  try {
    await access(path.join(root, 'forbidden-generation.log'));
    forbidden = true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  expect(forbidden).toBe(false);
  const quotes = (await readFile(path.join(root, 'quotes.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  expect(quotes.some(q => q.model === 'happywan')).toBe(true);
  expect(quotes.some(q => q.model === 'kling-image-4')).toBe(true);
  expect(quotes.some(q => q.prompt === 'quote-error')).toBe(true);
  await writeFile(
    path.join(out, 'steps.md'),
    `| # | Operation | Expected | Actual | Screenshot | PASS/FAIL/Unverified |\n| --- | --- | --- | --- | --- | --- |\n${steps.join('\n')}\n\nNo generation requests; project tasks empty. Profile: ${root}. Production build; isolated session, mocked gateway and blocked network.\n`,
  );
  console.log('PASS: video, image and error quotes; no submissions');
} finally {
  await app.close();
}
