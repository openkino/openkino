// Full Chrome in headless mode has a nonzero window frame. Playwright assumes
// the bundled headless shell has no insets. Give the offscreen content area the
// requested viewport size too, so CDP captures all rows on macOS.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = process.env.STUDIO_DATA_DIR;
assert.equal(path.dirname(root), path.resolve('.local-data'));
assert.equal(process.env.HOME, root);
assert.equal(process.env.PLAYWRIGHT_BROWSERS_PATH, path.join(root, 'browsers'));
// The same preload runs in Studio and its isolated render worker. Trace only
// their own children. Process exit and pipe closure can happen separately.
const fs = require('node:fs');
const role = path.basename(process.argv[1] || '') === 'render-worker.mjs' ? 'render' : 'studio';
const record = (stage, fields = {}) =>
  fs.appendFileSync(
    path.join(root, 'browser-timing.jsonl'),
    JSON.stringify({ at: Date.now(), stage, role, pid: process.pid, ...fields }) + '\n',
  );
const processes = require('node:child_process');
const spawn = processes.spawn;
processes.spawn = function (file, args, options) {
  const proc = spawn.call(this, file, args, options);
  const name = path.basename(file);
  const kind =
    name === 'chrome-headless-shell'
      ? 'chrome'
      : args?.[0]?.endsWith('render-worker.mjs')
        ? 'render-worker'
        : name === 'ffmpeg'
          ? args.includes('image2pipe')
            ? 'encoder'
            : args.includes('copy')
              ? 'mux'
              : 'ffmpeg'
          : undefined;
  if (!kind) return proc;
  const info = { kind, child: proc.pid };
  record('spawn', info);
  for (const event of ['exit', 'close']) proc.once(event, (code, signal) => record(event, { ...info, code, signal }));
  if (kind === 'encoder') proc.stdin?.once('finish', () => record('encoderInputEnd', info));
  if (kind === 'chrome') {
    proc.stdout?.once('close', () => record('stdoutClosed', info));
    proc.stderr?.once('close', () => record('stderrClosed', info));
  }
  if (kind === 'render-worker') {
    proc.on('message', message => {
      const { type, phase, done, total } = message;
      if (type === 'progress' && done === total) record('lastFrame', { ...info, done, total });
      else if (type === 'phase') record('phase', { ...info, phase });
      else if (type === 'done' || type === 'failed') record('workerReply', { ...info, status: type });
    });
  }
  return proc;
};
const net = require('node:net');
const serverClose = net.Server.prototype.close;
net.Server.prototype.close = function (...args) {
  if (role === 'render') {
    record('serverClosing');
    this.once('close', () => record('serverClosed'));
  }
  return serverClose.apply(this, args);
};
require('node:module').syncBuiltinESMExports();
const { chromium } = require(path.resolve('packages/film/node_modules/playwright-core'));

async function pause(boundary) {
  const hold = path.join(root, 'hold-' + boundary);
  if (!fs.existsSync(hold)) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      reject(Error(boundary + ' gate timeout'));
    }, 30000);
    const watcher = fs.watch(root, check);

    function stop() {
      clearTimeout(timer);
      watcher.close();
    }

    function check() {
      if (!fs.existsSync(hold)) {
        stop();
        resolve();
      }
    }

    fs.writeFileSync(path.join(root, 'paused-' + boundary), '1');
    check();
  });
}

const launch = chromium.launch.bind(chromium);
chromium.launch = async options => {
  assert.equal(options.headless, true);
  record('launch');
  const browser = await launch(options);
  record('ready');
  const close = browser.close.bind(browser);
  browser.close = async (...args) => {
    record('closing');
    await close(...args);
    record('closed');
    // Delay only the completion signal after Playwright's real shutdown.
    // No frame, media process, output file or host response is synthesized.
    if (role === 'render' && fs.existsSync(path.join(root, 'hold-close'))) {
      record('cleanupHeld');
      await pause('close');
      record('cleanupReleased');
    }
  };
  browser.once('disconnected', () => record('disconnected'));
  if (role === 'studio' && fs.existsSync(path.join(root, 'hold-studio'))) {
    // A real browser was launched but Studio has not received it yet.
    process.once('message', async message => {
      assert.equal(message.type, 'quit');
      record('quitReceived');
      const host = await import(path.resolve('packages/film/src/host.mjs'));
      await assert.rejects(host.launch(), /Studio is stopping/);
      record('launchDenied');
      fs.writeFileSync(path.join(root, 'checked-studio'), '1');
    });
    await pause('studio');
    record('startupReleased');
  }
  let contextIndex = 0;
  const create = browser.newContext.bind(browser);
  browser.newContext = async options => {
    const context = await create(options);
    const info = { index: ++contextIndex };
    record('context', info);
    const closeContext = context.close.bind(context);
    context.close = async (...args) => {
      record('contextClosing', info);
      await closeContext(...args);
      record('contextClosed', info);
    };
    context.once('close', () => record('contextGone', info));
    await pause('render');
    record('drawing');
    context.on('page', page => {
      const resize = page.setViewportSize.bind(page);
      page.setViewportSize = async size => {
        await resize(size);
        const cdp = await context.newCDPSession(page);
        try {
          const { windowId } = await cdp.send('Browser.getWindowForTarget');
          await cdp.send('Browser.setContentsSize', { windowId, ...size });
        } finally {
          await cdp.detach();
        }
      };
    });
    return context;
  };
  return browser;
};
