// Screen-effects pictures and checks: serves the repo with Vite, opens tools/post-preview, draws
// the test scene with every tier, theme and state, and saves side-by-side sheets under e2e/out/.
// Fails on any shader compile or link error, on a wrong pass count, if buffers are reallocated
// when nothing changed, or if a lost context does not come back.
//
//   node e2e/post-shots.cjs            every sheet
//   node e2e/post-shots.cjs themes     only sheets whose name contains "themes"

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'e2e', 'out');
const VIEW = { width: 640, height: 360 };

// sheet name, columns, [label, options for __post.shot()] per picture, and optionally the page's query
const GAME_TIERS = [
  ['chain off (Low and Medium today)', { off: true }],
  ['stock bloom (High today)', { stock: true }],
  ['medium, new chain', { quality: 'medium' }],
  ['high, new chain', { quality: 'high' }],
];
const SHEETS = [
  ['tiers', 2, [
    ['chain off (Low and Medium today)', { off: true }],
    ['low: overlay only', { quality: 'low' }],
    ['medium', { quality: 'medium' }],
    ['high', { quality: 'high' }],
  ]],
  ['stock', 2, [
    ['stock bloom (High today)', { stock: true }],
    ['high, new chain', { quality: 'high' }],
    ['low with the optional glow', { quality: 'low', lowglow: true }],
    ['medium, 8-bit fallback', { quality: 'medium', ldr: true }],
  ]],
  ['themes', 2, [
    ['megacity', { theme: 'megacity' }],
    ['orbital', { theme: 'orbital' }],
    ['alien', { theme: 'alien' }],
    ['menu', { theme: 'menu' }],
  ]],
  ['themes-off', 2, [
    ['megacity off', { theme: 'megacity', off: true }],
    ['orbital off', { theme: 'orbital', off: true }],
    ['alien off', { theme: 'alien', off: true }],
    ['alien medium', { theme: 'alien', quality: 'medium' }],
  ]],
  ['boost', 3, [
    ['boost 0', { boost: 0, speed: 0.6 }],
    ['boost 0.5', { boost: 0.5, speed: 0.9 }],
    ['boost 1', { boost: 1, speed: 1 }],
    ['medium boost 1', { quality: 'medium', boost: 1, speed: 1 }],
    ['low boost 1', { quality: 'low', boost: 1, speed: 1 }],
    ['boost 1, reduced motion', { boost: 1, speed: 1, reduced: true }],
  ]],
  ['states', 3, [
    ['warp', { warp: 1 }],
    ['hit', { hit: 1 }],
    ['flash 0.6', { flash: 0.6 }],
    ['warp, medium', { warp: 1, quality: 'medium' }],
    ['warp, reduced motion', { warp: 1, reduced: true }],
    ['hit + flash, reduced motion', { hit: 1, flash: 1, reduced: true }],
  ]],
  ['match', 2, [
    ['chain off', { off: true }],
    ['medium, grade 0 (colours must match)', { quality: 'medium', grade: 0 }],
  ]],
];

SHEETS.push(
  ['game-megacity', 2, GAME_TIERS, 'game=megacity&gt=6'],
  ['game-megacity-states', 3, [
    ['boost 0.5', { boost: 0.5, speed: 0.9 }],
    ['boost 1', { boost: 1, speed: 1 }],
    ['medium boost 1', { quality: 'medium', boost: 1, speed: 1 }],
    ['warp', { warp: 1 }],
    ['hit', { hit: 1 }],
    ['low: overlay, boost 1', { quality: 'low', boost: 1 }],
  ], 'game=megacity&gt=6'],
  ['game-orbital', 2, GAME_TIERS, 'game=orbital&gt=14'],
  ['game-alien', 2, GAME_TIERS, 'game=alien&gt=22'],
);

const EXPECT_PASSES = { low: 1, medium: 6, high: 12 };

async function main() {
  const only = process.argv[2];
  fs.mkdirSync(OUT, { recursive: true });
  const { createServer } = await import('vite');
  const { chromium } = require('playwright');
  const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: 5397, strictPort: false, host: '127.0.0.1' } });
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
      if (m.type() === 'error' || /shader|WebGL: INVALID|GL_INVALID/i.test(m.text())) errors.push(m.text());
    });
    let loaded = null;
    const open = async (query) => {
      if (loaded === query) return;
      await page.goto(`http://127.0.0.1:${port}/tools/post-preview/index.html?${query}`, { timeout: 180000 });
      try {
        await page.waitForFunction(() => window.__post && window.__post.ready, null, { timeout: 90000 });
      } catch {
        // Vite reloads the page when it finds new dependencies on a first run; one more try
        await page.reload({ timeout: 180000 });
        await page.waitForFunction(() => window.__post && window.__post.ready, null, { timeout: 180000 });
      }
      loaded = query;
    };
    const settle = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

    for (const [name, columns, shots, query = ''] of SHEETS) {
      if (only && !name.includes(only)) continue;
      await open(query);
      const cells = [];
      for (const [label, options] of shots) {
        const result = await page.evaluate((o) => window.__post.shot(o), options);
        await settle();
        const png = await page.screenshot({ type: 'png' });
        cells.push({ label: `${label} · ${result.passes} passes`, data: png.toString('base64') });
        if (!options.off && !options.stock && !options.lowglow) {
          const quality = options.quality || 'high';
          assert.equal(result.passes, EXPECT_PASSES[quality], `${name} / ${label}: passes on ${quality}`);
        }
      }
      // lay the pictures out on one sheet with their labels
      const sheet = await context.newPage();
      const html = `<body style="margin:0;background:#000;display:grid;grid-template-columns:repeat(${columns},${VIEW.width}px);font:13px system-ui;color:#fff">${cells
        .map((c) => `<div style="position:relative"><img src="data:image/png;base64,${c.data}" style="display:block"><span style="position:absolute;left:6px;top:4px;background:#000a;padding:1px 6px">${c.label}</span></div>`)
        .join('')}</body>`;
      await sheet.setViewportSize({ width: VIEW.width * columns, height: VIEW.height * Math.ceil(cells.length / columns) });
      await sheet.setContent(html);
      await sheet.screenshot({ path: path.join(OUT, `post-${name}.png`) });
      await sheet.close();
      console.log(`post-${name}.png  ${cells.map((c) => c.label).join(' | ')}`);
    }

    if (!only) {
      await open('');
      // sizes: nothing is rebuilt when nothing changed; a new pixel ratio resizes in place
      const a = await page.evaluate(() => window.__post.shot({ quality: 'high' }));
      const b = await page.evaluate(() => window.__post.resizeTo(1));
      assert.equal(b.info.builds, a.info.builds, 'same size: no rebuild');
      assert.deepEqual(b.info.layout.screen, a.info.layout.screen);
      const c = await page.evaluate(() => window.__post.resizeTo(0.5));
      assert.equal(c.info.builds, a.info.builds, 'a new pixel ratio resizes the buffers in place');
      assert.deepEqual(c.info.layout.screen, { width: VIEW.width / 2, height: VIEW.height / 2 });
      assert.equal(c.passes, a.passes);
      await settle();
      await page.screenshot({ path: path.join(OUT, 'post-half-resolution.png') });
      console.log('layout high @640x360:', JSON.stringify(a.info.layout));

      // a lost context comes back with every buffer rebuilt
      await page.evaluate(() => window.__post.resizeTo(1));
      await page.evaluate(() => window.__post.loseContext());
      await page.waitForTimeout(300);
      const lost = await page.evaluate(() => window.__post.resizeTo(1));
      assert.equal(lost.passes, 0, 'nothing is drawn while the context is lost');
      await page.evaluate(() => window.__post.restoreContext());
      await page.waitForTimeout(500);
      const back = await page.evaluate(() => window.__post.resizeTo(1));
      assert.equal(back.passes, a.passes, 'the chain draws again after the context is restored');
      assert.ok(back.info.builds > a.info.builds, 'buffers were rebuilt after the context was restored');
      await settle();
      await page.screenshot({ path: path.join(OUT, 'post-context-restored.png') });
    }

    assert.deepEqual(errors, [], 'the preview logged errors');
    await page.close();

    if (!only || only === 'alpha') {
      // a transparent canvas keeps its alpha through the chain
      const alpha = await context.newPage();
      alpha.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      await alpha.goto(`http://127.0.0.1:${port}/tools/post-preview/index.html?alpha=1&quality=high`, { timeout: 120000 });
      await alpha.waitForFunction(() => window.__post && window.__post.ready, null, { timeout: 120000 });
      await alpha.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      await alpha.screenshot({ path: path.join(OUT, 'post-alpha.png') });
      await alpha.close();
      assert.deepEqual(errors, [], 'the transparent preview logged errors');
    }
    console.log('post shots: ok');
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
