// The HUD in the real game, for a person to look at: a solo race the computer drives, photographed at
// the moments the HUD changes (countdown, GO, mid-race, a lap flash with the final-lap banner, the
// finish). Saves e2e/out/hud-race-<view>-<track>-*.png. Fails only when a moment never comes or the
// page reports an error; e2e/hud-race.cjs holds the assertions.
//
// Usage: node e2e/hud-race-shots.cjs [laptop|phone|portrait ...] [megacity|orbital|alien ...] [render=0] [full|finish]
// Without "full" it stops after 16 s of racing (the computer drivers can take minutes over a lap, and
// do not always get round twice). "finish" is a one-lap race through to the finish strip.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, withPage, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, waitForRaceTime, readErrors } = require('./lib/game.cjs');
const { VIEWS, contextFor, waitForMyLap, waitForMyFinish } = require('./hud-race-lib.cjs');

const args = process.argv.slice(2);
const noRender = args.includes('render=0');
const finishOnly = args.includes('finish');
const full = args.includes('full') || finishOnly;
const viewNames = args.filter((a) => VIEWS[a]);
const trackNames = args.filter((a) => !VIEWS[a] && !['render=0', 'full', 'finish'].includes(a));
const views = viewNames.length ? viewNames : ['laptop', 'phone', 'portrait'];
const tracks = trackNames.length ? trackNames : ['megacity'];

run(async ({ browser, url }) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const view of views) {
    for (const track of tracks) {
      // A whole race needs computer drivers that get round: fewer of them, at the normal speed.
      const flags = full
        ? { solo: track, laps: finishOnly ? 1 : 2, cpu: 3, autopilot: 1, skipintro: 1, mute: 1, seed: 11 }
        : { solo: track, laps: 2, cpu: 7, autopilot: 1, skipintro: 1, mute: 1, seed: 7, speed: 'hyper' };
      if (noRender) flags.render = 0;
      await withPage(browser, gameUrl(url, flags), contextFor(view), async (page) => {
        const shot = (name) =>
          page.screenshot({ path: path.join(OUT_DIR, `hud-race-${view}-${track}-${name}.png`) });
        await waitForScreen(page, 'race', 60_000);
        await waitForRaceTime(page, -2.4, 60_000);
        await shot('a-count3');
        await waitForRaceTime(page, -0.6, 60_000);
        await shot('b-count1');
        await waitForRaceTime(page, 0.25, 60_000);
        await shot('c-go');
        await waitForRaceTime(page, 7, 120_000);
        await shot('d-7s');
        await waitForRaceTime(page, 16, 120_000);
        await shot('e-16s');
        if (full) {
          if (!finishOnly) {
            await waitForMyLap(page, 2, 400_000);
            await page.waitForTimeout(700);
            await shot('f-lap2');
          }
          await waitForMyFinish(page, 400_000);
          await page.waitForTimeout(900);
          await shot('g-finish');
          // The finish strip in the other two shapes as well, while it is up.
          for (const other of Object.keys(VIEWS).filter((name) => name !== view)) {
            await page.setViewportSize({ width: VIEWS[other].width, height: VIEWS[other].height });
            await page.waitForTimeout(400);
            if ((await page.evaluate(() => window.__nd.phase)) !== 'race') break;
            await shot(`g-finish-as-${other}`);
          }
        }
        const errors = await readErrors(page);
        if (errors.length) throw new Error(`${view} ${track}: ${errors.join('; ')}`);
      });
    }
  }
});
