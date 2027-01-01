// Shared plumbing for the browser tests: build the site when needed, serve dist/ the way GitHub Pages does,
// launch headless Chromium with working WebGL, record what goes wrong on a page, and always clean up.
//
// Playwright is not a dependency of this project (see "Tests" in the README); it is simply required here.

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_DIR = path.join(ROOT, 'e2e', 'out');

// The game is a GitHub Pages project site, so it lives under a sub-path. Tests serve it the same way, which
// catches any URL that only works from the root of a domain.
const BASE_PATH = '/racing/';

// Everything the build reads. dist/ is rebuilt when any of it is newer than the last build.
const BUILD_INPUTS = [
  'index.html',
  'src',
  'public',
  'vite.config.ts',
  'tsconfig.json',
  'package.json',
  'package-lock.json',
];

// WebGL in headless Chromium. Measured in the build sandbox (Playwright 1.63, Chromium 159, no GPU): the
// DEFAULT launch options already give WebGL 2, via ANGLE on the SwiftShader software renderer. The second
// entry is the fallback for Chromium builds that only use the software renderer when told to.
const LAUNCH_ATTEMPTS = [{}, { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }];

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function loadPlaywright() {
  try {
    return require('playwright');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    assert.fail(
      'Playwright is not installed. Run: npm i --no-save playwright && npx playwright install chromium',
    );
  }
}

/** Time of the newest change to a file, or to anything inside a folder (0 if it does not exist). */
function newestChange(target) {
  const stat = fs.statSync(target, { throwIfNoEntry: false });
  if (!stat) return 0;
  let newest = stat.mtimeMs;
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(target)) {
      newest = Math.max(newest, newestChange(path.join(target, name)));
    }
  }
  return newest;
}

/** Runs `npm run build`, unless dist/ is already newer than everything it is built from. */
function ensureBuild() {
  const built = newestChange(path.join(DIST_DIR, 'index.html'));
  const changed = Math.max(...BUILD_INPUTS.map((name) => newestChange(path.join(ROOT, name))));
  if (built > changed) return;
  console.log('dist/ is missing or stale: building');
  const result = spawnSync('npm', ['run', 'build'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) assert.fail('the build failed');
}

/** Serves dist/ under BASE_PATH on a free local port. Resolves to `{ url, close }`. */
function startServer() {
  const server = http.createServer((request, response) => {
    const send = (status, body, type) => {
      response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      response.end(body);
    };
    let file = null;
    try {
      const { pathname } = new URL(request.url, 'http://localhost');
      if (pathname.startsWith(BASE_PATH)) {
        const relative = decodeURIComponent(pathname.slice(BASE_PATH.length)) || 'index.html';
        file = path.join(DIST_DIR, relative.endsWith('/') ? `${relative}index.html` : relative);
      }
    } catch {
      file = null; // malformed URL
    }
    if (!file || !file.startsWith(DIST_DIR + path.sep)) return send(404, 'Not found', 'text/plain');
    fs.readFile(file, (error, body) => {
      if (error) return send(404, 'Not found', 'text/plain');
      send(200, body, CONTENT_TYPES[path.extname(file)] || 'application/octet-stream');
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}${BASE_PATH}`,
        close: () =>
          new Promise((done) => {
            server.close(done);
            server.closeAllConnections();
          }),
      });
    });
  });
}

/** Launches headless Chromium with the first set of options that gives a WebGL 2 context. */
async function launchBrowser() {
  const { chromium } = loadPlaywright();
  for (const options of LAUNCH_ATTEMPTS) {
    const browser = await chromium.launch(options);
    try {
      const page = await browser.newPage();
      const webgl2 = await page.evaluate(
        () => document.createElement('canvas').getContext('webgl2') !== null,
      );
      await page.close();
      if (webgl2) return browser;
    } catch (error) {
      await browser.close();
      throw error;
    }
    await browser.close();
  }
  assert.fail('headless Chromium has no WebGL 2 here, with or without the software renderer');
}

/**
 * Opens `url` in a fresh browser context (`contextOptions` as for Playwright's `browser.newContext`, for
 * example a device descriptor) and runs `body(page)`. The page must stay clean throughout: a console error,
 * an uncaught error or a failed HTTP response fails the test. Whatever the page reported is attached to any
 * failure, and the context is always closed. `options.initScript` (a function or a string) is run in every
 * page of the context before the page's own scripts.
 */
async function withPage(browser, url, contextOptions, body, { initScript } = {}) {
  const context = await browser.newContext(contextOptions);
  const problems = [];
  try {
    // Runs in the page before any of the game's own code (see lib/leaks.cjs).
    if (initScript) await context.addInitScript(initScript);
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
    });
    page.on('pageerror', (error) => problems.push(`uncaught error: ${error.message}`));
    page.on('response', (response) => {
      if (response.status() >= 400) problems.push(`HTTP ${response.status()}: ${response.url()}`);
    });
    await page.goto(url, { waitUntil: 'load' });
    await body(page);
    if (problems.length > 0) assert.fail('the page reported problems');
  } catch (error) {
    error.pageProblems = problems;
    throw error;
  } finally {
    // A context that is already gone (the browser died) must not hide the error that got us here.
    await context.close().catch(() => {});
  }
}

/**
 * How much of the game canvas shows something other than `background` ([r, g, b]), from 0 to 1. Measured on
 * a screenshot with the UI layer hidden, so it is what a player would see and not a read-back of the WebGL
 * buffer. The pixels are counted on a separate blank page, leaving the page under test alone.
 */
async function canvasCoverage(page, background) {
  const hideUi = await page.addStyleTag({ content: '#ui { visibility: hidden !important; }' });
  let png;
  try {
    png = await page.locator('#game').screenshot({ type: 'png' });
  } finally {
    await hideUi.evaluate((style) => style.remove());
  }
  const lab = await page.context().browser().newPage();
  try {
    return await lab.evaluate(
      async ({ base64, background }) => {
        const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
        context.drawImage(bitmap, 0, 0);
        const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
        let lit = 0;
        let samples = 0;
        for (let y = 2; y < bitmap.height; y += 4) {
          for (let x = 2; x < bitmap.width; x += 4) {
            const i = (y * bitmap.width + x) * 4;
            const distance =
              Math.abs(data[i] - background[0]) +
              Math.abs(data[i + 1] - background[1]) +
              Math.abs(data[i + 2] - background[2]);
            samples += 1;
            if (distance > 48) lit += 1;
          }
        }
        return lit / samples;
      },
      { base64: png.toString('base64'), background },
    );
  } finally {
    await lab.close();
  }
}

/**
 * Runs one test script. `main({ browser, url })` gets a launched browser and the address of the freshly
 * served site. The browser and the server are shut down whatever happens, and a failure sets a non-zero
 * exit code. A failed assertion is reported by its message alone; anything else comes with its stack.
 */
async function run(main) {
  let server;
  let browser;
  try {
    ensureBuild();
    server = await startServer();
    browser = await launchBrowser();
    await main({ browser, url: server.url });
    console.log('PASS');
  } catch (error) {
    console.error(`FAIL: ${error.name === 'AssertionError' ? error.message : error.stack || error}`);
    for (const problem of error.pageProblems || []) console.error(`  the page reported: ${problem}`);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await server.close();
  }
}

module.exports = {
  ROOT,
  OUT_DIR,
  loadPlaywright,
  ensureBuild,
  startServer,
  launchBrowser,
  withPage,
  canvasCoverage,
  run,
};
