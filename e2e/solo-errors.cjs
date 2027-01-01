// Things going wrong must never be silent: an uncaught error, an unhandled promise rejection and a lost
// WebGL context each have to put up the "Something went wrong" card with a working Reload button, and be
// listed in window.__nd.errors. Saves e2e/out/problem-card.png.
//
// Usage: node e2e/solo-errors.cjs

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, run } = require('./lib/harness.cjs');
const { waitForScreen, readErrors } = require('./lib/game.cjs');

run(async ({ browser, url }) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // This test provokes page errors on purpose, so it cannot use withPage (which fails on any).
  const context = await browser.newContext({ viewport: { width: 750, height: 340 }, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'load' });
    await waitForScreen(page, 'home');
    const card = page.locator('.nd-problem');
    assert.equal(await card.count(), 0, 'no card on a healthy page');

    // 1. An uncaught error.
    await page.evaluate(
      () =>
        void setTimeout(() => {
          throw new Error('boom from the test');
        }, 0),
    );
    await card.waitFor({ state: 'visible', timeout: 5000 });
    assert.match(await card.innerText(), /Something went wrong/);
    assert.ok(
      (await readErrors(page)).some((e) => e.includes('boom from the test')),
      'the error is recorded',
    );
    await page.screenshot({ path: path.join(OUT_DIR, 'problem-card.png') });
    const box = await card.getByRole('button', { name: 'Reload' }).boundingBox();
    assert.ok(box.height >= 44, 'the Reload button is big enough for a thumb');
    await card.getByRole('button', { name: 'Keep playing' }).click();
    assert.equal(await card.count(), 0, '"Keep playing" closes the card');
    const fps = await page.evaluate(
      () => new Promise((done) => setTimeout(() => done(window.__nd.fps), 700)),
    );
    assert.ok(fps > 0, 'the game loop is still running after the error');

    // 2. A promise nobody caught.
    await page.evaluate(() => void Promise.reject(new Error('nobody caught this')));
    await card.waitFor({ state: 'visible', timeout: 5000 });
    assert.ok((await readErrors(page)).some((e) => e.includes('nobody caught this')));
    await card.getByRole('button', { name: 'Keep playing' }).click();

    // 3. The browser takes the graphics away.
    const lost = await page.evaluate(() => {
      const gl = document.querySelector('#game').getContext('webgl2');
      const extension = gl && gl.getExtension('WEBGL_lose_context');
      if (extension) extension.loseContext();
      return !!extension;
    });
    assert.ok(lost, 'this browser can simulate a lost WebGL context');
    await card.waitFor({ state: 'visible', timeout: 5000 });
    assert.match(await card.innerText(), /graphics/);
    assert.equal(
      await card.getByRole('button', { name: 'Keep playing' }).count(),
      0,
      'lost graphics cannot be played through',
    );
    assert.ok((await readErrors(page)).some((e) => /context lost/i.test(e)));

    // Reload really reloads, and the fresh page is healthy.
    await Promise.all([page.waitForEvent('load'), card.getByRole('button', { name: 'Reload' }).click()]);
    await waitForScreen(page, 'home');
    assert.deepEqual(await readErrors(page), [], 'a reloaded page starts clean');
    assert.equal(await page.locator('.nd-problem').count(), 0);
    console.log(
      'errors: uncaught error, unhandled rejection and lost WebGL context all reported; Reload works',
    );
  } finally {
    await context.close();
  }
});
