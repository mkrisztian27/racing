// A picture tour for a person to look at: home, solo setup, the lobby, and a few moments of a race on
// each track, at a laptop size and a sideways phone size. Saves e2e/out/tour-*.png. Asserts nothing
// about looks; it fails only when a screen never appears or the page reports an error.
//
// Usage: node e2e/tour.cjs [laptop|phone|portrait] [track ...] [quality=low|medium|high] [race] [debug=0]
//   quality=  fixes the picture quality (otherwise the game picks one for the machine, which is Low here);
//             the pictures are then named tour-<view>-<quality>-...
//   race      skips the menu pictures
//   debug=0   hides the debug readout in the corner

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, withPage, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, waitForRaceTime, act, readErrors, readRace } = require('./lib/game.cjs');

const VIEWS = {
  laptop: { width: 1280, height: 720 },
  phone: { width: 750, height: 340, isMobile: true, hasTouch: true },
  portrait: { width: 390, height: 664, isMobile: true, hasTouch: true },
};
const args = process.argv.slice(2);
const option = (name) => (args.find((a) => a.startsWith(`${name}=`)) || '').slice(name.length + 1);
const quality = option('quality');
const debug = option('debug') === '0' ? 0 : 1;
const raceOnly = args.includes('race');
const viewNames = args.filter((a) => VIEWS[a]);
const tracks = args.filter((a) => !VIEWS[a] && !a.includes('=') && a !== 'race');
const views = (viewNames.length ? viewNames : ['laptop', 'phone']).map((name) => ({ name, ...VIEWS[name] }));
const trackList = tracks.length ? tracks : ['megacity', 'orbital', 'alien'];

run(async ({ browser, url }) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const problems = [];
  for (const view of views) {
    const context = {
      viewport: { width: view.width, height: view.height },
      deviceScaleFactor: 1,
      isMobile: !!view.isMobile,
      hasTouch: !!view.hasTouch,
    };
    const prefix = quality ? `tour-${view.name}-${quality}` : `tour-${view.name}`;
    const shot = (page, name) => page.screenshot({ path: path.join(OUT_DIR, `${prefix}-${name}.png`) });

    if (!raceOnly) await withPage(browser, gameUrl(url, { mute: 1 }), context, async (page) => {
      await waitForScreen(page, 'home');
      await page.waitForTimeout(1500);
      await shot(page, '1-home');
      await act(page, 'openSolo');
      await waitForScreen(page, 'setup');
      await page.waitForTimeout(600);
      await shot(page, '2-setup');
      await act(page, 'setOverlay', 'settings');
      await page.waitForTimeout(500);
      await shot(page, '3-settings');
      await act(page, 'setOverlay', 'howto');
      await page.waitForTimeout(500);
      await shot(page, '4-howto');
      problems.push(...(await readErrors(page)).map((e) => `${view.name} menus: ${e}`));
    });

    for (const track of trackList) {
      const flags = { solo: track, laps: 1, cpu: 7, autopilot: 1, skipintro: 1, mute: 1 };
      if (debug) flags.debug = 1;
      if (quality) flags.quality = quality;
      const address = gameUrl(url, flags);
      await withPage(browser, address, context, async (page) => {
        await waitForScreen(page, 'race', 60_000);
        await waitForRaceTime(page, -1.5, 60_000);
        await shot(page, `${track}-a-countdown`);
        for (const [label, t] of [['b-4s', 4], ['c-12s', 12], ['d-22s', 22], ['e-34s', 34]]) {
          await waitForRaceTime(page, t, 240_000);
          await shot(page, `${track}-${label}`);
        }
        const race = await readRace(page);
        console.log(`${view.name} ${track}: t=${race.time.toFixed(1)} ` + race.karts.map((k) => `#${k.id}:${k.rank}${k.finished ? 'F' : ''}@${Math.round(k.progress)}`).join(' '));
        problems.push(...(await readErrors(page)).map((e) => `${view.name} ${track}: ${e}`));
      });
    }
  }
  if (problems.length) throw new Error('page errors:\n' + problems.join('\n'));
});
