// Screenshots of the kart preview page (tools/kart-preview) in chosen states, plus the draw calls and
// triangles per kart that the renderer reports. Pictures go to e2e/out/kart-*.png; look at them.
//
//   node e2e/kart-preview.cjs                 the standard set
//   node e2e/kart-preview.cjs "state=boost&angle=20" "quality=low&state=shield&item=4"
//
// A query may carry size=WIDTHxHEIGHT (default 1200x700) and name=file-name.

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'e2e', 'out');

const STANDARD = [
  'name=back&angle=0',
  'name=rear34&angle=35',
  'name=front&angle=205&item=1',
  'name=side&angle=90',
  'name=top&view=top&angle=0',
  // The chase view: what a player sees all race, at race size, then closer through a long lens.
  'name=chase-light&view=chase&only=pix,blip,sprocket,nova,zazz&size=1280x720&labels=0',
  'name=chase-medium&view=chase&only=nova,zazz,mimi,rook,boulder&size=1280x720&labels=0',
  'name=chase-heavy&view=chase&only=rook,boulder,pix,mimi&size=1280x720&labels=0&state=boost',
  'name=chase-low&view=chase&quality=low&size=1280x720&labels=0',
  ...['pix', 'blip', 'sprocket', 'nova', 'zazz', 'mimi', 'rook', 'boulder'].map(
    (pilot) => `name=zoom-${pilot}&view=chase&only=${pilot}&zoom=4&size=640x480&labels=0&quality=medium`,
  ),
  'name=busts&view=bust&size=1000x560&labels=0',
  'name=tiny-back&angle=0&quality=low&labels=0&size=520x300',
  'name=low-busy&quality=low&state=drift3&item=4&angle=25',
  'name=shield&quality=medium&state=shield&angle=30',
  'name=boost&state=boost&angle=60',
];

function parse(query) {
  const params = new URLSearchParams(query);
  const [width, height] = (params.get('size') ?? '1200x700').split('x').map(Number);
  const name = params.get('name') ?? query.replace(/[^a-z0-9]+/gi, '-');
  params.delete('size');
  params.delete('name');
  return { name, width, height, query: params.toString() };
}

async function main() {
  const shots = (process.argv.length > 2 ? process.argv.slice(2) : STANDARD).map(parse);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { createServer } = await import('vite');
  const { chromium } = require('playwright');
  const server = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { port: 5400 + Math.floor(Math.random() * 400), host: '127.0.0.1' },
  });
  let browser;
  try {
    await server.listen();
    const address = server.httpServer.address();
    const base = `http://127.0.0.1:${address.port}/tools/kart-preview/index.html`;
    browser = await chromium.launch();
    for (const shot of shots) {
      const context = await browser.newContext({
        viewport: { width: shot.width, height: shot.height },
        deviceScaleFactor: 1,
      });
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
      await page.waitForFunction(() => window.__kartPreview && window.__kartPreview.ready, null, {
        timeout: 180000,
      });
      const file = path.join(OUT_DIR, `kart-${shot.name}.png`);
      // Stop the page drawing before the picture is taken: the machine is shared.
      const stats = await page.evaluate(() => {
        window.__kartPreview.pause();
        return window.__kartPreview.stats;
      });
      await page.screenshot({ path: file });
      console.log(`${shot.name}: ${stats.map((s) => `${s.pilot} ${s.calls}/${s.triangles}`).join(', ')}`);
      assert.deepEqual(problems, [], `${shot.name}: the page reported problems`);
      for (const s of stats) assert.ok(s.calls <= 6, `${shot.name}: ${s.pilot} used ${s.calls} draw calls`);
      await context.close();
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
