// Three people and five computer drivers race three laps, and every screen must tell the same story.
//
//   node e2e/mp-race3.cjs local    three pages of one browser, same-browser transport
//   node e2e/mp-race3.cjs peer     three browser contexts, real peer-to-peer connections
//
// Checked:
//   - the countdown ends within 150 ms of the same moment on all three devices;
//   - during the race every device shows the other two people's karts within a few metres of where their
//     own devices have them, moving smoothly: no jumps, no freezes, nobody left behind at the start;
//   - a hit is told on the victim's and on the attacker's screen, and the third screen sees the victim slow;
//   - laps and finishing order agree; the results are identical on all three.

'use strict';

const assert = require('node:assert/strict');
const { run } = require('./lib/harness.cjs');
const { waitForScreen, readState, waitForRaceTime, act, readErrors } = require('./lib/game.cjs');
const { MODE, createPlayers, startSampler, readSamples, placeAt, percentile, sleep } = require('./lib/mp.cjs');

const NAMES = ['Hosty', 'Ann', 'Bo'];
const LAPS = Number((process.argv.find((a) => a.startsWith('--laps=')) || '--laps=3').slice(7));

/** Writes down the lines of the message feed as they appear, with the race time. */
function watchFeed(page) {
  return page.evaluate(() => {
    window.__feed = [];
    const seen = new Set();
    window.__feedTimer = window.setInterval(() => {
      const feed = document.querySelector('.nd-hud-feed');
      const race = window.__nd.race();
      if (!feed || !race) return;
      for (const line of feed.children) {
        const text = line.textContent || '';
        if (!text || seen.has(line)) continue;
        seen.add(line);
        window.__feed.push({ t: race.time, text });
      }
    }, 100);
  });
}

async function main({ browser, url }) {
  const players = await createPlayers(browser, url);
  try {
    const { host, code } = await players.openRoom(NAMES[0], { mode: 'single', track: 'megacity', fillCpu: true }, { laps: LAPS, cpu: 5, render: 0 });
    const ann = await players.join(NAMES[1], code, { laps: LAPS, cpu: 5, render: 0 });
    const bo = await players.join(NAMES[2], code, { laps: LAPS, cpu: 5, render: 0 });
    const pages = [host, ann, bo];
    await host.waitForFunction(() => window.__nd.state().room.players.length === 3, null, { timeout: 20_000 });
    console.log(`[${MODE}] room ${code}: three people in the lobby`);

    await act(host, 'startRace');
    for (const page of pages) await waitForScreen(page, 'race', 90_000);
    for (const page of pages) {
      await startSampler(page, 100);
      await watchFeed(page);
    }
    const first = await Promise.all(pages.map((p) => p.evaluate(() => window.__nd.race())));
    assert.ok(first.every((r) => r && r.karts.length === 8), `eight karts everywhere: ${first.map((r) => r && r.karts.length)}`);
    const mine = first.map((r) => r.myKart);
    assert.equal(new Set(mine).size, 3, `each person has a kart of their own: ${mine}`);
    for (let d = 0; d < 3; d++) {
      const controls = first[d].karts.map((k) => k.control);
      // Every device drives its own kart; the host also drives the five computer karts.
      const own = controls.filter((c) => c !== 'remote').length;
      assert.equal(own, d === 0 ? 6 : 1, `${NAMES[d]} drives ${own} karts (${controls})`);
    }

    for (const page of pages) await waitForScreen(page, 'results', 90_000 + LAPS * 120_000);
    const samples = await Promise.all(pages.map(readSamples));
    const feeds = await Promise.all(pages.map((p) => p.evaluate(() => window.__feed)));
    const states = await Promise.all(pages.map(readState));

    // ---- the countdown ends at the same moment
    // Each device's clock says when its race time was zero: wall clock minus race time, over the first seconds.
    const goAt = samples.map((list) => {
      const early = list.filter((s) => s.t > -2.5 && s.t < 3).map((s) => s.w - s.t * 1000).sort((a, b) => a - b);
      return percentile(early, 0.5);
    });
    const spread = Math.max(...goAt) - Math.min(...goAt);
    console.log(`[${MODE}] GO on the three devices within ${spread.toFixed(0)} ms (${goAt.map((g) => (g - goAt[0]).toFixed(0)).join(', ')})`);
    assert.ok(Number.isFinite(spread), 'no samples around GO');
    assert.ok(spread <= 150, `the countdown ended ${spread.toFixed(0)} ms apart`);

    // ---- every device sees the other two people where their own devices have them
    let worst = { p95: 0 };
    for (let d = 0; d < 3; d++) {
      for (let o = 0; o < 3; o++) {
        if (o === d) continue;
        const kart = mine[o];
        const apart = [];
        let jumps = 0;
        let freezes = 0;
        let prev = null;
        for (const s of samples[d]) {
          if (s.t < 0.5) {
            prev = null;
            continue;
          }
          const k = s.k[kart];
          const there = placeAt(samples[o], kart, s.t);
          if (there && !k[5]) apart.push(Math.hypot(k[0] - there.x, k[1] - there.z));
          if (prev && s.t - prev.t < 0.35 && s.t > prev.t && !k[5]) {
            const moved = Math.hypot(k[0] - prev.k[kart][0], k[1] - prev.k[kart][1]);
            const dt = s.t - prev.t;
            // Faster than any kart can go: the picture jumped.
            if (moved > 60 * dt + 4) jumps++;
            // The owner is at speed and the picture stands still.
            if (there && there.speed > 12 && moved < 0.05 && dt > 0.08) freezes++;
          }
          prev = s;
        }
        apart.sort((a, b) => a - b);
        const p50 = percentile(apart, 0.5);
        const p95 = percentile(apart, 0.95);
        const max = apart[apart.length - 1];
        console.log(
          `[${MODE}] ${NAMES[d]} sees ${NAMES[o]}: median ${p50.toFixed(2)} m, 95% ${p95.toFixed(2)} m, worst ${max.toFixed(1)} m over ${apart.length} samples; ${jumps} jumps, ${freezes} freezes`,
        );
        assert.ok(apart.length > 100, `${NAMES[d]} has too few samples of ${NAMES[o]}: ${apart.length}`);
        assert.ok(p50 < 2, `${NAMES[d]} shows ${NAMES[o]} ${p50.toFixed(1)} m off at the median`);
        assert.ok(p95 < 6, `${NAMES[d]} shows ${NAMES[o]} ${p95.toFixed(1)} m off 5% of the time`);
        assert.ok(jumps <= 3, `${NAMES[o]}'s kart jumped ${jumps} times on ${NAMES[d]}'s screen`);
        assert.ok(freezes <= 3, `${NAMES[o]}'s kart froze ${freezes} times on ${NAMES[d]}'s screen`);
        // Nobody left on the grid: three seconds in, the kart has moved on every screen.
        const early = placeAt(samples[d], kart, 3);
        const start = placeAt(samples[d], kart, 0.6);
        if (early && start) assert.ok(early.progress - start.progress > 5, `${NAMES[o]} was left at the start on ${NAMES[d]}'s screen`);
        if (p95 > worst.p95) worst = { p95, who: `${NAMES[d]} of ${NAMES[o]}` };
      }
    }

    // ---- hits: told to the victim and the attacker, seen by everyone
    const hits = [];
    feeds.forEach((feed, d) => {
      for (const line of feed) {
        const got = /^(.+) hit you with a (.+)!$/.exec(line.text);
        if (got) hits.push({ victim: d, attacker: got[1], weapon: got[2], t: line.t });
      }
    });
    let checked = 0;
    let byGuest = 0;
    for (const hit of hits) {
      const a = NAMES.indexOf(hit.attacker);
      if (a >= 0) {
        // The attacker is one of the three: their own screen says so too.
        const told = feeds[a].some((l) => l.text === `You hit ${NAMES[hit.victim]} with a ${hit.weapon}!` && Math.abs(l.t - hit.t) < 1.5);
        assert.ok(told, `${hit.attacker}'s screen did not say it hit ${NAMES[hit.victim]} with a ${hit.weapon} at ${hit.t.toFixed(1)} s`);
        if (a > 0) byGuest++;
      }
      // Every screen shows the victim slowed down right after.
      const kart = mine[hit.victim];
      for (let d = 0; d < 3; d++) {
        const before = placeAt(samples[d], kart, hit.t - 0.4);
        const after = [0.3, 0.6, 0.9, 1.2].map((dt) => placeAt(samples[d], kart, hit.t + dt)).filter(Boolean);
        if (!before || after.length === 0 || before.speed < 15) continue;
        const slowest = Math.min(...after.map((p) => p.speed));
        assert.ok(slowest < before.speed * 0.8, `${NAMES[d]}'s screen did not show ${NAMES[hit.victim]} slowed by the ${hit.weapon} at ${hit.t.toFixed(1)} s (${before.speed.toFixed(0)} -> ${slowest.toFixed(0)} m/s)`);
        checked++;
      }
    }
    console.log(`[${MODE}] ${hits.length} hits on people (${byGuest} by a guest's item), ${checked} screen checks of the victim slowing`);

    // ---- laps, order, results
    const results = states.map((s) => s.results && s.results.results);
    assert.ok(results.every(Boolean), 'everyone has results');
    assert.equal(results[0].length, 8);
    for (let d = 1; d < 3; d++) assert.deepEqual(results[d], results[0], `${NAMES[d]}'s results differ from the host's`);
    const finals = samples.map((list) => list[list.length - 1]);
    for (let d = 0; d < 3; d++) {
      for (const r of results[0]) {
        if (!r.finished) continue;
        const k = finals[d].k[r.kart];
        assert.ok(k[5] === 1, `${NAMES[d]}'s screen never saw ${r.name} finish`);
      }
    }
    for (let d = 0; d < 3; d++) assert.equal(states[d].results.me, states[d].myPlayerId, `${NAMES[d]} is marked in the results`);
    const people = results[0].filter((r) => r.human);
    assert.equal(people.length, 3);
    assert.ok(people.every((r) => r.finished), `all three people finished: ${people.map((r) => `${r.name}:${r.finished}`)}`);
    console.log(`[${MODE}] results agree: ${results[0].map((r) => `${r.rank}.${r.name}`).join(' ')}`);

    for (const page of pages) assert.deepEqual(await readErrors(page), [], 'the game recorded problems');
    assert.deepEqual(players.problems, [], 'the pages reported problems');
    await sleep(100);
  } finally {
    await players.close();
  }
}

run(main);
