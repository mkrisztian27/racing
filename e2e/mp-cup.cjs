// Two people play a whole Nebula Cup against two computer drivers: lobby, three races, two drafts, podium.
//
//   node e2e/mp-cup.cjs local    two pages of one browser, same-browser transport
//   node e2e/mp-cup.cjs peer     two browser contexts, real peer-to-peer connections
//
// After every race both screens must show the same results and the same cup points. In the first draft both
// people pick their own card; in the second the guest lets the clock pick. The cards drafted are on the
// karts in the next race, on both screens. At the end both stand at the same podium.

'use strict';

const assert = require('node:assert/strict');
const { run } = require('./lib/harness.cjs');
const { waitForScreen, readState, readRace, waitForRaceTime, act, readErrors } = require('./lib/game.cjs');
const { MODE, createPlayers, waitStates, sleep } = require('./lib/mp.cjs');

const POINTS = [15, 12, 10, 8, 6, 4, 2, 1];
const RACE = { laps: 1, cpu: 2, speed: 'hyper' };

async function main({ browser, url }) {
  const players = await createPlayers(browser, url);
  try {
    const { host, code } = await players.openRoom('Hosty', { mode: 'cup' }, RACE);
    const ann = await players.join('Ann', code, RACE);
    const pages = [host, ann];
    const names = ['Hosty', 'Ann'];
    await host.waitForFunction(() => window.__nd.state().room.players.length === 2, null, { timeout: 20_000 });
    const ids = await Promise.all(pages.map(async (p) => (await readState(p)).myPlayerId));
    console.log(`[${MODE}] room ${code}: a cup for Hosty and Ann`);
    await act(host, 'startRace');

    const points = new Map();
    const picked = new Map();
    let tracks = null;
    for (let index = 0; index < 3; index++) {
      for (const page of pages) await waitForScreen(page, 'race', 150_000);
      await waitForRaceTime(host, 0.5, 60_000);
      const races = await Promise.all(pages.map(readRace));
      assert.equal(races[0].karts.length, 4, 'two people and two computer drivers');
      for (const kart of races[0].karts) {
        const want = [...(picked.get(kart.entrant) || [])].sort();
        for (let d = 0; d < 2; d++) {
          const seen = [...races[d].karts[kart.id].upgrades].sort();
          assert.equal(races[d].karts[kart.id].entrant, kart.entrant);
          if (ids.includes(kart.entrant)) {
            assert.deepEqual(seen, want, `${kart.entrant} carries what it drafted into race ${index + 1} on ${names[d]}'s screen`);
          }
        }
        assert.deepEqual(races[1].karts[kart.id].upgrades, kart.upgrades, 'both screens give every kart the same upgrades');
      }

      for (const page of pages) await waitForScreen(page, 'results', 300_000);
      const states = await Promise.all(pages.map(readState));
      assert.deepEqual(states[1].results.results, states[0].results.results, `race ${index + 1}: the guest's results are the host's`);
      assert.deepEqual(states[1].results.cup, states[0].results.cup, `race ${index + 1}: the same cup standings on both screens`);
      tracks = tracks || states[0].room.cup.tracks;
      assert.equal(states[0].results.trackId, tracks[index]);
      for (const r of states[0].results.results) points.set(r.entrant, (points.get(r.entrant) || 0) + POINTS[r.rank - 1]);
      for (const e of states[0].results.cup.entrants) assert.equal(e.points, points.get(e.id), `${e.name} has the right points after race ${index + 1}`);
      console.log(`[${MODE}] race ${index + 1} (${tracks[index]}): ${states[0].results.results.map((r) => `${r.rank}.${r.name}`).join(' ')} | points ${states[0].results.cup.entrants.map((e) => `${e.name} ${e.points}`).join(', ')}`);

      await act(host, 'advance');
      if (index === 2) break;

      // ---- the draft
      for (const page of pages) await waitForScreen(page, 'draft', 30_000);
      const byClock = index === 1 ? ids[1] : null; // in the second draft Ann lets the clock pick
      let clockPickSeen = false;
      const started = Date.now();
      for (;;) {
        const [h, a] = await Promise.all(pages.map(readState));
        if (h.screen !== 'draft') break;
        const draft = h.room.cup.draft;
        assert.ok(draft, 'a draft is on');
        assert.deepEqual(a.room.cup.draft && a.room.cup.draft.cards, draft.cards, 'both screens show the same cards');
        if (draft.turn >= draft.order.length) {
          await act(host, 'advance');
          await sleep(200);
          continue;
        }
        const turn = draft.order[draft.turn];
        const who = ids.indexOf(turn);
        if (who >= 0 && turn !== byClock) {
          const card = draft.cards.findIndex((c) => c.takenBy === null);
          await act(pages[who], 'pickUpgrade', card);
          await waitStates(pages, (all) => all.every((s) => !s.room.cup.draft || s.room.cup.draft.cards[card].takenBy === turn), 15_000, `${names[who]}'s pick shows on both screens`);
          picked.set(turn, [...(picked.get(turn) || []), draft.cards[card].upgrade]);
        } else if (turn === byClock) {
          // Nobody taps: within the pick time (8 s) the clock picks for her, on both screens.
          const states2 = await waitStates(
            pages,
            (all) => all.every((s) => !s.room.cup.draft || s.room.cup.draft.turn !== draft.turn || s.screen !== 'draft'),
            25_000,
            'the clock picks for a player who does not',
          );
          const after = states2[0].room.cup;
          const entrant = after.entrants.find((e) => e.id === turn);
          const got = entrant.upgrades.filter((u) => !(picked.get(turn) || []).includes(u));
          assert.equal(got.length, 1, `the clock gave Ann exactly one card (${entrant.upgrades})`);
          picked.set(turn, [...(picked.get(turn) || []), got[0]]);
          clockPickSeen = true;
        } else {
          await sleep(150); // a computer driver is picking
        }
        assert.ok(Date.now() - started < 120_000, 'the draft does not finish');
      }
      if (byClock) assert.ok(clockPickSeen, 'the pick left to the clock was made');
      const after = await readState(host);
      for (const e of after.room.cup.entrants) {
        if (ids.includes(e.id)) assert.deepEqual([...e.upgrades].sort(), [...(picked.get(e.id) || [])].sort(), `${e.name} holds the cards picked`);
        else picked.set(e.id, e.upgrades);
      }
      console.log(`[${MODE}] draft ${index + 1}: ${after.room.cup.entrants.map((e) => `${e.name} [${e.upgrades.join(', ')}]`).join(' | ')}${byClock ? ' (Ann left hers to the clock)' : ''}`);
    }

    for (const page of pages) await waitForScreen(page, 'podium', 30_000);
    const end = await Promise.all(pages.map(readState));
    assert.equal(end[0].room.cup.finished, true);
    assert.deepEqual(end[1].room.cup, end[0].room.cup, 'the same final standings on both screens');
    const order = end[0].room.cup.entrants.map((e) => e.points);
    assert.deepEqual(order, [...order].sort((a, b) => b - a), 'the podium is in points order');
    console.log(`[${MODE}] podium: ${end[0].room.cup.entrants.map((e) => `${e.name} ${e.points}`).join(', ')}`);
    await act(host, 'advance');
    await waitStates(pages, (all) => all.every((s) => s.screen === 'lobby' && s.room.cup === null), 20_000, 'back in the lobby after the cup');

    for (const page of pages) assert.deepEqual(await readErrors(page), [], 'the game recorded problems');
    assert.deepEqual(players.problems, [], 'the pages reported problems');
  } finally {
    await players.close();
  }
}

run(main);
