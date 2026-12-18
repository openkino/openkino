// Launch the production bundle in a disposable profile without contacting providers or local CLIs.
require('../project-isolation/fixture-network.cjs');
const { app, BrowserWindow, ipcMain, net, safeStorage } = require('electron');
const path = require('node:path');
const { readFileSync, writeFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const root = process.env.STUDIO_DATA_DIR;
app.setAppPath(process.cwd());
assert.ok(path.isAbsolute(root) && !app.isPackaged);
assert.equal(process.env.OPENKINO_E2E_SESSION_FILE, path.join(root, 'session.json'));
assert.equal(
  JSON.parse(readFileSync(process.env.OPENKINO_E2E_SESSION_FILE, 'utf8')).access_token,
  'offline-test-token',
);
assert.equal(root, process.env.HOME);
assert.equal(root, process.env.TMPDIR);
assert.equal(require('node:fs').realpathSync(root), root);
if (process.env.OPENKINO_TEST_NAVIGATION !== '1') app.setActivationPolicy?.('prohibited');
app.setPath('appData', root);
const lock = app.requestSingleInstanceLock.bind(app);
app.requestSingleInstanceLock = (...args) => {
  // Fail before Chromium can forward a launch to any other profile.
  assert.equal(app.getPath('userData'), path.join(root, 'electron'));
  return lock(...args);
};
process.env.OPENKINO_DESKTOP_DISABLE_AUTO_REGISTER = '1';
require('electron').Notification.isSupported = () => false;

app.focus = app.show = BrowserWindow.prototype.focus = BrowserWindow.prototype.moveTop = () => {};
BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive;
safeStorage.isEncryptionAvailable = () => false;
app
  .whenReady()
  .then(() =>
    require('electron').session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (_, done) => done({ cancel: true }),
    ),
  );
const catalog = require('../../packages/shared/models/openkino-catalog.snapshot.json');
// A synthetic confirmation only for the named fixture in this offline process.
let quoted;
require('electron').dialog.showMessageBox = async (_, options) => {
  assert.equal(quoted.model, 'happywan');
  assert.equal(quoted.return_last_frame, true);
  assert.match(options.detail, /12[.]3 credits/);
  writeFileSync(path.join(root, 'mock-confirmation.json'), JSON.stringify({ options, mockResponse: 1 }));
  return { response: 1 };
};
const request = globalThis.fetch;
net.fetch = globalThis.fetch = async (url, init) => {
  const target = new URL(url);
  if (
    target.hostname === '127.0.0.1' &&
    target.origin === globalThis.routing?.studioOrigin &&
    target.pathname.startsWith('/api/projects')
  ) {
    return request(url, { ...init, redirect: 'error' });
  }
  switch (target.pathname) {
    case '/api/auth/get-session':
      return Response.json({ user: { id: 'local-test', email: 'test@example.invalid' } });
    case '/api/account/wallet':
      return Response.json({ wallet: { available: 1000, reserved: 0, debt: 0 }, subscription: null });
    case '/v1/models':
      return Response.json(catalog);
    case '/v1/quotes': {
      quoted = JSON.parse(init.body);
      assert.equal(quoted.prompt, 'Offline tail frame fixture');
      return Response.json({
        credits: 12.3,
        breakdown: {
          unit_credits: 2.46,
          quantity: 5,
          input_seconds: 0,
          input_billing: 'input',
          reference_count: 0,
          reference_credits: 0,
          markup_bps: 10000,
          internal_units: 123,
        },
      });
    }
    case '/v1/videos/generations': {
      assert.deepEqual(JSON.parse(init.body), quoted);
      const result = {
        status: 'completed',
        data: [{ url: 'https://cdn.example.com/clip.mp4' }],
        last_frame_url: 'https://cdn.example.com/tail.png',
      };
      writeFileSync(path.join(root, 'mock-result.json'), JSON.stringify({ quoted, result }));
      return Response.json(result);
    }
    case '/clip.mp4':
      return new Response(readFileSync(path.join(root, 'clip.mp4')), { headers: { 'Content-Type': 'video/mp4' } });
    case '/tail.png':
      return new Response(readFileSync(path.join(root, 'tail.png')), { headers: { 'Content-Type': 'image/png' } });
    default:
      throw Error('Unexpected offline request: ' + url);
  }
};
const register = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) =>
  register(channel, (event, ...args) => {
    const [request] = args;
    if (channel === 'studio:videoEditor' && request.action === 'warm') return { ok: true };
    // Home probes installed CLIs. Leave the panel’s actual prepareChat IPC and Pi runtime intact.
    if (channel === 'agent:invoke' && request.method === 'agentDefaults' && request.source !== 'cloud') return {};
    return handler(event, ...args);
  });
if (process.env.OPENKINO_TEST_NAVIGATION === '1') {
  try {
    require('../project-isolation/desktop-host.cjs');
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
} else require(path.resolve('dist-electron/main.cjs'));
