// Installed from outside the signed package, in an owned disposable process.
const E = require('electron'),
  { app, BrowserWindow, net, safeStorage, ipcMain } = E;
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const home = process.env.HOME,
  config = JSON.parse(process.env.JOURNEY);
const { dir, scenario, i } = config;
const spec = require('./cases-v1.json');
const o = {
  isolation: { externalFetch: 'blocked', nativeDialogs: 'disabled', localSession: true },
  scenario,
  i,
  at: Date.now(),
  ipc: [],
  wire: [],
  blocked: [],
  steps: [],
  errors: [],
};
const save = () => fs.writeFileSync(path.join(dir, 'host.json'), JSON.stringify(o, null, 2));
const wait = t => new Promise(r => setTimeout(r, t));
exports.isolate = () => {
  assert(app.isPackaged);
  assert.equal(process.env.TMPDIR, home);
  assert.equal(process.env.STUDIO_DATA_DIR, home);
  assert.equal(fs.realpathSync(home), home);
  assert.match(path.basename(home), /^kino-journey-/);
  require('../../tests/project-isolation/fixture-network.cjs');
  app.setActivationPolicy('prohibited');
  app.setPath('appData', home);
  app.setPath('home', home);
  app.setPath('sessionData', path.join(home, 'electron'));
  const lock = app.requestSingleInstanceLock.bind(app);
  app.requestSingleInstanceLock = (...a) => {
    assert.equal(app.getPath('userData'), path.join(home, 'electron'));
    return lock(...a);
  };
  app.setAsDefaultProtocolClient = () => {
    throw Error('Protocol registration forbidden');
  };
  app.focus = app.show = () => {};
  E.Notification.isSupported = () => false;
  E.shell.openExternal = async () => {
    throw Error('External navigation');
  };
  safeStorage.isEncryptionAvailable = () => false;
  for (const method of ['focus', 'moveTop', 'show', 'showInactive', 'restore'])
    BrowserWindow.prototype[method] = () => {};
  const hidden = Object.defineProperty(Object.create(E), 'BrowserWindow', {
    value: new Proxy(BrowserWindow, {
      construct(target, [options]) {
        const win = new target({
          ...options,
          show: false,
          width: 1512,
          height: 949,
          useContentSize: true,
          webPreferences: { ...options.webPreferences, backgroundThrottling: false },
        });
        if (options.webPreferences?.preload?.endsWith('/preload.cjs')) observe(win);
        return win;
      },
    }),
  });
  const Module = require('node:module'),
    load = Module._load;
  Module._load = function (name, ...args) {
    return name === 'electron' ? hidden : load.call(this, name, ...args);
  };
  app.on('session-created', s =>
    s.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, done) => {
      o.blocked.push(new URL(d.url).pathname);
      done({ cancel: true });
    }),
  );
  E.dialog.showErrorBox = (title, msg) => {
    console.error(title, msg);
    app.exit(1);
  };
  net.fetch = globalThis.fetch = async url => {
    const u = new URL(url),
      k = u.pathname;
    o.blocked.push(k);
    if (k === '/api/auth/get-session')
      return Response.json({ user: { id: 'local-test', email: 'test@example.invalid' } });
    if (k === '/api/account/wallet')
      return Response.json({ wallet: { available: 0, reserved: 0, debt: 0 }, subscription: null });
    if (k === '/v1/models')
      return Response.json(require('../../packages/shared/models/openkino-catalog.snapshot.json'));
    return new Response(null, { status: 503 });
  };
  const register = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, handler) =>
    register(channel, async (e, ...args) => {
      const [req] = args;
      const row = {
        at: Date.now(),
        channel,
        method: req?.method,
        action: req?.action,
        intent: req?.intent,
        pid: req?.projectId,
        cid: req?.chatId,
      };
      o.ipc.push(row);
      if (channel === 'studio:videoEditor' && req.action === 'warm') return { ok: true };
      if (channel === 'agent:invoke' && req.method === 'agentDefaults' && req.source !== 'cloud') return {};
      try {
        return await handler(e, ...args);
      } catch (err) {
        row.error = err.message;
        throw err;
      }
    });
  return true;
};
let observe;
exports.install = api => {
  const acp = require('./journey-acp.cjs')({ api, config, spec, o, save, wait });
  api.probe(async cli => ({ available: cli === 'codex', detail: 'offline' }));
  const load = api.PlatformService.prototype.load;
  api.PlatformService.prototype.load = async function (...a) {
    await load.apply(this, a);
    this.session = { userId: 'local-test', email: 'test@example.invalid', token: 'offline-test-token' };
  };
  observe = win => {
    console.error('observing', win.id, win.isVisible());
    win.webContents.once('did-finish-load', async () => {
      try {
        await wait(1300);
        o.packaged = app.isPackaged;
        o.hidden = !win.isVisible();
        o.gpu = app.getGPUFeatureStatus();
        o.electron = process.versions.electron;
        await require('./journey-ui.cjs')({ api, config, spec, o, save, wait, win, home, acp });
        await api.store().flush();
        save();
        app.exit(0);
      } catch (err) {
        console.error(err);
        o.errors.push(err.stack);
        save();
        app.exit(1);
      }
    });
  };
  return true;
};
