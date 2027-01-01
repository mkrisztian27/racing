// Helpers for driving the game through its test hook, window.__nd (design §7.4): wait for a screen, read the
// race, call an action. They never read pixels, so they work with drawing switched off (?render=0).

'use strict';

const assert = require('node:assert/strict');

/** The page address for a set of test flags, e.g. gameUrl(url, { solo: 'megacity', laps: 1 }). */
function gameUrl(base, flags) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(flags)) query.set(key, String(value));
  const text = query.toString();
  return text ? `${base}?${text}` : base;
}

/** Waits until the game shows `screen` ('home', 'setup', 'race', 'results' …). */
async function waitForScreen(page, screen, timeout = 30_000) {
  try {
    await page.waitForFunction((want) => window.__nd && window.__nd.phase === want, screen, { timeout });
  } catch (error) {
    const seen = await page.evaluate(() => (window.__nd ? window.__nd.phase : 'no test hook'));
    assert.fail(`waited ${timeout / 1000} s for the "${screen}" screen; the game shows "${seen}"`);
  }
}

/** window.__nd.race(): null, or { time, phase, myKart, laps, paused, karts: [{ id, lap, progress, … }] }. */
function readRace(page) {
  return page.evaluate(() => window.__nd.race());
}

/** The app state, as far as it can cross to the test (plain data only). */
function readState(page) {
  return page.evaluate(() => JSON.parse(JSON.stringify(window.__nd.state())));
}

/** Waits until race time reaches `seconds` (negative = still counting down). Returns the race. */
async function waitForRaceTime(page, seconds, timeout = 30_000) {
  await page.waitForFunction(
    (t) => {
      const race = window.__nd.race();
      return race !== null && race.time >= t;
    },
    seconds,
    { timeout },
  );
  return readRace(page);
}

/** Calls window.__nd.actions[name](...args) and returns what it returned. */
function act(page, name, ...args) {
  return page.evaluate(([n, a]) => window.__nd.actions[n](...a), [name, args]);
}

/** Problems the game itself recorded (uncaught errors, lost graphics, failed loads). */
function readErrors(page) {
  return page.evaluate(() => [...window.__nd.errors]);
}

module.exports = { gameUrl, waitForScreen, readRace, readState, waitForRaceTime, act, readErrors };
