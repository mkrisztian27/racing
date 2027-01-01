// Touch, keyboard and gamepad input, end to end in a real browser against the dev harness
// (tools/hud-preview). A phone is emulated and driven with real multi-touch through the DevTools
// protocol; a desktop context gets real key presses.
//
// Usage: node e2e/input-touch.cjs

'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { OUT_DIR, run, withPreview } = require('./hud-lib.cjs');

const input = (page) => page.evaluate(() => ({ ...window.__hud.input }));
const pauses = (page) => page.evaluate(() => window.__hud.pauses);

/** Waits (by polling, never by frame count) until the live input satisfies `check`. */
async function until(page, what, check) {
  let last;
  for (let attempt = 0; attempt < 60; attempt++) {
    last = await input(page);
    if (check(last)) return last;
    await page.waitForTimeout(50);
  }
  assert.fail(`${what}: the input never got there, last was ${JSON.stringify(last)}`);
}

async function centre(page, selector) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, `${selector} is not on screen`);
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), box };
}

/** A multi-touch screen: fingers by id, sent to the page as real touch events. */
function fingers(cdp) {
  const down = new Map();
  const points = () =>
    [...down].map(([id, p]) => ({ id, x: p.x, y: p.y, radiusX: 12, radiusY: 12, force: 1 }));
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
      down.delete(id);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [{ id, x: lifted.x, y: lifted.y, radiusX: 12, radiusY: 12, force: 1 }],
      });
    },
    /** The system takes every finger away (an incoming call, an edge gesture). */
    async cancel() {
      down.clear();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    },
  };
}

async function phonePad(browser, url, layout) {
  await withPreview(browser, url, layout, 'state=live&scheme=pad&readout=1', async (page, context) => {
    const cdp = await context.newCDPSession(page);
    const touch = fingers(cdp);
    const size = page.viewportSize();
    assert.equal(await page.evaluate(() => window.__hud.isTouch), true, 'a phone is a touch device');

    // Auto-accelerate is on for touch: the throttle is held with no finger down.
    await until(page, 'auto-accelerate', (s) => s.throttle === 1 && s.steer === 0 && !s.drift);

    // Every control keeps clear of the side edges and of the bottom centre.
    const boxes = await page.evaluate(() =>
      [...document.querySelectorAll('.nd-tbtn')]
        .filter((node) => getComputedStyle(node).display !== 'none')
        .map((node) => ({ name: node.className, ...node.getBoundingClientRect().toJSON() })),
    );
    assert.ok(boxes.length >= 4, 'Drift, Item, Brake and Pause are shown');
    for (const box of boxes) {
      assert.ok(box.left >= 24 && box.right <= size.width - 24, `${box.name} is within 24 px of a side edge`);
      assert.ok(box.bottom <= size.height - 12, `${box.name} touches the bottom edge`);
      const overCentre = box.left < size.width / 2 + 40 && box.right > size.width / 2 - 40;
      assert.ok(!(overCentre && box.bottom > size.height - 80), `${box.name} is over the bottom centre`);
    }
    for (const selector of ['.nd-tbtn-drift', '.nd-tbtn-item', '.nd-tbtn-brake']) {
      const { box } = await centre(page, selector);
      assert.ok(box.width >= 64 && box.height >= 64, `${selector} is at least 64 px`);
    }

    // Left thumb lands and slides right: the slider appears under it and steers.
    const zone = await centre(page, '.nd-touch-zone');
    const start = {
      x: Math.round(zone.box.x + zone.box.width * 0.55),
      y: Math.round(zone.box.y + zone.box.height * 0.7),
    };
    await touch.press(1, start.x, start.y);
    await until(page, 'thumb down', (s) => s.steer === 0);
    for (let step = 1; step <= 6; step++) await touch.move(1, start.x + step * 10, start.y + step);
    await until(page, 'slide right', (s) => s.steer === 1);
    assert.equal(
      await page.locator('.nd-touch-slider.is-active').count(),
      1,
      'the slider shows while steering',
    );

    // Right thumb holds Drift at the same time: both are held.
    const drift = await centre(page, '.nd-tbtn-drift');
    await touch.press(2, drift.x, drift.y);
    await until(page, 'steer and drift together', (s) => s.steer === 1 && s.drift);
    await page.screenshot({ path: path.join(OUT_DIR, `input-${layout}-steer-drift.png`) });

    // The steering thumb keeps moving while Drift is held (14 moves, none lost).
    for (let step = 0; step < 14; step++) await touch.move(1, start.x + 60 - step * 10, start.y);
    await until(page, 'slide left while drifting', (s) => s.steer === -1 && s.drift);

    // Lift the steering thumb: steering centres, Drift stays held.
    await touch.lift(1);
    await until(page, 'steering thumb lifted', (s) => s.steer === 0 && s.drift);
    assert.equal(await page.locator('.nd-touch-slider.is-active').count(), 0, 'the slider rests again');

    // The system cancels the touch: that is a release, nothing stays stuck.
    await touch.cancel();
    await until(page, 'pointercancel', (s) => !s.drift && s.steer === 0);
    assert.equal(await page.locator('.nd-tbtn.is-down').count(), 0, 'no button looks held after a cancel');

    // Cancel while steering, too.
    await touch.press(1, start.x, start.y);
    await touch.move(1, start.x - 70, start.y);
    await until(page, 'steer left', (s) => s.steer === -1);
    await touch.cancel();
    await until(page, 'cancel while steering', (s) => s.steer === 0);

    // Brake overrides auto-accelerate for as long as it is held.
    const brake = await centre(page, '.nd-tbtn-brake');
    await touch.press(3, brake.x, brake.y);
    await until(page, 'brake', (s) => s.brake === 1 && s.throttle === 0);
    await touch.lift(3);
    await until(page, 'brake released', (s) => s.brake === 0 && s.throttle === 1);

    // Tap Item: held while the finger is down; the harness starts its roulette, and the button shows
    // the roulette and then the item that came out.
    const item = await centre(page, '.nd-tbtn-item');
    assert.equal(await page.locator('.nd-tbtn-item.is-empty').count(), 1, 'Item starts empty');
    await touch.press(4, item.x, item.y);
    await until(page, 'item held', (s) => s.item);
    await touch.lift(4);
    await until(page, 'item released', (s) => !s.item);
    await page.waitForSelector('.nd-tbtn-item.is-rolling', { timeout: 5000 });
    await page.waitForSelector('.nd-tbtn-item:not(.is-rolling):not(.is-empty) .nd-tbtn-icon svg', {
      timeout: 8000,
    });
    await page.screenshot({ path: path.join(OUT_DIR, `input-${layout}-item.png`) });

    // Pause fires once per tap, on release.
    const pause = await centre(page, '.nd-tbtn-pause');
    assert.equal(await pauses(page), 0);
    await touch.press(5, pause.x, pause.y);
    assert.equal(await pauses(page), 0, 'pause waits for the release');
    await touch.lift(5);
    await page.waitForFunction(() => window.__hud.pauses === 1);

    // None of that scrolled, zoomed or selected anything.
    const view = await page.evaluate(() => ({
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      scale: window.visualViewport ? window.visualViewport.scale : 1,
      selection: String(window.getSelection()),
    }));
    assert.deepEqual(view, { scrollX: 0, scrollY: 0, scale: 1, selection: '' });

    // dispose() takes every element away.
    await page.evaluate(() => window.__hud.dispose());
    assert.equal(
      await page.locator('.nd-touch, .nd-hud').count(),
      0,
      'dispose removes the controls and the HUD',
    );
  });
}

async function phoneButtons(browser, url) {
  await withPreview(browser, url, 'landscape', 'state=live&scheme=buttons&auto=0', async (page, context) => {
    const touch = fingers(await context.newCDPSession(page));
    assert.equal(
      await page.locator('.nd-touch-zone').isVisible(),
      false,
      'no slider zone in the buttons scheme',
    );
    await until(page, 'no auto-accelerate', (s) => s.throttle === 0);

    const left = await centre(page, '.nd-tbtn-left');
    const right = await centre(page, '.nd-tbtn-right');
    const accel = await centre(page, '.nd-tbtn-accel');
    await touch.press(1, left.x, left.y);
    await until(page, 'left arrow', (s) => s.steer === -1);
    await touch.press(2, accel.x, accel.y);
    await until(page, 'accelerate button', (s) => s.throttle === 1 && s.steer === -1);
    await page.screenshot({ path: path.join(OUT_DIR, 'input-landscape-buttons.png') });
    await touch.lift(1);
    await touch.press(3, right.x, right.y);
    await until(page, 'right arrow', (s) => s.steer === 1 && s.throttle === 1);
    await touch.cancel();
    await until(page, 'all released', (s) => s.steer === 0 && s.throttle === 0);
  });
}

async function phoneTilt(browser, url) {
  await withPreview(browser, url, 'landscape', 'state=live&scheme=tilt', async (page) => {
    // Until readings arrive the arrows stand in, so the kart can always be steered.
    assert.equal(
      await page.locator('.nd-tbtn-left').isVisible(),
      true,
      'arrows show before tilt data arrives',
    );
    await page.screenshot({ path: path.join(OUT_DIR, 'input-landscape-tilt.png') });
    // Where the browser wants to be asked, a button asks from a real tap. Headless Chromium cannot
    // show the prompt (the answer stays "prompt"), so the button staying up is correct here; it
    // goes once readings arrive, which is checked below.
    const mustAsk = await page.evaluate(() => typeof DeviceMotionEvent.requestPermission === 'function');
    assert.equal(
      await page.locator('.nd-touch-tilt').isVisible(),
      mustAsk,
      'the ask button shows only when needed',
    );
    if (mustAsk) {
      await page.evaluate(() => {
        const ask = DeviceMotionEvent.requestPermission.bind(DeviceMotionEvent);
        window.__asked = 0;
        DeviceMotionEvent.requestPermission = () => ((window.__asked += 1), ask());
      });
      const ask = await centre(page, '.nd-touch-tilt');
      await page.touchscreen.tap(ask.x, ask.y);
      await page.waitForFunction(() => window.__asked === 1);
    }
    const tilt = (rollDeg) =>
      page.evaluate(async (degrees) => {
        // A phone pitched 60 degrees towards the player and rolled by `degrees`, as the standard
        // reports it: gravity's reaction in device axes, which depend on how the screen is turned.
        const roll = (degrees * Math.PI) / 180;
        const rest = 9.81 * Math.cos(roll);
        const a = (((screen.orientation && screen.orientation.angle) || 0) * Math.PI) / 180;
        const sx = -9.81 * Math.sin(roll);
        const sy = rest * Math.sin(Math.PI / 3);
        // Spread over time like a real sensor: the readings are smoothed by their timestamps.
        for (let i = 0; i < 16; i++) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          window.dispatchEvent(
            new DeviceMotionEvent('devicemotion', {
              accelerationIncludingGravity: {
                x: sx * Math.cos(a) + sy * Math.sin(a),
                y: -sx * Math.sin(a) + sy * Math.cos(a),
                z: rest * Math.cos(Math.PI / 3),
              },
              interval: 16,
            }),
          );
        }
      }, rollDeg);
    await tilt(25);
    await until(page, 'tilt right', (s) => s.steer > 0.8);
    assert.equal(await page.locator('.nd-tbtn-left').isVisible(), false, 'arrows go once tilt works');
    assert.equal(await page.locator('.nd-touch-tilt').isVisible(), false, 'so does the ask button');
    await tilt(-25);
    await until(page, 'tilt left', (s) => s.steer < -0.8);
    await tilt(0);
    await until(page, 'level', (s) => s.steer === 0);
  });
}

async function desktopKeyboard(browser, url) {
  await withPreview(browser, url, 'desktop', 'state=live', async (page) => {
    assert.equal(await page.evaluate(() => window.__hud.isTouch), false, 'a laptop is not a touch device');
    assert.equal(await page.locator('.nd-touch').isVisible(), false, 'no touch controls on a laptop');
    await until(page, 'idle', (s) => s.throttle === 0 && s.steer === 0);

    // Steering ramps: partway just after the press, full lock a moment later.
    await page.keyboard.down('ArrowRight');
    const early = await input(page);
    assert.ok(early.steer >= 0 && early.steer <= 1);
    await until(page, 'right arrow', (s) => s.steer === 1);
    await page.keyboard.up('ArrowRight');
    await until(page, 'released', (s) => s.steer === 0);

    const held = [
      ['KeyA', (s) => s.steer === -1],
      ['KeyD', (s) => s.steer === 1],
      ['ArrowLeft', (s) => s.steer === -1],
      ['ArrowUp', (s) => s.throttle === 1],
      ['KeyW', (s) => s.throttle === 1],
      ['ArrowDown', (s) => s.brake === 1],
      ['KeyS', (s) => s.brake === 1],
      ['Space', (s) => s.drift],
      ['ShiftLeft', (s) => s.drift],
      ['KeyE', (s) => s.item],
      ['Enter', (s) => s.item],
      ['KeyQ', (s) => s.lookBack],
    ];
    const idle = (s) =>
      s.steer === 0 && s.throttle === 0 && s.brake === 0 && !s.drift && !s.item && !s.lookBack;
    for (const [key, check] of held) {
      await page.keyboard.down(key);
      await until(page, `${key} held`, check);
      await page.keyboard.up(key);
      await until(page, `${key} released`, idle);
    }

    // Ctrl is never bound, alone or as a shortcut.
    await page.keyboard.down('ControlLeft');
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(150);
    assert.ok(idle(await input(page)), 'Ctrl+D must not steer');
    await page.keyboard.up('KeyD');
    await page.keyboard.up('ControlLeft');

    // Pause: Esc or P, once per press.
    await page.keyboard.press('Escape');
    await page.keyboard.press('KeyP');
    assert.equal(await pauses(page), 2);

    // Keys held when the window loses focus are let go.
    await page.keyboard.down('ArrowUp');
    await page.keyboard.down('Space');
    await until(page, 'held before blur', (s) => s.throttle === 1 && s.drift);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await until(page, 'released on blur', idle);
    await page.keyboard.up('ArrowUp');
    await page.keyboard.up('Space');

    // Typing in a text field does not drive.
    await page.evaluate(() => {
      const field = document.createElement('input');
      field.id = 'pv-name';
      field.style.cssText = 'position:absolute;left:300px;top:300px;z-index:9;pointer-events:auto';
      document.body.append(field);
      field.focus();
    });
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(150);
    assert.ok(idle(await input(page)), 'typing W in a text field must not accelerate');
    await page.keyboard.up('KeyW');
    assert.equal(await page.inputValue('#pv-name'), 'w', 'the text field still receives the key');
    await page.evaluate(() => document.querySelector('#pv-name').remove());

    await page.keyboard.down('Space');
    await page.keyboard.down('KeyD');
    await until(page, 'drift right', (s) => s.drift && s.steer === 1);
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(OUT_DIR, 'input-desktop-keyboard.png') });
    await page.keyboard.up('Space');
    await page.keyboard.up('KeyD');
  });
}

async function desktopGamepad(browser, url) {
  const context = await browser.newContext({ viewport: { width: 800, height: 450 }, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    // Headless Chromium has no controller: stand one in behind navigator.getGamepads().
    await page.addInitScript(() => {
      const pad = {
        connected: true,
        mapping: 'standard',
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
      };
      window.__pad = {
        axis: (x) => (pad.axes[0] = x),
        button: (index, value) => (pad.buttons[index] = { pressed: value > 0.5, value }),
      };
      navigator.getGamepads = () => [pad, null, null, null];
    });
    await page.goto(`${url}?state=live`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__hud && window.__hud.state !== '');

    // A stick moved before any button press is ignored: the pad has not been picked up yet.
    await page.evaluate(() => window.__pad.axis(1));
    await page.waitForTimeout(200);
    assert.equal((await input(page)).steer, 0, 'a pad is only used after its first button press');

    await page.evaluate(() => window.__pad.button(0, 1)); // A
    await until(page, 'A accelerates, stick steers', (s) => s.throttle === 1 && s.steer === 1);
    await page.evaluate(() => (window.__pad.button(0, 0), window.__pad.axis(0), window.__pad.button(7, 0.5)));
    await until(page, 'right trigger is analogue', (s) => Math.abs(s.throttle - 0.5) < 0.01 && s.steer === 0);
    await page.evaluate(
      () => (window.__pad.button(7, 0), window.__pad.button(6, 1), window.__pad.button(14, 1)),
    );
    await until(page, 'left trigger brakes, d-pad steers', (s) => s.brake === 1 && s.steer === -1);
    await page.evaluate(
      () => (
        window.__pad.button(6, 0),
        window.__pad.button(14, 0),
        window.__pad.button(5, 1),
        window.__pad.button(3, 1)
      ),
    );
    await until(page, 'RB drifts, Y uses the item', (s) => s.drift && s.item);
    await page.evaluate(
      () => (window.__pad.button(5, 0), window.__pad.button(3, 0), window.__pad.button(9, 1)),
    );
    await page.waitForFunction(() => window.__hud.pauses === 1);
    await page.waitForTimeout(150);
    assert.equal(await pauses(page), 1, 'Start pauses once while held');
  } finally {
    await context.close();
  }
}

run(async ({ browser, url }) => {
  const steps = [
    ['phone on its side, pad scheme', () => phonePad(browser, url, 'landscape')],
    ['phone upright, pad scheme', () => phonePad(browser, url, 'portrait')],
    ['arrow buttons, no auto-accelerate', () => phoneButtons(browser, url)],
    ['tilt steering', () => phoneTilt(browser, url)],
    ['keyboard', () => desktopKeyboard(browser, url)],
    ['gamepad', () => desktopGamepad(browser, url)],
  ];
  for (const [name, step] of steps) {
    await step();
    console.log(`ok  ${name}`);
  }
});
