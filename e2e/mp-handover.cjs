// Host handover through the real game: "if the host leaves, the room carries on".
//
//   node e2e/mp-handover.cjs local   pages of one browser, same-browser transport (no network)
//   node e2e/mp-handover.cjs peer    separate browser contexts (own storage each), real peer-to-peer
//                                    connections through the public broker
//
// Room 1 (single races), three players:
//   - the host leaves in the lobby: the other two are together under a new host without tapping anything,
//     the new host changes a setting, a newcomer joins by the ORIGINAL link, all race to the same results;
//   - the (new) host's tab is closed in the middle of a race: the others are back in the lobby together
//     under the next host, told why, and can race again.
// Room 2 (Nebula Cup), three players:
//   - the host leaves on the results of race 1: the standings are intact, the draft and race 2 follow.

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { OUT_DIR, launchBrowser, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, readState, waitForRaceTime, act, readErrors } = require('./lib/game.cjs');

const MODE = process.argv.includes('peer') ? 'peer' : 'local';
const VIEW = { viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 };
const LIVE = (process.argv.find((a) => a.startsWith('--url=')) || '').slice('--url='.length);

function flags(extra) {
  const base = { mute: 1, autopilot: 1, skipintro: 1, laps: 1, cpu: 2, render: 0, ...extra };
  if (MODE === 'local') base.transport = 'local';
  return base;
}

const problems = [];
function watch(page, name) {
  page.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));
  page.on('console', (message) => {
    // A knock on an address nobody holds is an error in the browser's log, and expected here.
    if (message.type() === 'error' && !/peer|webrtc|ice|websocket|net::/i.test(message.text())) {
      problems.push(`${name} console: ${message.text()}`);
    }
  });
}

const hostName = (state) => (state.room ? (state.room.players.find((p) => p.host) || {}).name : null);
const playerNames = (state) => state.room.players.map((p) => p.name).sort();

/** Waits until every page shows a room at `generation` hosted by the same player; returns the states. */
async function waitTogether(pages, generation, timeout) {
  const started = Date.now();
  for (;;) {
    const states = await Promise.all(pages.map(readState));
    const ok =
      states.every((s) => s.room && s.room.generation === generation && s.net.state === 'online' && !s.net.reforming) &&
      new Set(states.map(hostName)).size === 1 &&
      states.filter((s) => s.mode === 'host').length === 1 &&
      new Set(states.map((s) => playerNames(s).join())).size === 1;
    if (ok) return { states, ms: Date.now() - started };
    if (Date.now() - started > timeout) {
      assert.fail(
        `not together at generation ${generation} after ${timeout / 1000} s: ` +
          states
            .map(
              (s) =>
                `${s.screen}/${s.mode}/me ${s.myPlayerId}/gen ${s.room && s.room.generation}/host ${hostName(s)}/${s.net.state}/${s.toast}/` +
                `${s.room && s.room.players.map((p) => `${p.id}:${p.name}:${p.seat}:${p.connected ? 'on' : 'off'}`).join(',')}`,
            )
            .join(' | '),
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function main({ browser, url }) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const second = MODE === 'peer' ? await launchBrowser() : null;
  const shared = MODE === 'local' ? await browser.newContext(VIEW) : null;
  const contexts = [];
  /** A player's page. In peer mode every player has storage (and so a rejoin token) of their own. */
  const newPage = async (name, index) => {
    let context = shared;
    if (!context) {
      context = await (index === 0 ? browser : second).newContext(VIEW);
      contexts.push(context);
    }
    const page = await context.newPage();
    watch(page, name);
    return page;
  };

  async function openRoom(names, settings) {
    const host = await newPage(names[0], 0);
    await host.goto(gameUrl(url, flags({})));
    await waitForScreen(host, 'home');
    await act(host, 'setProfile', { name: names[0] });
    await act(host, 'createRoom');
    await waitForScreen(host, 'lobby', 40_000);
    if (settings) await act(host, 'setRaceSettings', settings);
    const code = (await readState(host)).room.roomCode;
    const pages = [host];
    for (let i = 1; i < names.length; i++) pages.push(await joinByLink(names[i], code, i));
    await host.waitForFunction((n) => window.__nd.state().room.players.length === n, names.length, { timeout: 20_000 });
    return { code, pages };
  }

  async function joinByLink(name, code, index) {
    const page = await newPage(name, index);
    await page.goto(gameUrl(url, flags({ r: code })));
    await waitForScreen(page, 'join');
    await act(page, 'setProfile', { name });
    await act(page, 'joinRoom', code);
    await waitForScreen(page, 'lobby', 60_000);
    return page;
  }

  const order = (state) => state.results.results.map((r) => `${r.rank}:${r.name}`).join(' ');

  try {
    // ---------------------------------------------------------------- room 1: lobby, then mid-race
    {
      const { code, pages } = await openRoom(['Hosty', 'Ann', 'Bo']);
      const [host, ann, bo] = pages;
      const seats = Object.fromEntries((await readState(bo)).room.players.map((p) => [p.name, p.seat]));
      console.log(`[${MODE}] room ${code}: Hosty, Ann and Bo in the lobby`);

      await act(host, 'leaveRoom');
      let { states, ms } = await waitTogether([ann, bo], 1, 40_000);
      console.log(`[${MODE}] host left the lobby -> ${hostName(states[0])} is hosting after ${ms} ms`);
      assert.equal(hostName(states[0]), 'Ann', 'the first guest takes over');
      assert.equal(states[0].mode, 'host');
      assert.equal(states[0].canControl, true);
      assert.equal(states[1].mode, 'guest');
      assert.deepEqual(playerNames(states[1]), ['Ann', 'Bo']);
      for (const s of states) {
        assert.equal(s.screen, 'lobby');
        assert.equal(s.room.roomCode, code, 'the room keeps its code');
        assert.ok(s.shareUrl.endsWith(`r=${code}`), 'the share link is the original one');
        for (const p of s.room.players) assert.equal(p.seat, seats[p.name], `${p.name} keeps the seat`);
      }
      assert.equal(states[0].toast, 'You are hosting now.');
      assert.equal(states[1].toast, 'Ann is hosting now.');
      // The host that left is not offered the room it left, and is at home.
      const gone = await readState(host);
      assert.equal(gone.screen, 'home');
      assert.equal(gone.joinCode, null);
      await host.close();

      // The new host runs the room.
      await act(ann, 'setRaceSettings', { speed: 'hyper' });
      await bo.waitForFunction(() => window.__nd.state().room.settings.speed === 'hyper', null, { timeout: 15_000 });

      // A newcomer with the original link gets in.
      const t0 = Date.now();
      const cy = await joinByLink('Cy', code, 3);
      console.log(`[${MODE}] a newcomer joined by the original link in ${Date.now() - t0} ms`);
      ({ states } = await waitTogether([ann, bo, cy], 1, 20_000));
      assert.deepEqual(playerNames(states[2]), ['Ann', 'Bo', 'Cy'], JSON.stringify(states.map((s) => [s.myPlayerId, s.settings.name, s.room.players])));
      assert.equal(hostName(states[2]), 'Ann');

      // A player who reloads gets back in, into the same seat.
      const boBefore = states[1].room.players.find((p) => p.name === 'Bo');
      await bo.reload();
      await waitForScreen(bo, 'join');
      assert.equal((await readState(bo)).joinCode, code, 'a reload comes back to the room');
      // (Pages of one browser share their saved name: say it again.)
      await act(bo, 'setProfile', { name: 'Bo' });
      await act(bo, 'joinRoom', code);
      await waitForScreen(bo, 'lobby', 60_000);
      ({ states } = await waitTogether([ann, bo, cy], 1, 20_000));
      if (MODE === 'peer') {
        const boAfter = states[1].room.players.find((p) => p.name === 'Bo');
        assert.equal(boAfter.id, boBefore.id, 'the reloaded player has the same player id');
        assert.equal(boAfter.seat, boBefore.seat, 'the reloaded player has the same seat');
      }
      assert.deepEqual(playerNames(states[0]), ['Ann', 'Bo', 'Cy']);

      await act(ann, 'startRace');
      await Promise.all([ann, bo, cy].map((p) => waitForScreen(p, 'results', 300_000)));
      const ends = await Promise.all([ann, bo, cy].map(readState));
      assert.equal(order(ends[1]), order(ends[0]), 'same results on the guest');
      assert.equal(order(ends[2]), order(ends[0]), 'same results on the newcomer');
      console.log(`[${MODE}] race under the new host: ${order(ends[0])}`);
      await act(ann, 'advance');
      await Promise.all([ann, bo, cy].map((p) => waitForScreen(p, 'lobby', 20_000)));

      // The host's tab is closed in the middle of a race.
      await act(ann, 'startRace');
      await Promise.all([ann, bo, cy].map((p) => waitForScreen(p, 'race', 60_000)));
      await Promise.all([bo, cy].map((p) => waitForRaceTime(p, 4, 120_000)));
      const racing = await readState(bo);
      const next = racing.room.players.find((p) => p.id === racing.room.succession[0]).name;
      const closedAt = Date.now();
      await ann.close();
      await Promise.all([bo, cy].map((p) => waitForScreen(p, 'lobby', 40_000)));
      ({ states, ms } = await waitTogether([bo, cy], 2, 40_000));
      const took = Date.now() - closedAt;
      console.log(`[${MODE}] host's tab closed mid-race -> lobby under ${hostName(states[0])} after ${took} ms`);
      assert.ok(took < 15_000, `back in the lobby took ${took} ms`);
      assert.equal(hostName(states[0]), next, 'the next in line (by seat) takes over');
      assert.deepEqual(playerNames(states[0]), ['Bo', 'Cy']);
      const [lead, other] = next === 'Bo' ? [bo, cy] : [cy, bo];
      for (const s of states) {
        assert.equal(s.screen, 'lobby');
        assert.equal(s.room.phase, 'lobby');
        assert.match(s.toast || '', /hosting now\. The race was called off because the host left\./);
      }
      assert.equal(await bo.evaluate(() => window.__nd.race()), null, 'the race is gone');

      assert.equal((await readState(lead)).canControl, true);
      assert.equal((await readState(other)).canControl, false);
      await act(lead, 'startRace');
      await Promise.all([bo, cy].map((p) => waitForScreen(p, 'results', 300_000)));
      const again = await Promise.all([bo, cy].map(readState));
      assert.equal(order(again[1]), order(again[0]));
      console.log(`[${MODE}] race after the mid-race handover: ${order(again[0])}`);
      for (const [name, page] of [['Bo', bo], ['Cy', cy]]) {
        problems.push(...(await readErrors(page)).map((e) => `${name}: ${e}`));
        await page.close();
      }
    }

    // ---------------------------------------------------------------- room 2: a cup, on the results
    {
      const { code, pages } = await openRoom(['Hosty', 'Ann', 'Bo'], { mode: 'cup' });
      const [host, ann, bo] = pages;
      await act(host, 'startRace');
      await Promise.all(pages.map((p) => waitForScreen(p, 'results', 300_000)));
      const before = await readState(bo);
      const standings = (state) => state.room.cup.entrants.map((e) => `${e.name}:${e.points}`).sort().join(' ');
      assert.ok(before.room.cup.entrants.some((e) => e.points > 0), 'race 1 was scored');
      console.log(`[${MODE}] cup room ${code}, after race 1: ${standings(before)}`);

      await host.close();
      const { states, ms } = await waitTogether([ann, bo], 1, 40_000);
      console.log(`[${MODE}] host left on the results -> ${hostName(states[0])} is hosting after ${ms} ms`);
      for (const s of states) {
        assert.equal(s.screen, 'results', 'the results stay up');
        assert.equal(s.room.phase, 'results');
        assert.equal(standings(s), standings(before), 'the standings are intact');
        assert.equal(s.results.cup.raceIndex, 0);
        assert.equal(order(s), order(before), 'the results on screen are the same');
      }
      assert.equal(states[0].canControl, true);

      await act(ann, 'advance');
      await Promise.all([ann, bo].map((p) => waitForScreen(p, 'draft', 20_000)));
      // Everyone picks (people are given a card when their 8 s run out), then the host moves on.
      await ann.waitForFunction(
        () => {
          const draft = window.__nd.state().room.cup.draft;
          return !draft || draft.turn >= draft.order.length;
        },
        null,
        { timeout: 90_000 },
      );
      await act(ann, 'advance');
      await Promise.all([ann, bo].map((p) => waitForScreen(p, 'race', 90_000)));
      const race = await waitForRaceTime(bo, 2, 120_000);
      assert.ok(race.karts.some((k) => k.upgrades.length > 0), 'the upgrades drafted are on the karts');
      const during = await readState(bo);
      assert.equal(during.room.cup.raceIndex, 1, 'race 2 of the cup');
      assert.equal(standings(during), standings(before));
      await Promise.all([ann, bo].map((p) => waitForScreen(p, 'results', 300_000)));
      const after = await Promise.all([ann, bo].map(readState));
      assert.equal(order(after[1]), order(after[0]));
      assert.equal(standings(after[1]), standings(after[0]));
      assert.notEqual(standings(after[0]), standings(before), 'race 2 was scored on top of race 1');
      console.log(`[${MODE}] cup after race 2: ${standings(after[0])}`);
      for (const [name, page] of [['Ann', ann], ['Bo', bo]]) {
        problems.push(...(await readErrors(page)).map((e) => `${name}: ${e}`));
      }
    }

    assert.deepEqual(problems, [], 'the pages reported problems');
  } finally {
    if (shared) await shared.close().catch(() => {});
    for (const context of contexts) await context.close().catch(() => {});
    if (second) await second.close().catch(() => {});
  }
}

if (LIVE) {
  (async () => {
    const browser = await launchBrowser();
    try {
      await main({ browser, url: LIVE });
      console.log('PASS');
    } catch (error) {
      console.error(`FAIL: ${error.stack || error}`);
      process.exitCode = 1;
    } finally {
      await browser.close().catch(() => {});
    }
  })();
} else {
  run(main);
}
