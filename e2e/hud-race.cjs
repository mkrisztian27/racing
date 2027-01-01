// The HUD in the real game, checked by numbers: on each track and each of the three screen shapes, the
// minimap shows the track outline with this player's dot on it, the countdown runs 3-2-1-GO and goes
// away, and no HUD part leaves the screen, covers another, covers a touch control or sits on the road.
// Drawing is off (render=0), so it is quick; e2e/hud-race-shots.cjs takes the pictures to look at.
// Saves each minimap enlarged as e2e/out/hud-map-<view>-<track>.png.
//
// Usage: node e2e/hud-race.cjs [laptop|phone|portrait ...] [megacity|orbital|alien ...]

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, withPage, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, waitForRaceTime, act, readErrors } = require('./lib/game.cjs');
const { VIEWS, contextFor, until } = require('./hud-race-lib.cjs');

const args = process.argv.slice(2);
const views = args.filter((a) => VIEWS[a]);
const tracks = args.filter((a) => !VIEWS[a]);

/** HUD parts that are always up during a race, and the touch controls a thumb must reach. */
const HUD_PARTS = ['.nd-hud-placebox', '.nd-hud-item', '.nd-hud-time', '.nd-hud-map', '.nd-hud-meter'];
const TOUCH_PARTS = ['.nd-tbtn-drift', '.nd-tbtn-item', '.nd-tbtn-brake', '.nd-tbtn-pause'];
const ARROW_PARTS = ['.nd-tbtn-left', '.nd-tbtn-right'];

/** What the minimap canvas holds: how much is drawn, where, and where the white ring of "me" is. */
function readMinimap(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('.nd-hud-map-canvas');
    if (!canvas || canvas.width === 0) return null;
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
    let drawn = 0;
    let line = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let ringX = 0;
    let ringY = 0;
    let ring = 0;
    const colours = new Set();
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (data[i + 3] < 128) continue;
        drawn++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        // The main loop's line is #b9f1ff; the ring round this player's dot is pure white.
        if (Math.abs(r - 185) < 12 && Math.abs(g - 241) < 12 && b > 243) line++;
        if (r > 250 && g > 250 && b > 250) {
          ring++;
          ringX += x;
          ringY += y;
        }
        if (data[i + 3] === 255) colours.add((r >> 4) * 256 + (g >> 4) * 16 + (b >> 4));
      }
    }
    // Enlarged copy, for a person to look at.
    const big = document.createElement('canvas');
    big.width = width * 3;
    big.height = height * 3;
    const context = big.getContext('2d');
    context.fillStyle = '#1b1440';
    context.fillRect(0, 0, big.width, big.height);
    context.imageSmoothingEnabled = false;
    context.drawImage(canvas, 0, 0, big.width, big.height);
    return {
      size: width,
      drawn: drawn / (width * height),
      line,
      box: { minX, minY, maxX, maxY },
      ring,
      me: ring > 0 ? { x: ringX / ring, y: ringY / ring } : null,
      colours: colours.size,
      png: big.toDataURL('image/png').split(',')[1],
    };
  });
}

function readBoxes(page, selectors) {
  return page.evaluate((list) => {
    const out = [];
    for (const selector of list) {
      const node = document.querySelector(selector);
      if (!node) continue;
      const style = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || box.width === 0) continue;
      out.push({
        selector,
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        font: parseFloat(style.fontSize),
      });
    }
    return out;
  }, selectors);
}

const overlap = (a, b) =>
  a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;

/**
 * Every HUD part and the given touch controls are showing, inside the screen, clear of each other,
 * and (the HUD parts) clear of the middle of the road with text a phone can show. Returns the count.
 */
async function checkLayout(page, where, touchParts) {
  const size = page.viewportSize();
  const hud = await readBoxes(page, HUD_PARTS);
  assert.equal(hud.length, HUD_PARTS.length, `${where}: every HUD part is showing`);
  const controls = await until(
    page,
    `${where}: touch controls`,
    () => readBoxes(page, [...TOUCH_PARTS, ...ARROW_PARTS, '.nd-tbtn-accel']),
    (found) => found.length === touchParts.length,
    5000,
  );
  const road = {
    left: size.width * 0.3,
    right: size.width * 0.7,
    top: size.height * 0.4,
    bottom: size.height * 0.8,
  };
  for (const box of [...hud, ...controls]) {
    assert.ok(
      box.left >= 4 && box.top >= 4 && box.right <= size.width - 4 && box.bottom <= size.height - 4,
      `${where}: ${box.selector} reaches the edge of the screen`,
    );
  }
  for (const box of hud) {
    assert.ok(!overlap(box, road), `${where}: ${box.selector} is over the middle of the road`);
    assert.ok(box.font >= 12, `${where}: ${box.selector} text is ${box.font} px`);
  }
  for (const box of controls) {
    // System gestures own the side edges; a thumb needs a target of a decent size.
    assert.ok(
      box.left >= 20 && box.right <= size.width - 20,
      `${where}: ${box.selector} is in the edge-gesture strip`,
    );
    assert.ok(
      box.right - box.left >= 44,
      `${where}: ${box.selector} is only ${box.right - box.left} px wide`,
    );
  }
  const all = [...hud, ...controls];
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      assert.ok(!overlap(all[i], all[j]), `${where}: ${all[i].selector} overlaps ${all[j].selector}`);
    }
  }
  return all.length;
}

run(async ({ browser, url }) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const view of views.length ? views : Object.keys(VIEWS)) {
    for (const track of tracks.length ? tracks : ['megacity', 'orbital', 'alien']) {
      const flags = { solo: track, laps: 2, cpu: 7, autopilot: 1, skipintro: 1, mute: 1, seed: 7, render: 0 };
      await withPage(browser, gameUrl(url, flags), contextFor(view), async (page) => {
        const where = `${view} ${track}`;
        const size = page.viewportSize();
        const touch = !!VIEWS[view].hasTouch;
        await waitForScreen(page, 'race', 60_000);

        // Countdown: a number while the clock is negative, GO for a moment, then nothing.
        await waitForRaceTime(page, -2.5, 60_000);
        const counting = await page.evaluate(() => ({
          shown: document.querySelector('.nd-hud').classList.contains('show-countdown'),
          text: document.querySelector('.nd-hud-countdown').textContent,
          time: window.__nd.race().time,
        }));
        if (counting.time < -0.1) {
          assert.equal(counting.shown, true, `${where}: the countdown shows before GO`);
          assert.match(counting.text, /^[123]$/, `${where}: the countdown is a number`);
        }
        await until(
          page,
          `${where}: GO`,
          () => page.evaluate(() => document.querySelector('.nd-hud-countdown').textContent),
          (text) => text === 'GO!',
          20_000,
        );
        await waitForRaceTime(page, 2.5, 60_000);
        assert.equal(
          await page.evaluate(() => document.querySelector('.nd-hud').classList.contains('show-countdown')),
          false,
          `${where}: the countdown is gone a second after GO`,
        );

        // The minimap: an outline that fills the panel, and this player's ringed dot sitting on it.
        const map = await until(
          page,
          `${where}: minimap drawn`,
          () => readMinimap(page),
          (m) => !!m && m.ring > 0,
        );
        fs.writeFileSync(path.join(OUT_DIR, `hud-map-${view}-${track}.png`), Buffer.from(map.png, 'base64'));
        assert.ok(map.line > map.size * 1.5, `${where}: the track outline is drawn (${map.line} px of line)`);
        assert.ok(
          map.drawn > 0.04 && map.drawn < 0.7,
          `${where}: the minimap is neither empty nor a blob (${map.drawn.toFixed(2)})`,
        );
        const span = Math.max(map.box.maxX - map.box.minX, map.box.maxY - map.box.minY) / map.size;
        assert.ok(span > 0.6, `${where}: the outline uses the panel (${span.toFixed(2)} of it)`);
        assert.ok(
          map.box.minX >= 1 &&
            map.box.minY >= 1 &&
            map.box.maxX <= map.size - 2 &&
            map.box.maxY <= map.size - 2,
          `${where}: nothing on the minimap is cut off at its edge (${JSON.stringify(map.box)})`,
        );
        assert.ok(
          map.colours >= 4,
          `${where}: the dots are in several seat colours (${map.colours} colours)`,
        );

        // Layout: every part on screen, none on another, none on a touch control, none on the road.
        let parts = await checkLayout(page, where, touch ? TOUCH_PARTS : []);
        if (touch && track === 'megacity') {
          // The other control sets: arrows with an Accelerate button, and tilt before any reading arrives.
          await act(page, 'setSettings', { touchScheme: 'buttons', autoAccel: 'off' });
          parts = Math.max(
            parts,
            await checkLayout(page, `${where} buttons`, [...TOUCH_PARTS, ...ARROW_PARTS, '.nd-tbtn-accel']),
          );
          await act(page, 'setSettings', { touchScheme: 'tilt', autoAccel: 'auto' });
          await checkLayout(page, `${where} tilt`, [...TOUCH_PARTS, ...ARROW_PARTS]);
        }

        assert.deepEqual(await readErrors(page), [], `${where}: window.__nd.errors`);
        console.log(
          `${where}: minimap ${map.size}px, outline ${map.line}px, span ${span.toFixed(2)}, ${map.colours} colours; ${parts} parts clear of each other`,
        );
      });
    }
  }
});
