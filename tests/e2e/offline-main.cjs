// Launch the production bundle in a disposable profile without contacting providers or local CLIs.
const { app, BrowserWindow, ipcMain, net, safeStorage } = require('electron');
const path = require('node:path');
const root = process.env.STUDIO_DATA_DIR;
app.setAppPath(process.cwd());
app.setPath('appData', root);
app.focus = app.show = BrowserWindow.prototype.focus = BrowserWindow.prototype.moveTop = () => {};
BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive;
safeStorage.isEncryptionAvailable = () => false;
app.whenReady().then(() => require('electron').session.defaultSession.webRequest.onBeforeRequest(
  {urls: ['http://*/*', 'https://*/*']}, (_, done) => done({cancel: true})));
const catalog = require('../../packages/shared/models/openkino-catalog.snapshot.json');
net.fetch = globalThis.fetch = async url => {
  switch (new URL(url).pathname) {
    case '/api/auth/get-session': return Response.json({user: {id: 'local-test', email: 'test@example.invalid'}});
    case '/api/account/wallet': return Response.json({wallet: {available: 1000, reserved: 0, debt: 0}, subscription: null});
    case '/v1/models': return Response.json(catalog);
    default: throw Error('Unexpected offline request: ' + url);
  }
};
const register = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => register(channel, (event, ...args) => {
  const [request] = args;
  if (channel === 'studio:videoEditor' && request.action === 'warm') return {ok: true};
  // Home probes installed CLIs. Leave the panel’s actual prepareChat IPC and Pi runtime intact.
  if (channel === 'agent:invoke' && request.method === 'agentDefaults' && request.source !== 'cloud') return {};
  return handler(event, ...args);
});
require(path.resolve('dist-electron/main.cjs'));
