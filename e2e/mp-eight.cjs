// Eight people in one room: the lobby fills, a ninth is told the room is full, the race starts with eight
// karts that are all driven by their own devices, and all eight finish with the same results on every screen.
//
//   node e2e/mp-eight.cjs          nine pages of one browser, same-browser transport, no graphics
//
// (Nine pages with real peer-to-peer connections are more than the test machine carries; the three-player
// scripts cover the real network.)

'use strict';

const assert = require('node:assert/strict');
const { run } = require('./lib/harness.cjs');
const { waitForScreen, readState, readRace, waitForRaceTime, act, readErrors } = require('./lib/game.cjs');
const { MODE, createPlayers, waitStates } = require('./lib/mp.cjs');

const NAMES = ['Hosty', 'Ann', 'Bo', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus'];
const RACE = { laps: 1, cpu: 0 };

async function main({ browser, url }) {
  assert.equal(MODE, 'local', 'this script runs in local mode only');
  const players = await createPlayers(browser, url, { view: { viewport: { width: 480, height: 270 }, deviceScaleFactor: 1 } });
  try {
    const { host, code } = await players.openRoom(NAMES[0], { mode: 'single', track: 'orbital', fillCpu: false }, RACE);
    const pages = [host];
    for (let i = 1; i < NAMES.length; i++) {
      pages.push(await players.join(NAMES[i], code, RACE, { ownToken: true }));
      await host.waitForFunction((n) => window.__nd.state().room.players.length === n, i + 1, { timeout: 20_000 });
    }
    const lobby = await waitStates(pages, (all) => all.every((s) => s.room.players.length === 8 && s.room.players.every((p) => p.connected)), 30_000, 'eight in the lobby on every screen');
    assert.deepEqual(lobby[0].room.players.map((p) => p.name).sort(), [...NAMES].sort());
    assert.deepEqual(lobby[0].room.players.map((p) => p.seat).sort(), [0, 1, 2, 3, 4, 5, 6, 7], 'everyone has a seat (and a colour) of their own');
    assert.equal(new Set(lobby.map((s) => s.myPlayerId)).size, 8, 'eight different players');
    console.log(`[${MODE}] room ${code}: eight people in the lobby`);

    // ---- the ninth
    const ninth = await players.join('Ninth', code, RACE, { expect: null, ownToken: true });
    await ninth
      .waitForFunction(() => window.__nd.state().net.state === 'failed', null, { timeout: 40_000 })
      .catch(async () => {
        const s = await readState(ninth);
        const h = await readState(host);
        assert.fail(`the ninth was not turned away: ${JSON.stringify({ screen: s.screen, net: s.net, toast: s.toast, me: s.myPlayerId, players: h.room.players.map((p) => [p.id, p.name, p.connected]) })}`);
      });
    const turned = await readState(ninth);
    assert.equal(turned.screen, 'join');
    assert.match(turned.net.error || '', /full/i, `the ninth is told the room is full (${turned.net.error})`);
    assert.equal((await readState(host)).room.players.length, 8);
    console.log(`[${MODE}] the ninth is told: "${turned.net.error}"`);

    // ---- the race
    await act(host, 'startRace');
    for (const page of pages) await waitForScreen(page, 'race', 180_000);
    await waitForRaceTime(host, 3, 90_000);
    const races = await Promise.all(pages.map(readRace));
    const mine = races.map((r) => r.myKart);
    assert.equal(new Set(mine).size, 8, `eight karts, one each: ${mine}`);
    for (let d = 0; d < 8; d++) {
      assert.equal(races[d].karts.length, 8);
      assert.equal(races[d].karts.filter((k) => k.control !== 'remote').length, 1, `${NAMES[d]} drives exactly its own kart`);
    }
    // Every kart is moving on every screen.
    await waitForRaceTime(host, 6, 90_000);
    const later = await Promise.all(pages.map(readRace));
    for (let d = 0; d < 8; d++) {
      for (const k of later[d].karts) assert.ok(k.progress > 20, `${NAMES[d]}'s screen shows kart ${k.id} still near the grid at ${k.progress.toFixed(0)} m`);
    }
    for (const page of pages) await waitForScreen(page, 'results', 400_000);
    const results = await Promise.all(pages.map(async (p) => (await readState(p)).results.results));
    assert.equal(results[0].length, 8);
    assert.ok(results[0].every((r) => r.finished && r.human), `all eight finished: ${results[0].map((r) => `${r.name}:${r.finished}`)}`);
    for (let d = 1; d < 8; d++) assert.deepEqual(results[d], results[0], `${NAMES[d]}'s results are the host's`);
    console.log(`[${MODE}] all eight finished: ${results[0].map((r) => `${r.rank}.${r.name}`).join(' ')}`);

    await act(host, 'advance');
    await waitStates(pages, (all) => all.every((s) => s.screen === 'lobby' && s.room.players.length === 8), 30_000, 'all eight back in the lobby');
    for (const page of pages) assert.deepEqual(await readErrors(page), [], 'the game recorded problems');
    assert.deepEqual(players.problems, [], 'the pages reported problems');
  } finally {
    await players.close();
  }
}

run(main);
