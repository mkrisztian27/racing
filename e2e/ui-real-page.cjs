// The page around the game (index.html and public/), as built and served from a sub-path the way GitHub
// Pages serves it: what a chat app shows for the link, what "Add to home screen" gets, that nothing is
// addressed from the root of the domain, and what a visitor without JavaScript reads.
//
//   node e2e/ui-real-page.cjs

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, run } = require('./lib/harness.cjs');
const L = require('./ui-real-lib.cjs');

run(async ({ browser, url }) => {
  const html = fs.readFileSync(path.join(ROOT, 'dist', 'index.html'), 'utf8');
  const meta = (name) => {
    const found = new RegExp(`<meta\\s+(?:name|property)="${name}"\\s+content="([^"]*)"`, 's').exec(html);
    assert.ok(found, `index.html has no ${name}`);
    return found[1];
  };
  assert.match(html, /<title>Nebula Dash<\/title>/);
  assert.ok(meta('description').length > 20);
  assert.match(meta('theme-color'), /^#[0-9a-f]{6}$/i);
  assert.match(html.replace(/\s+/g, ' '), /name="viewport" content="[^"]*viewport-fit=cover[^"]*"/);
  assert.match(html.replace(/\s+/g, ' '), /name="viewport" content="[^"]*user-scalable=no[^"]*"/);
  for (const name of ['og:title', 'og:description', 'og:image', 'twitter:card'])
    assert.ok(meta(name).length > 0);
  assert.match(meta('og:title'), /Nebula Dash/);
  // Preview crawlers need an absolute picture address; everything the browser loads must be relative.
  assert.match(meta('og:image'), /^https:\/\/.+\/og\.png$/);
  const loaded = [...html.matchAll(/\s(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(loaded.length >= 4, 'index.html links its script, styles, icon and manifest');
  for (const address of loaded) assert.match(address, /^\.\//, `"${address}" would break under /racing/`);

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist', 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'fullscreen');
  assert.equal(manifest.orientation, 'any', 'the game never forces the phone sideways');
  for (const address of [manifest.start_url, manifest.scope, ...manifest.icons.map((icon) => icon.src)]) {
    assert.ok(
      !address.startsWith('/') && !/^https?:/.test(address),
      `manifest address "${address}" is not relative`,
    );
  }
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable'));

  // Served from the sub-path: every file the page and the manifest name is really there.
  const context = await browser.newContext(L.SIZES.upright);
  try {
    const page = await context.newPage();
    const missing = [];
    page.on('response', (response) => response.status() >= 400 && missing.push(response.url()));
    await page.goto(L.gameUrl(url, { mute: 1, render: 0 }));
    await L.waitForScreen(page, 'home');
    for (const file of [
      'manifest.webmanifest',
      'icon.svg',
      'apple-touch-icon.png',
      'og.png',
      ...manifest.icons.map((i) => i.src),
    ]) {
      const status = await page.evaluate(
        (address) => fetch(address).then((r) => r.status),
        new URL(file, url).href,
      );
      assert.equal(status, 200, `${file} is missing from the site`);
    }
    assert.deepEqual(missing, []);
    // No pinch zoom, pull-to-refresh or text selection on the game; text fields stay usable.
    const page_css = await page.evaluate(() => ({
      overscroll: getComputedStyle(document.documentElement).overscrollBehaviorY,
      select: getComputedStyle(document.body).userSelect,
      canvasTouch: getComputedStyle(document.getElementById('game')).touchAction,
      fieldSelect: getComputedStyle(document.querySelector('.nd-input')).userSelect,
    }));
    assert.deepEqual(page_css, {
      overscroll: 'none',
      select: 'none',
      canvasTouch: 'none',
      fieldSelect: 'text',
    });
  } finally {
    await context.close();
  }

  // A phone with a notch and a home bar (emulated through the page's own safe-area variables): on the
  // home screen, the lobby and the settings nothing a player reads or presses lies under them. Upright,
  // the insets only exist when the game runs full screen from the home screen, so that is the size used:
  // in a browser tab the 390x664 window already lies between the browser's own bars.
  const INSETS = {
    upright: { top: 47, right: 0, bottom: 34, left: 0 },
    sideways: { top: 0, right: 47, bottom: 21, left: 47 },
  };
  for (const [size, inset] of Object.entries(INSETS)) {
    const full = size === 'upright' ? { viewport: { width: 390, height: 844 } } : {};
    const notched = await browser.newContext({ ...L.SIZES[size], ...full });
    try {
      const page = await L.openGame(notched, url, {}, 'home', 'notch');
      await page.evaluate((edges) => {
        for (const [side, px] of Object.entries(edges)) {
          document.documentElement.style.setProperty(`--safe-${side}`, `${px}px`);
        }
        window.__nd.actions.setSettings({ seenHowTo: true });
      }, inset);
      const underTheNotch = () =>
        page.evaluate((edges) => {
          const found = [];
          const layer = ['.nd-layer--overlay', '.nd-layer--screen']
            .map((name) => document.querySelector(name))
            .find((node) => node.children.length > 0);
          for (const node of layer.querySelectorAll('button, input, h1, h2, p, li, .nd-code')) {
            const box = node.getBoundingClientRect();
            if (box.width === 0 || node.closest('[hidden]')) continue;
            if (
              box.top < edges.top - 0.5 ||
              box.left < edges.left - 0.5 ||
              box.right > window.innerWidth - edges.right + 0.5 ||
              box.bottom > window.innerHeight - edges.bottom + 0.5
            ) {
              found.push(`${node.tagName.toLowerCase()} "${(node.textContent || '').trim().slice(0, 20)}"`);
            }
          }
          return found;
        }, inset);
      assert.deepEqual(await underTheNotch(), [], `${size} home: under the notch or the home bar`);
      await L.shot(page, size, 'page-notch-home');
      await L.press(page, 'text=Race with friends');
      await L.waitForScreen(page, 'lobby');
      assert.deepEqual(await underTheNotch(), [], `${size} lobby: under the notch or the home bar`);
      await L.shot(page, size, 'page-notch-lobby');
      await L.press(page, '.nd-lobby [aria-label="Settings"]');
      await page.waitForSelector('.nd-settings');
      assert.deepEqual(await underTheNotch(), [], `${size} settings: under the notch or the home bar`);
      await L.shot(page, size, 'page-notch-settings');
    } finally {
      await notched.close();
    }
  }

  // Without JavaScript: one readable sentence, inside the window.
  const plain = await browser.newContext({ ...L.SIZES.upright, javaScriptEnabled: false });
  try {
    const page = await plain.newPage();
    await page.goto(url);
    const note = page.locator('noscript p');
    assert.match(await note.textContent(), /needs JavaScript/);
    const box = await note.boundingBox();
    assert.ok(
      box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 664,
      'the note fits',
    );
    await L.shot(page, 'upright', 'page-no-javascript');
  } finally {
    await plain.close();
  }
});
