// More ways for a host to go, through the real game (see e2e/mp-handover.cjs for the first ones).
//
//   node e2e/mp-handover2.cjs local   pages of one browser, same-browser transport
//   node e2e/mp-handover2.cjs peer    a browser context per player, real peer-to-peer connections
//
// Room 1 (single races), four players:
//   - the host's tab is closed during the countdown: the others are in the lobby under the next host;
//   - that host's tab is closed too, at once: the two who are left are together under the third host;
//   - a newcomer joins by the ORIGINAL link, and the three race to the same results.
// Room 2 (Nebula Cup), three players:
//   - the host's tab is closed in the draft while it is the host's own turn to pick: the draft goes on
//     under the new host, the pick is made by the clock, and race 2 runs with the standings intact.

'use strict';

const assert = require('node:assert/strict');
const { run } = require('./lib/harness.cjs');
const { waitForScreen, readState, readRace, waitForRaceTime, act, readErrors } = require('./lib/game.cjs');
const { MODE, createPlayers, waitStates, waitTogether, hostName, sleep } = require('./lib/mp.cjs');

const SLOW = MODE === 'peer' ? 90_000 : 45_000;

async function main({ browser, url }) {
  const players = await createPlayers(browser, url);
  try {
    // ------------------------------------------------------------------ room 1
    {
      const RACE = { laps: 1, cpu: 1 };
      const { host, code } = await players.openRoom('Hosty', { mode: 'single', track: 'orbital' }, RACE);
      const ann = await players.join('Ann', code, RACE);
      const bo = await players.join('Bo', code, RACE);
      const cy = await players.join('Cy', code, RACE);
      await waitStates([host, ann, bo, cy], (all) => all.every((s) => s.room.players.length === 4), 30_000, 'four in the lobby');
      console.log(`[${MODE}] room ${code}: Hosty, Ann, Bo and Cy`);

      // ---- the host goes during the countdown
      await act(host, 'startRace');
      for (const page of [ann, bo, cy]) await waitForScreen(page, 'race', 120_000);
      const race = await readRace(ann);
      assert.ok(race.time < 0.5, `still in (or just out of) the countdown when the host goes: ${race.time.toFixed(2)} s`);
      await host.close({ runBeforeUnload: true });
      let states = await waitTogether([ann, bo, cy], SLOW, 'the three left are together after the host went in the countdown');
      assert.equal(hostName(states[0]), 'Ann');
      for (const s of states) {
        assert.equal(s.screen, 'lobby', 'the race was called off');
        assert.equal(s.room.phase, 'lobby');
        assert.equal(s.room.roomCode, code);
        assert.match(s.toast || '', /hosting now/i);
        assert.match(s.toast || '', /called off/i, `everyone is told why the race stopped: ${s.toast}`);
      }
      console.log(`[${MODE}] host gone during the countdown -> Ann hosts (generation ${states[0].room.generation}), race called off`);

      // ---- and the next host right after
      await ann.close({ runBeforeUnload: true });
      states = await waitTogether([bo, cy], SLOW, 'the two left are together after the second host went');
      assert.equal(hostName(states[0]), 'Bo');
      assert.equal(states[0].mode, 'host');
      assert.equal(states[0].room.generation, 2, 'two handovers, two generations on');
      assert.deepEqual(states[0].room.players.filter((p) => p.connected).map((p) => p.name).sort(), ['Bo', 'Cy']);
      console.log(`[${MODE}] second host gone -> Bo hosts (generation 2)`);

      // ---- a newcomer with the original link
      const started = Date.now();
      const dee = await players.join('Dee', code, RACE);
      states = await waitTogether([bo, cy, dee], SLOW, 'the newcomer is in the room');
      assert.equal(hostName(states[2]), 'Bo');
      console.log(`[${MODE}] Dee joined by the original link in ${Date.now() - started} ms`);

      await act(bo, 'startRace');
      for (const page of [bo, cy, dee]) await waitForScreen(page, 'results', 400_000);
      const results = await Promise.all([bo, cy, dee].map(async (p) => (await readState(p)).results.results));
      assert.deepEqual(results[1], results[0]);
      assert.deepEqual(results[2], results[0]);
      assert.ok(results[0].filter((r) => r.human).every((r) => r.finished), 'all three people finished');
      assert.deepEqual(results[0].filter((r) => r.human).map((r) => r.name).sort(), ['Bo', 'Cy', 'Dee']);
      console.log(`[${MODE}] race under the third host: ${results[0].map((r) => `${r.rank}.${r.name}`).join(' ')}`);
      for (const page of [bo, cy, dee]) {
        assert.deepEqual(await readErrors(page), [], 'the game recorded problems');
        await page.close();
      }
    }

    // ------------------------------------------------------------------ room 2
    {
      const RACE = { laps: 1, cpu: 1, speed: 'hyper' };
      const { host, code } = await players.openRoom('Hosty', { mode: 'cup' }, RACE);
      const ann = await players.join('Ann', code, RACE);
      const bo = await players.join('Bo', code, RACE);
      await waitStates([host, ann, bo], (all) => all.every((s) => s.room.players.length === 3), 30_000, 'three in the lobby');
      const hostId = (await readState(host)).myPlayerId;
      const ids = { [hostId]: host, [(await readState(ann)).myPlayerId]: ann, [(await readState(bo)).myPlayerId]: bo };
      await act(host, 'startRace');
      for (const page of [host, ann, bo]) await waitForScreen(page, 'results', 400_000);
      const scored = (await readState(ann)).room.cup.entrants.map((e) => [e.id, e.points]);
      await act(host, 'advance');
      for (const page of [host, ann, bo]) await waitForScreen(page, 'draft', 30_000);

      // Picks are made until it is the host's own turn; then its tab is closed.
      const started = Date.now();
      let cards = null;
      for (;;) {
        const s = await readState(host);
        const draft = s.room.cup.draft;
        assert.ok(draft && draft.turn < draft.order.length, 'the host\'s turn comes before the draft is over');
        const turn = draft.order[draft.turn];
        if (turn === hostId) {
          cards = draft.cards;
          break;
        }
        if (ids[turn]) await act(ids[turn], 'pickUpgrade', draft.cards.findIndex((c) => c.takenBy === null));
        await sleep(200);
        assert.ok(Date.now() - started < 60_000, 'the host\'s turn never came');
      }
      await host.close({ runBeforeUnload: true });
      let states = await waitTogether([ann, bo], SLOW, 'the two left are together after the host went in the draft');
      for (const s of states) {
        assert.equal(s.screen, 'draft', 'the draft is still on');
        assert.deepEqual(s.room.cup.entrants.map((e) => [e.id, e.points]).sort(), [...scored].sort(), 'the standings are intact');
        assert.deepEqual(s.room.cup.draft.cards.map((c) => c.upgrade), cards.map((c) => c.upgrade), 'the same cards are on the table');
      }
      const newHost = states[0].mode === 'host' ? ann : bo;
      console.log(`[${MODE}] host gone on its own pick in the draft -> ${hostName(states[0])} hosts, draft still on`);

      // The pick of the player who left is made by the clock; the others pick; the cup goes on.
      const draftStart = Date.now();
      for (;;) {
        const s = await readState(newHost);
        if (s.screen !== 'draft') break;
        const draft = s.room.cup.draft;
        if (!draft || draft.turn >= draft.order.length) await act(newHost, 'advance');
        else if (ids[draft.order[draft.turn]] && draft.order[draft.turn] !== hostId) {
          await act(ids[draft.order[draft.turn]], 'pickUpgrade', draft.cards.findIndex((c) => c.takenBy === null));
        }
        await sleep(250);
        assert.ok(Date.now() - draftStart < 90_000, 'the draft does not finish after the handover');
      }
      for (const page of [ann, bo]) await waitForScreen(page, 'race', 150_000);
      await waitForRaceTime(newHost, 1, 60_000);
      const race2 = await readRace(newHost);
      const gone = race2.karts.find((k) => k.entrant === hostId);
      assert.ok(gone, 'the kart of the host that left is still in the cup');
      assert.equal(gone.control, 'ai', 'a computer driver has it');
      assert.equal(gone.upgrades.length, 1, 'with the card the clock picked for it');
      for (const page of [ann, bo]) await waitForScreen(page, 'results', 400_000);
      const after = await Promise.all([ann, bo].map(readState));
      assert.deepEqual(after[1].results.results, after[0].results.results);
      assert.deepEqual(after[1].results.cup, after[0].results.cup);
      assert.equal(after[0].room.cup.raceIndex, 1);
      for (const [id, points] of scored) {
        const now = after[0].results.cup.entrants.find((e) => e.id === id).points;
        assert.ok(now > points, `${id} has race 1's points and race 2's (${points} -> ${now})`);
      }
      console.log(`[${MODE}] race 2 of the cup under the new host: ${after[0].results.results.map((r) => `${r.rank}.${r.name}`).join(' ')}`);
      for (const page of [ann, bo]) assert.deepEqual(await readErrors(page), [], 'the game recorded problems');
    }
    assert.deepEqual(players.problems, [], 'the pages reported problems');
  } finally {
    await players.close();
  }
}

run(main);
