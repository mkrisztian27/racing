// The real game on a device whose browser claims its main pointer is a mouse: the first finger on the
// screen brings the touch controls up, in a running race as after a tap in the menus, the kart can be
// driven with them, and the keyboard still drives it. Drawing is off.
//
// Usage: node e2e/input-first-finger.cjs

'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { OUT_DIR, withPage, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, waitForRaceTime, readErrors } = require('./lib/game.cjs');

const SCREEN = { viewport: { width: 750, height: 340 }, hasTouch: true, deviceScaleFactor: 1 };
const callsItselfAMouse = () => {
  const real = window.matchMedia.bind(window);
  window.matchMedia = (query) => (/coarse|hover: none/.test(query) ? real('not all') : real(query));
};
const progress = (page) =>
  page.evaluate(() => {
    const race = window.__nd.race();
    return race.karts[race.myKart].progress;
  });
/** The kart gets `metres` further, or this fails. */
async function movesOn(page, metres) {
  const from = await progress(page);
  await page.waitForFunction(
    (goal) => {
      const race = window.__nd.race();
      return race.karts[race.myKart].progress > goal;
    },
    from + metres,
    { timeout: 20_000 },
  );
}

run(async ({ browser, url }) => {
  const race = gameUrl(url, { solo: 'megacity', skipintro: 1, cpu: 1, render: 'off', mute: 1 });
  await withPage(
    browser,
    race,
    SCREEN,
    async (page) => {
      await waitForScreen(page, 'race', 60_000);
      await waitForRaceTime(page, 0.3, 60_000);
      const drift = page.locator('.nd-tbtn-drift');
      assert.equal(await drift.isVisible(), false, 'taken for a laptop: no touch controls');

      await page.touchscreen.tap(375, 120);
      await drift.waitFor({ state: 'visible', timeout: 5000 });
      await page.screenshot({ path: path.join(OUT_DIR, 'first-finger-race.png') });
      // Either the kart goes by itself (auto-accelerate) or there is a button to make it go.
      const go = page.locator('.nd-tbtn-accel');
      if (await go.isVisible()) {
        const box = await go.boundingBox();
        const cdp = await page.context().newCDPSession(page);
        const at = { id: 1, x: box.x + box.width / 2, y: box.y + box.height / 2 };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
        await movesOn(page, 15);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        console.log('ok  in a race: the controls come up, and the Accelerate button drives the kart');
      } else {
        await movesOn(page, 15);
        console.log('ok  in a race: the controls come up, and the kart goes by itself');
      }

      await page.keyboard.down('ArrowUp');
      await drift.waitFor({ state: 'hidden', timeout: 5000 });
      await movesOn(page, 15);
      await page.keyboard.up('ArrowUp');
      assert.deepEqual(await readErrors(page), []);
      console.log('ok  the keyboard drives on');
    },
    { initScript: callsItselfAMouse },
  );
});
