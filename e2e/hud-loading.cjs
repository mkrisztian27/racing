// The "Loading..." line of index.html: there while the script is on its way, and gone for good once the
// game is up, when this browser has no WebGL 2, and when the game fails to start.
//
// Usage: node e2e/hud-loading.cjs

'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { OUT_DIR, withPage, run } = require('./lib/harness.cjs');

const PHONE = { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
const line = (page) => page.locator('#boot');

run(async ({ browser, url }) => {
  // The script is held back until the line has been seen.
  await withPage(browser, 'about:blank', PHONE, async (page) => {
    let letGo;
    const held = new Promise((resolve) => (letGo = resolve));
    await page.route('**/assets/index-*.js', async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(`${url}?render=off`, { waitUntil: 'commit' });
    await page.getByText('Loading...', { exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
    await page.screenshot({ path: path.join(OUT_DIR, 'loading-line.png') });
    letGo();
    await page.waitForFunction(() => window.__nd && window.__nd.phase === 'home', null, { timeout: 20_000 });
    assert.equal(await line(page).count(), 0, 'the line is gone once the game is up');
  });
  console.log('ok  shown while loading, gone on the home screen');

  const noWebgl = () => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      return kind === 'webgl2' ? null : real.call(this, kind, ...rest);
    };
  };
  await withPage(
    browser,
    url,
    PHONE,
    async (page) => {
      await page.getByText('No 3D graphics').waitFor({ state: 'visible', timeout: 20_000 });
      assert.equal(await line(page).count(), 0, 'no loading line under the no-WebGL card');
    },
    { initScript: noWebgl },
  );
  console.log('ok  gone under the no-WebGL card');

  // Something the start needs is missing: the game's own error card, and no "Loading..." beside it.
  const context = await browser.newContext(PHONE);
  try {
    await context.addInitScript(() => {
      const real = Element.prototype.append;
      Element.prototype.append = function (...nodes) {
        if (this.id === 'ui') throw new Error('test: nothing can be mounted');
        return real.apply(this, nodes);
      };
    });
    const page = await context.newPage();
    await page.goto(`${url}?render=off`, { waitUntil: 'load' });
    await page.locator('.nd-problem').waitFor({ state: 'visible', timeout: 20_000 });
    assert.equal(await line(page).count(), 0, 'no loading line behind the error card');
  } finally {
    await context.close();
  }
  console.log('ok  gone behind the error card');

  const quiet = await browser.newContext({ ...PHONE, javaScriptEnabled: false });
  try {
    const page = await quiet.newPage();
    await page.goto(url, { waitUntil: 'load' });
    assert.equal(await line(page).isVisible(), false, 'without JavaScript only the noscript text shows');
  } finally {
    await quiet.close();
  }
  console.log('ok  not shown without JavaScript');
});
