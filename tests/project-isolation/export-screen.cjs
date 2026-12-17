// Full Chrome in headless mode has a nonzero window frame. Playwright assumes
// the bundled headless shell has no insets. Give the offscreen content area the
// requested viewport size too, so CDP captures all rows on macOS.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = process.env.STUDIO_DATA_DIR;
assert.equal(path.dirname(root), path.resolve('.local-data'));
assert.equal(process.env.HOME, root);
assert.equal(process.env.PLAYWRIGHT_BROWSERS_PATH, path.join(root, 'browsers'));
const { chromium } = require(path.resolve('packages/film/node_modules/playwright-core'));
const fs = require('node:fs');
const hold = path.join(root, 'hold-render');
const record = stage =>
  fs.appendFileSync(path.join(root, 'browser-timing.jsonl'), JSON.stringify({ at: Date.now(), stage }) + '\n');

async function pauseDrawing() {
  if (!fs.existsSync(hold)) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      reject(Error('Drawing gate timeout'));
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

    fs.writeFileSync(path.join(root, 'paused-render'), '1');
    check();
  });
}

const launch = chromium.launch.bind(chromium);
chromium.launch = async options => {
  assert.equal(options.headless, true);
  record('launch');
  const browser = await launch(options);
  record('ready');
  browser.once('disconnected', () => record('disconnected'));
  const create = browser.newContext.bind(browser);
  browser.newContext = async options => {
    const context = await create(options);
    record('context');
    await pauseDrawing();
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
