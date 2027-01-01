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

/**
 * window.__nd.race(): null, or { time, phase, myKart, laps, paused, karts: [{ id, entrant, control,
 * upgrades, lap, progress, rank, finished, speed, boosting, item, x, y, z }] }.
 */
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

/**
 * Starts writing down every screen the game shows, in order (sampled every few milliseconds, so a screen
 * that is up for less than that can be missed). Read the list with screenTrace().
 */
function traceScreens(page) {
  return page.evaluate(() => {
    window.__screens = [window.__nd.phase];
    window.clearInterval(window.__screenTimer);
    window.__screenTimer = window.setInterval(() => {
      const now = window.__nd.phase;
      if (window.__screens[window.__screens.length - 1] !== now) window.__screens.push(now);
    }, 4);
  });
}

/** The screens seen since traceScreens(), oldest first. `reset` starts a new list from the current screen. */
function screenTrace(page, reset = false) {
  return page.evaluate((again) => {
    const seen = window.__screens.slice();
    // The sampler may not have run since the last change.
    if (seen[seen.length - 1] !== window.__nd.phase) seen.push(window.__nd.phase);
    if (again) window.__screens = [window.__nd.phase];
    return seen;
  }, reset);
}

/** Clicks the one visible button with this text (or aria-label), the way a player would. */
async function clickButton(page, name, timeout = 10_000) {
  const button = page
    .getByRole('button', { name, exact: true })
    .or(page.getByRole('radio', { name, exact: true }));
  try {
    await button.filter({ visible: true }).first().click({ timeout });
  } catch (error) {
    const seen = await page.evaluate(() =>
      [...document.querySelectorAll('button')]
        .filter((b) => b.offsetParent !== null)
        .map((b) => (b.innerText || b.getAttribute('aria-label') || '').trim().split('\n')[0]),
    );
    assert.fail(
      `no clickable "${name}" button on the "${await page.evaluate(() => window.__nd.phase)}" screen; visible buttons: ${seen.join(' | ')}`,
    );
  }
}

/** Makes the page believe it is hidden or visible again (a Playwright page is never really hidden). */
function setHidden(page, hidden) {
  return page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (value ? 'hidden' : 'visible'),
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

module.exports = {
  gameUrl,
  waitForScreen,
  readRace,
  readState,
  waitForRaceTime,
  act,
  readErrors,
  traceScreens,
  screenTrace,
  clickButton,
  setHidden,
};
