// The sound of the real game, measured: the page is driven through the menus with real clicks (audio only
// starts from a gesture), a computer driver races two laps against seven others with drawing switched off,
// and meters on the engine's master output see every sample. Checks the menu theme, the countdown beeps
// against the race clock, the switch to the race theme at GO, the final-lap arrangement, the fanfare, the
// mix (never silent, never clipping, limiter at rest), the number of voices, and that a second and a third
// race leave nothing behind.
//
// Usage: node e2e/audio-game.cjs [track]        (megacity | orbital | alien; default megacity)

'use strict';

const assert = require('node:assert/strict');
const { withPage, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, waitForRaceTime, readErrors } = require('./lib/game.cjs');
const { installTap, statsBetween, audioNow } = require('./audio-tap.cjs');

const TRACK = process.argv[2] || 'megacity';
const TRACK_NAMES = { megacity: 'Neon Heights', orbital: 'Halo Station', alien: 'Glowmoss Canyon' };
const MOODS = { megacity: 'city', orbital: 'space', alien: 'jungle' };
const fmt = (n) => (typeof n === 'number' ? n.toFixed(3) : String(n));

const audioState = (page) =>
  page.evaluate(() => {
    const d = window.__ndAudio;
    return {
      context: d.context ? d.context.state : 'none',
      mood: d.player ? d.player.song.mood : null,
      position: d.player ? d.player.position : null,
      waiting: d.player ? d.player.waitingForGo : null,
      live: typeof d.live === 'function' ? d.live() : null,
    };
  });

/** Audio times of the effects played since the tap was installed, by name. */
const played = (page) => page.evaluate(() => (window.__ndAudio.sfx ? window.__ndAudio.sfx.history() : []));

/**
 * Sources alive right now with the passing effects and drum hits filtered out: the smallest count
 * seen over two seconds. What is left is what a race keeps running, which must not grow race by race.
 */
async function liveFloor(page) {
  let floor = null;
  for (let i = 0; i < 10; i++) {
    const { live } = await audioState(page);
    if (!floor || live.sources < floor.sources) floor = live;
    await page.waitForTimeout(200);
  }
  return floor;
}

async function startRaceFromSetup(page) {
  await page.click(`text=${TRACK_NAMES[TRACK]}`);
  await page.click('text=Start race');
  await waitForScreen(page, 'race', 30_000);
}

/**
 * Pause stops the race sounds (the score plays on under the menu) and they come back; a hidden page
 * suspends the whole context and it resumes. Ends by restarting the race from the pause menu.
 */
async function pauseAndRestart(page) {
  const sfxLevel = async (seconds) => {
    const from = await page.evaluate(audioNow);
    await page.waitForTimeout(seconds * 1000);
    return page.evaluate(statsBetween, ['sfx', from, from + seconds]);
  };
  const driving = await sfxLevel(1.5);
  await page.keyboard.press('Escape');
  await page.waitForSelector('text=Paused', { timeout: 5000 });
  await page.waitForTimeout(1200); // tails of effects that were already playing
  const paused = await sfxLevel(1.5);
  const pausedMusic = await page.evaluate(statsBetween, ['music', (await page.evaluate(audioNow)) - 1.5, await page.evaluate(audioNow)]);
  await page.click('text=Resume');
  await page.waitForTimeout(600);
  const resumed = await sfxLevel(1.5);
  console.log(`pause: effects bus rms driving ${fmt(driving.rms)}, paused ${fmt(paused.rms)} (music ${fmt(pausedMusic.rms)}), resumed ${fmt(resumed.rms)}`);
  assert.ok(driving.rms > 0.005, 'the engine is audible while driving');
  assert.ok(paused.rms < driving.rms * 0.1, 'the pause menu silences the engine and the other race sounds');
  assert.ok(pausedMusic.rms > 0.005, 'the score plays on under the pause menu');
  assert.ok(resumed.rms > driving.rms * 0.4, 'the race sounds come back after the pause');

  // A hidden page: the game calls suspend(); nothing may be rendered until it is shown again.
  const hide = (hidden) =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await hide(true);
  await page.waitForFunction(() => window.__ndAudio.context.state === 'suspended', null, { timeout: 5000 });
  const frozenAt = await page.evaluate(audioNow);
  await page.waitForTimeout(1500);
  assert.ok((await page.evaluate(audioNow)) - frozenAt < 0.05, 'the audio clock stands still while the page is hidden');
  await hide(false);
  await page.waitForFunction(() => window.__ndAudio.context.state === 'running', null, { timeout: 5000 });
  await page.waitForTimeout(1500);
  const back = await page.evaluate(statsBetween, ['master', frozenAt + 0.3, frozenAt + 1.5]);
  console.log(`hidden and shown again: master rms ${fmt(back.rms)} peak ${fmt(back.peak)}`);
  assert.ok(back.rms > 0.02, 'the sound comes back when the page is shown again');
  assert.ok(back.peak < 1, 'coming back from a hidden page does not burst');

  // Volumes apply at once: music off leaves only effects on the master, and back.
  await page.evaluate(() => window.__nd.actions.setSettings({ musicVolume: 0 }));
  await page.waitForTimeout(500);
  const from = await page.evaluate(audioNow);
  await page.evaluate(() => window.__nd.actions.setSettings({ sfxVolume: 0 }));
  await page.waitForTimeout(1200);
  const muted = await page.evaluate(statsBetween, ['master', from + 0.4, from + 1.2]);
  await page.evaluate(() => window.__nd.actions.setSettings({ musicVolume: 0.8, sfxVolume: 0.8 }));
  await page.waitForTimeout(1200);
  const unmuted = await page.evaluate(statsBetween, ['master', from + 1.6, from + 2.4]);
  console.log(`volumes at zero: master rms ${fmt(muted.rms)}; restored: ${fmt(unmuted.rms)}`);
  assert.ok(muted.rms < 0.005, 'both volumes at zero silence the game within half a second');
  assert.ok(unmuted.rms > 0.02, 'the volumes come back at once');

  // The first pause came from a real key press; this one only has to reach the Restart button.
  await page.evaluate(() => window.__nd.actions.pause());
  await page.waitForSelector('text=Restart', { timeout: 5000 });
  await page.click('text=Restart');
}

run(async ({ browser, url }) => {
  // No `solo` flag: the menus are part of the test. The other flags shape the race the menus start.
  const address = gameUrl(url, { laps: 2, cpu: 7, autopilot: 1, skipintro: 1, render: 0, seed: 23, speed: 'hyper' });
  await withPage(browser, address, { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }, async (page) => {
    await waitForScreen(page, 'home', 20_000);
    assert.equal((await audioState(page)).context, 'none', 'no audio context may exist before the first tap');

    // ---- menu: the first real click starts the menu theme ----
    await page.click('text=Play solo');
    await page.waitForFunction(() => window.__ndAudio.context && window.__ndAudio.context.state === 'running', null, { timeout: 10_000 });
    assert.ok(await page.evaluate(installTap), 'the engine exposes its mixer for the tap');
    const gotIt = page.locator('text=Got it!');
    if (await gotIt.isVisible().catch(() => false)) await gotIt.click();
    await waitForScreen(page, 'setup', 10_000);
    const menuFrom = await page.evaluate(audioNow);
    await page.waitForTimeout(6000);
    const menuTo = await page.evaluate(audioNow);
    const menu = await page.evaluate(statsBetween, ['master', menuFrom + 0.5, menuTo]);
    const state0 = await audioState(page);
    console.log(`menu: mood ${state0.mood}, rms ${fmt(menu.rms)}, peak ${fmt(menu.peak)}, quietest half second ${fmt(menu.quietestHalfSecond)}`);
    assert.equal(state0.mood, 'menu', 'the menu theme plays in the menus');
    assert.ok(menu.rms > 0.01, `the menu theme is silent (rms ${menu.rms})`);
    assert.ok(menu.peak < 1, 'the menu theme clips');

    // ---- three races; the first is measured from the grid to the results ----
    const liveAfter = [];
    for (let raceNo = 1; raceNo <= 3; raceNo++) {
      if (raceNo === 1) await startRaceFromSetup(page);
      if (raceNo === 2) await page.click('text=Race again');
      // Race 3 was started by "Restart" in the pause menu of race 2.
      await page.waitForFunction(() => window.__nd.phase === 'race' && window.__nd.race() && window.__nd.race().time < -0.5, null, { timeout: 30_000 });
      const gridAt = await page.evaluate(audioNow);
      const grid = await audioState(page);
      assert.equal(grid.mood, MOODS[TRACK], `race ${raceNo}: the track's own theme replaces the menu theme`);
      assert.ok(grid.waiting, `race ${raceNo}: the score holds its intro during the countdown`);
      assert.equal(grid.position.finalLap, false, `race ${raceNo}: a new race does not start in the final-lap arrangement`);

      await waitForRaceTime(page, 1.5, 30_000);
      const afterGo = await audioState(page);
      assert.ok(!afterGo.waiting && afterGo.position.bar >= 2, `race ${raceNo}: GO starts the main section`);

      // The same moment of every race, for the leak check.
      const early = await played(page);
      await waitForRaceTime(page, 6, 30_000);
      liveAfter.push(await liveFloor(page));
      if (raceNo > 1) {
        // Later races are only there to show nothing piles up: a few seconds each.
        if (raceNo === 2) await pauseAndRestart(page);
        continue;
      }

      // ---- race 1 in full ----
      await page.waitForFunction(() => window.__ndAudio.player && window.__ndAudio.player.position.finalLap, null, { timeout: 240_000 });
      const finalAt = await page.evaluate(audioNow);
      console.log(`final lap after ${fmt(finalAt - gridAt)} s`);
      await waitForScreen(page, 'results', 300_000);
      const endAt = await page.evaluate(audioNow);
      await page.waitForTimeout(4000);

      const report = await page.evaluate(
        ([gridAt, finalAt, endAt]) => {
          const tap = window.__tap;
          const line = tap.timeline.filter((row) => row[0] >= gridAt && row[0] <= endAt);
          const racing = line.filter((row) => row[1] !== null && row[1] > 0.5);
          const goRow = line.find((row) => row[1] !== null && row[1] >= 0);
          const reductions = (index) => racing.map((row) => row[index]).sort((a, b) => a - b);
          const glue = reductions(3);
          const limiter = reductions(4);
          const pct = (list, q) => (list.length ? list[Math.floor(q * (list.length - 1))] : 0);
          // The race clock against the audio clock, for placing effects on the countdown.
          const clock = line.filter((row) => row[1] !== null).map((row) => [row[0], row[1]]);
          return {
            goAt: goRow ? goRow[0] - goRow[1] : null,
            clock: clock.filter((_, i) => i % 10 === 0).slice(0, 12),
            glueMedian: pct(glue, 0.5),
            glueWorst: glue[0] || 0,
            limiterMedian: pct(limiter, 0.5),
            limiterP05: pct(limiter, 0.05),
            limiterWorst: limiter[0] || 0,
            limiterBusy: limiter.filter((db) => db < -3).length / Math.max(1, limiter.length),
            maxVoices: tap.maxVoices,
            voicesMedian: pct(racing.map((row) => row[5]).sort((a, b) => a - b), 0.5),
            voicesP95: pct(racing.map((row) => row[5]).sort((a, b) => a - b), 0.95),
            suspendedSamples: line.filter((row) => row[9] !== 'running').length,
          };
        },
        [gridAt, finalAt, endAt],
      );
      const goAt = report.goAt;
      assert.ok(goAt !== null, 'the race clock was seen passing zero');

      const whole = await page.evaluate(statsBetween, ['master', goAt, endAt]);
      const lap1 = await page.evaluate(statsBetween, ['master', goAt + 2, finalAt - 1]);
      const lap2 = await page.evaluate(statsBetween, ['master', finalAt + 2, endAt - 1]);
      const musicLap1 = await page.evaluate(statsBetween, ['music', goAt + 2, finalAt - 1]);
      const musicLap2 = await page.evaluate(statsBetween, ['music', finalAt + 2, endAt - 1]);
      const sfxRace = await page.evaluate(statsBetween, ['sfx', goAt, endAt]);
      const fanfare = await page.evaluate(statsBetween, ['sfx', endAt - 3, endAt + 3]);
      console.log(`race: ${fmt(endAt - goAt)} s | master rms ${fmt(whole.rms)} peak ${fmt(whole.peak)} quietest 0.5 s ${fmt(whole.quietestHalfSecond)} loudest 0.5 s ${fmt(whole.loudestHalfSecond)}`);
      console.log(`  lap 1 master rms ${fmt(lap1.rms)}, final lap ${fmt(lap2.rms)} | music bus lap 1 ${fmt(musicLap1.rms)}, final lap ${fmt(musicLap2.rms)} | effects bus rms ${fmt(sfxRace.rms)} peak ${fmt(sfxRace.peak)}`);
      console.log(`  glue median ${fmt(report.glueMedian)} dB worst ${fmt(report.glueWorst)} dB | limiter median ${fmt(report.limiterMedian)} dB, 5th pct ${fmt(report.limiterP05)} dB, worst ${fmt(report.limiterWorst)} dB, below -3 dB ${(report.limiterBusy * 100).toFixed(1)}% of the time`);
      console.log(`  voices at once: median ${report.voicesMedian}, 95th percentile ${report.voicesP95}, most ${report.maxVoices}`);

      assert.ok(whole.peak < 1, `the master clips during the race (peak ${whole.peak})`);
      assert.ok(whole.quietestHalfSecond > 0.01, `half a second of the race is silent (rms ${whole.quietestHalfSecond})`);
      assert.ok(whole.rms > 0.05, `the race is too quiet (rms ${whole.rms})`);
      assert.ok(report.limiterBusy < 0.1, `the limiter is pumping: below -3 dB for ${(report.limiterBusy * 100).toFixed(1)}% of the race`);
      assert.ok(report.limiterMedian > -1.5, `the limiter works all the time (median ${report.limiterMedian} dB)`);
      assert.ok(musicLap2.rms > musicLap1.rms * 1.1, `the final lap does not lift the score (music bus ${musicLap1.rms} -> ${musicLap2.rms})`);
      assert.equal(report.suspendedSamples, 0, 'the context stopped during the race');
      // The budget of 24 is held by thinning the effects while the score is busy; a section change on the
      // final lap (impact, sub drop, the tail of the riser and a fill at once) may pass it for a moment.
      assert.ok(report.voicesP95 <= 24, `${report.voicesP95} voices at once for 5% of the race, expected at most about 24`);
      assert.ok(report.maxVoices <= 30, `${report.maxVoices} voices at once`);

      // ---- effects: what played, and when ----
      const history = await played(page);
      const counts = {};
      for (const [name] of history) counts[name] = (counts[name] || 0) + 1;
      console.log(`  effects played: ${Object.entries(counts).map(([n, c]) => `${n} ${c}`).join(', ')}`);
      const timesOf = (name, list = history) => list.filter(([n, t]) => n === name && t >= gridAt - 0.2 && t <= endAt + 1).map(([, t]) => t);
      const beeps = timesOf('countBeep', early).map((t) => t - goAt);
      const go = timesOf('go', early).map((t) => t - goAt);
      console.log(`  countdown beeps at race time ${beeps.map(fmt).join(', ')}; GO at ${go.map(fmt).join(', ')}`);
      assert.equal(beeps.length, 3, 'three countdown beeps');
      assert.equal(go.length, 1, 'one GO');
      [-3, -2, -1].forEach((want, i) => assert.ok(Math.abs(beeps[i] - want) < 0.2, `beep ${i + 1} at ${fmt(beeps[i])} s, expected ${want}`));
      assert.ok(Math.abs(go[0]) < 0.2, `GO sounds at race time ${fmt(go[0])}`);
      for (const name of ['boost', 'boxTaken', 'itemGot', 'finalLap', 'finish']) {
        assert.ok((counts[name] || 0) > 0, `the "${name}" effect never played in a two-lap race with eight karts`);
      }
      assert.ok(fanfare.peak > 0.05, 'the finish fanfare is not on the effects bus');
      // A kart grinding along a wall is one scrape at a time, not a machine gun.
      assert.ok((counts.wallHit || 0) < (endAt - gridAt) * 2.5, `${counts.wallHit} wall scrapes in ${fmt(endAt - gridAt)} s`);
      assert.ok(timesOf('finalLap').every((t) => Math.abs(t - finalAt) < 1.5), 'the final-lap stinger plays when the final lap begins');
    }

    console.log(`live nodes after race 1, 2, 3: ${JSON.stringify(liveAfter)}`);
    assert.equal(liveAfter.length, 3, 'three races were started');
    assert.ok(liveAfter.every((live) => live.musicPieces === 1), 'exactly one piece of music is alive six seconds into each race');
    assert.ok(liveAfter[2].sources <= liveAfter[0].sources + 6, `audio sources pile up from race to race: ${liveAfter.map((l) => l.sources).join(', ')}`);

    // ---- back to the menus: the menu theme returns ----
    await page.evaluate(() => window.__nd.actions.goHome());
    await waitForScreen(page, 'home', 10_000);
    await page.waitForFunction(() => window.__ndAudio.player && window.__ndAudio.player.song.mood === 'menu', null, { timeout: 5000 });
    await page.waitForTimeout(3000);
    const home = await audioState(page);
    assert.equal(home.live.musicPieces, 1, 'the race theme is gone once the menu theme has faded in');

    assert.deepEqual(await readErrors(page), [], 'window.__nd.errors');
  });
});
