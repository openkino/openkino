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
const launch = chromium.launch.bind(chromium);
chromium.launch = async options => {
  assert.equal(options.headless, true);
  const browser = await launch(options);
  const create = browser.newContext.bind(browser);
  browser.newContext = async options => {
    const context = await create(options);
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
