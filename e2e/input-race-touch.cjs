// Touch driving in the real game: a phone (on its side and upright) in a solo race with nobody else
// driving the kart, real multi-touch sent through the DevTools protocol, and the effect read back from
// window.__nd.race() and the HUD. Covers the "pad" (slider) and "buttons" (arrows) schemes: the kart
// accelerates by itself, steers both ways, brakes, uses its item, drifts and boosts; two fingers work
// together, one lifting leaves the other, a cancelled touch releases; the controls hide under the pause
// menu and re-lay out when the phone is turned. Drawing is off (render=0).
//
// Usage: node e2e/input-race-touch.cjs [phone|portrait ...] [pad|buttons ...]

'use strict';

const assert = require('node:assert/strict');
const { withPage, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, waitForRaceTime, readState, act, readErrors } = require('./lib/game.cjs');
const { VIEWS, contextFor, until, fingers, centre } = require('./hud-race-lib.cjs');

const args = process.argv.slice(2);
const views = args.filter((a) => a === 'phone' || a === 'portrait');
const schemes = args.filter((a) => a === 'pad' || a === 'buttons');

/** The kart and what the HUD says about it. */
function read(page) {
  return page.evaluate(() => {
    const race = window.__nd.race();
    const kart = race.karts[race.myKart];
    const hud = document.querySelector('.nd-hud');
    const item = document.querySelector('.nd-hud-item');
    return {
      time: race.time,
      paused: race.paused,
      x: kart.x,
      z: kart.z,
      progress: kart.progress,
      kmh: Number(document.querySelector('.nd-hud-meter-speed').textContent),
      tier: Number(document.querySelector('.nd-hud-meter').dataset.tier),
      buttonTier: Number(document.querySelector('.nd-touch').dataset.tier),
      boosting: hud.classList.contains('is-boosting'),
      rolling: hud.classList.contains('is-rolling'),
      hasItem: !item.classList.contains('is-empty') && !hud.classList.contains('is-rolling'),
      itemCount: document.querySelector('.nd-hud-item-count').textContent,
      down: [...document.querySelectorAll('.nd-tbtn.is-down')].map((n) => n.getAttribute('aria-label')),
      slider: document.querySelector('.nd-touch-slider').classList.contains('is-active'),
      controls: document.querySelector('.nd-touch').classList.contains('is-on'),
    };
  });
}

/** Sideways speed (m/s along world z: the megacity start straight runs along x) over a short moment. */
async function drift(page, ms = 260) {
  const a = await read(page);
  await page.waitForTimeout(ms);
  const b = await read(page);
  return (b.z - a.z) / Math.max(0.05, b.time - a.time);
}

/** Steering for a scheme: the slider under a thumb, or the two arrow buttons. */
async function steering(page, touch, scheme) {
  if (scheme === 'buttons') {
    const left = await centre(page, '.nd-tbtn-left');
    const right = await centre(page, '.nd-tbtn-right');
    return {
      hold: (side) => touch.press(1, side < 0 ? left.x : right.x, left.y),
      release: () => touch.lift(1),
    };
  }
  const zone = await centre(page, '.nd-touch-zone');
  const start = {
    x: Math.round(zone.box.x + zone.box.width * 0.5),
    y: Math.round(zone.box.y + zone.box.height * 0.7),
  };
  return {
    async hold(side) {
      await touch.press(1, start.x, start.y);
      for (let step = 1; step <= 4; step++) await touch.move(1, start.x + side * step * 18, start.y);
    },
    release: () => touch.lift(1),
  };
}

async function drive(page, context, view, scheme) {
  const where = `${view} ${scheme}`;
  const cdp = await context.newCDPSession(page);
  const touch = fingers(cdp);
  const state = () => read(page);
  const wait = (what, check, timeout) => until(page, `${where}: ${what}`, state, check, timeout);

  await waitForScreen(page, 'race', 60_000);
  if (scheme !== 'pad') await act(page, 'setSettings', { touchScheme: scheme });
  let now = await wait('controls up', (s) => s.controls);
  assert.equal(
    await page.evaluate((s) => document.querySelector('.nd-touch').dataset.scheme === s, scheme),
    true,
    `${where}: scheme applied`,
  );
  assert.equal(
    await page.locator('.nd-tbtn-accel').isVisible(),
    false,
    `${where}: no Accelerate button with auto-accelerate`,
  );

  // Auto-accelerate: no finger down, and the kart pulls away at GO.
  await waitForRaceTime(page, 1.6, 60_000);
  now = await state();
  assert.ok(now.kmh > 30 && now.progress > 5, `${where}: the kart accelerates by itself (${now.kmh} km/h)`);

  // Hands off along the start straight to the row of item boxes: the roulette spins.
  await wait('item box', (s) => s.rolling || s.hasItem, 20_000);

  // Brake: slows the kart although auto-accelerate is on, and gives way again when lifted.
  const before = (await state()).kmh;
  assert.ok(before > 60, `${where}: up to speed before braking (${before} km/h)`);
  const brake = await centre(page, '.nd-tbtn-brake');
  await touch.press(3, brake.x, brake.y);
  await wait('brake held', (s) => s.down.includes('Brake'));
  await wait('slowing down', (s) => s.kmh < Math.min(30, before * 0.5), 8000);
  // Still held once stopped, Brake reverses: back up the straight, which also leaves room for what follows.
  const stopped = await wait('stopped', (s) => s.kmh <= 3, 8000);
  await wait('reversing', (s) => s.x < stopped.x - 25 && s.hasItem, 20_000);
  await touch.lift(3);
  await wait('brake released', (s) => !s.down.includes('Brake'));
  await wait('pulling away again', (s) => s.kmh > 40 && s.x > stopped.x - 24, 10_000);

  // Steering: left and right push the kart to opposite sides.
  const steer = await steering(page, touch, scheme);
  await steer.hold(-1);
  const goingLeft = await until(
    page,
    `${where}: steering left turns the kart`,
    () => drift(page, 120),
    (v) => Math.abs(v) > 1.5,
    3000,
  );
  if (scheme === 'pad')
    assert.equal((await state()).slider, true, `${where}: the slider shows under the thumb`);
  else assert.deepEqual((await state()).down, ['Steer left'], `${where}: the left arrow is held`);
  await steer.release();
  await steer.hold(1);
  const goingRight = await until(
    page,
    `${where}: steering right turns the kart the other way`,
    () => drift(page, 120),
    (v) => v * goingLeft < 0 && Math.abs(v) > 1.5,
    4000,
  );
  await steer.release();
  // Point the kart down the straight again with short taps, so the drift starts with room on both sides.
  const right = Math.sign(goingRight);
  for (let tap = 0; tap < 12; tap++) {
    const sideways = await drift(page, 100);
    if (Math.abs(sideways) < 1.2) break;
    await steer.hold(sideways * right > 0 ? -1 : 1);
    await page.waitForTimeout(Math.min(160, 30 + Math.abs(sideways) * 14));
    await steer.release();
  }
  await wait('speed for a drift', (s) => s.kmh >= 52, 8000);

  // Drift: steer and hold Drift with a second finger. The charge shows on the meter and on the button,
  // and letting go of Drift fires the boost.
  // Towards the middle of the straight (z = 0), so the arc has room before it meets a wall.
  const side = ((await state()).z > 0 ? -1 : 1) * right;
  const driftButton = await centre(page, '.nd-tbtn-drift');
  await steer.hold(side);
  await touch.press(2, driftButton.x, driftButton.y);
  now = await wait('drift charging with two fingers down', (s) => s.tier >= 1 && s.buttonTier >= 1, 6000);
  assert.ok(
    now.down.includes('Drift') && (scheme === 'pad' ? now.slider : now.down.length === 2),
    `${where}: both fingers are held`,
  );
  await touch.lift(2);
  await wait('drift boost', (s) => s.boosting, 3000);
  await steer.release();
  await wait('everything released', (s) => s.down.length === 0 && !s.slider);

  // Item: one tap uses it.
  const held = await state();
  const item = await centre(page, '.nd-tbtn-item');
  assert.equal(
    await page.locator('.nd-tbtn-item.is-empty').count(),
    0,
    `${where}: the Item button shows the item`,
  );
  // A quick tap, down and up with no frame guaranteed in between: it must not be lost.
  await touch.press(4, item.x, item.y);
  await touch.lift(4);
  await wait('item used', (s) => !s.hasItem || s.itemCount !== held.itemCount, 5000);

  // Two fingers again; one lifts and the other stays down.
  await steer.hold(-1);
  await touch.press(2, driftButton.x, driftButton.y);
  await wait(
    'held again',
    (s) => s.down.includes('Drift') && (scheme === 'pad' ? s.slider : s.down.includes('Steer left')),
  );
  await steer.release();
  now = await wait('steering finger lifted', (s) => !s.slider && !s.down.includes('Steer left'));
  assert.deepEqual(now.down, ['Drift'], `${where}: lifting one finger leaves the other down`);
  await steer.hold(1);
  await wait(
    'steering again under a held Drift',
    (s) => s.down.includes('Drift') && (scheme === 'pad' ? s.slider : s.down.includes('Steer right')),
  );

  // The system takes the fingers away mid-press: nothing stays held.
  await touch.cancel();
  await wait('cancel releases everything', (s) => s.down.length === 0 && !s.slider);
  await wait('no drift left over', (s) => s.tier === 0, 4000);

  // Pause button: the menu opens, the race stops and the controls go away; back on resume.
  const pause = await centre(page, '.nd-tbtn-pause');
  await touch.press(5, pause.x, pause.y);
  await touch.lift(5);
  await until(
    page,
    `${where}: pause menu`,
    () => readState(page),
    (s) => s.overlay === 'pause',
  );
  now = await wait('controls hidden while paused', (s) => !s.controls && s.paused);
  assert.equal(
    await page.locator('.nd-tbtn-drift').isVisible(),
    false,
    `${where}: Drift is not on screen under the pause menu`,
  );
  await act(page, 'resume');
  await wait('controls back', (s) => s.controls && !s.paused);

  // Turn the phone mid-race: the controls follow the new shape and still work.
  const other = view === 'phone' ? VIEWS.portrait : VIEWS.phone;
  await page.setViewportSize({ width: other.width, height: other.height });
  await until(
    page,
    `${where}: controls re-laid out after turning`,
    () =>
      page.evaluate(() => {
        const visible = [...document.querySelectorAll('.nd-tbtn')].filter(
          (n) => getComputedStyle(n).display !== 'none',
        );
        const zone = document.querySelector('.nd-touch-zone').getBoundingClientRect();
        return {
          view: [window.innerWidth, window.innerHeight],
          out: visible
            .filter((n) => {
              const b = n.getBoundingClientRect();
              return (
                b.left < 20 ||
                b.top < 4 ||
                b.right > window.innerWidth - 20 ||
                b.bottom > window.innerHeight - 12
              );
            })
            .map((n) => n.getAttribute('aria-label')),
          zone: [
            Math.round(zone.left),
            Math.round(zone.top),
            Math.round(zone.width),
            Math.round(zone.height),
          ],
        };
      }),
    (s) =>
      s.view[0] === other.width &&
      s.out.length === 0 &&
      (scheme !== 'pad' ||
        (s.zone[2] === Math.round(other.width / 2) && s.zone[1] + s.zone[3] === other.height)),
  );
  const turned = await centre(page, '.nd-tbtn-drift');
  await touch.press(6, turned.x, turned.y);
  await wait('Drift works after turning', (s) => s.down.includes('Drift'));
  await touch.lift(6);
  await wait('and releases', (s) => s.down.length === 0);

  assert.deepEqual(await readErrors(page), [], `${where}: window.__nd.errors`);
  console.log(
    `${where}: sideways ${goingLeft.toFixed(1)} / ${goingRight.toFixed(1)} m/s, braked from ${before} km/h, item used, drift charged and boosted, cancel, pause and turning all behaved`,
  );
}

run(async ({ browser, url }) => {
  for (const view of views.length ? views : ['phone', 'portrait']) {
    for (const scheme of schemes.length ? schemes : ['pad', 'buttons']) {
      const address = gameUrl(url, {
        solo: 'megacity',
        laps: 1,
        cpu: 0,
        skipintro: 1,
        render: 0,
        mute: 1,
        seed: 5,
      });
      const options = contextFor(view);
      await withPage(browser, address, options, (page) => drive(page, page.context(), view, scheme));
    }
  }
});
