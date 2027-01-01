// Shared by the HUD and input checks that run in the real game: the three screens the HUD is laid out
// for, waits on the local kart, and real multi-touch through the DevTools protocol.

'use strict';

const assert = require('node:assert/strict');

/** A laptop, a phone on its side, a phone upright. */
const VIEWS = {
  laptop: { width: 1280, height: 720 },
  phone: { width: 750, height: 340, isMobile: true, hasTouch: true },
  portrait: { width: 390, height: 664, isMobile: true, hasTouch: true },
};

function contextFor(view) {
  const v = VIEWS[view];
  return {
    viewport: { width: v.width, height: v.height },
    deviceScaleFactor: 1,
    isMobile: !!v.isMobile,
    hasTouch: !!v.hasTouch,
  };
}

/** The local kart's entry in window.__nd.race(), or null. */
function readMine(page) {
  return page.evaluate(() => {
    const race = window.__nd.race();
    if (!race) return null;
    const mine = race.karts.find((k) => k.id === race.myKart) ?? null;
    return mine ? { ...mine, time: race.time, phase: race.phase, paused: race.paused } : null;
  });
}

async function waitForMyLap(page, lap, timeout = 120_000) {
  await page.waitForFunction(
    (want) => {
      const race = window.__nd.race();
      const mine = race && race.karts.find((k) => k.id === race.myKart);
      return !!mine && mine.lap >= want;
    },
    lap,
    { timeout },
  );
}

async function waitForMyFinish(page, timeout = 120_000) {
  await page.waitForFunction(
    () => {
      const race = window.__nd.race();
      const mine = race && race.karts.find((k) => k.id === race.myKart);
      return !!mine && mine.finished;
    },
    null,
    { timeout },
  );
}

/** Polls (never counts frames) until `read()` satisfies `check`; fails with the last value seen. */
async function until(page, what, read, check, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  let last;
  for (;;) {
    last = await read();
    if (check(last)) return last;
    if (Date.now() > deadline) assert.fail(`${what}: never happened, last seen ${JSON.stringify(last)}`);
    await page.waitForTimeout(60);
  }
}

/** A multi-touch screen: fingers by id, sent to the page as real touch events. */
function fingers(cdp) {
  const down = new Map();
  const point = (id, p) => ({ id, x: p.x, y: p.y, radiusX: 12, radiusY: 12, force: 1 });
  const points = () => [...down].map(([id, p]) => point(id, p));
  return {
    async press(id, x, y) {
      down.set(id, { x, y });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points() });
    },
    async move(id, x, y) {
      down.set(id, { x, y });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points() });
    },
    /** Lifting one finger: Chromium reads the points of a touchEnd as the fingers that lift. */
    async lift(id) {
      const lifted = down.get(id);
      if (!lifted) return;
      down.delete(id);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [point(id, lifted)] });
    },
    /** The system takes every finger away (an incoming call, an edge gesture). */
    async cancel() {
      down.clear();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    },
  };
}

/** Centre and box of a visible element. */
async function centre(page, selector) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, `${selector} is not on screen`);
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), box };
}

module.exports = { VIEWS, contextFor, readMine, waitForMyLap, waitForMyFinish, until, fingers, centre };
