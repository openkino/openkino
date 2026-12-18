import { requireIsolatedJob } from './acceptance/desktop-session.mjs';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import electron from 'electron';

requireIsolatedJob();
const exec = promisify(execFile);
const root = await mkdtemp(join(tmpdir(), 'openkino-browser-smoke-'));
const dataDir = join(root, 'studio');
const control = resolve('dist-electron/canvas-control.cjs');
const env = {
  ...process.env,
  STUDIO_DATA_DIR: dataDir,
  STUDIO_HIDDEN_ACCEPTANCE: '1',
  STUDIO_DISABLE_AUTO_UPDATE: '1',
  STUDIO_HEADLESS_IDLE_MS: '120000',
};
const app = spawn(electron, ['.', '--headless'], { cwd: process.cwd(), env, stdio: ['ignore', 'inherit', 'inherit'] });
const call = async (name, input, allowFailure = false) => {
  const result = await exec(process.execPath, [control, '--data-dir', dataDir, 'call', name, JSON.stringify(input)], {
    cwd: process.cwd(),
    env,
    timeout: 30_000,
  }).catch(error => error);
  if (result instanceof Error) {
    if (!allowFailure) throw result;
    return JSON.parse(result.stdout);
  }
  return JSON.parse(result.stdout);
};
const textOf = result =>
  result.content
    ?.filter(item => item.type === 'text')
    .map(item => item.text)
    .join('\n') ?? '';
const waitForConnection = async () => {
  const file = join(dataDir, 'desktop-control', 'connection.json');
  for (let i = 0; i < 200; i++) {
    try {
      await stat(file);
      return;
    } catch {
      await new Promise(done => setTimeout(done, 100));
    }
  }
  throw new Error('Timed out waiting for desktop-control/connection.json');
};
const server = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end('<main>OPENKINO_BROWSER_SMOKE_MARKER</main>');
});
await new Promise((resolveListen, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolveListen);
});
const address = server.address();
assert.ok(address && typeof address === 'object');
const pageUrl = `http://127.0.0.1:${address.port}/marker`;
try {
  await waitForConnection();
  const projects = JSON.parse(textOf(await call('list_projects', {}))).projects;
  const project = projects?.[0];
  assert.ok(project?.id, 'headless app did not expose a project');
  const target = await call('target_project', {
    projectId: project.id,
    access: 'read',
    clientId: randomUUID(),
    clientName: 'browser smoke',
  });
  const bindingId = JSON.parse(textOf(target)).bindingId;
  assert.ok(bindingId);
  const refused = await call(
    'canvas_browser',
    { bindingId, action: 'navigate', url: 'data://text/html,<p>refused</p>' },
    true,
  );
  assert.equal(refused.isError, true);
  assert.match(textOf(refused), /only http and https pages open here/i);
  const navigated = await call('canvas_browser', { bindingId, action: 'navigate', url: pageUrl });
  assert.equal(navigated.isError, undefined, textOf(navigated));
  const page = await call('canvas_browser', { bindingId, action: 'get_page_text' });
  assert.equal(page.isError, undefined, textOf(page));
  assert.match(textOf(page), /OPENKINO_BROWSER_SMOKE_MARKER/);
  console.log('OpenKino browser Electron smoke: PASS');
} finally {
  server.close();
  app.kill();
}
