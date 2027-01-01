// Sky preview check: serves the repo with Vite, opens tools/sky-preview, draws each world's sky
// from several directions and saves the pictures under e2e/out/sky-*.png for looking at.
// Fails on any console error (a shader that does not compile or link is one), on a picture that
// is mostly above the bloom threshold, and on reduced motion that still flashes.
//
//   node e2e/sky-shots.cjs            every picture
//   node e2e/sky-shots.cjs alien      only pictures whose name contains "alien"

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'e2e', 'out');
const VIEW = { width: 960, height: 540 };

const SHOTS = [];
const LOOKS = [
  ['front', { yaw: 0, pitch: 8 }],
  ['right', { yaw: 90, pitch: 8 }],
  ['back', { yaw: 180, pitch: 8 }],
  ['left', { yaw: -90, pitch: 8 }],
  ['up', { yaw: 0, pitch: 88 }],
];
for (const theme of ['megacity', 'orbital', 'alien']) {
  for (const [look, angles] of LOOKS)
    SHOTS.push([`${theme}-high-${look}`, { theme, quality: 'high', time: 12, ...angles }]);
  SHOTS.push([`${theme}-medium-front`, { theme, quality: 'medium', time: 12, yaw: 0, pitch: 8 }]);
  SHOTS.push([`${theme}-low-front`, { theme, quality: 'low', time: 12, yaw: 0, pitch: 8 }]);
  SHOTS.push([`${theme}-old-front`, { theme, quality: 'high', compare: true, yaw: 0, pitch: 8 }]);
}
SHOTS.push([
  'orbital-high-rolled',
  { theme: 'orbital', quality: 'high', time: 12, yaw: 0, pitch: 8, roll: 180 },
]);
SHOTS.push([
  'orbital-high-down',
  { theme: 'orbital', quality: 'high', time: 12, yaw: 40, pitch: -70, roll: 35, stage: false },
]);
SHOTS.push([
  'megacity-high-below',
  { theme: 'megacity', quality: 'high', time: 12, yaw: 0, pitch: -24, stage: false },
]);
SHOTS.push(['orbital-high-sun', { theme: 'orbital', quality: 'high', time: 12, yaw: -20, pitch: 20 }]);
SHOTS.push(['orbital-low-sun', { theme: 'orbital', quality: 'low', time: 12, yaw: -20, pitch: 20 }]);
SHOTS.push([
  'orbital-high-shooting',
  { theme: 'orbital', quality: 'high', time: 'shooting', yaw: 0, pitch: 8 },
]);
SHOTS.push(['megacity-high-flash', { theme: 'megacity', quality: 'high', time: 'flash', yaw: 0, pitch: 14 }]);
SHOTS.push([
  'megacity-high-flash-reduced',
  { theme: 'megacity', quality: 'high', time: 'flash', yaw: 0, pitch: 14, reduced: true },
]);
SHOTS.push(['megacity-high-later', { theme: 'megacity', quality: 'high', time: 180, yaw: 0, pitch: 14 }]);
SHOTS.push(['alien-high-later', { theme: 'alien', quality: 'high', time: 180, yaw: 0, pitch: 20 }]);
SHOTS.push(['alien-high-seed2', { theme: 'alien', quality: 'high', time: 12, yaw: 0, pitch: 20, seed: 7 }]);
SHOTS.push(['menu-high-front', { theme: 'menu', quality: 'high', time: 12, yaw: 0, pitch: 8 }]);
SHOTS.push(['menu-low-front', { theme: 'menu', quality: 'low', time: 12, yaw: 0, pitch: 8 }]);

const DEFAULTS = {
  roll: 0,
  reduced: false,
  compare: false,
  stage: true,
  bloom: null,
  seed: 20270101,
  frames: 3,
};

async function main() {
  const only = process.argv[2];
  fs.mkdirSync(OUT, { recursive: true });
  const { createServer } = await import('vite');
  const { chromium } = require('playwright');
  const server = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { port: 5431, strictPort: false, host: '127.0.0.1' },
  });
  let browser;
  try {
    await server.listen();
    const port = server.httpServer.address().port;
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.setDefaultTimeout(240000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() === 'error' || /shader|WebGL: INVALID|GL_INVALID/i.test(m.text())) errors.push(m.text());
    });
    await page.goto(
      `http://127.0.0.1:${port}/tools/sky-preview/index.html?ui=0&theme=megacity&quality=low&time=0`,
    );
    await page.waitForFunction(() => window.__sky && window.__sky.ready, null, { timeout: 240000 });

    const results = {};
    for (const [name, options] of SHOTS) {
      if (only && !name.includes(only)) continue;
      const o = { ...DEFAULTS, ...options };
      // named moments: found by asking the library's own schedule through the page
      if (o.time === 'flash' || o.time === 'shooting') {
        o.time = await page.evaluate(async (kind) => {
          const c = await import('/src/render/sky/config.ts');
          const flash = { intensity: 0, azimuth: 0, height: 0 };
          const star = { active: false, progress: 0, from: [0, 0, 0], along: [0, 0, 0] };
          let best = 0;
          let bestScore = -1;
          for (let t = 0; t < 400; t += 0.02) {
            let score;
            if (kind === 'flash') {
              c.lightningAt(t, 20270101, flash);
              // in front of the camera (azimuth near 0) and bright
              score = flash.intensity * Math.max(0, Math.cos(flash.azimuth));
            } else {
              c.shootingStarAt(t, 20270101, star);
              const mid = 1 - Math.abs(star.progress - 0.5) * 2;
              score = star.active
                ? mid * Math.max(0, -(star.from[2] + star.along[2] * 0.2)) * (star.from[1] > 0.05 ? 1 : 0.2)
                : 0;
            }
            if (score > bestScore) {
              bestScore = score;
              best = t;
            }
          }
          return best;
        }, o.time);
      }
      const info = await page.evaluate((opts) => window.__sky.shot(opts), o);
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      await page.screenshot({ path: path.join(OUT, `sky-${name}.png`) });
      results[name] = info;
      console.log(
        `${name.padEnd(30)} bake ${info.bakeMs.toFixed(0).padStart(6)} ms  frame ${info.frameMs.toFixed(1).padStart(6)} ms  calls ${String(info.calls).padStart(2)}  points ${String(info.points).padStart(4)}  above 1.0: ${(info.hot * 100).toFixed(2)}%  peak ${info.peak.toFixed(2)}  flash ${info.flash.toFixed(2)}  t ${Number(o.time ?? 0).toFixed(2)}`,
      );
      if (!o.compare) {
        assert.ok(
          info.hot < 0.04,
          `${name}: ${(info.hot * 100).toFixed(1)}% of the picture is above the bloom threshold`,
        );
        assert.ok(info.calls <= 12, `${name}: ${info.calls} draw calls`);
      }
    }
    assert.deepEqual(errors, [], 'the preview logged errors');
    if (results['megacity-high-flash'] && results['megacity-high-flash-reduced']) {
      assert.ok(
        results['megacity-high-flash'].flash > 0.2,
        'lightning should be showing at the chosen moment',
      );
      assert.equal(results['megacity-high-flash-reduced'].flash, 0, 'reduced motion: no lightning');
    }
    console.log('sky preview: ok');
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
