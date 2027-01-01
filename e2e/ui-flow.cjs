// The menus behave: buttons call the right actions, a focused name field survives state changes,
// Esc and Enter work, the how-to card offers itself once. Runs on the fake store of tools/ui-preview.
//
// Usage: node e2e/ui-flow.cjs

'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

async function main() {
  const { chromium } = require('playwright');
  const { createServer } = await import('vite');
  const server = await createServer({
    root: ROOT,
    configFile: path.join(ROOT, 'vite.config.ts'),
    cacheDir: path.join(ROOT, 'e2e', 'out', '.vite-ui'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  let browser = null;
  try {
    await server.listen();
    const base = `http://127.0.0.1:${server.httpServer.address().port}/tools/ui-preview/index.html`;
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(String(e)));
    const calls = () => page.evaluate(() => window.__uiPreview.calls.slice());
    const state = () => page.evaluate(() => window.__uiPreview.state());
    const open = async (query) => {
      await page.goto(`${base}?${query}`);
      await page.waitForSelector('.nd-ui');
    };

    // Home: the name field is the same element before and after other state changes, and keeps
    // focus and the half-typed text while the store changes under it.
    await open('screen=home');
    await page.evaluate(() => (window.__nameField = document.querySelector('.nd-home .nd-input')));
    await page.click('.nd-home .nd-input');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Zed');
    await page.click('.nd-pilot[aria-label="Rook"]'); // blur commits the name, the click picks a pilot
    assert.deepEqual((await calls()).slice(-2), [
      'setProfile({"name":"Zed"})',
      'setProfile({"pilot":"rook"})',
    ]);
    await page.click('.nd-home .nd-input');
    await page.keyboard.type('!!');
    await page.evaluate(
      () =>
        window.__uiPreview.state() &&
        document.querySelector('.nd-pilot[aria-label="Pix"]').dispatchEvent(new MouseEvent('click')),
    );
    const field = await page.evaluate(() => {
      const input = document.querySelector('.nd-home .nd-input');
      return {
        same: input === window.__nameField,
        focused: document.activeElement === input,
        value: input.value,
      };
    });
    assert.deepEqual(
      field,
      { same: true, focused: true, value: 'Zed!!' },
      'the focused name field must be left alone',
    );
    assert.equal((await state()).settings.pilot, 'pix');
    await page.keyboard.press('Enter'); // commits (markup characters would be stripped by cleanName)
    assert.equal((await state()).settings.name, 'Zed!!');

    // Settings: opens from home, Esc closes it.
    await page.click('text=Settings');
    await page.waitForSelector('.nd-settings');
    assert.equal(
      await page.evaluate(() => document.querySelector('.nd-layer--screen').inert),
      true,
      'the screen under an overlay is inert',
    );
    await page.click('.nd-settings [role="switch"][aria-label="Reduced motion"]');
    assert.equal((await state()).settings.reducedMotion, true);
    assert.equal(
      await page.evaluate(() => document.querySelector('.nd-ui').classList.contains('nd-ui--calm')),
      true,
    );
    await page.keyboard.press('Escape');
    await page.waitForSelector('.nd-settings', { state: 'detached' });

    // First visit to the solo setup screen offers the how-to card once; closing it records that.
    await open('screen=home&seen=0');
    await page.click('text=Play solo');
    await page.waitForSelector('.nd-how');
    await page.keyboard.press('Enter'); // the primary button has focus on a keyboard device
    await page.waitForSelector('.nd-how', { state: 'detached' });
    assert.equal((await state()).settings.seenHowTo, true);
    await page.click('text=Nebula Cup');
    assert.equal((await state()).room.settings.mode, 'cup');
    await page.click('text=Start the cup');
    assert.equal((await state()).screen, 'loading');

    // Lobby as host: share, settings, kick; as guest: everything read-only.
    await open('screen=lobby&role=host&players=3');
    await page.click('text=Share link');
    await page.waitForSelector('.nd-toast:not([hidden])');
    assert.match(await page.textContent('.nd-toast'), /Link copied/);
    await page.click('.nd-lobby [role="radio"]:has-text("None")');
    assert.equal((await state()).room.settings.fillCpu, false);
    // Removing someone asks first (e2e/ui-fixes.cjs looks at that closely).
    await page.click('.nd-seat__btn[aria-label="Remove Captain Zoom"]');
    assert.equal((await state()).room.players.length, 3);
    await page.click('.nd-remove button.nd-remove__yes');
    assert.equal((await state()).room.players.length, 2);
    await open('screen=lobby&role=guest&players=3');
    assert.equal(
      await page.locator('.nd-lobby .nd-seg__opt:enabled, .nd-lobby .nd-track:enabled').count(),
      0,
      'guests cannot edit race settings',
    );
    assert.equal(await page.locator('.nd-lobby__waiting').isVisible(), true);
    assert.equal(await page.locator('text=Start race').isVisible(), false);

    // Draft: only on my turn can a card be tapped; a taken card cannot.
    await open('screen=draft&role=guest&players=4&cup=1&turn=other');
    assert.equal(await page.locator('.nd-upgrade:enabled').count(), 0);
    await open('screen=draft&role=host&players=4&cup=1&turn=mine');
    assert.equal(await page.locator('.nd-upgrade--taken:enabled').count(), 0);
    await page.click('.nd-upgrade:enabled >> nth=0');
    assert.match((await calls()).at(-1), /^pickUpgrade\(\d\)$/);
    assert.equal(
      await page.locator('.nd-upgrade:enabled').count(),
      0,
      'after my pick the cards are locked again',
    );
    const clock = Number(await page.textContent('.nd-draft__clock'));
    assert.ok(clock >= 1 && clock <= 8, `countdown shows ${clock}`);

    // A name with markup in it is shown as text, never parsed.
    await open('screen=lobby&role=host&players=2');
    await page.evaluate(() => {
      const s = window.__uiPreview.state();
      s.room.players[1].name = '<img src=x onerror=alert(1)>';
    });
    await page.click('.nd-lobby [role="radio"]:has-text("Hyper")'); // any change re-renders
    assert.equal(await page.locator('.nd-seat img').count(), 0);
    assert.match(await page.textContent('.nd-seats'), /<img src=x/);

    // Pause menu in solo and in multiplayer.
    await open('screen=race&role=solo&overlay=pause');
    await page.click('text=Restart');
    assert.equal((await calls()).at(-1), 'restartRace()');
    await open('screen=race&role=guest&players=3&overlay=pause');
    assert.equal(await page.locator('text=Restart').isVisible(), false);
    await page.click('text=Leave race');
    assert.equal((await calls()).at(-1), 'leaveRoom()');

    assert.deepEqual(errors, [], 'console errors');
    await context.close();
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
  console.log('ui-flow: ok');
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
