// Things going wrong must never be silent, and must never cost the player more than they have to.
//
//   1. Errors that are not the game's (scripts a chat app's browser injects, "Script error.") are recorded
//      in window.__nd.errors and nothing else happens: no card over the game.
//   2. The game's own uncaught error or unhandled rejection puts up "Something went wrong" with Reload and
//      "Keep playing"; after "Keep playing" the next errors are only recorded for a while.
//   3. A host is told what a reload costs, and carrying on is the button that stands out.
//   4. A lost WebGL context shows a calm note that goes away when the graphics come back; Reload is only
//      offered when they have stayed away for about 8 s, and that card goes away too if they return.
//   5. A browser without WebGL 2 gets the sentence that says so, and can still open the menus.
//   6. A page older than the site (the multiplayer file is gone) is told to reload, as host and as guest.
// Saves e2e/out/problem-card.png.
//
// Usage: node e2e/solo-errors.cjs

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, run } = require('./lib/harness.cjs');
const { act, gameUrl, waitForScreen, readErrors } = require('./lib/game.cjs');

/** Serves two small script files from the game's own address, as if they were part of the build. */
async function serveOwnScripts(context) {
  await context.route('**/assets/e2e-own-error.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: 'setTimeout(() => { throw new Error("boom from the game"); }, 0);',
    }),
  );
  await context.route('**/assets/e2e-own-rejection.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: 'Promise.reject(new Error("the game did not catch this"));',
    }),
  );
}

function runOwnScript(page, name) {
  return page.evaluate((file) => {
    const script = document.createElement('script');
    script.src = new URL(`assets/${file}`, document.baseURI).href;
    document.head.append(script);
  }, name);
}

async function waitForError(page, text) {
  await page.waitForFunction((want) => window.__nd.errors.some((e) => e.includes(want)), text, {
    timeout: 5000,
  });
}

run(async ({ browser, url }) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // This test provokes page errors on purpose, so it cannot use withPage (which fails on any).
  const context = await browser.newContext({ viewport: { width: 750, height: 340 }, deviceScaleFactor: 1 });
  try {
    await serveOwnScripts(context);
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'load' });
    await waitForScreen(page, 'home');
    const card = page.locator('.nd-problem');
    assert.equal(await card.count(), 0, 'no card on a healthy page');

    // 1. Errors from outside the game: recorded, and that is all.
    await page.evaluate(
      () =>
        void setTimeout(() => {
          throw new Error('boom from an injected script');
        }, 0),
    );
    await waitForError(page, 'boom from an injected script');
    await page.evaluate(() => {
      window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.', filename: '', lineno: 0 }));
      void Promise.reject(new Error('an injected script did not catch this'));
      void Promise.reject('not even an Error');
    });
    await waitForError(page, 'Script error.');
    await waitForError(page, 'an injected script did not catch this');
    await waitForError(page, 'not even an Error');
    await page.waitForTimeout(300);
    assert.equal(await card.count(), 0, 'errors that are not the game\'s put up no card');

    // 2. The game's own unhandled rejection.
    await runOwnScript(page, 'e2e-own-rejection.js');
    await card.waitFor({ state: 'visible', timeout: 5000 });
    assert.match(await card.innerText(), /Something went wrong/);
    assert.ok((await readErrors(page)).some((e) => e.includes('the game did not catch this')));
    await page.screenshot({ path: path.join(OUT_DIR, 'problem-card.png') });
    const box = await card.getByRole('button', { name: 'Reload' }).boundingBox();
    assert.ok(box.height >= 44, 'the Reload button is big enough for a thumb');
    await card.getByRole('button', { name: 'Keep playing' }).click();
    assert.equal(await card.count(), 0, '"Keep playing" closes the card');
    const fps = await page.evaluate(
      () => new Promise((done) => setTimeout(() => done(window.__nd.fps), 700)),
    );
    assert.ok(fps > 0, 'the game loop is still running after the error');

    // The player chose to carry on: the next error is recorded without asking again at once.
    await runOwnScript(page, 'e2e-own-error.js');
    await waitForError(page, 'boom from the game');
    await page.waitForTimeout(300);
    assert.equal(await card.count(), 0, 'no second card right after "Keep playing"');

    // The game's own uncaught error, on a fresh page.
    await page.reload({ waitUntil: 'load' });
    await waitForScreen(page, 'home');
    await runOwnScript(page, 'e2e-own-error.js');
    await card.waitFor({ state: 'visible', timeout: 5000 });
    assert.match(await card.innerText(), /Something went wrong/);
    assert.equal(await card.locator('button').first().innerText(), 'Reload');

    // Reload really reloads, and the fresh page is healthy.
    await Promise.all([page.waitForEvent('load'), card.getByRole('button', { name: 'Reload' }).click()]);
    await waitForScreen(page, 'home');
    assert.deepEqual(await readErrors(page), [], 'a reloaded page starts clean');
    assert.equal(await card.count(), 0);

    // 3. A host: reloading would end the room, so the card says so and leads with carrying on.
    await page.goto(gameUrl(url, { transport: 'local', host: 1, render: 'off' }), { waitUntil: 'load' });
    await waitForScreen(page, 'lobby');
    await runOwnScript(page, 'e2e-own-error.js');
    await card.waitFor({ state: 'visible', timeout: 5000 });
    assert.match(await card.innerText(), /closes your room/);
    assert.equal(await card.locator('button').first().innerText(), 'Keep playing');
    await card.getByRole('button', { name: 'Keep playing' }).click();
    assert.equal((await page.evaluate(() => window.__nd.state().mode)), 'host', 'the room is still there');

    // 4. The browser takes the graphics away, and gives them back.
    await page.goto(url, { waitUntil: 'load' });
    await waitForScreen(page, 'home');
    const notice = page.locator('.nd-notice');
    const lost = await page.evaluate(() => {
      const gl = document.querySelector('#game').getContext('webgl2');
      window.__lose = gl && gl.getExtension('WEBGL_lose_context');
      if (window.__lose) window.__lose.loseContext();
      return !!window.__lose;
    });
    assert.ok(lost, 'this browser can simulate a lost WebGL context');
    await notice.waitFor({ state: 'visible', timeout: 5000 });
    assert.match(await notice.innerText(), /Graphics are restarting/);
    assert.equal(await card.count(), 0, 'lost graphics put up no card while they may come back');
    assert.ok((await readErrors(page)).some((e) => /context lost/i.test(e)));
    await page.evaluate(() => window.__lose.restoreContext());
    await notice.waitFor({ state: 'detached', timeout: 5000 });
    assert.equal(await card.count(), 0);
    assert.ok((await readErrors(page)).some((e) => /context restored/i.test(e)));
    const drawing = await page.evaluate(
      () => new Promise((done) => setTimeout(() => done(window.__nd.fps), 700)),
    );
    assert.ok(drawing > 0, 'the game loop runs on after the graphics came back');

    // They stay away: after about 8 s Reload is offered, next to carrying on.
    await page.evaluate(() => window.__lose.loseContext());
    await notice.waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(5000);
    assert.equal(await card.count(), 0, 'no card after 5 s');
    await card.waitFor({ state: 'visible', timeout: 6000 });
    assert.match(await card.innerText(), /graphics/);
    assert.equal(await card.getByRole('button', { name: 'Reload' }).count(), 1);
    assert.equal(await card.getByRole('button', { name: 'Keep playing' }).count(), 1);
    assert.equal(await notice.count(), 0, 'the note made way for the card');
    // And when they do come back late, the card goes away by itself.
    await page.evaluate(() => window.__lose.restoreContext());
    await card.waitFor({ state: 'detached', timeout: 5000 });

    // 6. A page that is older than the site: the file with the multiplayer code is gone.
    await page.goto(url, { waitUntil: 'load' });
    await waitForScreen(page, 'home');
    await page.route('**/*.js', (route) => route.abort());
    await act(page, 'createRoom');
    await card.waitFor({ state: 'visible', timeout: 15_000 });
    assert.match(await card.innerText(), /The game was updated/);
    assert.match(await card.innerText(), /Reload the page to play with friends/);
    assert.equal(await card.getByRole('button', { name: 'Reload' }).count(), 1);
    await card.getByRole('button', { name: 'Not now' }).click();
    assert.equal(await page.evaluate(() => window.__nd.phase), 'home');
    await page.unroute('**/*.js');

    await page.goto(gameUrl(url, { r: 'ABCDE' }), { waitUntil: 'load' });
    await waitForScreen(page, 'join');
    await page.route('**/*.js', (route) => route.abort());
    await act(page, 'joinRoom', 'ABCDE');
    const joinCard = page.locator('.nd-join');
    await page.waitForFunction(() => window.__nd.state().net.state === 'failed', null, { timeout: 15_000 });
    assert.match(await joinCard.innerText(), /The game was updated\. Reload the page to play with friends\./);
    assert.equal(await joinCard.getByRole('button', { name: 'Reload' }).isVisible(), true);
    assert.equal(await joinCard.getByRole('button', { name: 'Try again' }).isVisible(), false);
    assert.equal(await card.count(), 0, 'the join card says it itself');
    await page.unroute('**/*.js');
    await Promise.all([page.waitForEvent('load'), joinCard.getByRole('button', { name: 'Reload' }).click()]);
    await waitForScreen(page, 'join');
  } finally {
    await context.close();
  }

  // 5. No WebGL 2 at all: the sentence that says so, and the menus still open.
  const bare = await browser.newContext({ viewport: { width: 750, height: 340 }, deviceScaleFactor: 1 });
  try {
    await bare.addInitScript(() => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return kind === 'webgl2' ? null : real.call(this, kind, ...rest);
      };
    });
    const page = await bare.newPage();
    await page.goto(url, { waitUntil: 'load' });
    const card = page.locator('.nd-problem');
    await card.waitFor({ state: 'visible', timeout: 10_000 });
    assert.match(await card.innerText(), /needs WebGL 2/);
    assert.equal(await page.evaluate(() => window.__nd.webgl2), false);
    await card.getByRole('button', { name: 'Open the menus anyway' }).click();
    assert.equal(await card.count(), 0);
    await waitForScreen(page, 'home');
  } finally {
    await bare.close();
  }

  console.log(
    'errors: foreign errors only recorded; own errors show the card; a host is warned; lost graphics ' +
      'restart without a card; no WebGL 2 and an outdated page are explained',
  );
});
