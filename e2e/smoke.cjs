// Smoke test: the built site boots to its home screen in a laptop-sized window and on a phone, draws the
// menu backdrop with WebGL 2, follows the screen when the phone is turned, finds all of its files under a
// sub-path, and reports no errors.
//
// Usage: npm run e2e        Screenshots land in e2e/out/.

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, loadPlaywright, withPage, canvasCoverage, run } = require('./lib/harness.cjs');

const BACKGROUND = [7, 10, 26]; // #070a1a
const MAX_PIXEL_RATIO = 2;

/** Runs in the page: what the test needs to know about the screen and the canvas. */
function readScreen(maxPixelRatio) {
  const canvas = document.querySelector('#game');
  const ratio = Math.min(window.devicePixelRatio, maxPixelRatio);
  const hook = window.__nd;
  return {
    hook: hook ? { phase: hook.phase, fps: hook.fps, webgl2: hook.webgl2, errors: [...hook.errors] } : null,
    title: document.title,
    view: `${window.innerWidth}x${window.innerHeight} at ${window.devicePixelRatio}x`,
    buffer: `${canvas.width}x${canvas.height}`,
    // The canvas fills the window. Its drawing buffer follows, at a pixel ratio of at most the cap; the
    // renderer may draw at a lower resolution than that to keep the frame rate up, but never at none.
    fits:
      canvas.clientWidth === window.innerWidth &&
      canvas.clientHeight === window.innerHeight &&
      canvas.width > 0 &&
      canvas.height > 0 &&
      canvas.width <= Math.ceil(canvas.clientWidth * ratio) &&
      canvas.height <= Math.ceil(canvas.clientHeight * ratio) &&
      Math.abs(canvas.width / canvas.height - canvas.clientWidth / canvas.clientHeight) < 0.05,
  };
}

/** Checks what is on screen right now, saves a screenshot, and returns a one-line summary. */
async function checkScreen(page, name) {
  // The test hook appears at boot; a measured frame rate proves that frames are being drawn.
  await page.waitForFunction(() => window.__nd && window.__nd.fps > 0, null, { timeout: 20_000 });

  // After a change of screen size the canvas gets a moment to follow.
  let screen = await page.evaluate(readScreen, MAX_PIXEL_RATIO);
  for (let attempt = 0; attempt < 50 && !screen.fits; attempt++) {
    await page.waitForTimeout(100);
    screen = await page.evaluate(readScreen, MAX_PIXEL_RATIO);
  }
  assert.ok(
    screen.fits,
    `${name}: a drawing buffer of ${screen.buffer} does not fit a screen of ${screen.view}`,
  );
  assert.equal(screen.hook.webgl2, true, `${name}: window.__nd.webgl2 should be true`);
  assert.equal(screen.hook.phase, 'home', `${name}: the game should open on the home screen`);
  assert.deepEqual(screen.hook.errors, [], `${name}: window.__nd.errors`);
  assert.equal(screen.title, 'Nebula Dash', `${name}: page title`);

  await page.screenshot({ path: path.join(OUT_DIR, `${name}.png`) });
  const drawn = (await canvasCoverage(page, BACKGROUND)) * 100;
  assert.ok(drawn > 2, `${name}: the canvas is blank (${drawn.toFixed(1)}% of it is drawn on)`);

  return `${name}: ${screen.view}, buffer ${screen.buffer}, ${screen.hook.fps} fps, ${drawn.toFixed(0)}% of the canvas drawn on`;
}

/** Every file the page links to, and every icon in its manifest, must load from where the page is served. */
async function checkLinkedFiles(page) {
  const failures = await page.evaluate(async () => {
    const urls = [...document.querySelectorAll('link[href], script[src]')].map(
      (element) => element.href || element.src,
    );
    const manifestUrl = document.querySelector('link[rel="manifest"]').href;
    const manifest = await (await fetch(manifestUrl)).json();
    for (const icon of manifest.icons) urls.push(new URL(icon.src, manifestUrl).href);
    urls.push(new URL(manifest.start_url, manifestUrl).href);

    const failed = [];
    const home = new URL('.', document.baseURI).href;
    for (const url of new Set(urls)) {
      if (!url.startsWith(home)) {
        failed.push(`${url} is outside ${home}`);
        continue;
      }
      const response = await fetch(url);
      if (!response.ok) failed.push(`${url} answered ${response.status}`);
    }
    return failed;
  });
  assert.deepEqual(failures, [], 'linked files');
}

run(async ({ browser, url }) => {
  const { devices } = loadPlaywright();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  await withPage(browser, url, { viewport: { width: 1280, height: 720 } }, async (page) => {
    console.log(await checkScreen(page, 'laptop'));
    await checkLinkedFiles(page);
  });

  await withPage(browser, url, devices['iPhone 14 landscape'], async (page) => {
    const ratio = await page.evaluate(() => window.devicePixelRatio);
    assert.ok(ratio > MAX_PIXEL_RATIO, 'the phone check needs a device with a pixel ratio above the cap');
    console.log(await checkScreen(page, 'phone-landscape'));
    // Turn the phone: the canvas has to follow without a reload.
    await page.setViewportSize(devices['iPhone 14'].viewport);
    console.log(await checkScreen(page, 'phone-portrait'));
  });
});
