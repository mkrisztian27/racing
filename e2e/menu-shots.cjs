// Pictures of the backdrop behind the menus, from the preview page (tools/menu-preview), plus the
// draw calls and triangles the renderer reports for each. They go to e2e/out/menu-*.png: look at them.
//
//   node e2e/menu-shots.cjs                    the standard set: home at four screen sizes, the lobby with
//                                              2, 4 and 8 racers, every tier, reduced motion
//   node e2e/menu-shots.cjs "n=8&quality=low" "size=390x664&ui=0&name=upright-bare"
//
// A query is the preview page's own (n, quality, size, calm, ui, pilot, t, screen, free) plus name=file-name.
// The budgets of the backdrop (draw calls / triangles: Low 45 / 45k, Medium 60 / 80k, High 90 / 140k)
// are asserted for every picture; nothing about the looks is.

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'e2e', 'out');
const BUDGET = { low: [45, 45_000], medium: [60, 80_000], high: [90, 140_000] };

const STANDARD = [
  'name=home-laptop&size=1280x720&t=14',
  'name=home-small&size=960x540&t=14',
  'name=home-sideways&size=750x340&t=14',
  'name=home-upright&size=390x664&t=14',
  'name=home-laptop-bare&size=1280x720&t=14&ui=0',
  'name=home-laptop-rook&size=1280x720&t=31&pilot=rook&ui=0',
  'name=lobby-2&size=1280x720&n=2&t=22',
  'name=lobby-4&size=1280x720&n=4&t=22',
  'name=lobby-8&size=1280x720&n=8&t=22',
  'name=lobby-8-bare&size=1280x720&n=8&t=22&ui=0',
  'name=lobby-8-sideways&size=750x340&n=8&t=22',
  'name=lobby-8-upright&size=390x664&n=8&t=22',
  // what the menus can tell the backdrop: a lone host in the lobby, and more room for the hero
  'name=lobby-1&size=1280x720&n=1&t=22&screen=lobby&pilot=rook',
  'name=home-laptop-room&size=1280x720&t=14&pilot=rook&free=672,445,1280,720',
  'name=home-sideways-room&size=750x340&t=14&pilot=rook&free=377,224,750,340',
  'name=home-upright-room&size=390x664&t=14&pilot=rook&free=0,64,390,194',
  ...['low', 'high'].flatMap((quality) => [
    `name=home-laptop-${quality}&size=1280x720&t=14&quality=${quality}&ui=0`,
    `name=lobby-8-${quality}&size=1280x720&n=8&t=22&quality=${quality}&ui=0`,
  ]),
  'name=home-upright-low&size=390x664&t=14&quality=low',
  'name=home-laptop-calm&size=1280x720&t=14&calm=1&ui=0',
];

function parse(query) {
  const params = new URLSearchParams(query);
  const name = params.get('name') ?? query.replace(/[^a-z0-9]+/gi, '-');
  const [width, height] = (params.get('size') ?? '1280x720').split('x').map(Number);
  params.delete('name');
  if (!params.has('size')) params.set('size', '1280x720');
  return { name, width, height, quality: params.get('quality') ?? 'medium', query: params.toString() };
}

async function main() {
  const shots = (process.argv.length > 2 ? process.argv.slice(2) : STANDARD).map(parse);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { createServer } = await import('vite');
  const { chromium } = require('playwright');
  const server = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { port: 5800 + Math.floor(Math.random() * 300), host: '127.0.0.1' },
  });
  let browser;
  try {
    await server.listen();
    const base = `http://127.0.0.1:${server.httpServer.address().port}/tools/menu-preview/index.html`;
    browser = await chromium.launch();
    for (const shot of shots) {
      const context = await browser.newContext({
        viewport: { width: shot.width, height: shot.height + 60 },
        deviceScaleFactor: 1,
      });
      try {
        const page = await context.newPage();
        const problems = [];
        page.on('pageerror', (error) => problems.push(String(error)));
        page.on('console', (message) => {
          const text = message.text();
          // Software WebGL grumbles about the screenshot's own pixel read-back; that is not a fault of the page.
          if (/GPU stall due to ReadPixels/.test(text)) return;
          if (message.type() === 'error' || /WebGL|shader|THREE/i.test(text)) problems.push(text);
        });
        await page.goto(`${base}?${shot.query}`);
        await page.waitForFunction(() => window.__menuPreview && window.__menuPreview.ready, null, { timeout: 240_000 });
        // Stop the page drawing before the picture is taken: the machine is shared.
        const stats = await page.evaluate(() => {
          window.__menuPreview.pause();
          return window.__menuPreview.stats();
        });
        await page.locator('#frame').screenshot({ path: path.join(OUT_DIR, `menu-${shot.name}.png`) });
        console.log(`${shot.name}: ${stats.quality} ${stats.calls} draw calls, ${stats.triangles} triangles`);
        assert.deepEqual(problems, [], `${shot.name}: the page reported problems`);
        const [calls, triangles] = BUDGET[stats.quality];
        assert.ok(stats.calls <= calls, `${shot.name}: ${stats.calls} draw calls, the budget on ${stats.quality} is ${calls}`);
        assert.ok(stats.triangles <= triangles, `${shot.name}: ${stats.triangles} triangles, the budget on ${stats.quality} is ${triangles}`);
      } finally {
        await context.close();
      }
    }
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
