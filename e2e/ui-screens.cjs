// Every menu screen and overlay, on a fake store (tools/ui-preview), at phone and laptop sizes.
// Asserts: no console errors, nothing sticks out of the window, no panel clips its own content.
// Screenshots land in e2e/out/ui/<size>/<preset>.png — look at them after a change to the UI.
//
// Usage: node e2e/ui-screens.cjs [preset-name-filter] [size-filter]

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'e2e', 'out', 'ui');

const SIZES = [
  { name: '320x568', width: 320, height: 568 },
  { name: '390x664', width: 390, height: 664 },
  { name: '750x340', width: 750, height: 340 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1920x1080', width: 1920, height: 1080 },
];

/**
 * Runs in the page. Reports elements of the UI that reach outside the window and containers
 * whose content is larger than they are (which would be cut off or need scrolling).
 */
function findLayoutFaults() {
  const faults = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const label = (node) => `${node.tagName.toLowerCase()}.${String(node.className).split(' ').join('.')}`;
  for (const node of document.querySelectorAll('.nd-ui *')) {
    if (node.closest('.nd-layer--hud, svg')) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const style = getComputedStyle(node);
    if (style.visibility === 'hidden') continue;
    if (rect.left < -0.5 || rect.top < -0.5 || rect.right > vw + 0.5 || rect.bottom > vh + 0.5) {
      faults.push(
        `${label(node)} sticks out: ${Math.round(rect.left)},${Math.round(rect.top)} to ${Math.round(rect.right)},${Math.round(rect.bottom)}`,
      );
    }
    // Names are allowed to end in an ellipsis; nothing else may be clipped.
    const ellipsis = style.textOverflow === 'ellipsis';
    const clips = style.overflowX !== 'visible' || style.overflowY !== 'visible';
    if (
      clips &&
      !ellipsis &&
      (node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1)
    ) {
      faults.push(
        `${label(node)} clips its content: ${node.scrollWidth}x${node.scrollHeight} in ${node.clientWidth}x${node.clientHeight}`,
      );
    }
  }
  // A panel squeezed by its screen shows up as children poking out of it.
  for (const panel of document.querySelectorAll('.nd-ui .nd-panel')) {
    const outer = panel.getBoundingClientRect();
    if (outer.width === 0) continue;
    for (const child of panel.querySelectorAll('*')) {
      if (child.closest('svg') || child.closest('[hidden]')) continue;
      const rect = child.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (
        rect.left < outer.left - 0.5 ||
        rect.right > outer.right + 0.5 ||
        rect.top < outer.top - 0.5 ||
        rect.bottom > outer.bottom + 0.5
      ) {
        faults.push(`${label(child)} pokes out of its panel`);
      }
    }
  }
  // No control may be drawn smaller than 24 px either way (the smallest ones, the per-seat
  // buttons in the lobby, have a hit area larger than their drawing).
  for (const control of document.querySelectorAll('.nd-ui button, .nd-ui input')) {
    const rect = control.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    if (Math.min(rect.width, rect.height) < 24)
      faults.push(
        `${label(control)} is too small to tap: ${Math.round(rect.width)}x${Math.round(rect.height)}`,
      );
  }
  return [...new Set(faults)];
}

async function main() {
  const [presetFilter, sizeFilter] = process.argv.slice(2);
  const { chromium } = require('playwright');
  const { createServer } = await import('vite');

  // Its own cache folder: node_modules is shared between worktrees.
  const server = await createServer({
    root: ROOT,
    configFile: path.join(ROOT, 'vite.config.ts'),
    cacheDir: path.join(ROOT, 'e2e', 'out', '.vite-ui'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  let browser = null;
  const problems = [];
  let shots = 0;
  try {
    await server.listen();
    const address = server.httpServer.address();
    const base = `http://127.0.0.1:${address.port}/tools/ui-preview/index.html`;
    browser = await chromium.launch();

    for (const size of SIZES) {
      if (sizeFilter && !size.name.includes(sizeFilter)) continue;
      const context = await browser.newContext({
        viewport: { width: size.width, height: size.height },
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      const errors = [];
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('pageerror', (error) => errors.push(String(error)));

      await page.goto(`${base}?preset=home`);
      await page.waitForSelector('.nd-ui');
      const presets = Object.keys(await page.evaluate(() => window.__uiPreview.presets));
      fs.mkdirSync(path.join(OUT_DIR, size.name), { recursive: true });

      for (const preset of presets) {
        if (presetFilter && !preset.includes(presetFilter)) continue;
        errors.length = 0;
        await page.goto(`${base}?preset=${preset}`);
        await page.waitForSelector('.nd-ui');
        // Let the entry animations finish (spinners and pulses run for ever and are skipped).
        await page.evaluate(() =>
          Promise.all(
            document
              .getAnimations()
              .filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity)
              .map((a) => a.finished.catch(() => null)),
          ),
        );
        const faults = await page.evaluate(findLayoutFaults);
        await page.screenshot({ path: path.join(OUT_DIR, size.name, `${preset}.png`) });
        shots += 1;
        for (const fault of faults) problems.push(`${size.name} ${preset}: ${fault}`);
        for (const error of errors) problems.push(`${size.name} ${preset}: console error: ${error}`);
      }
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await server.close();
  }

  console.log(`${shots} screenshots in ${path.relative(ROOT, OUT_DIR)}`);
  if (problems.length > 0) {
    console.log(problems.join('\n'));
    assert.fail(`${problems.length} layout or console problems`);
  }
  console.log('ui-screens: all screens fit, no console errors');
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error.message || error);
    process.exit(1);
  },
);
