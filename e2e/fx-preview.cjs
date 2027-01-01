// Effects preview check: serves the repo with Vite, opens tools/fx-preview, runs every scripted
// scenario to a fixed time, saves a picture of each under e2e/out/ and checks the budgets
// (draw calls and triangles with everything active, at High and at Low) and that an
// upside-down road draws the same picture. The stage uses the game's own kart models and item
// boxes. The item bodies and the item box are also shot close up, and as the player meets
// them from the chase camera against stand-ins for the three worlds.
//
//   node e2e/fx-preview.cjs            all shots
//   node e2e/fx-preview.cjs comet box  only shots whose name contains "comet" or "box"

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'e2e', 'out');
const VIEW = { width: 640, height: 360 };

// name, then the options handed to __fx.shot().
const SHOTS = [
  // Driving.
  ['boosts', { scene: 'boosts', t: 0.3, cam: 'chase' }],
  ['boosts-side', { scene: 'boosts', t: 0.5, cam: 'side', focus: 1 }],
  ['turbo', { scene: 'turbo', t: 0.45, cam: 'chase' }],
  ['turbo-light', { scene: 'turbo', t: 0.45, cam: 'chase', world: 'space' }],
  ['turbo-low', { scene: 'turbo', t: 0.45, cam: 'chase', quality: 'low' }],
  ['turbo-close', { scene: 'turbo', t: 0.45, cam: 'rear', dist: 1.25, big: true }],
  ['turbo-kick', { scene: 'turbo', t: 0.2, cam: 'side' }],
  ['triple', { scene: 'triple', t: 0.22, cam: 'chase' }],
  ['start-boost', { scene: 'start', t: 0.2, cam: 'chase' }],
  ['drift-tier1', { scene: 'drift', t: 0.7, cam: 'chase' }],
  ['drift-tier2', { scene: 'drift', t: 1.1, cam: 'chase' }],
  ['drift-tier3', { scene: 'drift', t: 1.5, cam: 'chase' }],
  ['drift-tier3-light', { scene: 'drift', t: 1.5, cam: 'chase', world: 'space' }],
  ['drift-tier3-low', { scene: 'drift', t: 1.5, cam: 'chase', quality: 'low' }],
  ['drift-high', { scene: 'drift', t: 1.3, cam: 'high' }],
  ['drift-boost', { scene: 'drift', t: 1.75, cam: 'chase' }],
  ['knocks', { scene: 'knocks', t: 0.25, cam: 'chase' }],
  ['landing', { scene: 'knocks', t: 0.85, cam: 'side' }],
  ['landing-chase', { scene: 'knocks', t: 0.95, cam: 'chase' }],
  ['offroad', { scene: 'offroad', t: 0.8, cam: 'chase', world: 'jungle' }],
  ['slip', { scene: 'slip', t: 0.8, cam: 'chase' }],
  ['warp', { scene: 'warp', t: 0.8, cam: 'chase' }],
  ['warp-side', { scene: 'warp', t: 0.8, cam: 'side' }],
  ['warp-light', { scene: 'warp', t: 0.8, cam: 'chase', world: 'space' }],
  ['rescue', { scene: 'rescue', t: 0.7, cam: 'side', focus: 1 }],
  ['rank-arrow', { scene: 'rank', t: 0.45, cam: 'chase' }],
  // Items and hits.
  ['items-box', { scene: 'items', t: 0.2, cam: 'chase' }],
  // The item box itself (close, from behind, 15 m ahead of the chase camera), then the pickup.
  ['box-close', { scene: 'pickup', t: 0.2, cam: 'close', lookBox: true, lookUp: 0.2, big: true }],
  ['box-rear', { scene: 'pickup', t: 0.2, cam: 'rear', lookBox: true, lookUp: 0.2, big: true }],
  ['box-ahead', { scene: 'pickup', t: 0.04, cam: 'chase', big: true }],
  ['pickup', { scene: 'pickup', t: 0.62, cam: 'chase', big: true }],
  ['pickup-prize', { scene: 'pickup', t: 0.85, cam: 'chase', big: true }],
  ['pickup-side', { scene: 'pickup', t: 0.68, cam: 'side' }],
  ['pickup-light', { scene: 'pickup', t: 0.68, cam: 'chase', world: 'space' }],
  ['items-shield-pop', { scene: 'items', t: 1.04, cam: 'chase' }],
  ['items-shield-burst', { scene: 'items', t: 1.16, cam: 'side', focus: 1 }],
  ['items-hit', { scene: 'items', t: 1.5, cam: 'chase' }],
  ['shield', { scene: 'shield', t: 0.8, cam: 'chase', big: true }],
  ['shield-side', { scene: 'shield', t: 0.8, cam: 'side' }],
  ['shield-light', { scene: 'shield', t: 0.8, cam: 'chase', world: 'space' }],
  ['shield-low', { scene: 'shield', t: 0.8, cam: 'rear', dist: 1.4, quality: 'low' }],
  ['hits', { scene: 'hits', t: 0.22, cam: 'chase' }],
  ['hit-local', { scene: 'hit-local', t: 0.14, cam: 'chase', big: true }],
  ['hits-stars', { scene: 'hits', t: 0.6, cam: 'side', focus: 1 }],
  ['projectiles', { scene: 'projectiles', t: 0.9, cam: 'chase' }],
  ['projectiles-side', { scene: 'projectiles', t: 0.75, cam: 'side' }],
  ['projectiles-blast', { scene: 'projectiles', t: 1.6, cam: 'chase' }],
  ['mine-blast', { scene: 'projectiles', t: 2.0, cam: 'chase' }],
  ['blast-ahead', { scene: 'blast', t: 0.42, cam: 'chase' }],
  ['projectiles-light', { scene: 'projectiles', t: 0.9, cam: 'chase', world: 'space' }],
  ['bolt-bounce', { scene: 'bounce', t: 0.55, cam: 'chase' }],
  ['comet-tracking', { scene: 'comet', t: 1.4, cam: 'high' }],
  ['comet-tracking-chase', { scene: 'comet', t: 2.2, cam: 'chase' }],
  ['comet-victim', { scene: 'comet', t: 2.7, cam: 'chase', focus: 3 }],
  ['comet-locked', { scene: 'comet', t: 2.95, cam: 'high' }],
  ['comet-flash', { scene: 'comet', t: 3.17, cam: 'high' }],
  ['comet-impact', { scene: 'comet', t: 3.25, cam: 'high' }],
  ['comet-after', { scene: 'comet', t: 3.55, cam: 'high' }],
  ['comet-after-chase', { scene: 'comet', t: 3.55, cam: 'chase' }],
  ['comet-impact-calm', { scene: 'comet', t: 3.25, cam: 'high', reduced: true }],
  ['pulse', { scene: 'pulse', t: 0.35, cam: 'high' }],
  ['pulse-chase', { scene: 'pulse', t: 0.3, cam: 'chase' }],
  ['geyser', { scene: 'geyser', t: 0.55, cam: 'chase' }],
  ['finish', { scene: 'finish', t: 0.6, cam: 'chase' }],
  ['lap', { scene: 'lap', t: 0.6, cam: 'chase' }],
  // The item bodies close up (from ahead and from behind), and as the player meets them: 15 m
  // ahead of the chase camera, against each of the three worlds.
  ['close-mine', { scene: 'showcase', t: 1.3, cam: 'close', look: 0, lookUp: 0.2, big: true, speed: 0 }],
  ['close-seeker', { scene: 'showcase', t: 1.3, cam: 'close', look: 1, lookUp: 0.1, big: true, speed: 0 }],
  ['close-bolt', { scene: 'showcase', t: 1.3, cam: 'close', look: 2, lookUp: -0.2, big: true, speed: 0 }],
  [
    'close-comet',
    {
      scene: 'showcase-comet',
      t: 0.5,
      cam: 'close',
      look: 0,
      lookUp: 5.6,
      lookBack: -5.2,
      dist: 2.2,
      big: true,
    },
  ],
  [
    'rear-comet',
    { scene: 'showcase-comet', t: 0.5, cam: 'rear', look: 0, lookUp: 5.6, lookBack: -5.2, dist: 2.2, big: true },
  ],
  ['rear-mine', { scene: 'showcase', t: 2.45, cam: 'rear', look: 0, lookUp: 0.2, big: true, speed: 0 }],
  ['rear-seeker', { scene: 'showcase', t: 1.55, cam: 'rear', look: 1, lookUp: 0.1, big: true, speed: 0 }],
  ['rear-bolt', { scene: 'showcase', t: 1.55, cam: 'rear', look: 2, lookUp: -0.2, big: true, speed: 0 }],
  [
    'low-mine',
    { scene: 'showcase', t: 1.3, cam: 'close', look: 0, lookUp: 0.2, quality: 'low', big: true, speed: 0 },
  ],
  [
    'low-seeker',
    { scene: 'showcase', t: 1.3, cam: 'close', look: 1, lookUp: 0.1, quality: 'low', big: true, speed: 0 },
  ],
  [
    'light-mine',
    {
      scene: 'showcase',
      t: 2.45,
      cam: 'rear',
      look: 0,
      lookUp: 0.2,
      world: 'space',
      quality: 'medium',
      big: true,
      speed: 0,
    },
  ],
  [
    'jungle-seeker',
    {
      scene: 'showcase',
      t: 1.3,
      cam: 'close',
      look: 1,
      lookUp: 0.1,
      world: 'jungle',
      quality: 'medium',
      big: true,
      speed: 0,
    },
  ],
  ['ahead-city', { scene: 'ahead', t: 0.25, cam: 'chase', world: 'city', quality: 'medium', big: true }],
  ['ahead-space', { scene: 'ahead', t: 0.25, cam: 'chase', world: 'space', quality: 'medium', big: true }],
  ['ahead-jungle', { scene: 'ahead', t: 0.25, cam: 'chase', world: 'jungle', quality: 'medium', big: true }],
  ['ahead-low', { scene: 'ahead', t: 0.25, cam: 'chase', world: 'space', quality: 'low' }],
  ['ahead-high', { scene: 'ahead', t: 0.25, cam: 'chase', world: 'city', quality: 'high' }],
  // Budgets: everything at once.
  ['all-high', { scene: 'all', t: 1.15, cam: 'high', quality: 'high' }],
  ['all-low', { scene: 'all', t: 1.15, cam: 'high', quality: 'low' }],
  ['all-chase', { scene: 'all', t: 1.15, cam: 'chase', quality: 'high' }],
  // The local-frame rule: the same scene on a level, a vertical and an upside-down road.
  ['tilt-0', { scene: 'projectiles', t: 0.9, cam: 'chase', tilt: 0 }],
  ['tilt-90', { scene: 'projectiles', t: 0.9, cam: 'chase', tilt: 90 }],
  ['tilt-180', { scene: 'projectiles', t: 0.9, cam: 'chase', tilt: 180 }],
  ['tilt-180-comet', { scene: 'comet', t: 2.95, cam: 'high', tilt: 180 }],
  ['tilt-180-landing', { scene: 'knocks', t: 0.85, cam: 'side', tilt: 180 }],
];

const DEFAULTS = {
  focus: 0,
  tilt: 0,
  quality: 'high',
  reduced: false,
  speed: 30,
  look: -1,
  lookUp: 0,
  lookBack: 0,
  dist: 1,
  world: 'city',
  karts: 'real',
  lookBox: false,
};
const BIG = { width: 960, height: 540 };

/** Mean absolute difference of two brightness thumbnails, 0..1. */
function difference(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

async function main() {
  const only = process.argv.slice(2);
  fs.mkdirSync(OUT, { recursive: true });
  const { createServer } = await import('vite');
  const { chromium } = require('playwright');
  const server = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { port: 5391, strictPort: false, host: '127.0.0.1' },
  });
  let browser;
  try {
    await server.listen();
    const port = server.httpServer.address().port;
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() === 'error' || /shader|WebGL: INVALID/i.test(m.text())) errors.push(m.text());
    });
    await page.goto(`http://127.0.0.1:${port}/tools/fx-preview/index.html?ui=0&scene=idle&t=0.1`);
    await page.waitForFunction(() => window.__fx && window.__fx.ready, null, { timeout: 60000 });

    const results = {};
    for (const [name, options] of SHOTS) {
      if (only.length > 0 && !only.some((word) => name.includes(word))) continue;
      const { big, ...shot } = options;
      await page.setViewportSize(big ? BIG : VIEW);
      const info = await page.evaluate((o) => window.__fx.shot(o), { ...DEFAULTS, ...shot });
      // Let the drawn frame reach the screen before the screenshot reads it.
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      await page.screenshot({ path: path.join(OUT, `fx-${name}.png`) });
      results[name] = info;
      console.log(
        `${name.padEnd(20)} calls ${String(info.calls).padStart(2)} (effects ${info.drawCalls}, base ${info.baseCalls})  particles ${String(info.particles).padStart(4)}  sprites ${String(info.sprites).padStart(4)}  rings ${String(info.rings).padStart(2)}  fx tris ${info.fxTriangles}`,
      );
    }

    assert.deepEqual(errors, [], 'the preview logged errors');
    // The busy moment: eight karts drifting and boosting, seven item entities, a comet strike,
    // a pulse, a warp, a finish. High: 14 draw calls and 12,000 triangles; Low: 8 and 5,000.
    for (const [name, calls, triangles] of [
      ['all-high', 14, 12000],
      ['all-low', 8, 5000],
    ]) {
      const r = results[name];
      if (!r) continue;
      assert.ok(r.drawCalls <= calls, `${name}: ${r.drawCalls} effect draw calls (budget ${calls})`);
      assert.ok(
        r.fxTriangles <= triangles,
        `${name}: ${r.fxTriangles} effect triangles (budget ${triangles})`,
      );
      assert.ok(r.entities >= 6, `${name}: the busy scenario should have at least six item entities alive`);
    }
    if (results['comet-impact'] && results['comet-impact-calm']) {
      assert.ok(results['comet-impact'].flash > 0, 'a comet impact flashes the screen');
      assert.equal(results['comet-impact-calm'].flash, 0, 'reduced motion: no screen flash');
    }
    if (results['tilt-0'] && results['tilt-180']) {
      // The road is turned rigidly and the camera stands in the track frame, so effects that obey
      // the local-frame rule give the same picture (up to where individual sparks scatter).
      for (const other of ['tilt-90', 'tilt-180']) {
        const diff = difference(results['tilt-0'].thumb, results[other].thumb);
        const mean = results[other].thumb.reduce((a, b) => a + b, 0) / results[other].thumb.length;
        console.log(
          `${other} vs tilt-0: mean brightness difference ${diff.toFixed(5)} (mean brightness ${mean.toFixed(3)})`,
        );
        assert.ok(diff < 0.003, `${other} looks different from the level road (${diff.toFixed(4)})`);
      }
      const n = results['tilt-180'].ringNormal;
      assert.ok(n && n[1] < -0.9, `rings on the upside-down road should face world -Y, got ${n}`);
    }
    console.log('fx preview: ok');
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
