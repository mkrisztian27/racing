// The race as a player sees it: a solo race with drawing switched ON for a few seconds, at a laptop size
// and at two phone sizes (sideways and upright). Saves e2e/out/race-<name>.png for each; the pictures are
// meant to be looked at. WebGL is software-rendered on test machines, so nothing here depends on frame rate.
//
// Usage: node e2e/solo-render.cjs [track]

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, withPage, canvasCoverage, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, readRace, waitForRaceTime, act, readErrors } = require('./lib/game.cjs');

const TRACK = process.argv[2] || 'megacity';
const BACKGROUND = [7, 10, 26]; // #070a1a

const VIEWS = [
  { name: 'laptop', width: 1280, height: 720 },
  { name: 'phone-landscape', width: 750, height: 340, isMobile: true, hasTouch: true },
  { name: 'phone-portrait', width: 390, height: 664, isMobile: true, hasTouch: true },
];

run(async ({ browser, url }) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const view of VIEWS) {
    const address = gameUrl(url, {
      solo: TRACK,
      laps: 1,
      cpu: 7,
      autopilot: 1,
      skipintro: 1,
      mute: 1,
      debug: 1,
    });
    const context = {
      viewport: { width: view.width, height: view.height },
      deviceScaleFactor: 1,
      isMobile: !!view.isMobile,
      hasTouch: !!view.hasTouch,
    };
    await withPage(browser, address, context, async (page) => {
      await waitForScreen(page, 'race', 30_000);
      const race = await waitForRaceTime(page, 2.5, 60_000);
      assert.equal(race.karts.length, 8, 'a full grid');
      assert.ok(
        race.karts.some((k) => k.progress > 10),
        'karts are under way',
      );

      // Stop the clock so the picture and the numbers describe the same moment.
      await act(page, 'pause');
      await page.waitForTimeout(300);
      const file = path.join(OUT_DIR, `race-${TRACK}-${view.name}.png`);
      await page.screenshot({ path: file });
      const drawn = (await canvasCoverage(page, BACKGROUND)) * 100;
      assert.ok(drawn > 5, `${view.name}: the race view is nearly blank (${drawn.toFixed(1)}% drawn on)`);

      // The minimap shows the track's outline, not just dots floating in an empty box (the dots alone
      // cover under 1% of it).
      const map = await page.evaluate(() => {
        const canvas = document.querySelector('.nd-hud-map-canvas');
        if (!canvas || canvas.width === 0 || canvas.offsetParent === null) return null;
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        let lit = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 0) lit += 1;
        return (lit / (canvas.width * canvas.height)) * 100;
      });
      if (map !== null) {
        assert.ok(map > 4, `${view.name}: the minimap has no track outline (${map.toFixed(1)}% drawn on)`);
      }

      const stats = await page.evaluate(() => ({
        fps: window.__nd.fps,
        debug: document.querySelector('.nd-debug')?.textContent ?? '',
        buffer: `${document.querySelector('#game').width}x${document.querySelector('#game').height}`,
      }));
      assert.match(stats.debug, /fps/, 'the debug readout is showing');
      assert.match(stats.debug, /draws/, 'the debug readout lists draw calls');

      await act(page, 'resume');
      const later = await waitForRaceTime(page, race.time + 1, 60_000);
      assert.ok(
        (await readRace(page)).paused === false && later.time > race.time,
        'the race carries on after the picture',
      );
      assert.deepEqual(await readErrors(page), [], 'window.__nd.errors');
      console.log(
        `${view.name}: ${view.width}x${view.height}, buffer ${stats.buffer}, ${drawn.toFixed(0)}% drawn on, ${stats.fps} fps → ${path.relative(process.cwd(), file)}`,
      );
    });
  }
});
