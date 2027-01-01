// Renders a track in the preview page and saves a picture of it.
//
//   node tools/track-preview/shot.cjs <trackId> [top|iso] [yaw pitch]
//
// trackId is megacity, orbital, alien or fixture:<name>. Writes e2e/out/track-<id>-<view>.png
// (1600x1000), prints the stats and issues as JSON, and exits 1 when the track has errors.
// Add --serve to keep the page open for a browser instead: it prints the address and waits for Ctrl+C.

'use strict';

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT_DIR = path.join(ROOT, 'e2e', 'out');

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function startVite(live) {
  const { createServer } = await import('vite');
  const server = await createServer({
    root: ROOT,
    configFile: path.join(ROOT, 'vite.config.ts'),
    logLevel: 'error',
    clearScreen: false,
    // node_modules is shared between checkouts: keep this server's cache to itself
    cacheDir: path.join(OUT_DIR, '.vite-track-preview'),
    optimizeDeps: { entries: ['tools/track-preview/index.html'] },
    // a one-off picture needs no file watching; --serve keeps it so the page reloads when a track file is saved
    server: {
      host: '127.0.0.1',
      port: await freePort(),
      strictPort: true,
      ...(live ? {} : { hmr: false, watch: null }),
    },
  });
  await server.listen();
  const { port } = server.httpServer.address();
  return { server, base: `http://127.0.0.1:${port}/tools/track-preview/index.html` };
}

async function main() {
  const args = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
  const serve = process.argv.includes('--serve');
  const [trackId = 'megacity', view = 'top', yaw, pitch] = args;
  if (view !== 'top' && view !== 'iso') throw new Error(`unknown view "${view}": use top or iso`);
  const query = new URLSearchParams({ track: trackId, view });
  if (yaw !== undefined) query.set('yaw', yaw);
  if (pitch !== undefined) query.set('pitch', pitch);

  const { server, base } = await startVite(serve);
  let browser;
  try {
    const url = `${base}?${query}`;
    if (serve) {
      console.log(`Track preview: ${url}\nCtrl+C to stop.`);
      await new Promise((resolve) => process.once('SIGINT', resolve));
      return 0;
    }
    const { chromium } = require('playwright');
    browser = await chromium.launch();
    const context = await browser.newContext({
      viewport: { width: 1600, height: 1000 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(url);
    await page.waitForFunction(() => window.__preview && window.__preview.ready, null, { timeout: 30000 });
    const preview = await page.evaluate(() => window.__preview);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const file = path.join(OUT_DIR, `track-${trackId.replace(/[^a-z0-9-]+/gi, '-')}-${view}.png`);
    await page.screenshot({ path: file });
    console.log(
      JSON.stringify(
        {
          track: trackId,
          view,
          screenshot: file,
          error: preview.error,
          stats: preview.stats,
          issues: preview.issues,
          pageErrors,
        },
        null,
        2,
      ),
    );
    const failed =
      preview.error !== null ||
      pageErrors.length > 0 ||
      preview.issues.some((issue) => issue.level === 'error');
    return failed ? 1 : 0;
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(2);
  },
);
