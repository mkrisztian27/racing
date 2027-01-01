// Coming and going in the middle of things, through the real game.
//
//   node e2e/mp-rejoin.cjs local    pages of one browser, same-browser transport
//   node e2e/mp-rejoin.cjs peer     a browser context per player, real peer-to-peer connections
//
// One room, three people to begin with (Hosty, Ann, Bo), a three-lap race:
//   - Ann reloads her page mid-race: a computer driver keeps her kart moving meanwhile, and after one tap
//     on "Join" she is back in the race in her own kart;
//   - Cy opens the link while the race is running: waits in the lobby, and is in the next race;
//   - Bo's device stands still for 5 s (a locked phone): no handover, no lost seat, his kart is his again;
//   - the results are the same for everyone who raced;
//   - back in the lobby the host removes Bo: he is told, is at home, and cannot come back;
//   - the next race runs with Hosty, Ann and Cy.

'use strict';

const assert = require('node:assert/strict');
const { run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, readState, readRace, waitForRaceTime, act, readErrors } = require('./lib/game.cjs');
const { MODE, flags, createPlayers, waitStates, sleep } = require('./lib/mp.cjs');

const RACE = { laps: 3, cpu: 1 };

async function kartOf(page, playerId) {
  const race = await readRace(page);
  return race.karts.find((k) => k.entrant === playerId);
}

async function main({ browser, url }) {
  const players = await createPlayers(browser, url);
  try {
    const { host, code } = await players.openRoom('Hosty', { mode: 'single', track: 'megacity' }, RACE);
    let ann = await players.join('Ann', code, RACE);
    const bo = await players.join('Bo', code, RACE);
    await host.waitForFunction(() => window.__nd.state().room.players.length === 3, null, { timeout: 20_000 });
    const annId = (await readState(ann)).myPlayerId;
    const boId = (await readState(bo)).myPlayerId;
    assert.notEqual(annId, boId);
    console.log(`[${MODE}] room ${code}: Hosty, Ann (${annId}) and Bo (${boId})`);

    await act(host, 'startRace');
    for (const page of [host, ann, bo]) await waitForScreen(page, 'race', 120_000);
    await waitForRaceTime(host, 4, 60_000);
    const annKart = (await kartOf(host, annId)).id;
    assert.equal((await readRace(ann)).myKart, annKart);

    // ---- Ann reloads her page in the middle of the race
    await ann.reload({ waitUntil: 'load' });
    await host.waitForFunction((k) => window.__nd.race().karts[k].control === 'ai', annKart, { timeout: 15_000 });
    const left = (await kartOf(host, annId)).progress;
    await waitForScreen(ann, 'join', 30_000);
    assert.equal((await readState(ann)).joinCode, code, 'the reloaded page offers the room it was in');
    await sleep(1500);
    const driven = (await kartOf(host, annId)).progress;
    assert.ok(driven > left + 10, `a computer driver keeps Ann's kart moving while she is away (${left.toFixed(0)} -> ${driven.toFixed(0)} m)`);
    await act(ann, 'joinRoom', code);
    await waitForScreen(ann, 'race', 90_000);
    assert.equal((await readState(ann)).myPlayerId, annId, 'Ann is the same player as before');
    await ann.waitForFunction(
      (k) => {
        const race = window.__nd.race();
        return race && race.myKart === k && race.karts[k].control !== 'remote';
      },
      annKart,
      { timeout: 30_000 },
    );
    await host.waitForFunction((k) => window.__nd.race().karts[k].control === 'remote', annKart, { timeout: 15_000 });
    await sleep(1500);
    const [onHost, onAnn, onBo] = await Promise.all([host, ann, bo].map((p) => kartOf(p, annId)));
    assert.ok(onAnn.progress > driven, 'Ann carries on from where the computer driver had taken her kart');
    assert.ok(Math.abs(onHost.progress - onAnn.progress) < 15, `the host shows Ann where she is (${onHost.progress.toFixed(0)} vs ${onAnn.progress.toFixed(0)} m)`);
    assert.ok(Math.abs(onBo.progress - onAnn.progress) < 15, `Bo shows Ann where she is (${onBo.progress.toFixed(0)} vs ${onAnn.progress.toFixed(0)} m)`);
    console.log(`[${MODE}] Ann reloaded mid-race and has her kart back at ${onAnn.progress.toFixed(0)} m`);

    // ---- Cy arrives while the race is running
    const cy = await players.join('Cy', code, RACE);
    const cyState = await readState(cy);
    assert.equal(cyState.screen, 'lobby', 'a newcomer waits in the lobby during a race');
    assert.equal(cyState.room.phase, 'racing');
    assert.equal(await readRace(cy), null);
    assert.notEqual(cyState.myPlayerId, annId);
    assert.notEqual(cyState.myPlayerId, boId);
    const cyId = cyState.myPlayerId;
    assert.equal((await readState(host)).room.players.length, 4);
    console.log(`[${MODE}] Cy joined during the race and waits in the lobby`);

    // ---- Bo's device stands still for 5 s
    const boKart = (await kartOf(host, boId)).id;
    const before = (await kartOf(host, boId)).progress;
    await bo.evaluate(() => {
      const until = Date.now() + 5000;
      while (Date.now() < until) {
        // a locked phone, a page that is busy: nothing runs
      }
    });
    await host.waitForFunction(
      ([k, id]) => {
        const state = window.__nd.state();
        const seat = state.room.players.find((p) => p.id === id);
        return seat && seat.connected && window.__nd.race().karts[k].control === 'remote';
      },
      [boKart, boId],
      { timeout: 40_000 },
    );
    await bo.waitForFunction(
      (k) => {
        const race = window.__nd.race();
        return window.__nd.state().net.state === 'online' && race && race.myKart === k && race.karts[k].control !== 'remote';
      },
      boKart,
      { timeout: 30_000 },
    );
    await sleep(1000);
    const states = await Promise.all([host, ann, bo].map(readState));
    for (const s of states) {
      assert.equal(s.room.generation, 0, 'no handover because of a pause');
      assert.equal(s.screen, 'race');
      assert.ok(s.room.players.every((p) => p.connected), `everyone is connected: ${JSON.stringify(s.room.players.map((p) => [p.name, p.connected]))}`);
    }
    assert.equal(states[0].mode, 'host');
    assert.equal(states[2].myPlayerId, boId, 'Bo kept his seat');
    const [boOnHost, boOnBo] = await Promise.all([host, bo].map((p) => kartOf(p, boId)));
    assert.ok(boOnHost.progress > before, `Bo's kart went on (${before.toFixed(0)} m before the pause, ${boOnHost.progress.toFixed(0)} m on the host and ${boOnBo.progress.toFixed(0)} m on Bo's own screen after it)`);
    assert.ok(Math.abs(boOnHost.progress - boOnBo.progress) < 15, `the host shows Bo where he is (${boOnHost.progress.toFixed(0)} vs ${boOnBo.progress.toFixed(0)} m)`);
    console.log(`[${MODE}] Bo's device stood still for 5 s: same seat, same host, kart back at ${boOnBo.progress.toFixed(0)} m`);

    // ---- the race ends the same for everyone who raced
    for (const page of [host, ann, bo]) await waitForScreen(page, 'results', 400_000);
    const results = await Promise.all([host, ann, bo].map(async (p) => (await readState(p)).results.results));
    assert.deepEqual(results[1], results[0], 'Ann has the host\'s results');
    assert.deepEqual(results[2], results[0], 'Bo has the host\'s results');
    assert.ok(results[0].filter((r) => r.human).every((r) => r.finished), 'all three people finished');
    assert.equal((await readState(ann)).results.me, annId);
    console.log(`[${MODE}] results agree: ${results[0].map((r) => `${r.rank}.${r.name}`).join(' ')}`);

    // ---- the host removes Bo
    await act(host, 'advance');
    await waitStates([host, ann, bo, cy], (all) => all.every((s) => s.screen === 'lobby'), 30_000, 'everyone back in the lobby');
    await act(host, 'kick', boId);
    await waitForScreen(bo, 'home', 20_000);
    const kicked = await readState(bo);
    assert.match(kicked.toast || '', /removed/i, 'Bo is told that he was removed');
    assert.equal(kicked.joinCode, null, 'the room is not offered to him again');
    await waitStates([host, ann, cy], (all) => all.every((s) => s.room.players.length === 3), 15_000, 'Bo is gone from the lobby');
    await act(bo, 'joinRoom', code);
    await bo.waitForFunction(() => window.__nd.state().net.state === 'failed' || window.__nd.state().screen === 'home', null, { timeout: 40_000 });
    const again = await readState(bo);
    assert.notEqual(again.screen, 'lobby', 'a removed player cannot come back');
    assert.equal((await readState(host)).room.players.length, 3);
    console.log(`[${MODE}] Bo was removed and cannot come back (${again.toast || again.net.error})`);

    // ---- the next race has Cy in it
    await act(host, 'startRace');
    for (const page of [host, ann, cy]) await waitForScreen(page, 'race', 120_000);
    await waitForRaceTime(cy, 2, 60_000);
    const cyRace = await readRace(cy);
    assert.ok(cyRace.myKart >= 0, 'Cy has a kart in the next race');
    const hostRace = await readRace(host);
    assert.equal(hostRace.karts.find((k) => k.entrant === cyId).control, 'remote', 'Cy drives his own kart');
    assert.equal(hostRace.karts.filter((k) => k.control === 'remote').length, 2);
    assert.ok(!hostRace.karts.some((k) => k.entrant === boId), 'Bo is not in the next race');
    console.log(`[${MODE}] the next race runs with Hosty, Ann and Cy`);

    for (const page of [host, ann, bo, cy]) assert.deepEqual(await readErrors(page), [], 'the game recorded problems');
    assert.deepEqual(players.problems, [], 'the pages reported problems');
  } finally {
    await players.close();
  }
}

run(main);
