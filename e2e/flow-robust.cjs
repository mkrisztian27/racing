// The things around a race that must not break, in the real game with drawing switched off:
//   1. what the device remembers (name, pilot, settings, best times) survives a reload; damaged, foreign
//      and old saves are ignored; a browser with no storage at all still plays;
//   2. a hidden page pauses a solo race and the race picks up where it stopped;
//   3. an exception inside a frame puts up the "Something went wrong" card, and the game carries on;
//   4. every URL switch does what the README says.
// No race is run to the end, so this takes well under a minute.
//
// Usage: node e2e/flow-robust.cjs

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
  clickButton,
  setHidden,
} = require('./lib/game.cjs');

const SAVE_KEY = 'nebula-dash.save.v1';
const VIEW = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
const FAST = { render: 0, mute: 1, skipintro: 1 };

const readSave = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
const writeSave = (page, text) =>
  page.evaluate(([key, value]) => localStorage.setItem(key, value), [SAVE_KEY, text]);

async function reload(page) {
  await page.reload({ waitUntil: 'load' });
  await waitForScreen(page, 'home');
}

// ---- 1. what the device remembers ----------------------------------------------------------------------

async function remembers(page) {
  await waitForScreen(page, 'home');
  const first = await readState(page);
  assert.ok(first.settings.name.length > 0, 'a first visit is given a name');
  assert.deepEqual(first.bests, {});
  assert.equal((await readSave(page)).settings.name, first.settings.name, 'and it is saved at once');

  // A reload without touching anything: same random name and pilot.
  await reload(page);
  let state = await readState(page);
  assert.equal(state.settings.name, first.settings.name, 'the name given on the first visit sticks');
  assert.equal(state.settings.pilot, first.settings.pilot);

  // The name typed into the real field, everything else through the actions.
  const field = page.locator('.nd-home .nd-input');
  await field.fill('Zed');
  await field.blur();
  await act(page, 'setProfile', { pilot: 'rook' });
  await act(page, 'setSettings', {
    musicVolume: 0.25,
    sfxVolume: 0.5,
    quality: 'low',
    steerAssist: true,
    autoAccel: 'on',
    touchScheme: 'buttons',
    reducedMotion: true,
    seenHowTo: true,
  });
  // Best times as a finished race would have saved them.
  const save = await readSave(page);
  save.bests = { megacity: { lap: 41.5, race: 130.25 }, alien: { lap: 50, race: 160 } };
  await writeSave(page, JSON.stringify(save));
  await reload(page);
  state = await readState(page);
  assert.deepEqual(
    state.settings,
    {
      name: 'Zed',
      pilot: 'rook',
      autoAccel: 'on',
      steerAssist: true,
      touchScheme: 'buttons',
      musicVolume: 0.25,
      sfxVolume: 0.5,
      quality: 'low',
      reducedMotion: true,
      seenHowTo: true,
    },
    'name, pilot and settings survive a reload',
  );
  assert.deepEqual(state.bests, save.bests, 'best times survive a reload');
  assert.equal(await field.inputValue(), 'Zed', 'the name field shows the saved name');
  await clickButton(page, 'Play solo');
  await waitForScreen(page, 'setup');
  assert.equal((await readState(page)).overlay, 'none', 'the how-to card does not come back once seen');
  assert.equal((await readState(page)).room.players[0].name, 'Zed');
  assert.match(
    await page.locator('.nd-track', { hasText: 'Neon Heights' }).innerText(),
    /2:10\.25|0:41\.5/,
    'the track card shows the best time',
  );
  await clickButton(page, 'Back');

  // Damaged, foreign and old saves: ignored, replaced by a clean one, nothing reported.
  const bad = [
    ['text that is not JSON', '{"v":1,"settings":'],
    ['an empty string', ''],
    ['null', 'null'],
    ['a list', '[1,2,3]'],
    ['an older version', JSON.stringify({ v: 0, settings: { name: 'Old' }, bests: {} })],
    ['a newer version', JSON.stringify({ v: 2, settings: { name: 'New' }, bests: {} })],
  ];
  for (const [what, text] of bad) {
    await writeSave(page, text);
    await reload(page);
    state = await readState(page);
    assert.ok(
      state.settings.name.length > 0 && !['Old', 'New'].includes(state.settings.name),
      `${what}: a fresh name`,
    );
    assert.equal(state.settings.musicVolume, 0.7, `${what}: default settings`);
    assert.deepEqual(state.bests, {}, `${what}: no best times`);
    assert.equal((await readSave(page)).v, 1, `${what}: replaced by a clean save`);
    assert.deepEqual(await readErrors(page), [], `${what}: nothing went wrong`);
  }

  // The right version with nonsense inside: every bad field falls back by itself, good ones are kept.
  await writeSave(
    page,
    JSON.stringify({
      v: 1,
      settings: {
        name: '<b>Ada</b>',
        pilot: 'nobody',
        musicVolume: 'loud',
        sfxVolume: 7,
        quality: 'ultra',
        steerAssist: 'yes',
      },
      bests: { megacity: { lap: -3, race: 100 }, orbital: { lap: 40, race: 120 }, moon: { lap: 1, race: 2 } },
    }),
  );
  await reload(page);
  state = await readState(page);
  assert.equal(state.settings.name, 'bAda/b', 'a name is cleaned');
  assert.equal(state.settings.musicVolume, 0.7);
  assert.equal(state.settings.sfxVolume, 1);
  assert.equal(state.settings.quality, 'auto');
  assert.equal(state.settings.steerAssist, false);
  assert.ok(typeof state.settings.pilot === 'string' && state.settings.pilot !== 'nobody');
  assert.deepEqual(state.bests, { orbital: { lap: 40, race: 120 } });
  assert.deepEqual(await readErrors(page), []);
}

/** Private modes and locked-down browsers: reading localStorage throws, or writing does. */
function breakStorage(mode) {
  if (mode === 'none') {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
  } else {
    Storage.prototype.setItem = function () {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
  }
}

async function playsWithoutStorage(page, what) {
  await waitForScreen(page, 'home');
  await clickButton(page, 'Play solo');
  await waitForScreen(page, 'setup');
  if ((await readState(page)).overlay === 'howto') await clickButton(page, 'Got it!');
  await act(page, 'setProfile', { name: 'Nomad', pilot: 'rook' });
  await act(page, 'setSettings', { sfxVolume: 0.2 });
  let state = await readState(page);
  assert.equal(state.settings.name, 'Nomad', `${what}: settings still change for this visit`);
  assert.equal(state.settings.sfxVolume, 0.2);
  await clickButton(page, 'Start race');
  await waitForScreen(page, 'race', 60_000);
  await waitForRaceTime(page, 0.5, 60_000);
  await act(page, 'quitRace');
  await waitForScreen(page, 'setup');
  await clickButton(page, 'Back');
  await waitForScreen(page, 'home');
  assert.deepEqual(await readErrors(page), [], `${what}: nothing went wrong`);
}

// ---- 2. a hidden page -----------------------------------------------------------------------------------

async function hiddenPage(page) {
  await waitForScreen(page, 'race', 60_000);
  await waitForRaceTime(page, 1, 60_000);
  await setHidden(page, true);
  const state = await readState(page);
  assert.equal(state.overlay, 'pause', 'a hidden page pauses a solo race');
  const frozen = await readRace(page);
  assert.equal(frozen.paused, true);
  await page.waitForTimeout(3000);
  await setHidden(page, false);
  await page.waitForTimeout(300);
  let race = await readRace(page);
  assert.equal(
    race.time,
    frozen.time,
    'not a tick is run while the page is away or before the player resumes',
  );
  assert.equal(
    await page.getByRole('button', { name: 'Resume', exact: true }).isVisible(),
    true,
    'the pause menu is waiting',
  );
  await clickButton(page, 'Resume');
  await page.waitForTimeout(1000);
  race = await readRace(page);
  const ran = race.time - frozen.time;
  assert.ok(ran > 0.3 && ran < 2, `the race picks up where it stopped (${ran.toFixed(2)} s in 1 s)`);
  const moved = race.karts[race.myKart].progress - frozen.karts[frozen.myKart].progress;
  assert.ok(moved > 1 && moved < 120, `without a jump (${moved.toFixed(1)} m)`);

  // Hidden while the pause menu is already up, or on a menu screen: nothing changes.
  await act(page, 'pause');
  await setHidden(page, true);
  await setHidden(page, false);
  assert.equal((await readState(page)).overlay, 'pause');
  await act(page, 'quitRace');
  await waitForScreen(page, 'setup');
  const overlay = (await readState(page)).overlay;
  await setHidden(page, true);
  await setHidden(page, false);
  assert.equal((await readState(page)).overlay, overlay, 'a menu screen takes no notice');
  assert.deepEqual(await readErrors(page), []);
}

// ---- 3. an exception inside a frame --------------------------------------------------------------------

async function frameError(context, address) {
  // This provokes page errors on purpose, so it cannot use withPage (which fails on any).
  const page = await context.newPage();
  await page.goto(address, { waitUntil: 'load' });
  await waitForScreen(page, 'race', 60_000);
  await waitForRaceTime(page, 0.5, 60_000);
  const card = page.locator('.nd-problem');
  assert.equal(await card.count(), 0);

  // The main loop reads the canvas size every frame: make that throw, as a bug anywhere in a frame would.
  const breakFrames = () =>
    page.evaluate(() => {
      const canvas = document.querySelector('#game');
      Object.defineProperty(canvas, 'clientWidth', {
        configurable: true,
        get() {
          throw new Error('boom inside a frame');
        },
      });
    });
  await breakFrames();
  await card.waitFor({ state: 'visible', timeout: 10_000 });
  assert.match(await card.innerText(), /Something went wrong/);
  assert.equal(
    await card.getByRole('button', { name: 'Reload' }).isVisible(),
    true,
    'the card offers Reload',
  );
  assert.equal(await card.count(), 1, 'one card, however many frames fail');
  await page.waitForTimeout(500);
  const errors = await readErrors(page);
  assert.ok(
    errors.some((e) => e.includes('boom inside a frame')),
    'the error is recorded',
  );
  assert.ok(errors.length <= 20, `the list of problems stays short (${errors.length})`);

  // The fault goes away: "Keep playing" closes the card and the race is still running.
  await page.evaluate(() => delete document.querySelector('#game').clientWidth);
  await page.waitForTimeout(200);
  await card.getByRole('button', { name: 'Keep playing' }).click();
  await page.waitForTimeout(300);
  assert.equal(await card.count(), 0, '"Keep playing" closes the card');
  const before = await readRace(page);
  await page.waitForTimeout(700);
  assert.ok((await readRace(page)).time > before.time, 'the game loop survived the failing frames');

  // A script that is not the game's (in-app browsers inject some) may fail without a card over the race.
  await page.evaluate(
    () =>
      void setTimeout(() => {
        throw new Error('not the game');
      }, 0),
  );
  await page.waitForTimeout(500);
  assert.equal(await card.count(), 0, 'a fault in a foreign script puts up no card');
  assert.ok(
    (await readErrors(page)).some((e) => e.includes('not the game')),
    'but it is recorded',
  );

  // "Keep playing" means it: for the next half minute the game's own faults are only recorded too.
  await breakFrames();
  await page.waitForTimeout(500);
  assert.equal(await card.count(), 0, 'no second card right after "Keep playing"');

  // Reload gives a healthy page.
  await page.reload({ waitUntil: 'load' });
  await waitForScreen(page, 'race', 60_000);
  await breakFrames();
  await card.waitFor({ state: 'visible', timeout: 10_000 });
  await Promise.all([page.waitForEvent('load'), card.getByRole('button', { name: 'Reload' }).click()]);
  await waitForScreen(page, 'race', 60_000);
  assert.deepEqual(await readErrors(page), [], 'a reloaded page starts clean');
  await page.close();
}

// ---- 4. the URL switches ---------------------------------------------------------------------------------

async function flags(browser, url) {
  const open = (flagSet, body) => withPage(browser, gameUrl(url, flagSet), VIEW, body);
  const grids = [];

  for (const track of ['megacity', 'orbital', 'alien']) {
    await open(
      { ...FAST, solo: track, laps: 2, cpu: 4, level: 'hard', speed: 'cruise', seed: 77, autopilot: 1 },
      async (page) => {
        await waitForScreen(page, 'race', 60_000);
        const state = await readState(page);
        const race = await readRace(page);
        assert.equal(state.mode, 'solo', 'solo= starts a solo race at once');
        assert.equal(state.overlay, 'none', 'with no how-to card in the way');
        assert.equal(state.room.settings.track, track, `solo=${track}`);
        assert.equal(state.room.settings.cpu, 'hard', 'level=hard');
        assert.equal(state.room.settings.speed, 'cruise', 'speed=cruise');
        assert.equal(race.laps, 2, 'laps=2');
        assert.equal(race.karts.length, 5, 'cpu=4');
        assert.equal(race.karts[race.myKart].control, 'ai', 'autopilot=1');
        assert.ok(race.time < 0, 'the race begins with the countdown');
        if (track === 'megacity')
          grids.push(race.karts.map((k) => `${k.entrant}@${k.x.toFixed(2)},${k.z.toFixed(2)}`));
        // skipintro=1: GO within a few seconds of the race screen.
        await waitForRaceTime(page, 0, 8000);
        const diagnostics = await page.evaluate(() => window.__nd.diagnostics());
        assert.match(diagnostics, /draw calls: 0,/, 'render=0 draws nothing');
        assert.match(diagnostics, new RegExp(`race: ${track}, 5 karts`));
        assert.equal(await page.locator('.nd-debug').count(), 0, 'no debug readout unless asked for');
        assert.deepEqual(await readErrors(page), []);
      },
    );
  }

  // The same seed gives the same grid; another seed is allowed to differ and a hand-driven kart is 'local'.
  await open(
    { ...FAST, solo: 'megacity', laps: 2, cpu: 4, seed: 77, debug: 1, quality: 'low' },
    async (page) => {
      await waitForScreen(page, 'race', 60_000);
      const race = await readRace(page);
      assert.deepEqual(
        race.karts.map((k) => `${k.entrant}@${k.x.toFixed(2)},${k.z.toFixed(2)}`),
        grids[0],
        'seed=77 repeats the grid',
      );
      assert.equal(race.karts[race.myKart].control, 'local', 'without autopilot the player drives');
      const state = await readState(page);
      assert.equal(state.room.settings.cpu, 'normal', 'the default level');
      assert.equal(state.room.settings.speed, 'race', 'the default speed');
      await page.locator('.nd-debug').waitFor({ state: 'visible', timeout: 5000 });
      await page.waitForFunction(() => /fps/.test(document.querySelector('.nd-debug').textContent), null, {
        timeout: 5000,
      });
      assert.match(
        await page.locator('.nd-debug').innerText(),
        /quality low/,
        'debug=1 shows the readout, quality=low is in force',
      );
      // The settings cannot override a forced quality.
      await act(page, 'setSettings', { quality: 'high' });
      await page.waitForTimeout(400);
      assert.match(await page.evaluate(() => window.__nd.diagnostics()), /quality: low/);
    },
  );

  // Without skipintro the flyover comes first: the countdown has not begun two seconds in.
  await open({ render: 0, mute: 1, solo: 'megacity', cpu: 0 }, async (page) => {
    await waitForScreen(page, 'race', 60_000);
    let race = await readRace(page);
    assert.equal(race.karts.length, 1, 'cpu=0: alone on the track');
    assert.equal(race.laps, 3, 'the track decides the laps when laps= is absent');
    await page.waitForTimeout(2000);
    race = await readRace(page);
    assert.ok(race.time <= -2.9, `the flyover holds the countdown (race time ${race.time})`);
    await waitForRaceTime(page, -1, 15_000);
  });

  // Values that make no sense are ignored one by one.
  await open(
    {
      render: 0,
      mute: 1,
      solo: 'moon',
      laps: 99,
      cpu: 12,
      level: 'godlike',
      speed: 'ludicrous',
      seed: 'x',
      quality: 'ultra',
    },
    async (page) => {
      await waitForScreen(page, 'home');
      await act(page, 'openSolo');
      await act(page, 'setSettings', { seenHowTo: true });
      await act(page, 'setOverlay', 'none');
      await act(page, 'startRace');
      await waitForScreen(page, 'race', 60_000);
      const race = await readRace(page);
      const state = await readState(page);
      assert.equal(race.laps, 3);
      assert.equal(race.karts.length, 8, 'a full grid by default');
      assert.equal(state.room.settings.cpu, 'normal');
      assert.equal(state.room.settings.speed, 'race');
      assert.deepEqual(await readErrors(page), []);
    },
  );

  // r=CODE opens the join card for that room; nonsense does not.
  await open({ render: 0, mute: 1, r: 'abq7k' }, async (page) => {
    await waitForScreen(page, 'join');
    assert.equal((await readState(page)).joinCode, 'ABQ7K');
  });
  await open({ render: 0, mute: 1, r: 'no!' }, async (page) => {
    await waitForScreen(page, 'home');
    assert.equal((await readState(page)).joinCode, null);
  });
}

run(async ({ browser, url }) => {
  await withPage(browser, gameUrl(url, { render: 0, mute: 1 }), VIEW, remembers);
  console.log('remembers: name, pilot, settings and best times survive; damaged and old saves are ignored');

  for (const mode of ['none', 'readonly']) {
    await withPage(
      browser,
      gameUrl(url, { ...FAST, laps: 1, cpu: 1 }),
      VIEW,
      (page) => playsWithoutStorage(page, mode === 'none' ? 'no storage' : 'storage that cannot be written'),
      { initScript: `(${breakStorage})(${JSON.stringify(mode)})` },
    );
  }
  console.log('storage: the game plays with no storage and with storage that refuses to write');

  await withPage(
    browser,
    gameUrl(url, { ...FAST, solo: 'megacity', laps: 1, cpu: 2, autopilot: 1 }),
    VIEW,
    hiddenPage,
  );
  console.log('hidden page: a solo race pauses, waits for the player and resumes without a jump');

  const context = await browser.newContext(VIEW);
  try {
    await frameError(context, gameUrl(url, { ...FAST, solo: 'megacity', laps: 1, cpu: 1, autopilot: 1 }));
  } finally {
    await context.close();
  }
  console.log('frame error: the card comes up once, the loop survives, Reload works');

  await flags(browser, url);
  console.log(
    'flags: solo, laps, cpu, level, speed, seed, autopilot, skipintro, render, debug, quality and r all work',
  );
});
