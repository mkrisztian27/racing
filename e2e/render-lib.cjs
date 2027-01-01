// Shared plumbing for the render-preview browser scripts: serve the repository with Vite, open the
// preview page at a given size, wait for a drawn frame, and always shut everything down.
//
// Playwright is not a dependency of this project; the preinstalled one is simply required here.

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'e2e', 'out');
const PAGE = '/tools/render-preview/index.html';

/** Starts Vite on a free port with the repository root as its root. Resolves to `{ url, close }`. */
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
  const address = server.httpServer.address();
  return { url: `http://127.0.0.1:${address.port}`, close: () => server.close() };
}

/**
 * Runs `body({ open })` with a Vite server and one browser. `open(query, size, fn)` loads the
 * preview with that query string in a fresh context of that size, waits until it has drawn, and
 * calls `fn(page, problems)`.
 */
async function withPreview(body) {
  const { chromium } = require('playwright');
  let server;
  let browser;
  try {
    server = await startVite();
    browser = await chromium.launch();
    const open = async (query, size, fn) => {
      const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1, hasTouch: !!size.touch, isMobile: !!size.touch });
      const problems = [];
      try {
        const page = await context.newPage();
        page.on('console', (m) => {
          if (m.type() === 'error') problems.push(`console error: ${m.text()}`);
        });
        page.on('pageerror', (e) => problems.push(`uncaught error: ${e.message}`));
        await page.goto(`${server.url}${PAGE}?${query}`, { waitUntil: 'load' });
        await page.waitForFunction(() => window.__rp && (window.__rp.ready || window.__rp.error), null, { timeout: 90_000 });
        const error = await page.evaluate(() => window.__rp.error);
        if (error) problems.push(`preview error: ${error}`);
        return await fn(page, problems);
      } finally {
        await context.close();
      }
    };
    await body({ open, browser });
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await server.close().catch(() => {});
  }
}

async function shoot(page, name) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const file = path.join(OUT_DIR, `${name}.png`);
  await page.screenshot({ path: file, type: 'png' });
  return file;
}

/**
 * Fraction of the screenshot that is not near-black, and how many distinct coarse colours it has:
 * a black or single-colour frame means the scene did not draw.
 */
async function pictureStats(page) {
  const png = await page.screenshot({ type: 'png' });
  const lab = await page.context().newPage();
  try {
    return await lab.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      let lit = 0;
      let samples = 0;
      const colours = new Set();
      for (let y = 2; y < bitmap.height; y += 4) {
        for (let x = 2; x < bitmap.width; x += 4) {
          const i = (y * bitmap.width + x) * 4;
          samples++;
          if (data[i] + data[i + 1] + data[i + 2] > 36) lit++;
          colours.add(((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4));
        }
      }
      return { lit: lit / samples, colours: colours.size };
    }, png.toString('base64'));
  } finally {
    await lab.close();
  }
}

const SIZES = {
  desktop: { width: 1280, height: 720 },
  phoneWide: { width: 750, height: 340, touch: true },
  phoneTall: { width: 390, height: 664, touch: true },
  small: { width: 480, height: 270 },
};

module.exports = { ROOT, OUT_DIR, SIZES, withPreview, shoot, pictureStats };
