// Two players race each other through the real game: a host opens a room, a guest joins with the
// room code from the link, the host starts, both drive (on autopilot) to the results, and both must
// agree on who won.
//
//   node e2e/multiplayer.cjs local   one browser, two tabs, same-browser transport (no network)
//   node e2e/multiplayer.cjs peer    two browsers, real peer-to-peer connection through the public broker
//
// Add "shots" to save pictures of both screens to e2e/out/mp-*.png (drawing on; slower).
// Add --url=https://... to run against a deployed copy instead of the local build.

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, launchBrowser, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, readRace, readState, waitForRaceTime, act, readErrors } = require('./lib/game.cjs');

const MODE = process.argv.includes('peer') ? 'peer' : 'local';
const SHOTS = process.argv.includes('shots');
const VIEW = { viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 };

function flags(extra) {
  const base = { mute: 1, autopilot: 1, skipintro: 1, laps: 1, cpu: 2, ...extra };
  if (!SHOTS) base.render = 0;
  if (MODE === 'local') base.transport = 'local';
  return base;
}

function watch(page, name, problems) {
  page.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`${name} console: ${message.text()}`);
  });
}

const LIVE = (process.argv.find((a) => a.startsWith('--url=')) || '').slice('--url='.length);

async function main({ browser, url }) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const problems = [];
  const second = MODE === 'peer' ? await launchBrowser() : null;
  const hostContext = await browser.newContext(VIEW);
  const guestContext = second ? await second.newContext(VIEW) : hostContext;
  try {
    const host = await hostContext.newPage();
    watch(host, 'host', problems);
    await host.goto(gameUrl(url, flags({})));
    await waitForScreen(host, 'home');
    await act(host, 'setProfile', { name: 'Hosty' });
    await act(host, 'createRoom');
    await waitForScreen(host, 'lobby', 40_000);
    const hostState = await readState(host);
    const code = hostState.room.roomCode;
    assert.match(code, /^[A-Z0-9]{4,8}$/, `room code looks wrong: ${code}`);
    assert.ok(hostState.shareUrl && hostState.shareUrl.includes(`r=${code}`), `share link lacks the code: ${hostState.shareUrl}`);
    console.log(`room ${code} open, link ${hostState.shareUrl}`);

    const guest = await guestContext.newPage();
    watch(guest, 'guest', problems);
    await guest.goto(gameUrl(url, flags({ r: code })));
    await waitForScreen(guest, 'join');
    await act(guest, 'setProfile', { name: 'Guesty' });
    await act(guest, 'joinRoom', code);
    await waitForScreen(guest, 'lobby', 40_000);
    await host.waitForFunction(() => window.__nd.state().room.players.length === 2, null, { timeout: 15_000 });
    const lobby = await readState(guest);
    assert.deepEqual(lobby.room.players.map((p) => p.name).sort(), ['Guesty', 'Hosty']);
    if (SHOTS) {
      await host.screenshot({ path: path.join(OUT_DIR, `mp-${MODE}-host-lobby.png`) });
      await guest.screenshot({ path: path.join(OUT_DIR, `mp-${MODE}-guest-lobby.png`) });
    }

    await act(host, 'startRace');
    await Promise.all([waitForScreen(host, 'race', 60_000), waitForScreen(guest, 'race', 60_000)]);
    await Promise.all([waitForRaceTime(host, 6, 120_000), waitForRaceTime(guest, 6, 120_000)]);
    // A first-visit card left open in the lobby must not sit over the race.
    for (const [who, page] of [['host', host], ['guest', guest]]) {
      assert.equal((await readState(page)).overlay, 'none', `${who}: a card is open over the race`);
    }
    if (SHOTS) {
      await host.screenshot({ path: path.join(OUT_DIR, `mp-${MODE}-host-race.png`) });
      await guest.screenshot({ path: path.join(OUT_DIR, `mp-${MODE}-guest-race.png`) });
    }
    // Both screens show the same race: every kart is near where the other device thinks it is.
    const [a, b] = await Promise.all([readRace(host), readRace(guest)]);
    assert.equal(a.karts.length, 4, 'two people and two computer drivers');
    assert.equal(b.karts.length, 4);
    assert.notEqual(a.myKart, b.myKart, 'each device drives its own kart');
    for (const kart of a.karts) {
      const other = b.karts.find((k) => k.id === kart.id);
      const apart = Math.hypot(kart.x - other.x, kart.y - other.y, kart.z - other.z);
      // read a few ms apart on two pages, at up to 35 m/s
      assert.ok(apart < 25, `kart ${kart.id} is ${apart.toFixed(1)} m apart on the two screens`);
    }
    const moved = (race) => race.karts.filter((k) => k.progress > 20).length;
    assert.ok(moved(a) >= 3 && moved(b) >= 3, `karts are not moving: host ${JSON.stringify(a.karts.map((k) => Math.round(k.progress)))} guest ${JSON.stringify(b.karts.map((k) => Math.round(k.progress)))}`);

    await Promise.all([waitForScreen(host, 'results', 300_000), waitForScreen(guest, 'results', 300_000)]);
    const [hostEnd, guestEnd] = await Promise.all([readState(host), readState(guest)]);
    const order = (state) => state.results.results.map((r) => `${r.rank}:${r.entrant}`).join(' ');
    assert.equal(order(guestEnd), order(hostEnd), 'both devices show the same finishing order');
    console.log(`results (${MODE}): ${order(hostEnd)}`);
    if (SHOTS) {
      await host.screenshot({ path: path.join(OUT_DIR, `mp-${MODE}-host-results.png`) });
      await guest.screenshot({ path: path.join(OUT_DIR, `mp-${MODE}-guest-results.png`) });
    }

    // Back to the lobby together, then the guest leaves and the host sees it.
    await act(host, 'advance');
    await Promise.all([waitForScreen(host, 'lobby', 20_000), waitForScreen(guest, 'lobby', 20_000)]);
    await act(guest, 'leaveRoom');
    await host.waitForFunction(() => window.__nd.state().room.players.length === 1, null, { timeout: 15_000 });

    problems.push(...(await readErrors(host)).map((e) => `host: ${e}`), ...(await readErrors(guest)).map((e) => `guest: ${e}`));
    assert.deepEqual(problems, [], 'the pages reported problems');
  } finally {
    await hostContext.close().catch(() => {});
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
