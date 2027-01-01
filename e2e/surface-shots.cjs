// Pictures of the surface preview: today's materials on the left, the surface shaders on the right,
// at several places on each of the three tracks. Also the check that every shader compiles: any
// console error (Three.js reports shader compile and link errors there) fails the run.
//
//   node e2e/surface-shots.cjs                 every shot
//   node e2e/surface-shots.cjs megacity-pads alien   only shots whose name contains one of the words
//   SURFACE_SINGLE=1 node e2e/surface-shots.cjs ...   only the new side, full size
//
// Pictures land in e2e/out/surface-<name>.png. Playwright is not a dependency of this project; the
// preinstalled one is simply required here.

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'e2e', 'out');
const PAGE = '/tools/surface-preview/index.html';
const SIZE = { width: 640, height: 360 };

const TRACKS = ['megacity', 'orbital', 'alien'];
// place names are resolved by the preview (see tools/surface-preview/main.ts); a missing place is skipped
const PLACES = ['start', 'straight', 'corner', 'pads', 'items', 'ramp', 'tunnel', 'glass', 'gate', 'rough', 'lowgrav', 'open', 'geyser', 'sweeper', 'pillar', 'branch'];
const EXTRA = [
  { name: 'megacity-straight-low', query: 'track=megacity&place=straight&quality=low' },
  { name: 'orbital-straight-low', query: 'track=orbital&place=straight&quality=low' },
  { name: 'alien-straight-low', query: 'track=alien&place=straight&quality=low' },
  { name: 'megacity-pads-low', query: 'track=megacity&place=pads&quality=low' },
  { name: 'orbital-gate-low', query: 'track=orbital&place=gate&quality=low' },
  { name: 'alien-items-medium', query: 'track=alien&place=items&quality=medium' },
  { name: 'megacity-corner-medium', query: 'track=megacity&place=corner&quality=medium' },
  { name: 'megacity-items-taken', query: 'track=megacity&place=items&taken=1&back=4&up=2' },
  { name: 'megacity-items-close', query: 'track=megacity&place=items&back=-4&up=1.6&look=14' },
  { name: 'megacity-straight-reduced', query: 'track=megacity&place=straight&reduced=1' },
  { name: 'megacity-straight-bare', query: 'track=megacity&place=straight&bare=1' },
  { name: 'orbital-gate-close', query: 'track=orbital&place=gate&back=-6&up=2.2' },
  { name: 'alien-geyser-erupt', query: 'track=alien&place=geyser&time=4.6&back=-2' },
  { name: 'alien-geyser-warn', query: 'track=alien&place=geyser&time=3.9&back=-2' },
];

async function startVite() {
  const { createServer } = await import('vite');
  const server = await createServer({
    root: ROOT,
    configFile: path.join(ROOT, 'vite.config.ts'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
    appType: 'mpa',
  });
  await server.listen();
  return { url: `http://127.0.0.1:${server.httpServer.address().port}`, close: () => server.close() };
}

async function main() {
  const { chromium } = require('playwright');
  const words = process.argv.slice(2);
  const single = process.env.SURFACE_SINGLE === '1';
  const wanted = (name) => words.length === 0 || words.some((w) => name.includes(w));
  const problems = [];
  const saved = [];
  let server;
  let browser;
  try {
    server = await startVite();
    browser = await chromium.launch();
    fs.mkdirSync(OUT_DIR, { recursive: true });

    /** Loads the preview, waits for its frames, returns { png, info } or null when the place does not exist. */
    const grab = async (query, label, size) => {
      const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1 });
      try {
        const page = await context.newPage();
        page.on('console', (m) => {
          if (m.type() === 'error') problems.push(`${label}: console error: ${m.text().slice(0, 1500)}`);
        });
        page.on('pageerror', (e) => problems.push(`${label}: uncaught error: ${e.message}`));
        await page.goto(`${server.url}${PAGE}?${query}&pause=1`, { waitUntil: 'load', timeout: 120_000 });
        await page.waitForFunction(() => window.__sp && (window.__sp.ready || window.__sp.error), null, { timeout: 180_000 });
        const error = await page.evaluate(() => window.__sp.error);
        if (error) {
          problems.push(`${label}: preview error: ${error}`);
          return null;
        }
        const info = await page.evaluate(() => window.__sp.info());
        const png = await page.screenshot({ type: 'png' });
        return { png, info };
      } finally {
        await context.close();
      }
    };

    /** Old on the left, new on the right, in one picture. */
    const pair = async (left, right) => {
      const context = await browser.newContext({ viewport: { width: SIZE.width * 2 + 4, height: SIZE.height }, deviceScaleFactor: 1 });
      try {
        const page = await context.newPage();
        await page.setContent(
          `<body style="margin:0;background:#fff;display:flex;gap:4px"><img src="data:image/png;base64,${left.toString('base64')}"><img src="data:image/png;base64,${right.toString('base64')}"></body>`,
        );
        await page.waitForFunction(() => Array.from(document.images).every((i) => i.complete));
        return await page.screenshot({ type: 'png' });
      } finally {
        await context.close();
      }
    };

    const shots = [];
    for (const track of TRACKS) for (const place of PLACES) shots.push({ name: `${track}-${place}`, query: `track=${track}&place=${place}&quality=high`, place, track });
    for (const extra of EXTRA) shots.push(extra);

    let places = {};
    for (const shot of shots) {
      if (!wanted(shot.name)) continue;
      if (shot.place && places[shot.track] && !(shot.place in places[shot.track])) continue;
      const fresh = await grab(shot.query, `${shot.name} new`, single ? { width: 960, height: 540 } : SIZE);
      if (!fresh) continue;
      if (shot.track) places[shot.track] = fresh.info.places;
      if (shot.place && !(shot.place in fresh.info.places)) continue;
      let png = fresh.png;
      if (!single) {
        const before = await grab(`${shot.query}&old=1`, `${shot.name} old`, SIZE);
        if (before) png = await pair(before.png, fresh.png);
      }
      const file = path.join(OUT_DIR, `surface-${shot.name}.png`);
      fs.writeFileSync(file, png);
      saved.push(file);
      console.log(`${file}  calls=${fresh.info.calls} triangles=${fresh.info.triangles} programs=${fresh.info.programs}`);
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await server.close().catch(() => {});
  }
  if (saved.length === 0) problems.push('no picture was saved');
  if (problems.length > 0) {
    console.error(`\n${problems.length} problem(s):\n${problems.join('\n')}`);
    process.exit(1);
  }
  console.log(`\n${saved.length} picture(s), no console errors: every shader compiled and linked.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
