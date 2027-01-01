// The racer on the home screen, in the REAL game: the layout keeps an empty box for it
// ([data-nd-hero-slot]) and the backdrop stands it there. Checks at nine sizes that the box is
// roomy, inside the window and under nothing, and saves e2e/out/hero-<size>.png (with Rook, the
// tallest) and hero-<size>-boulder.png (the widest) for a person to look at.
//
//   node e2e/menu-hero.cjs [390x664 1280x720 ...]

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen } = require('./lib/game.cjs');

/** Size of the window -> the least height of the racer's box, CSS pixels. */
const ROOM = {
  '390x664': 120,
  '375x553': 90,
  '320x568': 100,
  '412x860': 200,
  '750x340': 100,
  '667x375': 120,
  '1280x720': 250,
  '1280x585': 220,
  '1920x1080': 400,
};
const PILOTS = [
  ['Boulder', '-boulder'],
  ['Rook', ''],
];

const asked = process.argv.slice(2).filter((a) => /^\d+x\d+$/.test(a));

run(async ({ browser, url }) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const size of asked.length ? asked : Object.keys(ROOM)) {
    const [width, height] = size.split('x').map(Number);
    const phone = Math.min(width, height) < 500;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone });
    try {
      const page = await context.newPage();
      const problems = [];
      page.on('pageerror', (error) => problems.push(error.message));
      await page.goto(gameUrl(url, { quality: 'medium', mute: 1, skipintro: 1, transport: 'local' }));
      await waitForScreen(page, 'home');
      for (const [pilot, suffix] of PILOTS) {
        await page.locator(`.nd-home .nd-pilot[aria-label="${pilot}"]`).click();
        // (the camera glides to its place)
        await page.waitForTimeout(width > 1500 ? 4500 : 2800);
        await page.screenshot({ path: path.join(OUT_DIR, `hero-${size}${suffix}.png`) });
      }
      const found = await page.evaluate(() => {
        const box = (e) => {
          const r = e.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        };
        const slot = document.querySelector('[data-nd-hero-slot]');
        const others = [...document.querySelectorAll('.nd-title, .nd-tagline, .nd-home__profile, .nd-home .nd-btn')].filter((e) => e.getClientRects().length > 0);
        return { slot: box(slot), others: others.map((e) => ({ name: e.className, ...box(e) })), empty: slot.childNodes.length === 0 };
      });
      const { slot } = found;
      assert.ok(found.empty, 'nothing is drawn in the box');
      assert.ok(slot.bottom - slot.top >= (ROOM[size] ?? 48), `${size}: the racer's box is ${Math.round(slot.bottom - slot.top)} px tall`);
      assert.ok(slot.left >= 0 && slot.top >= 0 && slot.right <= width && slot.bottom <= height, `${size}: the box is inside the window`);
      for (const other of found.others) {
        const apart = other.right <= slot.left || other.left >= slot.right || other.bottom <= slot.top || other.top >= slot.bottom;
        assert.ok(apart, `${size}: ${other.name} lies over the racer`);
      }
      assert.deepEqual(problems, []);
      console.log(`${size}: the racer has ${Math.round(slot.right - slot.left)} x ${Math.round(slot.bottom - slot.top)} px`);
    } finally {
      await context.close();
    }
  }
});
