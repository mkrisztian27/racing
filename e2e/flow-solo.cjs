// Solo single races the way a player goes through them, five times round in one page with drawing
// switched off: home → setup → race → (pause, resume, restart) → results → race again → quit → home.
// Every step is a real click or key press. A whole race is run on each of the three tracks; the other
// rounds quit mid-race. At the end the page must hold no more listeners, timers, animation-frame loops,
// workers, audio contexts or canvases than after the first round.
//
// Usage: node e2e/flow-solo.cjs            (about five minutes: the races run in real time)

'use strict';

const assert = require('node:assert/strict');
const { withPage, run } = require('./lib/harness.cjs');
const {
  gameUrl,
  waitForScreen,
  readRace,
  readState,
  waitForRaceTime,
  act,
  readErrors,
  traceScreens,
  screenTrace,
  clickButton,
} = require('./lib/game.cjs');
const { watchResources, readResources, assertNoGrowth } = require('./lib/leaks.cjs');

const TRACKS = [
  ['megacity', 'Neon Heights'],
  ['orbital', 'Halo Station'],
  ['alien', 'Glowmoss Canyon'],
];
const CPU = 2;
const ROUNDS = 5;

/** Checks one results screen: everybody listed once, places in order, sensible times. */
async function checkResults(page, track, label) {
  const state = await readState(page);
  const { results, trackId, cup, me } = state.results;
  assert.equal(trackId, track, `${label}: the results are for the track that was raced`);
  assert.equal(cup, null, `${label}: a single race has no cup standings`);
  assert.equal(results.length, CPU + 1, `${label}: everybody is listed, once`);
  assert.equal(new Set(results.map((r) => r.entrant)).size, CPU + 1, `${label}: nobody is listed twice`);
  assert.deepEqual(
    results.map((r) => r.rank),
    [1, 2, 3],
    `${label}: places`,
  );
  const mine = results.find((r) => r.entrant === me);
  assert.ok(mine && mine.finished, `${label}: the race ended because the player finished`);
  assert.ok(mine.time > 20 && mine.time < 200, `${label}: a believable time (${mine.time})`);
  let seenUnfinished = false;
  for (const r of results) {
    if (r.finished) {
      assert.equal(seenUnfinished, false, `${label}: finishers are listed before the others`);
      assert.ok(r.time > 0 && r.time <= mine.time + 1e-6, `${label}: nobody finished after the race ended`);
    } else {
      seenUnfinished = true;
      assert.equal(r.time, -1);
    }
  }
  assert.equal(
    await page.locator('.nd-results__list .nd-result').count(),
    CPU + 1,
    `${label}: rows on the results screen`,
  );
  return results;
}

run(async ({ browser, url }) => {
  const address = gameUrl(url, {
    laps: 1,
    cpu: CPU,
    speed: 'hyper',
    autopilot: 1,
    skipintro: 1,
    render: 0,
    mute: 1,
    seed: 5,
  });
  await withPage(
    browser,
    address,
    { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
    async (page) => {
      await waitForScreen(page, 'home');
      // A first visit gets a random pilot, and pilots differ in weight: fix one, so every run is the same race.
      await act(page, 'setProfile', { name: 'Tester', pilot: 'pix' });
      let baseline = null;
      const summary = [];

      for (let round = 0; round < ROUNDS; round++) {
        const [track, trackName] = TRACKS[round % TRACKS.length];
        const label = `round ${round + 1} (${track})`;
        await traceScreens(page);

        await clickButton(page, 'Play solo');
        await waitForScreen(page, 'setup');
        if ((await readState(page)).overlay === 'howto') await clickButton(page, 'Got it!');
        await page.locator('.nd-track', { hasText: trackName }).click();
        let state = await readState(page);
        assert.equal(state.room.settings.track, track, `${label}: the track card chooses the track`);
        assert.equal(state.room.settings.mode, 'single');

        // Two quick taps on Start begin one race.
        await page.getByRole('button', { name: 'Start race', exact: true }).dblclick();
        await waitForScreen(page, 'race', 60_000);
        let race = await waitForRaceTime(page, 1, 60_000);
        assert.equal(race.karts.length, CPU + 1, `${label}: karts on the grid`);

        // Esc pauses and resumes.
        await page.keyboard.press('Escape');
        state = await readState(page);
        assert.equal(state.overlay, 'pause', `${label}: Esc opens the pause menu`);
        const frozen = await readRace(page);
        assert.equal(frozen.paused, true);
        await page.waitForTimeout(400);
        assert.equal((await readRace(page)).time, frozen.time, `${label}: the clock stands still`);
        await page.keyboard.press('Escape');
        assert.equal((await readRace(page)).paused, false, `${label}: Esc resumes`);

        // The menu's own buttons: Resume, then Restart.
        await page.keyboard.press('Escape');
        await clickButton(page, 'Resume');
        state = await readState(page);
        assert.equal(state.overlay, 'none');
        race = await waitForRaceTime(page, frozen.time + 0.3);
        assert.ok(
          race.time - frozen.time < 3,
          `${label}: no jump after resuming (${race.time - frozen.time} s)`,
        );
        await page.keyboard.press('Escape');
        await clickButton(page, 'Restart');
        await waitForScreen(page, 'race', 60_000);
        race = await readRace(page);
        assert.ok(race.time < 0.5, `${label}: a restarted race starts from the grid (${race.time})`);
        assert.equal(race.paused, false);
        assert.equal((await readState(page)).overlay, 'none', `${label}: the pause menu is gone`);

        if (round < TRACKS.length) {
          await waitForScreen(page, 'results', 240_000);
          const results = await checkResults(page, track, label);
          summary.push(`${track} ${results.find((r) => r.finished).time.toFixed(1)} s`);
          // The finished scene keeps moving behind the results, driven by the computer.
          const behind = await readRace(page);
          assert.ok(
            behind.karts.every((k) => k.control === 'ai'),
            `${label}: every kart drives itself once the results are in`,
          );

          if (round === 0) {
            await clickButton(page, 'Change track');
            await waitForScreen(page, 'setup');
          } else {
            await clickButton(page, 'Race again');
            await waitForScreen(page, 'race', 60_000);
            assert.equal((await readState(page)).results, null, `${label}: old results are gone`);
            await waitForRaceTime(page, 0.5, 60_000);
            await page.keyboard.press('Escape');
            await clickButton(page, 'Quit');
            await waitForScreen(page, 'setup');
          }
        } else {
          await waitForRaceTime(page, 1.5, 60_000);
          await page.keyboard.press('Escape');
          await clickButton(page, 'Quit');
          await waitForScreen(page, 'setup');
        }
        assert.equal(await readRace(page), null, `${label}: no race is left running`);
        state = await readState(page);
        assert.equal(state.overlay, 'none');
        assert.equal(state.room.settings.track, track, `${label}: the setup screen remembers the track`);

        await clickButton(page, 'Back');
        await waitForScreen(page, 'home');
        state = await readState(page);
        assert.equal(state.mode, null);
        assert.equal(state.room, null);

        const seen = (await screenTrace(page)).filter((s) => s !== 'loading');
        const expected =
          round === 0
            ? ['home', 'setup', 'race', 'results', 'setup', 'home']
            : round < TRACKS.length
              ? ['home', 'setup', 'race', 'results', 'race', 'setup', 'home']
              : ['home', 'setup', 'race', 'setup', 'home'];
        assert.deepEqual(seen, expected, `${label}: the screens in order`);

        // Let the menu settle (fades, the toast), then count what the page holds.
        await page.waitForTimeout(600);
        const held = await readResources(page);
        if (baseline === null) baseline = held;
        else assertNoGrowth(baseline, held, label);
      }

      assert.deepEqual(await readErrors(page), [], 'window.__nd.errors');
      console.log(
        `solo flow: ${summary.join(', ')}; after ${ROUNDS} rounds the page holds ${JSON.stringify(baseline)}`,
      );
    },
    { initScript: watchResources },
  );
});
