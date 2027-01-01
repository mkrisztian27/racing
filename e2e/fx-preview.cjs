// Effects preview check: serves the repo with Vite, opens tools/fx-preview, runs every scripted
// scenario to a fixed time, saves a picture of each under e2e/out/ and checks the budgets:
// draw calls with everything active, and that an upside-down road draws the same picture.
//
//   node e2e/fx-preview.cjs            all shots
//   node e2e/fx-preview.cjs comet      only shots whose name contains "comet"

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'e2e', 'out');
const VIEW = { width: 640, height: 360 };

// name, then the options handed to __fx.shot().
const SHOTS = [
  ['boosts', { scene: 'boosts', t: 0.3, cam: 'chase' }],
  ['boosts-side', { scene: 'boosts', t: 0.5, cam: 'side', focus: 1 }],
  ['drift-tier1', { scene: 'drift', t: 0.55, cam: 'chase' }],
  ['drift-tier3', { scene: 'drift', t: 1.3, cam: 'high' }],
  ['drift-boost', { scene: 'drift', t: 1.75, cam: 'chase' }],
  ['knocks', { scene: 'knocks', t: 0.25, cam: 'chase' }],
  ['landing', { scene: 'knocks', t: 0.85, cam: 'side' }],
  ['items-box', { scene: 'items', t: 0.25, cam: 'chase' }],
  ['items-shield-pop', { scene: 'items', t: 1.0, cam: 'chase' }],
  ['items-hit', { scene: 'items', t: 1.5, cam: 'chase' }],
  ['projectiles', { scene: 'projectiles', t: 0.9, cam: 'chase' }],
  ['projectiles-side', { scene: 'projectiles', t: 0.75, cam: 'side' }],
  ['projectiles-close', { scene: 'projectiles', t: 0.75, cam: 'side', focus: 1 }],
  ['projectiles-blast', { scene: 'projectiles', t: 1.6, cam: 'chase' }],
  ['comet-tracking', { scene: 'comet', t: 1.4, cam: 'high' }],
  ['comet-locked', { scene: 'comet', t: 2.95, cam: 'high' }],
  ['comet-flash', { scene: 'comet', t: 3.17, cam: 'high' }],
  ['comet-impact', { scene: 'comet', t: 3.25, cam: 'high' }],
  ['comet-after', { scene: 'comet', t: 3.45, cam: 'high' }],
  ['comet-impact-calm', { scene: 'comet', t: 3.25, cam: 'high', reduced: true }],
  ['pulse', { scene: 'pulse', t: 0.35, cam: 'high' }],
  ['geyser', { scene: 'geyser', t: 0.55, cam: 'chase' }],
  ['rescue', { scene: 'rescue', t: 0.7, cam: 'side', focus: 1 }],
  ['rank-arrows', { scene: 'rescue', t: 0.5, cam: 'chase' }],
  ['finish', { scene: 'finish', t: 0.6, cam: 'chase' }],
  ['lap', { scene: 'lap', t: 0.6, cam: 'chase' }],
  ['slip', { scene: 'slip', t: 0.8, cam: 'chase' }],
  ['warp', { scene: 'warp', t: 0.8, cam: 'chase' }],
  ['all-high', { scene: 'all', t: 1.15, cam: 'high', quality: 'high' }],
  ['all-low', { scene: 'all', t: 1.15, cam: 'high', quality: 'low' }],
  ['tilt-0', { scene: 'projectiles', t: 0.9, cam: 'chase', tilt: 0 }],
  ['tilt-90', { scene: 'projectiles', t: 0.9, cam: 'chase', tilt: 90 }],
  ['tilt-180', { scene: 'projectiles', t: 0.9, cam: 'chase', tilt: 180 }],
  ['tilt-180-comet', { scene: 'comet', t: 2.95, cam: 'high', tilt: 180 }],
  ['tilt-180-landing', { scene: 'knocks', t: 0.85, cam: 'side', tilt: 180 }],
];

const DEFAULTS = { focus: 0, tilt: 0, quality: 'high', reduced: false, speed: 30 };

/** Mean absolute difference of two brightness thumbnails, 0..1. */
function difference(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

async function main() {
  const only = process.argv[2];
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
      if (only && !name.includes(only)) continue;
      const info = await page.evaluate((o) => window.__fx.shot(o), { ...DEFAULTS, ...options });
      // Let the drawn frame reach the screen before the screenshot reads it.
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      await page.screenshot({ path: path.join(OUT, `fx-${name}.png`) });
      results[name] = info;
      console.log(
        `${name.padEnd(20)} calls ${String(info.calls).padStart(2)} (effects ${info.drawCalls}, base ${info.baseCalls})  particles ${String(info.particles).padStart(4)}  sprites ${String(info.sprites).padStart(4)}  rings ${String(info.rings).padStart(2)}  tris ${info.triangles}`,
      );
    }

    assert.deepEqual(errors, [], 'the preview logged errors');
    if (results['all-high']) {
      assert.ok(
        results['all-high'].drawCalls <= 25,
        `high quality: ${results['all-high'].drawCalls} effect draw calls`,
      );
      assert.ok(results['all-high'].entities >= 5, 'the "all" scenario should have every entity kind alive');
    }
    if (results['all-low'])
      assert.ok(
        results['all-low'].drawCalls <= 10,
        `low quality: ${results['all-low'].drawCalls} effect draw calls`,
      );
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
