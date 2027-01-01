// The backdrop behind the menus in the REAL game, by real clicks: the home screen, the solo setup
// and a lobby that fills up. Only the host's tab draws 3D; the friends join with drawing switched
// off (rooms run between tabs of one browser context, with no network). Pictures go to
// e2e/out/menu-game-<size>-*.png for a person to look at; the script fails only when a screen
// never appears or the page reports an error.
//
//   node e2e/menu-game.cjs [laptop] [small] [sideways] [upright] [quality=low|medium|high] [friends=3]
//
// More than three friends tend to drop out on a shared machine (their tabs are in the background and
// fall silent); for a full lobby of eight look at the preview page's pictures (e2e/menu-shots.cjs).

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen } = require('./lib/game.cjs');

const SIZES = {
  laptop: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 },
  small: { viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 },
  sideways: { viewport: { width: 750, height: 340 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  upright: { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
};
const args = process.argv.slice(2);
const option = (name) => (args.find((a) => a.startsWith(`${name}=`)) || '').slice(name.length + 1);
const quality = option('quality');
const friends = option('friends') === '' ? 3 : Math.max(0, Math.min(7, Number(option('friends')) || 0));
const sizes = args.filter((a) => SIZES[a]);

async function press(page, selector) {
  const locator = typeof selector === 'string' ? page.locator(selector).first() : selector;
  await locator.waitFor({ state: 'visible', timeout: 20_000 });
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await locator.tap();
  else await locator.click();
}

run(async ({ browser, url }) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const size of sizes.length ? sizes : Object.keys(SIZES)) {
    const context = await browser.newContext(SIZES[size]);
    const problems = [];
    const shot = (page, name) => page.screenshot({ path: path.join(OUT_DIR, `menu-game-${size}${quality ? `-${quality}` : ''}-${name}.png`) });
    try {
      const flags = { mute: 1, skipintro: 1, transport: 'local' };
      if (quality) flags.quality = quality;
      const host = await context.newPage();
      host.on('pageerror', (error) => problems.push(`host: ${error.message}`));
      host.on('console', (message) => {
        if (message.type() === 'error') problems.push(`host console: ${message.text()}`);
      });
      await host.goto(gameUrl(url, flags));
      await waitForScreen(host, 'home');
      await host.waitForTimeout(2500);
      await shot(host, '1-home');
      // another pilot: the hero on the deck changes with it
      await press(host, '.nd-pilot:nth-child(7)');
      await host.waitForTimeout(1200);
      await shot(host, '2-home-other-pilot');
      await press(host, 'text=Race with friends');
      await waitForScreen(host, 'lobby');
      await host.waitForTimeout(1500);
      await shot(host, '3-lobby-1');
      const room = new URL(await host.locator('.nd-lobby__link').textContent()).searchParams.get('r');
      for (let i = 1; i <= friends; i++) {
        const guest = await context.newPage();
        await guest.goto(gameUrl(url, { ...flags, render: 0, r: room }));
        await waitForScreen(guest, 'join');
        // every friend another pilot
        await press(guest, `.nd-join .nd-pilot:nth-child(${(i % 8) + 1})`);
        await press(guest, guest.getByRole('button', { name: 'Join', exact: true }));
        await waitForScreen(guest, 'lobby');
        if (i === 1 || i === 3 || i === 7) {
          await host.bringToFront();
          await host.waitForTimeout(1500);
          await shot(host, `4-lobby-${i + 1}`);
        }
      }
      if (problems.length) throw new Error(problems.join('\n'));
    } finally {
      await context.close();
    }
    console.log(`${size}: saved`);
  }
});
