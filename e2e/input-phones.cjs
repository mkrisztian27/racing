// The odd phones: a 320 px wide screen, a device whose browser calls its pointer a mouse, the tilt
// prompt beside the Accelerate button, and a thumb rocking between the steering arrows.
//
// Usage: node e2e/input-phones.cjs

'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { OUT_DIR, LAYOUTS, run, withPreview } = require('./hud-lib.cjs');

LAYOUTS.narrow = {
  viewport: { width: 320, height: 568 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 1,
};
LAYOUTS.touchLaptop = { viewport: { width: 900, height: 500 }, hasTouch: true, deviceScaleFactor: 1 };

const steer = (page, want) =>
  page.waitForFunction((w) => window.__hud.input.steer === w, want, { timeout: 5000 });
const shot = (page, name) => page.screenshot({ path: path.join(OUT_DIR, `input-phones-${name}.png`) });

/** What a finger would hit at points across each shown control: the control's own class, everywhere. */
async function noneCovered(page, names) {
  const covered = await page.evaluate((list) => {
    const bad = [];
    for (const name of list) {
      const node = document.querySelector(`.${name}`);
      const box = node.getBoundingClientRect();
      if (box.width < 40) bad.push(`${name} is not shown`);
      for (let fx = 0.06; fx < 0.96; fx += 0.08) {
        const hit = document.elementFromPoint(box.left + box.width * fx, box.top + box.height / 2);
        if (!hit || !hit.closest(`.${name}`))
          bad.push(`${name} at ${Math.round(fx * 100)}%: ${hit && hit.className}`);
      }
    }
    return bad;
  }, names);
  assert.deepEqual(covered, []);
}

async function arrows(browser, url, layout) {
  await withPreview(browser, url, layout, 'state=live&scheme=buttons&auto=0', async (page, context) => {
    await noneCovered(page, [
      'nd-tbtn-left',
      'nd-tbtn-right',
      'nd-tbtn-drift',
      'nd-tbtn-item',
      'nd-tbtn-brake',
      'nd-tbtn-accel',
    ]);
    await shot(page, `${layout}-arrows`);
    const at = async (selector) => {
      const box = await page.locator(selector).boundingBox();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const left = await at('.nd-tbtn-left');
    const right = await at('.nd-tbtn-right');
    const cdp = await context.newCDPSession(page);
    const touch = (type, p) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ id: 1, ...p }] : [] });
    await touch('touchStart', left);
    await steer(page, -1);
    await touch('touchMove', { x: (left.x + right.x) / 2, y: left.y });
    await touch('touchMove', right);
    await steer(page, 1);
    await touch('touchMove', left);
    await steer(page, -1);
    await touch('touchEnd');
    await steer(page, 0);
  });
}

async function tiltPrompt(browser, url, layout) {
  await withPreview(browser, url, layout, 'state=live&scheme=tilt', async (page) => {
    // As on an iPhone with auto-accelerate off, whatever this browser would do by itself.
    await page.evaluate(() => document.querySelector('.nd-touch').classList.add('tilt-ask', 'has-accel'));
    await noneCovered(page, [
      'nd-touch-tilt',
      'nd-tbtn-accel',
      'nd-tbtn-left',
      'nd-tbtn-right',
      'nd-tbtn-brake',
    ]);
    const box = await page.locator('.nd-touch-tilt').boundingBox();
    assert.ok(box.height >= 44, `the tilt prompt is ${box.height} px high`);
    await shot(page, `${layout}-tilt-ask`);
  });
}

async function firstFinger(browser, url) {
  await withPreview(browser, url, 'touchLaptop', 'state=live', async (page) => {
    // The emulated touch screen counts as the main pointer; here the browser says it is a mouse.
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query) => (/coarse|hover: none/.test(query) ? real('not all') : real(query));
    });
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__hud && window.__hud.state !== '');
    assert.equal(await page.evaluate(() => window.__hud.isTouch), false, 'starts as a laptop');
    assert.equal(await page.locator('.nd-tbtn-drift').isVisible(), false);
    await page.touchscreen.tap(450, 100);
    await page.locator('.nd-tbtn-drift').waitFor({ state: 'visible', timeout: 5000 });
    await shot(page, 'laptop-tapped');
    await page.keyboard.down('ArrowRight');
    await steer(page, 1);
    assert.equal(await page.locator('.nd-tbtn-drift').isVisible(), false, 'the keys take over again');
    await page.keyboard.up('ArrowRight');
  });
}

run(async ({ browser, url }) => {
  const steps = [
    ['arrows on a 320 px screen', () => arrows(browser, url, 'narrow')],
    ['arrows upright', () => arrows(browser, url, 'portrait')],
    ['arrows sideways', () => arrows(browser, url, 'landscape')],
    ['tilt prompt on a 320 px screen', () => tiltPrompt(browser, url, 'narrow')],
    ['tilt prompt upright', () => tiltPrompt(browser, url, 'portrait')],
    ['tilt prompt sideways', () => tiltPrompt(browser, url, 'landscape')],
    ['first finger on a laptop', () => firstFinger(browser, url)],
  ];
  for (const [name, step] of steps) {
    await step();
    console.log(`ok  ${name}`);
  }
});
