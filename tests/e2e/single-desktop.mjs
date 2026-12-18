// Run after building both production bundles. Only the offline test profile is used.
import { requireIsolatedJob } from '../../scripts/acceptance/desktop-session.mjs';
import { _electron, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import electron from 'electron';

requireIsolatedJob();
const exec = promisify(execFile);
await mkdir('.local-data', { recursive: true });
const root = await mkdtemp(path.resolve('.local-data/single-window-'));
const session = path.join(root, 'session.json');
await writeFile(session, JSON.stringify({ access_token: 'offline-test-token' }));
const env = {
  PATH: process.env.PATH,
  HOME: root,
  USERPROFILE: root,
  TMPDIR: root,
  OPENKINO_TEST_NAVIGATION: '1',
  OPENKINO_DESKTOP_DISABLE_AUTO_REGISTER: '1',
  STUDIO_HIDDEN_ACCEPTANCE: '1',
  STUDIO_EXTERNAL_CONTROL: '1',
  STUDIO_DATA_DIR: root,
  OPENKINO_E2E_SESSION_FILE: session,
  VITE_DEV_SERVER_URL: '',
};
const args = ['tests/e2e/offline-main.cjs', '--use-mock-keychain'];
const launchAgain = (...extra) => exec(electron, [...args, ...extra], { env, timeout: 30000 });
const read = async file => JSON.parse(await readFile(path.join(root, file), 'utf8'));
const call = async (name, input) => {
  const { stdout } = await exec(
    process.execPath,
    ['dist-electron/canvas-control.cjs', 'call', name, JSON.stringify(input)],
    { env },
  );
  return JSON.parse(JSON.parse(stdout).content[0].text);
};

async function run(check) {
  const app = await _electron.launch({ args, env });
  app.process().stderr.on('data', chunk => {
    const line = chunk.toString();
    if (line.includes('Desktop initialization failed')) console.error(line);
  });
  try {
    const page = await app.firstWindow();
    await page.getByTestId('canvas').waitFor({ state: 'attached' });
    const windowState = () =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().map(win => [win.id, win.isVisible(), win.isFocused()]),
      );
    const windows = await windowState();
    expect(windows).toEqual([[expect.any(Number), false, false]]);
    console.log('Window ready', windows);
    await check(page, async () => expect(await windowState()).toEqual(windows), app);
    await expect(page.locator('.desktop-switcher,.desktop-badge')).toHaveCount(0);
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    console.log('Closing isolated instance');
    const exited =
      app.process().exitCode === null ? new Promise(resolve => app.process().once('exit', resolve)) : Promise.resolve();
    await app.close();
    await exited;
  }
}

console.log('Profile', root);
let a, b;
await run(async page => {
  a = await page.evaluate(() => window.studio.loadProject());
  b = await page.evaluate(() => window.studio.newProject('Second'));
  await page.evaluate(id => window.studio.setRemoteEditAllowed(id, true), a.id);
});
const registry = await read('desktops.json');
const legacy = [a.id, 'deleted', b.id].map((projectId, i) => ({
  ...registry.desktops[0],
  id: randomUUID(),
  number: i + 1,
  projectId,
}));
await writeFile(path.join(root, 'desktops.json'), JSON.stringify({ version: 2, desktops: legacy }));
await run(async (page, checkWindow, app) => {
  const current = () => page.evaluate(async () => (await window.studio.loadProject()).id);
  expect(await current()).toBe(b.id);
  expect((await read('desktops.json')).desktops).toEqual([{ ...legacy[2], number: 1 }]);
  for (let i = 0; i < 10; i++) {
    console.log('Second launch', i + 1);
    await launchAgain();
    await checkWindow();
    expect(await current()).toBe(b.id);
  }
  console.log('PASS migration and ten second launches');
  const { bindingId } = await call('target_project', {
    projectId: a.id,
    navigation: 'show',
    access: 'edit',
    clientId: randomUUID(),
  });
  expect(await current()).toBe(a.id);
  expect((await call('canvas_get_context', { bindingId, overview: true })).projectId).toBe(a.id);
  await call('canvas_create_node', { bindingId, operationId: randomUUID(), kind: 'text', title: 'QA', text: 'Local' });
  const project = await page.evaluate(() => window.studio.loadProject());
  const node = project.nodes.find(node => node.title === 'QA');
  expect(node.text).toBe('Local');
  await call('desktop_release', { bindingId });
  await checkWindow();
  console.log('PASS authorized external read and write');
  await page.evaluate(id => window.studio.selectProject(id), b.id);
  await launchAgain('openkino://canvas/locate?projectId=' + a.id + '&nodeId=' + node.id);
  await expect.poll(current, { timeout: 15000 }).toBe(a.id);
  await expect(page.locator('[data-node-id="' + node.id + '"]')).toBeVisible();
  await checkWindow();
  console.log('PASS deep link');
  const file = root + '.canvas.json';
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, file);
  expect(await page.evaluate(() => window.studio.exportProject())).toBe(file);
  expect(JSON.parse(await readFile(file, 'utf8')).nodes[0].text).toBe('Local');
  await launchAgain(file);
  await expect.poll(current, { timeout: 15000 }).not.toBe(a.id);
  expect((await page.evaluate(() => window.studio.loadProject())).nodes[0].text).toBe('Local');
  await checkWindow();
  console.log('PASS portable project export and import');
  await page.evaluate(id => window.studio.selectProject(id), b.id);
});
await run(async (page, checkWindow) => {
  expect(await page.evaluate(async () => (await window.studio.loadProject()).id)).toBe(b.id);
  await checkWindow();
  console.log('PASS restart after manual selection');
});
