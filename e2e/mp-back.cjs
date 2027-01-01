// The browser's Back (the Back key, an edge swipe on a phone) must not throw a player out of a room or a
// race. Two real pages in Chromium, a real history and a real Back (page.goBack()):
//
//   1. in the lobby, as host and as guest: Back stays on the page and in the room, again and again;
//   2. in a race: Back opens the race menu, Back again closes it, and the race runs on;
//   3. on the results: Back stays;
//   4. after leaving the room, Back works normally again: one Back goes to the page before the game
//      (two for a page that was reloaded while in the room: the first goes to the page before the reload).
//
// Every page starts on another page (about:blank), so a Back that is not held really leaves the game.
// What this cannot show: Chrome's own Back button skips history entries a page added without a tap
// since the last navigation; page.goBack() drives the history directly and does not apply that rule.
//
// Usage: node e2e/mp-back.cjs [local|peer]

'use strict';

const assert = require('node:assert/strict');
const { run } = require('./lib/harness.cjs');
const { waitForScreen, readRace, readState, waitForRaceTime, act } = require('./lib/game.cjs');
const { MODE, createPlayers, sleep } = require('./lib/mp.cjs');

/** A real Back. Returns where the page is afterwards. */
async function back(page) {
  await page.goBack({ waitUntil: 'commit', timeout: 10_000 }).catch((error) => {
    // A Back inside the same page has no navigation to wait for in some versions: the address tells.
    if (!/timeout/i.test(String(error))) throw error;
  });
  await sleep(250);
  return page.url();
}

async function stillInRoom(page, who, where, code) {
  const url = page.url();
  assert.ok(!url.startsWith('about:'), `${who}, ${where}: Back left the game (now at ${url})`);
  const state = await readState(page);
  assert.ok(state.room && state.room.roomCode === code, `${who}, ${where}: no longer in room ${code}`);
  assert.ok(state.mode === 'host' || state.mode === 'guest', `${who}, ${where}: mode is ${state.mode}`);
  return state;
}

run(async ({ browser, url }) => {
  const players = await createPlayers(browser, url);
  try {
    const { host, code } = await players.openRoom('Hosty');
    const guest = await players.join('Guesty', code);
    await host.waitForFunction(() => window.__nd.state().room.players.length === 2, null, { timeout: 15_000 });
    const pages = [
      ['host', host],
      ['guest', guest],
    ];

    // 1. The lobby.
    for (const [who, page] of pages) {
      for (let press = 1; press <= 3; press++) {
        await back(page);
        const state = await stillInRoom(page, who, `lobby, Back no. ${press}`, code);
        assert.equal(state.screen, 'lobby', `${who}: Back in the lobby changed the screen to ${state.screen}`);
        assert.equal(state.room.players.length, 2, `${who}: somebody fell out of the room`);
      }
      assert.match(
        (await readState(page)).toast || '',
        /still in the race room/i,
        `${who}: Back in the lobby says how to leave`,
      );
    }
    if (MODE === 'local') {
      assert.ok(new URL(guest.url()).searchParams.get('r') === code, 'the guest\'s address still names the room');
    }
    console.log('lobby: Back stays in the room (host and guest, three times each)');

    // A guest who reloads the page comes back to the room, and Back still stays.
    await guest.reload({ waitUntil: 'load' });
    await waitForScreen(guest, 'join');
    await act(guest, 'joinRoom', code);
    await waitForScreen(guest, 'lobby', 60_000);
    await host.waitForFunction(
      () => window.__nd.state().room.players.filter((p) => p.connected).length === 2,
      null,
      { timeout: 20_000 },
    );
    for (let press = 1; press <= 2; press++) {
      await back(guest);
      const state = await stillInRoom(guest, 'guest', `lobby after a reload, Back no. ${press}`, code);
      assert.equal(state.screen, 'lobby');
    }
    console.log('lobby: Back still stays after the guest reloaded the page');

    // Leaving and coming straight back: the room is held again at once.
    await act(guest, 'leaveRoom');
    await guest.waitForFunction(() => window.__nd.state().mode === null, null, { timeout: 10_000 });
    await act(guest, 'joinRoom', code);
    await waitForScreen(guest, 'lobby', 60_000);
    await sleep(300);
    await back(guest);
    await stillInRoom(guest, 'guest', 'lobby after leaving and joining again', code);
    assert.equal((await readState(guest)).overlay, 'none');
    await host.waitForFunction(
      () => window.__nd.state().room.players.filter((p) => p.connected).length === 2,
      null,
      { timeout: 20_000 },
    );

    // 2. A race.
    await act(host, 'startRace');
    await Promise.all([waitForScreen(host, 'race', 60_000), waitForScreen(guest, 'race', 60_000)]);
    await Promise.all([waitForRaceTime(host, 1, 120_000), waitForRaceTime(guest, 1, 120_000)]);
    for (const [who, page] of pages) {
      await back(page);
      let state = await stillInRoom(page, who, 'race', code);
      assert.equal(state.screen, 'race', `${who}: Back in a race changed the screen to ${state.screen}`);
      assert.equal(state.overlay, 'pause', `${who}: Back in a race opens the race menu`);
      const before = (await readRace(page)).time;
      await sleep(600);
      assert.ok((await readRace(page)).time > before, `${who}: the race runs on under the race menu`);
      await back(page);
      state = await stillInRoom(page, who, 'race menu', code);
      assert.equal(state.screen, 'race');
      assert.equal(state.overlay, 'none', `${who}: Back with the race menu open closes it`);
    }
    console.log('race: Back opens the race menu, Back again closes it, the race runs on');

    // 3. The results.
    await Promise.all([waitForScreen(host, 'results', 240_000), waitForScreen(guest, 'results', 240_000)]);
    for (const [who, page] of pages) {
      await back(page);
      await back(page);
      const state = await stillInRoom(page, who, 'results', code);
      assert.equal(state.screen, 'results', `${who}: Back on the results changed the screen to ${state.screen}`);
      assert.ok(state.results, `${who}: the results are still there`);
    }
    console.log('results: Back stays on the results');

    // 4. Out of the room, Back is the browser's again: the guest first, then the host.
    for (const [who, page] of [
      ['guest', guest],
      ['host', host],
    ]) {
      await act(page, 'leaveRoom');
      await page.waitForFunction(() => window.__nd.state().mode === null, null, { timeout: 10_000 });
      await sleep(300);
      assert.equal(await page.evaluate(() => window.__nd.state().room), null, `${who}: the room is gone after Leave`);
      assert.ok(!new URL(page.url()).searchParams.has('r') || who === 'guest', `${who}: the address still names a room`);
      let landed = await back(page);
      if (who === 'guest') {
        // This page was reloaded while in the room: the entry below is the page from before the
        // reload, which is the game again (loaded anew). The one below that is the page before the game.
        assert.ok(!landed.startsWith('about:'), `guest: where did the reloaded page's first entry go? (${landed})`);
        await page.waitForFunction(() => window.__nd && window.__nd.phase !== 'boot', null, { timeout: 30_000 });
        landed = await back(page);
      }
      assert.equal(landed, 'about:blank', `${who}: after leaving the room Back leaves the game (at ${landed})`);
      if (who === 'guest') {
        // The host is still in its room and must not have noticed anything but the guest going.
        const state = await stillInRoom(host, 'host', 'after the guest left', code);
        assert.equal(state.screen, 'results');
      }
    }
    console.log('after Leave: Back goes to the page before the game');

    assert.deepEqual(players.problems, [], `problems on the pages:\n${players.problems.join('\n')}`);
  } finally {
    await players.close();
  }
});
