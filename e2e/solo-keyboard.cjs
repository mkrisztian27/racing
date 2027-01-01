// Driving by hand, drawing switched off: the menus are walked through the test hook's actions, the up arrow
// is held after GO and the kart must move; then pause, resume, a hidden page, restart and quit are tried.
//
// Usage: node e2e/solo-keyboard.cjs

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
} = require('./lib/game.cjs');

const myProgress = (race) => race.karts[race.myKart].progress;

/** Makes the page believe it is hidden or visible again (a Playwright page is never really hidden). */
function setHidden(page, hidden) {
  return page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (value ? 'hidden' : 'visible'),
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

run(async ({ browser, url }) => {
  const address = gameUrl(url, { laps: 1, cpu: 2, skipintro: 1, render: 0, mute: 1 });
  await withPage(
    browser,
    address,
    { viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 },
    async (page) => {
      // Home → setup → race, the way the buttons will do it.
      await waitForScreen(page, 'home');
      await act(page, 'openSolo');
      await waitForScreen(page, 'setup');
      await act(page, 'setRaceSettings', { track: 'megacity', speed: 'hyper' });
      let state = await readState(page);
      assert.equal(state.room.settings.speed, 'hyper');
      assert.equal(state.room.players.length, 1);
      assert.equal(state.room.players[0].name, state.settings.name);
      await act(page, 'startRace');
      await waitForScreen(page, 'race');

      // Hands off: after GO the kart stays on the grid.
      let race = await waitForRaceTime(page, 0.5);
      assert.equal(race.karts.length, 3);
      const grid = myProgress(race);
      race = await waitForRaceTime(page, 1.2);
      assert.ok(Math.abs(myProgress(race) - grid) < 0.5, 'the kart does not move by itself');

      // Up arrow held: it drives.
      await page.keyboard.down('ArrowUp');
      race = await waitForRaceTime(page, 3.5);
      const moved = myProgress(race) - grid;
      assert.ok(moved > 10, `holding the up arrow moves the kart (moved ${moved.toFixed(1)} m)`);

      // Esc pauses a solo race: the clock stops.
      await page.keyboard.press('Escape');
      state = await readState(page);
      assert.equal(state.overlay, 'pause');
      const paused = await readRace(page);
      assert.equal(paused.paused, true);
      await page.waitForTimeout(500);
      assert.equal((await readRace(page)).time, paused.time, 'race time stands still while paused');

      // Esc again resumes where it stopped, without a jump.
      await page.keyboard.press('Escape');
      race = await readRace(page);
      assert.equal(race.paused, false);
      assert.ok(race.time - paused.time < 0.3, 'the race resumes from where it stopped');
      race = await waitForRaceTime(page, paused.time + 0.5);
      assert.ok(myProgress(race) > myProgress(paused), 'and the kart drives on');

      // Switching away from the page pauses by itself.
      await setHidden(page, true);
      state = await readState(page);
      assert.equal(state.overlay, 'pause', 'a hidden page pauses a solo race');
      await setHidden(page, false);
      assert.equal((await readRace(page)).paused, true, 'it stays paused until the player resumes');
      await act(page, 'resume');

      // Restart: back to the countdown on the same track.
      await act(page, 'restartRace');
      await waitForScreen(page, 'race');
      race = await readRace(page);
      assert.ok(race.time < 0, 'a restarted race is counting down again');
      state = await readState(page);
      assert.equal(state.room.settings.speed, 'hyper', 'the settings survive a restart');

      // Quit: the setup screen, and no race left behind.
      await page.keyboard.up('ArrowUp');
      await act(page, 'quitRace');
      await waitForScreen(page, 'setup');
      assert.equal(await readRace(page), null);

      // Multiplayer is not wired up in every build: whatever happens, the player is told in words.
      await act(page, 'goHome');
      await act(page, 'createRoom');
      await page.waitForFunction(() => ['home', 'lobby'].includes(window.__nd.phase), null, {
        timeout: 30_000,
      });
      state = await readState(page);
      if (state.screen === 'home') {
        assert.equal(state.net.state, 'failed');
        assert.ok(state.toast && state.toast.length > 10, 'a failed room says why');
      } else {
        assert.ok(state.shareUrl.includes('?r='), 'a room has a share link');
        await act(page, 'leaveRoom');
      }

      const diagnostics = await page.evaluate(() => window.__nd.diagnostics());
      assert.match(diagnostics, /frame rate: \d+ fps/);
      assert.match(diagnostics, /browser: /);
      assert.deepEqual(await readErrors(page), [], 'window.__nd.errors');
      console.log(
        `keyboard: moved ${moved.toFixed(1)} m in 2.3 s; pause, resume, hide, restart and quit all behaved`,
      );
    },
  );
});
