// A phone in a race with a friend, same-browser transport: what the player who finishes first sees.
//
//   - once the own kart has finished, the driving buttons are gone and only the pause button is left;
//   - the friend who is still on the track when the race ends (40 s after the first finish) is listed with an
//     estimated time, marked as one ("~1:23.4"), and not as "Did not finish".
//
// Pictures: e2e/out/mp-finish-touch-{waiting,results}.png

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, readState, readRace, act, readErrors } = require('./lib/game.cjs');

const PHONE = { viewport: { width: 740, height: 360 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true };

/** The touch buttons a player can see right now, by label. */
function touchButtons(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.nd-touch .nd-tbtn, .nd-touch [class*="nd-t"]')]
      .filter((e) => {
        const box = e.getBoundingClientRect();
        const style = getComputedStyle(e);
        return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      })
      .map((e) => e.className.toString().split(' ').find((c) => c.startsWith('nd-t') && c !== 'nd-tbtn') || e.className),
  );
}

run(async ({ browser, url }) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const context = await browser.newContext(PHONE);
  try {
    const flags = { transport: 'local', mute: 1, skipintro: 1, laps: 1, cpu: 0, render: 0 };
    const host = await context.newPage();
    await host.goto(gameUrl(url, flags));
    await waitForScreen(host, 'home');
    await act(host, 'setProfile', { name: 'Slow' });
    await act(host, 'createRoom');
    await waitForScreen(host, 'lobby');
    const code = (await readState(host)).room.roomCode;

    const guest = await context.newPage();
    await guest.goto(gameUrl(url, { ...flags, autopilot: 1, r: code }));
    await waitForScreen(guest, 'join');
    await act(guest, 'setProfile', { name: 'Quick' });
    await act(guest, 'joinRoom', code);
    await waitForScreen(guest, 'lobby');
    await host.waitForFunction(() => window.__nd.state().room.players.length === 2, null, { timeout: 20_000 });

    await act(host, 'startRace');
    await Promise.all([host, guest].map((p) => waitForScreen(p, 'race', 60_000)));
    await guest.waitForFunction(() => (window.__nd.race() || { time: -1 }).time > 2, null, { timeout: 60_000 });
    // The host holds the brake until the guest is home, then lets go (an idle kart is driven for its player):
    // its kart is on its way when the race ends, with most of a lap behind it.
    await host.bringToFront();
    await host.keyboard.down('ArrowDown');
    const driving = await touchButtons(guest);
    assert.ok(driving.length >= 4, `driving buttons while racing: ${driving.join(', ')}`);
    assert.ok(driving.includes('nd-tbtn-pause'), 'the pause button is there while racing');

    // The guest's kart finishes; the host is still on the grid, so the race goes on (40 s at most).
    await guest.waitForFunction(
      () => {
        const race = window.__nd.race();
        return race !== null && race.karts[race.myKart].finished;
      },
      null,
      { timeout: 240_000 },
    );
    await guest.waitForTimeout(500);
    assert.equal((await readState(guest)).screen, 'race', 'the race goes on for the other player');
    const after = await touchButtons(guest);
    await guest.screenshot({ path: path.join(OUT_DIR, 'mp-finish-touch-waiting.png') });
    assert.deepEqual(after, ['nd-tbtn-pause'], 'after the finish only the pause button is left');
    const race = await readRace(host);
    assert.equal(race.karts[race.myKart].finished, false);
    await host.keyboard.up('ArrowDown');

    await Promise.all([host, guest].map((p) => waitForScreen(p, 'results', 90_000)));
    assert.deepEqual(await touchButtons(guest), [], 'no touch buttons on the results');
    for (const [name, page] of [['host', host], ['guest', guest]]) {
      const rows = await page.locator('.nd-results__list .nd-result').allInnerTexts();
      const flat = rows.map((r) => r.replace(/\s+/g, ' ').trim());
      assert.equal(flat.length, 2, `${name}: two rows`);
      assert.ok(!flat.some((r) => /did not finish/i.test(r)), `${name}: nobody is "Did not finish": ${flat.join(' | ')}`);
      const slow = flat.find((r) => r.includes('Slow'));
      assert.match(slow, /~\d+:\d\d\.\d(?!\d)/, `${name}: an estimated time for the kart still racing: ${slow}`);
      assert.equal(await page.locator('.nd-result__time--estimated').count(), 1, `${name}: one estimate`);
      const quick = flat.find((r) => r.includes('Quick'));
      assert.match(quick, /(?<!~)\d+:\d\d\.\d\d\d/, `${name}: the real time for the finisher: ${quick}`);
      const state = await readState(page);
      assert.ok(state.results.estimates && Object.keys(state.results.estimates).length === 1);
      console.log(`${name}: ${flat.join(' | ')}`);
      assert.deepEqual(await readErrors(page), []);
    }
    await guest.screenshot({ path: path.join(OUT_DIR, 'mp-finish-touch-results.png') });
  } finally {
    await context.close().catch(() => {});
  }
});
