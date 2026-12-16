// Disposable production process: all provider requests are mocked and submissions forbidden.
const { app, BrowserWindow, ipcMain, net, safeStorage, dialog, session } = require('electron');
const path = require('node:path');
const { appendFileSync } = require('node:fs');
const root = process.env.STUDIO_DATA_DIR;
app.setAppPath(process.cwd());
app.setPath('appData', root);
app.focus = app.show = BrowserWindow.prototype.focus = BrowserWindow.prototype.moveTop = () => {};
BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive;
safeStorage.isEncryptionAvailable = () => false;
dialog.showMessageBox = async () => {
  throw Error('Unexpected dialog: stop and escalate');
};
dialog.showOpenDialog = async () => {
  throw Error('Unexpected dialog: stop and escalate');
};
dialog.showSaveDialog = async () => {
  throw Error('Unexpected dialog: stop and escalate');
};
app.whenReady().then(() =>
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, done) => {
    appendFileSync(path.join(root, 'blocked-webrequests.log'), details.url + '\n');
    done({ cancel: true });
  }),
);
const catalog = require('../../packages/shared/models/openkino-catalog.snapshot.json');
net.fetch = globalThis.fetch = async (url, init) => {
  const pathname = new URL(url).pathname;
  if (/generations|\/generate|\/jobs|\/tasks/.test(pathname)) {
    appendFileSync(path.join(root, 'forbidden-generation.log'), String(url) + '\n');
    throw Error('Forbidden generation request: ' + url);
  }
  switch (pathname) {
    case '/api/auth/get-session':
      return Response.json({ user: { id: 'local-test', email: 'test@example.invalid' } });
    case '/api/account/wallet':
      return Response.json({ wallet: { available: 1000, reserved: 0, debt: 0 }, subscription: null });
    case '/v1/models':
      return Response.json(catalog);
    case '/v1/quotes': {
      const body = JSON.parse(init.body);
      appendFileSync(path.join(root, 'quotes.jsonl'), JSON.stringify(body) + '\n');
      if (body.prompt === 'quote-error') return new Response('gateway quote rejected', { status: 400 });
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
    default:
      throw Error('Unexpected offline request: ' + url);
  }
};
const register = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) =>
  register(channel, (event, ...args) => {
    const [request] = args;
    if (channel === 'studio:quoteGeneration') appendFileSync(path.join(root, 'quote-ipc.log'), args[1] + '\n');
    if (channel === 'studio:videoEditor' && request.action === 'warm') return { ok: true };
    if (channel === 'agent:invoke' && request.method === 'agentDefaults' && request.source !== 'cloud') return {};
    return handler(event, ...args);
  });
require(path.resolve('dist-electron/main.cjs'));
