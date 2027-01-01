// Pictures of the flow around a race, drawing switched on: the pause menu over a running race, the results
// over the finished scene, the upgrade draft and the next grid. Nothing is asserted about the pixels: LOOK
// at the files it saves in e2e/out/flow-shot-*.png.
//
// Usage: node e2e/flow-shots.cjs           (a few minutes: drawing is slow without a GPU)

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, withPage, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, waitForRaceTime, readErrors, act, clickButton } = require('./lib/game.cjs');

run(async ({ browser, url }) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const shot = (page, name) => page.screenshot({ path: path.join(OUT_DIR, `flow-shot-${name}.png`) });
  const address = gameUrl(url, {
    laps: 1,
    cpu: 3,
    speed: 'hyper',
    autopilot: 1,
    skipintro: 1,
    mute: 1,
    seed: 5,
    quality: 'low',
  });
  await withPage(
    browser,
    address,
    { viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 },
    async (page) => {
      await waitForScreen(page, 'home');
      await act(page, 'setSettings', { seenHowTo: true });
      await act(page, 'openSolo');
      await act(page, 'setRaceSettings', { mode: 'cup' });
      await waitForScreen(page, 'setup');
      await page.waitForTimeout(800);
      await shot(page, '1-setup-cup');
      await clickButton(page, 'Start the cup');
      await waitForScreen(page, 'race', 120_000);
      await waitForRaceTime(page, 4, 120_000);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(800);
      await shot(page, '2-pause');
      await clickButton(page, 'Resume');
      await waitForScreen(page, 'results', 600_000);
      await page.waitForTimeout(1500);
      await shot(page, '3-results');
      await clickButton(page, 'Pick upgrades');
      await waitForScreen(page, 'draft');
      await page.waitForTimeout(1200);
      await shot(page, '4-draft-my-pick');
      await page.waitForFunction(
        () => {
          const d = window.__nd.state().room.cup.draft;
          return d !== null && d.turn >= d.order.length;
        },
        null,
        { timeout: 30_000 },
      );
      await page.waitForTimeout(800);
      await shot(page, '5-draft-done');
      await clickButton(page, 'Continue');
      await waitForScreen(page, 'race', 120_000);
      await waitForRaceTime(page, -1.5, 120_000);
      await shot(page, '6-second-race-grid');
      await page.keyboard.press('Escape');
      await clickButton(page, 'Quit');
      await waitForScreen(page, 'setup');
      await page.waitForTimeout(800);
      await shot(page, '7-back-on-setup');
      const errors = await readErrors(page);
      if (errors.length > 0) throw new Error(`window.__nd.errors: ${errors.join(' | ')}`);
      console.log(`pictures saved in ${OUT_DIR}: flow-shot-1 … flow-shot-7`);
    },
  );
});
