// Keyboard driving in the real game, at laptop size: both key sets steer and accelerate, Down or S
// brakes, E or Enter uses the item, Shift or Space drifts, Esc or P pauses; keys are let go when the
// window loses focus; the game takes its keys from the page (nothing scrolls) but never a Ctrl chord.
// The effect is read from window.__nd.race() and the HUD. Drawing is off (render=0).
//
// Usage: node e2e/input-race-keys.cjs

'use strict';

const assert = require('node:assert/strict');
const { withPage, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, waitForRaceTime, readState, readErrors } = require('./lib/game.cjs');
const { contextFor, until } = require('./hud-race-lib.cjs');

function read(page) {
  return page.evaluate(() => {
    const race = window.__nd.race();
    const kart = race.karts[race.myKart];
    const hud = document.querySelector('.nd-hud');
    return {
      time: race.time,
      paused: race.paused,
      x: kart.x,
      z: kart.z,
      kmh: Number(document.querySelector('.nd-hud-meter-speed').textContent),
      tier: Number(document.querySelector('.nd-hud-meter').dataset.tier),
      boosting: hud.classList.contains('is-boosting'),
      rolling: hud.classList.contains('is-rolling'),
      hasItem:
        !document.querySelector('.nd-hud-item').classList.contains('is-empty') &&
        !hud.classList.contains('is-rolling'),
      touchControls: document.querySelector('.nd-touch').classList.contains('is-on'),
      scroll: window.scrollX + window.scrollY + document.scrollingElement.scrollTop,
      keys: window.__keys,
    };
  });
}

/** Sideways speed in m/s (the megacity start straight runs along x, so sideways is z). */
async function sideways(page, ms = 120) {
  const a = await read(page);
  await page.waitForTimeout(ms);
  const b = await read(page);
  return (b.z - a.z) / Math.max(0.05, b.time - a.time);
}

run(async ({ browser, url }) => {
  const address = gameUrl(url, {
    solo: 'megacity',
    laps: 1,
    cpu: 0,
    skipintro: 1,
    render: 0,
    mute: 1,
    seed: 5,
  });
  await withPage(browser, address, contextFor('laptop'), async (page) => {
    const keys = page.keyboard;
    const wait = (what, check, timeout) => until(page, what, () => read(page), check, timeout);
    await waitForScreen(page, 'race', 60_000);
    // Records what became of each key press, after the game has seen it.
    await page.evaluate(() => {
      window.__keys = {};
      window.addEventListener('keydown', (event) => {
        window.__keys[(event.ctrlKey ? 'Ctrl+' : '') + event.code] = event.defaultPrevented;
      });
    });

    // No auto-accelerate with a keyboard, and no touch controls.
    await waitForRaceTime(page, 1.0, 60_000);
    let now = await read(page);
    assert.ok(now.kmh <= 2, `hands off, the kart stays on the grid (${now.kmh} km/h)`);
    assert.equal(now.touchControls, false, 'no touch controls on a laptop');

    // Ctrl is never the game's: Ctrl+Up does not drive and is left to the browser.
    await keys.down('Control');
    await keys.down('ArrowUp');
    await page.waitForTimeout(400);
    now = await read(page);
    await keys.up('ArrowUp');
    await keys.up('Control');
    assert.ok(now.kmh <= 2, 'Ctrl+Up does not accelerate');
    assert.equal(now.keys['Ctrl+ArrowUp'], false, 'a Ctrl chord is not taken from the browser');
    assert.equal(now.keys['Ctrl+ControlLeft'], false, 'Ctrl itself is not bound');

    // Up accelerates; W does too.
    await keys.down('ArrowUp');
    await wait('Up accelerates', (s) => s.kmh > 40, 6000);
    await keys.up('ArrowUp');
    await keys.down('KeyW');
    // Hands off the steering to the row of item boxes.
    await wait('W keeps accelerating, up to the item boxes', (s) => s.rolling || s.hasItem, 20_000);

    // Down brakes, then reverses back up the straight; S does the same.
    const fast = (await read(page)).kmh;
    assert.ok(fast > 60, `up to speed (${fast} km/h)`);
    await keys.up('KeyW');
    await keys.down('ArrowDown');
    const stopped = await wait('Down brakes to a stop', (s) => s.kmh <= 3, 8000);
    await keys.up('ArrowDown');
    await keys.down('KeyS');
    await wait('S reverses', (s) => s.x < stopped.x - 25 && s.hasItem, 20_000);
    await keys.up('KeyS');

    // E uses the item. (Enter is the same binding; it is pressed below for the page's sake.)
    await keys.down('KeyW');
    await keys.press('KeyE');
    await wait('E uses the item', (s) => !s.hasItem, 5000);
    await wait('pulling away', (s) => s.kmh > 40 && s.x > stopped.x - 24, 10_000);

    // Left / Right and A / D steer, in opposite directions.
    await keys.down('ArrowLeft');
    const left = await until(
      page,
      'Left turns the kart',
      () => sideways(page),
      (v) => Math.abs(v) > 1.5,
      3000,
    );
    await keys.up('ArrowLeft');
    await keys.down('KeyD');
    const right = await until(
      page,
      'D turns it the other way',
      () => sideways(page),
      (v) => v * left < 0 && Math.abs(v) > 1.5,
      4000,
    );
    await keys.up('KeyD');
    await keys.down('KeyA');
    await until(
      page,
      'A turns it back',
      () => sideways(page),
      (v) => v * left > 0 || Math.abs(v) < 1,
      4000,
    );
    await keys.up('KeyA');
    for (let tap = 0; tap < 12; tap++) {
      const v = await sideways(page, 100);
      if (Math.abs(v) < 1.2) break;
      const key = v * right > 0 ? 'ArrowLeft' : 'ArrowRight';
      await keys.down(key);
      await page.waitForTimeout(Math.min(200, 60 + Math.abs(v) * 14));
      await keys.up(key);
    }

    // Space drifts (with a direction held) and letting go boosts; Shift does the same.
    await wait('speed for a drift', (s) => s.kmh >= 52, 8000);
    const towardsMiddle =
      ((await read(page)).z > 0 ? -1 : 1) * Math.sign(right) > 0 ? 'ArrowRight' : 'ArrowLeft';
    await keys.down(towardsMiddle);
    await page.waitForTimeout(120);
    await keys.down('Space');
    await wait('Space charges a drift', (s) => s.tier >= 1, 6000);
    await keys.up('Space');
    await wait('letting go boosts', (s) => s.boosting, 3000);
    await keys.up(towardsMiddle);
    await keys.down('ArrowDown');
    await wait('slow again', (s) => s.kmh < 20, 8000);
    await keys.up('ArrowDown');
    await wait('speed for a second drift', (s) => s.kmh >= 52, 8000);
    const back = towardsMiddle === 'ArrowRight' ? 'ArrowLeft' : 'ArrowRight';
    await keys.down(back);
    await page.waitForTimeout(120);
    await keys.down('ShiftLeft');
    await wait('Shift charges a drift', (s) => s.tier >= 1, 6000);
    await keys.up('ShiftLeft');
    await keys.up(back);

    // Losing focus lets go of every key: the kart coasts instead of driving on.
    await wait('at speed', (s) => s.kmh > 45, 8000);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    const coasting = await read(page);
    await wait('keys released on blur', (s) => s.kmh < coasting.kmh * 0.6, 12_000);
    await keys.up('KeyW');

    // Esc and P both pause and resume.
    for (const key of ['Escape', 'KeyP']) {
      await keys.press(key);
      await until(
        page,
        `${key} pauses`,
        () => readState(page),
        (s) => s.overlay === 'pause',
      );
      assert.equal((await read(page)).paused, true, `${key} stops a solo race`);
      await keys.press(key);
      await until(
        page,
        `${key} resumes`,
        () => readState(page),
        (s) => s.overlay === 'none',
      );
      assert.equal((await read(page)).paused, false);
    }

    // The game's keys are taken from the page: nothing scrolls, nothing activates.
    for (const key of [
      'Space',
      'Enter',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'KeyQ',
      'ShiftRight',
    ])
      await keys.press(key);
    now = await read(page);
    for (const key of [
      'Space',
      'Enter',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'KeyW',
      'KeyA',
      'KeyS',
      'KeyD',
      'KeyE',
      'KeyQ',
      'ShiftLeft',
      'ShiftRight',
      'Escape',
      'KeyP',
    ]) {
      assert.equal(now.keys[key], true, `${key} is taken by the game during a race`);
    }
    assert.equal(now.scroll, 0, 'the page did not scroll');
    assert.equal(now.keys.ControlLeft, undefined, 'Ctrl alone was never seen without its flag');

    assert.deepEqual(await readErrors(page), [], 'window.__nd.errors');
    console.log(
      `keyboard: sideways ${left.toFixed(1)} / ${right.toFixed(1)} m/s, braked from ${fast} km/h and reversed, item used, two drifts, blur, Esc and P all behaved`,
    );
  });
});
