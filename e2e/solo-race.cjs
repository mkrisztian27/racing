// A whole solo race in the browser with drawing switched off: the page opens straight into a one-lap race
// that the computer drives, and the test waits for the results screen and checks places and times.
//
// Usage: node e2e/solo-race.cjs [track]        (track: megacity | orbital | alien; default megacity)

'use strict';

const assert = require('node:assert/strict');
const { withPage, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, readRace, readState, readErrors } = require('./lib/game.cjs');

const TRACK = process.argv[2] || 'megacity';
const CPU = 3;

run(async ({ browser, url }) => {
  const address = gameUrl(url, {
    solo: TRACK,
    laps: 1,
    cpu: CPU,
    autopilot: 1,
    skipintro: 1,
    render: 0,
    mute: 1,
    seed: 11,
  });
  await withPage(
    browser,
    address,
    { viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 },
    async (page) => {
      await waitForScreen(page, 'race', 20_000);
      const grid = await readRace(page);
      assert.equal(grid.karts.length, CPU + 1, 'karts on the grid');
      assert.equal(grid.laps, 1, 'laps');
      assert.ok(grid.myKart >= 0, 'this device has a kart');

      await waitForScreen(page, 'results', 180_000);
      const state = await readState(page);
      const results = state.results.results;
      assert.equal(state.results.trackId, TRACK);
      assert.equal(results.length, CPU + 1, 'everyone is in the results');
      assert.deepEqual(
        results.map((r) => r.rank),
        results.map((_, i) => i + 1),
        'places run 1, 2, 3 … in order',
      );
      const mine = results.find((r) => r.entrant === state.results.me);
      assert.ok(mine, 'the local player is in the results');
      assert.equal(mine.finished, true, 'the local kart finished');
      assert.ok(mine.time > 5 && mine.time < 170, `a believable race time (${mine.time})`);
      assert.ok(
        mine.bestLap > 5 && mine.bestLap <= mine.time + 1e-6,
        `a believable lap time (${mine.bestLap})`,
      );
      const finishers = results.filter((r) => r.finished);
      for (let i = 1; i < finishers.length; i++) {
        assert.ok(finishers[i].time >= finishers[i - 1].time, 'finishers are in order of time');
      }
      assert.equal(state.mode, 'solo');
      assert.deepEqual(await readErrors(page), [], 'window.__nd.errors');
      console.log(
        `${TRACK}: ${results.map((r) => `${r.rank}. ${r.name} ${r.finished ? r.time.toFixed(2) : 'dnf'}`).join(' | ')}`,
      );
    },
  );
});
