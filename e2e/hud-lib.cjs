// Shared plumbing for the HUD and input browser checks: serve the dev harness
// (tools/hud-preview) with Vite, open it in the three layouts the HUD is designed for, and always
// clean up.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT, OUT_DIR, loadPlaywright } = require('./lib/harness.cjs');

const PREVIEW_PATH = '/tools/hud-preview/index.html';

/** The layouts: a phone on its side, a phone upright, a laptop. */
const LAYOUTS = {
  landscape: { viewport: { width: 750, height: 340 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  portrait: { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  desktop: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 },
};

/** Starts Vite on a free port with the repository as its root. Resolves to `{ url, close }`. */
async function startPreview() {
  const { createServer } = await import('vite');
  const server = await createServer({
    root: ROOT,
    configFile: path.join(ROOT, 'vite.config.ts'),
    logLevel: 'error',
    clearScreen: false,
    // node_modules is shared between checkouts: keep this one's cache to itself.
    cacheDir: path.join(ROOT, '.vite', 'hud-preview'),
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
  });
  await server.listen();
  const { port } = server.httpServer.address();
  return { url: `http://127.0.0.1:${port}${PREVIEW_PATH}`, close: () => server.close() };
}

/**
 * Runs `main({ browser, url })` with one browser and the preview server, both shut down whatever
 * happens. A failure sets a non-zero exit code.
 */
async function run(main) {
  const { chromium } = loadPlaywright();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  let server;
  let browser;
  try {
    server = await startPreview();
    browser = await chromium.launch();
    await main({ browser, url: server.url });
    console.log('PASS');
  } catch (error) {
    console.error(`FAIL: ${error.name === 'AssertionError' ? error.message : error.stack || error}`);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await server.close().catch(() => {});
  }
}

/**
 * Opens the harness in a fresh context and runs `body(page, context)`. Console errors and uncaught
 * errors on the page fail the check. The context is always closed.
 */
async function withPreview(browser, url, layout, query, body) {
  const context = await browser.newContext(LAYOUTS[layout]);
  const problems = [];
  try {
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
    });
    page.on('pageerror', (error) => problems.push(`uncaught error: ${error.message}`));
    await page.goto(`${url}?${query}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__hud && window.__hud.state !== '', null, { timeout: 20_000 });
    await body(page, context);
    if (problems.length > 0) throw new Error(`the page reported problems:\n  ${problems.join('\n  ')}`);
  } finally {
    await context.close();
  }
}

module.exports = { ROOT, OUT_DIR, LAYOUTS, startPreview, run, withPreview };
