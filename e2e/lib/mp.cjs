// Shared plumbing for the multiplayer browser scripts (e2e/mp-*.cjs): players as pages, a room opened and
// joined through the real game, and a sampler that writes down where every kart is several times a second.
//
// Two modes, as in e2e/multiplayer.cjs:
//   local   pages of one browser context, same-browser transport (?transport=local): no network at all
//   peer    a browser context per player (own storage, so own rejoin token), real peer-to-peer connections
//           through the public broker

'use strict';

const assert = require('node:assert/strict');
const { launchBrowser } = require('./harness.cjs');
const { gameUrl, waitForScreen, readState, act } = require('./game.cjs');

const MODE = process.argv.includes('peer') ? 'peer' : 'local';
const LIVE = (process.argv.find((a) => a.startsWith('--url=')) || '').slice('--url='.length);
const VIEW = { viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The test flags every player's page gets; `extra` wins. */
function flags(extra = {}) {
  // render=off: no graphics at all (see src/main.ts). Pass render: 0 to load the real scenes without drawing them.
  const base = { mute: 1, autopilot: 1, skipintro: 1, laps: 1, cpu: 2, render: 'off', ...extra };
  if (MODE === 'local') base.transport = 'local';
  return base;
}

/**
 * The players of one script. `browser` is the harness's browser; in peer mode a second one is launched so
 * that connections really cross between browser processes. Call close() in a finally block.
 */
async function createPlayers(browser, url, { view = VIEW } = {}) {
  const site = LIVE || url;
  const second = MODE === 'peer' ? await launchBrowser() : null;
  const shared = MODE === 'local' ? await browser.newContext(view) : null;
  const contexts = [];
  const problems = [];
  let count = 0;

  const watch = (page, name) => {
    page.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));
    page.on('console', (message) => {
      // A knock on an address nobody holds is an error in the browser's log, and expected.
      if (message.type() === 'error' && !/peer|webrtc|ice|websocket|net::/i.test(message.text())) {
        problems.push(`${name} console: ${message.text()}`);
      }
    });
  };

  /** A new page for a player. `options.context`: Playwright context options (a phone, say); own context then. */
  async function newPage(name, options = {}) {
    let context = shared;
    if (!context || options.context) {
      const owner = MODE === 'peer' && count % 2 === 1 ? second : browser;
      context = options.sameAs ? options.sameAs.context() : await owner.newContext({ ...view, ...options.context });
      if (!options.sameAs) contexts.push(context);
    }
    count++;
    const page = await context.newPage();
    watch(page, name);
    return page;
  }

  /** Opens a room as `name` and returns { host, code }. */
  async function openRoom(name, settings, extraFlags) {
    const host = await newPage(name);
    await host.goto(gameUrl(site, flags(extraFlags)));
    await waitForScreen(host, 'home');
    await act(host, 'setProfile', { name });
    await act(host, 'createRoom');
    await waitForScreen(host, 'lobby', 40_000);
    if (settings) await act(host, 'setRaceSettings', settings);
    const code = (await readState(host)).room.roomCode;
    return { host, code };
  }

  /** Opens the share link as `name` and taps Join. `expect`: the screen to wait for (default the lobby). */
  async function join(name, code, extraFlags, options = {}) {
    const page = options.page || (await newPage(name, options));
    await page.goto(gameUrl(site, flags({ r: code, ...extraFlags })));
    await waitForScreen(page, 'join');
    await act(page, 'setProfile', { name });
    if (options.ownToken) {
      // Pages of one browser share the room's rejoin token, and a host gives a seat that has gone quiet to
      // the next page that shows its token. Another PERSON has another device and another token.
      await page.evaluate(
        ([room, token]) => {
          localStorage.setItem(`nd.rejoin.${room}`, token);
          window.__nd.actions.joinRoom(room);
        },
        [code, `${name}0000`.padEnd(32, 'x').replace(/[^A-Za-z0-9_-]/g, '-')],
      );
    } else await act(page, 'joinRoom', code);
    if (options.expect !== null) await waitForScreen(page, options.expect || 'lobby', 60_000);
    return page;
  }

  async function close() {
    for (const context of contexts) await context.close().catch(() => {});
    if (shared) await shared.close().catch(() => {});
    if (second) await second.close().catch(() => {});
  }

  return { site, problems, newPage, openRoom, join, close, watch };
}

/** Waits until `fn(states)` holds for the states of all `pages`; fails with `what` and the states otherwise. */
async function waitStates(pages, fn, timeout, what) {
  const started = Date.now();
  for (;;) {
    const states = await Promise.all(pages.map(readState));
    if (fn(states)) return states;
    if (Date.now() - started > timeout) {
      assert.fail(
        `${what}: not after ${timeout / 1000} s. ` +
          states
            .map(
              (s) =>
                `${s.screen}/${s.mode}/${s.myPlayerId}/${s.net.state}/${s.toast}/` +
                `${s.room ? `${s.room.phase} gen ${s.room.generation} ${s.room.players.map((p) => `${p.name}${p.host ? '*' : ''}${p.connected ? '' : '(off)'}`).join(',')}` : 'no room'}`,
            )
            .join(' | '),
      );
    }
    await sleep(100);
  }
}

const hostName = (state) => (state.room ? (state.room.players.find((p) => p.host) || {}).name : null);

/** Everyone in the same room, online, with exactly one host among `pages`. Returns the states. */
function waitTogether(pages, timeout, what = 'together in one room') {
  return waitStates(
    pages,
    (states) =>
      states.every((s) => s.room && s.net.state === 'online' && !s.net.reforming) &&
      new Set(states.map(hostName)).size === 1 &&
      states.filter((s) => s.mode === 'host').length === 1 &&
      new Set(states.map((s) => s.room.generation)).size === 1 &&
      new Set(states.map((s) => s.room.players.map((p) => p.name).sort().join())).size === 1,
    timeout,
    what,
  );
}

/**
 * Starts writing down, every `everyMs` in the page itself, the race clock and every kart's place. One
 * sample: { w: wall clock ms, t: race time s, k: [[x, z, progress, speed, lap, finished, control], ...] }.
 */
function startSampler(page, everyMs = 100) {
  return page.evaluate((ms) => {
    window.__samples = [];
    window.clearInterval(window.__sampleTimer);
    window.__sampleTimer = window.setInterval(() => {
      const race = window.__nd.race();
      if (!race) return;
      window.__samples.push({
        w: performance.timeOrigin + performance.now(),
        t: race.time,
        k: race.karts.map((k) => [k.x, k.z, k.progress, k.speed, k.lap, k.finished ? 1 : 0, k.control]),
      });
    }, ms);
  }, everyMs);
}

function readSamples(page) {
  return page.evaluate(() => {
    window.clearInterval(window.__sampleTimer);
    return window.__samples || [];
  });
}

/** Where a series of samples has kart `kart` at race time `t` (linear between samples), or null. */
function placeAt(samples, kart, t) {
  let lo = 0;
  let hi = samples.length - 1;
  if (hi < 1 || t < samples[0].t || t > samples[hi].t) return null;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  // Not across a gap in the samples (the page was busy): that would be a guess.
  if (b.t - a.t > 0.5 || b.t <= a.t) return null;
  const f = (t - a.t) / (b.t - a.t);
  const ka = a.k[kart];
  const kb = b.k[kart];
  return { x: ka[0] + (kb[0] - ka[0]) * f, z: ka[1] + (kb[1] - ka[1]) * f, progress: ka[2] + (kb[2] - ka[2]) * f, speed: ka[3] };
}

const percentile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : NaN);

module.exports = {
  MODE,
  LIVE,
  VIEW,
  sleep,
  flags,
  createPlayers,
  waitStates,
  waitTogether,
  hostName,
  startSampler,
  readSamples,
  placeAt,
  percentile,
};
