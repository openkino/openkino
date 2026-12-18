/* global center */
const { app, BrowserWindow, contentTracing } = require('electron');
const { desktopDeadline } = require('./desktop-deadline.cjs');
const { assertViewport, viewportOverride, staticFrame } = require('./presentation.cjs');
const fs = require('node:fs'),
  path = require('node:path');
const { root, name, dir, test, scale, xvfb } = JSON.parse(process.env.CASE);
app.setActivationPolicy?.('prohibited');
app.setPath('sessionData', app.getPath('userData'));
const blocked = [];
app.on('session-created', s =>
  s.webRequest.onBeforeRequest((d, cb) => {
    const cancel = !/^(file:|blob:|data:|about:)/.test(d.url);
    if (cancel) blocked.push({ method: d.method, at: Date.now() });
    cb({ cancel });
  }),
);
if (test.phaseB)
  globalThis.fetch = async () => {
    blocked.push({ method: 'fetch', at: Date.now() });
    throw Error('Offline only');
  };
const wait = t => new Promise(r => setTimeout(r, t));
const dump = (file, v) => fs.writeFileSync(path.join(dir, file), Buffer.isBuffer(v) ? v : JSON.stringify(v));
const errors = [];

async function runTest() {
  const bench = test.phaseB ? await require('./phase-b-main.cjs')({ root, name, dir, test, dump }) : null;
  if (bench) bench.o.blocked = blocked;
  const [width, height] = test.viewport;
  const win = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    ...(process.platform === 'win32' ? { frame: false } : { titleBarStyle: 'hiddenInset' }),
    backgroundColor: '#080808',
    webPreferences: {
      ...(bench ? { preload: path.join(__dirname, 'phase-b-preload.cjs') } : {}),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: true,
      backgroundThrottling: false,
      webSecurity: true,
    },
  });
  // Windows may clamp the initial bounds to a small CI display. Size the
  // actual client area before loading the app, without rescaling its pixels.
  if (process.platform === 'win32') win.setMenu(null);
  const fits = () => {
    const [w, h] = win.getContentSize();
    return w === width && h === height;
  };
  if (!fits()) {
    win.setMinimumSize(width, height);
    win.setContentSize(width, height);
  }
  const client = win.getContentSize();
  const override = viewportOverride(process.platform, client, test.viewport, scale);
  // A hidden X11 window may only present one frame per second even with
  // backgroundThrottling off. Map on the job's own Xvfb before loading.
  if (xvfb === true && process.platform === 'linux') win.showInactive();
  const w = win.webContents,
    dbg = w.debugger;
  bench?.attach(w);
  dbg.attach('1.3');
  const c = (m, p) => dbg.sendCommand(m, p);
  const run = (fn, ...a) =>
    w.executeJavaScript(typeof fn === 'string' ? fn : '(' + fn.toString() + ')(...' + JSON.stringify(a) + ')');
  let layers = [];
  dbg.on('message', (_, m, p) => {
    if (m === 'LayerTree.layerTreeDidChange' && p.layers) layers = p.layers;
    if (m === 'Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description?.slice(0, 350));
  });
  w.on('will-attach-webview', (_, pref) => {
    pref.nodeIntegration = false;
    pref.sandbox = true;
    pref.contextIsolation = true;
  });
  console.log('loading');
  await win.loadFile(path.join(root, name, 'index.html'), { query: { test: JSON.stringify(test) } });
  console.log('loaded');
  if (override) await c('Emulation.setDeviceMetricsOverride', override);
  await c('Runtime.enable');
  await c('LayerTree.enable');
  await c('Emulation.setFocusEmulationEnabled', { enabled: true });
  await wait(850);
  const png = async (file, rect, { afterPaint = false } = {}) => {
    // Static UI evidence must include the latest DOM update, even when a
    // software compositor takes longer than the initial input delay. Never
    // wait for a particular pixel result or delay the continuous paint trace.
    if (afterPaint) await staticFrame(w, run);
    const area = rect ?? (override ? { x: 0, y: 0, width, height } : undefined);
    const im = await w.capturePage(area, { stayHidden: true, stayAwake: true });
    dump(file + '.png', im.toPNG({ scaleFactor: im.getScaleFactors().at(-1) }));
    return im;
  };
  const env = await run(() => {
    const q = s => document.querySelector(s),
      qa = s => [...document.querySelectorAll(s)],
      rect = e => {
        if (typeof e === 'string') e = q(e);
        if (!e) return null;
        let { x, y, width, height } = e.getBoundingClientRect();
        return [x, y, width, height];
      };
    const center = s => {
      const [x, y, w, h] = rect(s);
      return [x + w / 2, y + h / 2];
    };
    Object.assign(window, { q, qa, rect, center });
    return {
      visibility: document.visibilityState,
      viewport: [innerWidth, innerHeight],
      dpr: devicePixelRatio,
      locale: document.documentElement.lang,
      canvas: rect('.canvas'),
    };
  });
  if (xvfb && env.visibility !== 'visible') throw Error('Xvfb window was not mapped');
  Object.assign(env, {
    client,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    gpu: app.getGPUFeatureStatus(),
    errors,
  });
  dump('env.json', env);
  assertViewport(env, test.viewport, scale);
  const mouse = async (type, x, y, buttons = 0) => {
    await c('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      buttons,
      button: type === 'mouseMoved' && !buttons ? 'none' : 'left',
      clickCount: type === 'mouseMoved' ? 0 : 1,
    });
    await wait(32);
  };
  const move = (x, y, b) => mouse('mouseMoved', x, y, b),
    down = (x, y) => mouse('mousePressed', x, y, 1),
    up = (x, y) => mouse('mouseReleased', x, y);
  const click = async (x, y) => {
    if (typeof x === 'string') [x, y] = await run(s => center(s), x);
    await move(x, y);
    await down(x, y);
    await up(x, y);
    await wait(125);
  };
  const key = async (key, code, modifiers = 0) => {
    for (const type of ['rawKeyDown', 'keyUp'])
      await c('Input.dispatchKeyEvent', { type, key, windowsVirtualKeyCode: code, modifiers });
    await wait(45);
  };
  const drive = require(
    test.id.startsWith('R04')
      ? './marquee.cjs'
      : test.id.startsWith('R06')
        ? './turns.cjs'
        : test.id.startsWith('R07')
          ? './reading.cjs'
          : bench
            ? './phase-b-window.cjs'
            : test.id.startsWith('R10')
              ? './composer.cjs'
              : test.id.startsWith('R05')
                ? './video.cjs'
                : './paint.cjs',
  );
  try {
    await drive({
      test,
      bench,
      run,
      c,
      w,
      wait,
      png,
      dump,
      click,
      move,
      down,
      up,
      key,
      dir,
      contentTracing,
      beginDrain,
      layers: () => layers,
    });
  } finally {
    env.blocked = blocked;
    dump('env.json', env);
    await bench?.close();
  }
}

const beginDrain = desktopDeadline(phase => {
  console.error('Desktop timeout during ' + phase);
  app.exit(2);
});
app
  .whenReady()
  .then(runTest)
  .then(
    () => app.exit(0),
    e => {
      console.error(e);
      app.exit(1);
    },
  );
