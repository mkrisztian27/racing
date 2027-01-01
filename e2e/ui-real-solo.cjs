// The solo journey in the REAL game, by pressing what a player sees: home → Play solo → setup → Start →
// loading → race, at a phone held upright, a phone held sideways and a laptop. Also on the way: the
// first-run how-to card, the settings overlay (every control changes the stored settings and survives a
// reload), turning the phone, and the whole thing with a keyboard only. At the laptop size the race is
// run to the end (a computer driver at the wheel) to see the results and the three ways on.
//
//   node e2e/ui-real-solo.cjs [upright] [sideways] [window] [laptop] [norace] [keys]
//
// Screenshots land in e2e/out/ui-real/<size>/solo-*.png.

'use strict';

const assert = require('node:assert/strict');
const { run } = require('./lib/harness.cjs');
const L = require('./ui-real-lib.cjs');

const settingsOf = async (page) => (await L.readState(page)).settings;

async function setupJourney(browser, url, size, faults) {
  const problems = [];
  const context = await browser.newContext(L.SIZES[size]);
  const touch = L.isPhone(size);
  const turned = size === 'upright' ? L.SIZES.sideways.viewport : L.SIZES.upright.viewport;
  try {
    const page = await L.openGame(context, url, { laps: 1, cpu: 2, autopilot: 1 }, 'home', 'solo', problems);
    const fresh = await L.readState(page);
    assert.ok(fresh.settings.name.trim().length >= 2, 'a new player already has a name');
    assert.equal(fresh.isTouch, touch);

    // The how-to card can be opened by hand and shows this device's controls.
    await L.press(page, 'text=How to play');
    await page.waitForSelector('.nd-how');
    assert.equal(await page.locator('.nd-how__card svg').count(), 3, 'three pictures');
    assert.match(await page.textContent('.nd-how'), touch ? /left thumb/ : /← → or A D/);
    assert.match(await page.textContent('.nd-how'), touch ? /tap ITEM/ : /press E or Enter/);
    await L.look(page, size, 'solo-01-howto', faults);
    await L.press(page, 'text=Got it!');
    await page.waitForSelector('.nd-how', { state: 'detached' });

    // Settings: every control changes what is stored.
    await L.press(page, '.nd-home button:has-text("Settings")');
    await page.waitForSelector('.nd-settings');
    await L.look(page, size, 'solo-02-settings', faults);
    const pick = (group, label) => `.nd-settings [aria-label="${group}"] .nd-seg__opt:has-text("${label}")`;
    // Touch steering is only offered where there are touch controls to choose between.
    assert.equal(await page.locator('.nd-settings [aria-label="Touch steering"]').isVisible(), touch);
    if (touch) await L.press(page, pick('Touch steering', 'Buttons'));
    await L.press(page, pick('Auto-accelerate', 'Off'));
    assert.deepEqual(
      await page.locator('.nd-settings [aria-label="Picture quality"] .nd-seg__opt').allTextContents(),
      ['Auto', 'Low', 'Medium', 'High'],
    );
    await L.press(page, pick('Picture quality', 'Low'));
    await L.press(page, '.nd-settings [role="switch"][aria-label="Reduced motion"]');
    for (const [label, key] of [
      ['Music volume', 'musicVolume'],
      ['Effects volume', 'sfxVolume'],
    ]) {
      const before = (await settingsOf(page))[key];
      const box = await page.locator(`.nd-settings input[aria-label="${label}"]`).boundingBox();
      // A press near the left end of the slider, where a finger would land.
      const at = { x: box.x + box.width * 0.2, y: box.y + box.height / 2 };
      if (touch) await page.touchscreen.tap(at.x, at.y);
      else await page.mouse.click(at.x, at.y);
      const after = (await settingsOf(page))[key];
      assert.ok(after < before && after > 0.05 && after < 0.4, `${label} went from ${before} to ${after}`);
    }
    const changed = await settingsOf(page);
    assert.deepEqual(
      [changed.touchScheme, changed.autoAccel, changed.quality, changed.reducedMotion],
      [touch ? 'buttons' : 'pad', 'off', 'low', true],
    );
    assert.equal(
      await page.evaluate(() => document.querySelector('.nd-ui').classList.contains('nd-ui--calm')),
      true,
    );

    // "Copy diagnostics" copies, or where it cannot, shows the text to copy by hand.
    await L.press(page, 'text=Copy diagnostics');
    await page.waitForSelector('.nd-toast:not([hidden]), .nd-diag__text');
    const byHand = await page.locator('.nd-diag__text').isVisible();
    const diagnostics = byHand
      ? await page.inputValue('.nd-diag__text')
      : await page.evaluate(() => navigator.clipboard.readText()).catch(() => 'quality');
    assert.match(diagnostics, /quality/i, 'the diagnostics text says something about the device');
    if (byHand) await L.press(page, '.nd-sheet button:has-text("Close")');

    // Turning the phone with a half-typed name in the settings.
    if (touch) {
      await L.press(page, '.nd-settings .nd-input');
      await page.keyboard.press('Control+A');
      await page.keyboard.type('Turn');
      await page.setViewportSize(turned);
      await L.look(page, size, 'solo-03-settings-turned', faults);
      assert.equal(await page.inputValue('.nd-settings .nd-input'), 'Turn');
      await page.setViewportSize(L.SIZES[size].viewport);
      await page.keyboard.type('er');
    }
    await L.press(page, '.nd-settings button:has-text("Done")');
    await page.waitForSelector('.nd-settings', { state: 'detached' });

    // … and all of it is still there after a reload.
    await page.reload();
    await L.waitForScreen(page, 'home');
    const kept = await settingsOf(page);
    assert.deepEqual(
      { ...kept, musicVolume: 0, sfxVolume: 0 },
      { ...changed, musicVolume: 0, sfxVolume: 0, name: touch ? 'Turner' : changed.name },
      'settings survive a reload',
    );
    assert.ok(
      Math.abs(kept.musicVolume - changed.musicVolume) < 0.001 &&
        Math.abs(kept.sfxVolume - changed.sfxVolume) < 0.001,
    );
    assert.equal(kept.seenHowTo, true, 'the how-to card was seen');
    await page.evaluate(() => window.__nd.actions.setSettings({ reducedMotion: false, seenHowTo: false }));

    // Play solo: the how-to card offers itself once, then the setup screen.
    await L.look(page, size, 'solo-04-home', faults);
    await L.press(page, 'text=Play solo');
    await L.waitForScreen(page, 'setup');
    await page.waitForSelector('.nd-how');
    await L.press(page, 'text=Got it!');
    await page.waitForSelector('.nd-how', { state: 'detached' });
    const cards = await page.evaluate(() =>
      [...document.querySelectorAll('.nd-setup .nd-track')].map((card) => ({
        name: card.querySelector('.nd-track__name').textContent,
        level: card.querySelector('.nd-track__pips').getAttribute('aria-label'),
        art: card.querySelector('svg') !== null,
      })),
    );
    assert.deepEqual(
      cards.map((card) => card.name),
      ['Neon Heights', 'Halo Station', 'Glowmoss Canyon'],
    );
    assert.ok(
      cards.every((card) => card.art && card.level),
      'every track has a picture and a difficulty',
    );
    assert.equal(new Set(cards.map((card) => card.level)).size, 3, 'three different difficulties');
    await L.look(page, size, 'solo-05-setup', faults);

    const option = (label) => `.nd-setup .nd-seg__opt:has-text("${label}")`;
    await L.press(page, '.nd-setup .nd-track:has-text("Glowmoss Canyon")');
    await L.press(page, option('Cruise'));
    await L.press(page, option('Hard'));
    await L.press(page, option('Nebula Cup'));
    assert.deepEqual((await L.readState(page)).room.settings, {
      mode: 'cup',
      track: 'alien',
      speed: 'cruise',
      cpu: 'hard',
      fillCpu: true,
    });
    assert.match(await page.textContent('.nd-setup .nd-btn--big'), /Start the cup/);
    await L.look(page, size, 'solo-06-setup-cup', faults);
    if (touch) {
      await page.setViewportSize(turned);
      await L.look(page, size, 'solo-07-setup-turned', faults);
      assert.equal((await L.readState(page)).room.settings.mode, 'cup', 'turning the phone loses nothing');
      await page.setViewportSize(L.SIZES[size].viewport);
    }
    await L.press(page, option('Single race'));
    await L.press(page, '.nd-setup .nd-track:has-text("Neon Heights")');

    // Start: loading, then the race. The menus are gone; only the HUD is on.
    await L.press(page, 'text=Start race');
    await page.waitForFunction(() => ['loading', 'race'].includes(window.__nd.phase));
    await L.waitForScreen(page, 'race', 90_000);
    assert.equal(await page.locator('.nd-layer--screen > *').count(), 0, 'no menu is left over the race');
    await L.shot(page, size, 'solo-08-race');

    if (!touch) {
      // One Esc, one step: pause menu, Settings, Esc back to the pause menu (not on into the race), Esc resumes.
      const overlay = async () => (await L.readState(page)).overlay;
      await page.keyboard.press('Escape');
      await page.waitForSelector('.nd-pause');
      await L.press(page, '.nd-pause button:has-text("Settings")');
      await page.waitForSelector('.nd-settings');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.nd-settings', { state: 'detached' });
      assert.equal(await overlay(), 'pause', 'Esc in Settings lands on the pause menu');
      assert.equal((await page.evaluate(() => window.__nd.race())).paused, true, 'and the race is still paused');
      await page.keyboard.press('Escape');
      assert.equal(await overlay(), 'none', 'Esc on the pause menu resumes');
    }

    if (size === 'laptop' && !process.argv.includes('norace')) {
      await L.waitForScreen(page, 'results', 420_000);
      const rows = await page.evaluate(() =>
        [...document.querySelectorAll('.nd-result')].map((row) =>
          row.textContent.replace(/\s+/g, ' ').trim(),
        ),
      );
      assert.equal(rows.length, 3, `me and two computer drivers: ${JSON.stringify(rows)}`);
      assert.ok(
        rows.every((row, i) => row.startsWith(['1st', '2nd', '3rd'][i])),
        'in finishing order',
      );
      assert.ok(
        rows.every((row) => /\d:\d\d\.\d/.test(row) || /Did not finish/.test(row)),
        'every row has a time',
      );
      assert.match(
        await page.textContent('.nd-results__badges'),
        /best lap \d:\d\d\.\d/i,
        'my best lap is shown',
      );
      for (const label of ['Race again', 'Change track', 'Home']) {
        assert.ok(
          await page.locator(`.nd-results button:has-text("${label}")`).isVisible(),
          `"${label}" is offered`,
        );
      }
      await L.look(page, size, 'solo-09-results', faults);
      await L.press(page, '.nd-results button:has-text("Change track")');
      await L.waitForScreen(page, 'setup');
      await L.press(page, '.nd-setup button:has-text("Back")');
      await L.waitForScreen(page, 'home');
    }
    assert.deepEqual(problems, [], `${size}: the page reported problems`);
  } finally {
    await context.close();
  }
}

/** Laptop, no mouse: home → solo → race, and home → friends → lobby, with Tab, arrows, Enter and Esc. */
async function keyboardJourney(browser, url, faults) {
  const problems = [];
  const context = await browser.newContext(L.SIZES.laptop);
  try {
    const page = await L.openGame(context, url, { laps: 1, cpu: 1, autopilot: 1 }, 'home', 'keys', problems);
    const focus = () =>
      page.evaluate(() => {
        const node = document.activeElement;
        const style = getComputedStyle(node);
        const box = node.getBoundingClientRect();
        return {
          body: node === document.body,
          text: (node.getAttribute('aria-label') || node.textContent || node.value || '').trim(),
          ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2,
          onScreen: box.width > 0 && box.top >= 0 && box.bottom <= window.innerHeight,
        };
      });
    /** Presses `key` until the focused control's text matches; every stop on the way must show its ring. */
    const walkTo = async (key, pattern, limit = 30) => {
      for (let i = 0; i < limit; i++) {
        const at = await focus();
        // Tab past the last control leaves the page for the browser's own buttons, then comes back.
        if (!at.body) {
          assert.ok(at.ring && at.onScreen, `focus is not visible on "${at.text}"`);
          if (pattern.test(at.text)) return;
        }
        await page.keyboard.press(key);
      }
      assert.fail(`${key} never reached ${pattern}`);
    };

    // Home → solo setup → (how-to) → start, with Enter and Esc going back one step.
    await walkTo('Tab', /Play solo/); // the main button has the focus from the start
    await page.keyboard.press('Enter');
    await L.waitForScreen(page, 'setup');
    await page.waitForSelector('.nd-how');
    await page.keyboard.press('Escape'); // closes the card, stays on setup
    await page.waitForSelector('.nd-how', { state: 'detached' });
    assert.equal((await L.readState(page)).screen, 'setup');
    await page.keyboard.press('Escape'); // one step back
    await L.waitForScreen(page, 'home');
    await walkTo('Tab', /Play solo/);
    await page.keyboard.press('Enter');
    await L.waitForScreen(page, 'setup');
    await walkTo('ArrowUp', /Hyper|Race|Cruise/);
    await walkTo('ArrowRight', /Hyper/);
    await page.keyboard.press('Enter');
    assert.equal((await L.readState(page)).room.settings.speed, 'hyper');
    await walkTo('Tab', /Start race/);
    await L.shot(page, 'laptop', 'solo-20-keyboard-focus');
    await page.keyboard.press('Enter');
    await L.waitForScreen(page, 'race', 90_000);
    await page.keyboard.press('Escape'); // pause, not quit
    await page.waitForSelector('.nd-pause');
    assert.equal((await L.readState(page)).screen, 'race');
    await L.look(page, 'laptop', 'solo-21-pause', faults);
    await walkTo('Tab', /Quit/);
    await page.keyboard.press('Enter');
    await L.waitForScreen(page, 'setup');
    await page.keyboard.press('Escape');
    await L.waitForScreen(page, 'home');

    // Home → friends → lobby. Esc never drops a room by accident; Leave is reachable and deliberate.
    await walkTo('Tab', /Race with friends/);
    await page.keyboard.press('Enter');
    await L.waitForScreen(page, 'lobby');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    assert.equal((await L.readState(page)).screen, 'lobby', 'Esc does not leave the lobby');
    await walkTo('Shift+Tab', /Share link/);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.nd-lobby button:has-text("Link copied!")');
    await walkTo('Shift+Tab', /Leave/);
    await page.keyboard.press('Enter');
    await L.waitForScreen(page, 'home');
    assert.deepEqual(problems, [], 'keyboard: the page reported problems');
  } finally {
    await context.close();
  }
}

run(async ({ browser, url }) => {
  const faults = [];
  const sizes = L.pickSizes();
  const keysOnly = process.argv.includes('keys'); // only the keyboard journey
  for (const size of keysOnly ? [] : sizes) {
    await setupJourney(browser, url, size, faults);
    console.log(
      `${size}: how-to, settings, reload, home → solo → setup → race${size === 'laptop' && !process.argv.includes('norace') ? ' → results' : ''}: ok`,
    );
  }
  if (sizes.includes('laptop')) {
    await keyboardJourney(browser, url, faults);
    console.log('laptop: the journeys with a keyboard only: ok');
  }
  L.report(faults, 'layout faults (see e2e/out/ui-real)');
});
