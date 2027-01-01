// Shared by the e2e/ui-real-*.cjs scripts: the four window sizes a player is likely to have, pressing
// what the player sees (a tap on phones, a click on laptops), screenshots, and a layout check that runs
// in the page of the REAL game (not the preview page).

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, readState } = require('./lib/game.cjs');

const SIZES = {
  upright: { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  sideways: { viewport: { width: 750, height: 340 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  // A small laptop window (or a landscape tablet with a keyboard): wider than a phone, under 600 high.
  window: { viewport: { width: 900, height: 560 }, deviceScaleFactor: 1 },
  laptop: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 },
};

/** True for the sizes that are phones: taps, touch controls, and a device that can be turned. */
const isPhone = (size) => SIZES[size].hasTouch === true;

const SHOT_DIR = path.join(OUT_DIR, 'ui-real');

/** Sizes named on the command line ("upright", "sideways", "window", "laptop"), or all four. */
function pickSizes(argv = process.argv.slice(2)) {
  const named = Object.keys(SIZES).filter((name) => argv.includes(name));
  return named.length > 0 ? named : Object.keys(SIZES);
}

/** Flags every script uses: no sound, no 3D drawing (the menus still draw), rooms between tabs. */
function flags(extra = {}) {
  return { mute: 1, render: 0, skipintro: 1, transport: 'local', ...extra };
}

function watch(page, name, problems) {
  page.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`${name} console: ${message.text()}`);
  });
}

/** Opens the game in a new tab of `context` and waits for its first screen. */
async function openGame(context, url, extra, screen, name, problems) {
  const page = await context.newPage();
  if (problems) watch(page, name || 'page', problems);
  // On a phone the Join and Start taps ask for the whole screen. Here every "device" is a tab of one
  // browser window: a tab that really took the screen would hide the others and stall their games.
  // The request is counted instead (window.__fullscreenAsked).
  await page.addInitScript(() => {
    window.__fullscreenAsked = 0;
    Element.prototype.requestFullscreen = function () {
      window.__fullscreenAsked += 1;
      return Promise.resolve();
    };
  });
  await page.goto(gameUrl(url, flags(extra)));
  await waitForScreen(page, screen);
  return page;
}

/** Presses what the player sees: a tap on a touch screen, a click otherwise. */
async function press(page, selector, options = {}) {
  const locator = typeof selector === 'string' ? page.locator(selector).first() : selector;
  await locator.waitFor({ state: 'visible', timeout: options.timeout ?? 15_000 });
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
  if (touch) await locator.tap();
  else await locator.click();
}

/** Lets entry animations finish, so a screenshot shows the screen at rest. */
async function settle(page) {
  await page.evaluate(() =>
    Promise.race([
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => null)),
      ),
      new Promise((done) => setTimeout(done, 1500)),
    ]),
  );
}

async function shot(page, size, name) {
  fs.mkdirSync(path.join(SHOT_DIR, size), { recursive: true });
  await settle(page);
  await page.screenshot({ path: path.join(SHOT_DIR, size, `${name}.png`) });
}

/**
 * Runs in the page. What a player would call broken on the screen in front of them: something reaching
 * outside the window, a box cutting off its own content, text under 12 px, a control smaller than a
 * fingertip on a touch screen, two controls on top of each other.
 */
function findLayoutFaults(options) {
  const faults = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const touch = navigator.maxTouchPoints > 0;
  const label = (node) => {
    const text = (node.getAttribute('aria-label') || node.textContent || '').trim().slice(0, 24);
    return `${node.tagName.toLowerCase()}.${String(node.className.baseVal ?? node.className).split(' ')[0]}${text ? ` "${text}"` : ''}`;
  };
  const visible = (node) => {
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    const style = getComputedStyle(node);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05;
  };
  // The topmost layer with anything in it is what the player can use; what lies under it is inert.
  const layers = ['.nd-layer--overlay', '.nd-layer--screen'].map((name) => document.querySelector(name));
  const top = layers.find((layer) => layer && layer.children.length > 0);
  if (!top) return faults;
  for (const node of top.querySelectorAll('*')) {
    if (node.closest('svg') || !visible(node)) continue;
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    if (rect.left < -0.5 || rect.top < -0.5 || rect.right > vw + 0.5 || rect.bottom > vh + 0.5) {
      faults.push(`${label(node)} sticks out of the window`);
    }
    const ellipsis = style.textOverflow === 'ellipsis';
    const clips = style.overflowX !== 'visible' || style.overflowY !== 'visible';
    if (
      clips &&
      !ellipsis &&
      node.tagName !== 'INPUT' &&
      (node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1)
    ) {
      faults.push(`${label(node)} cuts off or scrolls its content`);
    }
    const ownText = [...node.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim() !== '');
    if (ownText && parseFloat(style.fontSize) < options.minText - 0.1) {
      faults.push(`${label(node)} text is ${parseFloat(style.fontSize).toFixed(1)} px`);
    }
  }
  // What lies under an open card (removing a player, the QR code) takes no presses, and need not.
  const controls = [...top.querySelectorAll('button, input, select, a[href]')].filter(
    (c) => visible(c) && !c.disabled && !c.closest('[inert]'),
  );
  if (touch) {
    for (const control of controls) {
      // The hit area is what counts: a small drawing may carry a larger invisible margin.
      const rect = control.getBoundingClientRect();
      const reach = (dx, dy) => {
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2 + dx,
          rect.top + rect.height / 2 + dy,
        );
        return hit !== null && (hit === control || control.contains(hit));
      };
      // Eight seat rows cannot each be 44 px high on a sideways phone: their buttons get the row pitch.
      const min = control.matches(options.smallOk) ? options.minSmallTarget : options.minTarget;
      const half = min / 2 - 1;
      const wide = rect.width >= min || (reach(-half, 0) && reach(half, 0));
      const tall = rect.height >= min || (reach(0, -half) && reach(0, half));
      if (!wide || !tall) {
        faults.push(`${label(control)} is hard to tap: ${Math.round(rect.width)}x${Math.round(rect.height)}`);
      }
    }
  }
  for (const control of controls) {
    const rect = control.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (hit && !control.contains(hit) && !hit.contains(control) && !hit.closest('label')?.contains(control)) {
      faults.push(`${label(control)} is covered by ${label(hit)}`);
    }
  }
  return [...new Set(faults)];
}

/** Layout faults of the screen on show, each prefixed with where it was seen. */
async function layoutFaults(page, where, options = {}) {
  await settle(page);
  // For a moment after a race the results take no press (a thumb still on Drift must not skip them).
  await page.waitForFunction(() => !document.querySelector('.nd-ui--hold'), null, { timeout: 10_000 });
  const faults = await page.evaluate(findLayoutFaults, {
    minText: 12,
    minTarget: 44,
    smallOk: '.nd-seat__btn',
    minSmallTarget: 28,
    ...options,
  });
  return faults.map((fault) => `${where}: ${fault}`);
}

/** Screenshot plus layout check in one go; faults are collected, not thrown, so one run shows them all. */
async function look(page, size, name, faults, options) {
  await shot(page, size, name);
  faults.push(...(await layoutFaults(page, `${size} ${name}`, options)));
}

function report(faults, what) {
  if (faults.length === 0) return;
  console.log(faults.join('\n'));
  assert.fail(`${faults.length} ${what}`);
}

module.exports = {
  SIZES,
  isPhone,
  SHOT_DIR,
  pickSizes,
  flags,
  watch,
  openGame,
  press,
  settle,
  shot,
  layoutFaults,
  look,
  report,
  gameUrl,
  waitForScreen,
  readState,
};
