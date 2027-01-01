// Things a player would trip over, each pinned down on the fake store of tools/ui-preview:
// the results taking no press right after a race, removing a friend asking first, a way out of
// "Opening a room…", Settings showing only what does something, the how-to card following the
// controls in use, owned upgrades in the draft, one Esc going one step back, the HUD's small
// print, fullscreen only from the Join tap of a phone, and the "turn sideways" hint showing once.
//
// Usage: node e2e/ui-fixes.cjs

'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PHONE = { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
const SIDEWAYS = { viewport: { width: 568, height: 320 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
const UPRIGHT_SMALL = { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
const LAPTOP = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 };

async function main() {
  const { chromium } = require('playwright');
  const { createServer } = await import('vite');
  const server = await createServer({
    root: ROOT,
    configFile: path.join(ROOT, 'vite.config.ts'),
    cacheDir: path.join(ROOT, 'e2e', 'out', '.vite-ui'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  let browser = null;
  try {
    await server.listen();
    const base = `http://127.0.0.1:${server.httpServer.address().port}/tools/ui-preview/index.html`;
    browser = await chromium.launch();
    const errors = [];

    /** A page of the preview in a new context; `init` runs before the page's own scripts. */
    const openIn = async (device, query, init) => {
      const context = await browser.newContext(device);
      const page = await context.newPage();
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      page.on('pageerror', (e) => errors.push(String(e)));
      if (init) await page.addInitScript(init);
      await page.goto(`${base}?${query}`);
      await page.waitForSelector('.nd-ui');
      return page;
    };
    const calls = (page) => page.evaluate(() => window.__uiPreview.calls.slice());
    const state = (page) => page.evaluate(() => window.__uiPreview.state());
    const pause = (ms) => new Promise((done) => setTimeout(done, ms));

    // ---- the results take no press for a moment after a race ------------------------------------
    {
      const page = await openIn(LAPTOP, 'screen=race&role=solo');
      // Space (Drift) is still down as the race ends, and Enter (Use item) is pressed just after.
      await page.keyboard.down('Space');
      const early = await page.evaluate(() => {
        window.__uiPreview.go('screen=results&role=solo');
        const again = [...document.querySelectorAll('.nd-results button')].find((b) =>
          /Race again/.test(b.textContent),
        );
        return {
          shown: again !== undefined,
          inert: document.querySelector('.nd-layer--screen').inert,
          focusOnButton: document.activeElement instanceof HTMLButtonElement,
        };
      });
      assert.deepEqual(early, { shown: true, inert: true, focusOnButton: false }, 'results are on show but held');
      await page.keyboard.press('Enter');
      const box = await page.locator('.nd-results button:has-text("Race again")').boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await pause(1700);
      // The hold's time is up, but Space is still down: letting go of it must not click anything.
      assert.equal(
        await page.evaluate(() => document.activeElement instanceof HTMLButtonElement),
        false,
        'no button is focused while a key from the race is still held',
      );
      await page.keyboard.up('Space');
      await page.waitForFunction(
        () =>
          document.activeElement instanceof HTMLButtonElement &&
          /Race again/.test(document.activeElement.textContent),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('.nd-layer--screen').inert), false);
      assert.deepEqual(
        (await calls(page)).filter((c) => /advance|startRace|restartRace|goHome/.test(c)),
        [],
        'nothing was pressed during the hold',
      );
      assert.equal((await state(page)).screen, 'results');
      // After it, the button works as ever.
      await page.keyboard.press('Enter');
      assert.ok((await calls(page)).some((c) => /advance|startRace|restartRace/.test(c)), 'Enter presses it now');
      await page.context().close();
    }
    {
      // A thumb still on ITEM or DRIFT lands on the results' buttons: the same hold on touch.
      const page = await openIn(PHONE, 'screen=race&role=host&players=3&touch=1');
      await page.evaluate(() => window.__uiPreview.go('screen=results&role=host&players=3&touch=1'));
      const button = page.locator('.nd-results .nd-actions button:visible').last();
      const box = await button.boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      assert.deepEqual(
        (await calls(page)).filter((c) => /advance|leaveRoom|goHome/.test(c)),
        [],
        'a tap in the first moment does nothing',
      );
      await pause(1500);
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      assert.equal((await calls(page)).filter((c) => /advance|leaveRoom|goHome/.test(c)).length, 1);
      await page.context().close();
    }

    // ---- removing a friend asks first ------------------------------------------------------------
    for (const device of [PHONE, SIDEWAYS, LAPTOP]) {
      const touch = device.hasTouch === true;
      const page = await openIn(device, `screen=lobby&role=host&players=4${touch ? '&touch=1' : ''}`);
      const press = async (selector) => {
        const target = page.locator(selector).first();
        if (touch) await target.tap();
        else await target.click();
      };
      await press('.nd-seat__btn[aria-label="Remove Captain Zoom"]');
      await page.waitForSelector('.nd-remove:not([hidden])');
      assert.match(await page.textContent('.nd-remove'), /Remove Captain Zoom\?/);
      assert.match(await page.textContent('.nd-remove'), /not be able to come back/);
      assert.deepEqual((await calls(page)).filter((c) => c.startsWith('kick')), [], 'one tap removes nobody');
      for (const label of ['Remove', 'Cancel']) {
        const box = await page.locator(`.nd-remove button:has-text("${label}")`).boundingBox();
        assert.ok(box.height >= 48 && box.width >= 88, `${label} is a large button (${box.width}x${box.height})`);
      }
      await press('.nd-remove button:has-text("Cancel")');
      await page.waitForSelector('.nd-remove', { state: 'hidden' });
      assert.equal((await state(page)).room.players.length, 4, 'Cancel keeps everyone');
      await press('.nd-seat__btn[aria-label="Remove Captain Zoom"]');
      await press('.nd-remove button.nd-remove__yes');
      assert.deepEqual((await calls(page)).filter((c) => c.startsWith('kick')).length, 1);
      assert.equal((await state(page)).room.players.length, 3);

      if (touch) {
        // The seat buttons are 44 px targets that do not reach into the rows above and below.
        const targets = await page.evaluate(() =>
          [...document.querySelectorAll('.nd-seat__btn')]
            .filter((b) => b.getClientRects().length > 0)
            .map((b) => {
              const r = b.getBoundingClientRect();
              const at = (dx, dy) => {
                const hit = document.elementFromPoint(r.left + r.width / 2 + dx, r.top + r.height / 2 + dy);
                return hit === b || b.contains(hit);
              };
              return {
                height: r.height,
                // The target reaches further left (over the tail of the name) than right.
                wide: Array.from({ length: 61 }, (_, i) => i - 30).filter((dx) => at(dx, 0)).length,
                above: at(0, -r.height / 2 - 1.5),
                below: at(0, r.height / 2 + 1.5),
              };
            }),
        );
        assert.ok(targets.length >= 3);
        for (const target of targets) {
          assert.ok(target.height >= 44, `a seat button is ${target.height} px high`);
          assert.ok(target.wide >= 44, `a seat button is ${target.wide} px wide to the thumb`);
          assert.ok(!target.above && !target.below, 'a seat button stays inside its own row');
        }
      }
      await page.context().close();
    }

    // ---- "Opening a room…" has a way out ---------------------------------------------------------
    {
      const page = await openIn(PHONE, 'preset=loading-room&touch=1');
      const cancel = page.locator('.nd-loading button:has-text("Cancel")');
      assert.ok(await cancel.isVisible(), 'Cancel is offered while a room is being opened');
      const box = await cancel.boundingBox();
      assert.ok(box.height >= 44 && box.width >= 44);
      await cancel.tap();
      assert.ok((await calls(page)).includes('goHome()'));
      await page.context().close();
      const laptop = await openIn(LAPTOP, 'preset=loading-room');
      await laptop.keyboard.press('Escape');
      assert.ok((await calls(laptop)).includes('goHome()'), 'Esc cancels too');
      await laptop.context().close();
      const race = await openIn(LAPTOP, 'preset=loading');
      assert.equal(await race.locator('.nd-loading button:visible').count(), 0, 'a loading race has no Cancel');
      await race.keyboard.press('Escape');
      assert.ok(!(await calls(race)).includes('goHome()'));
      await race.context().close();
    }

    // ---- Settings shows what does something ------------------------------------------------------
    {
      const laptop = await openIn(LAPTOP, 'preset=settings');
      const rows = async (page) =>
        page.evaluate(() =>
          [...document.querySelectorAll('.nd-settings .nd-field')]
            .filter((row) => row.getClientRects().length > 0)
            .map((row) => row.querySelector('.nd-field__label').firstChild.textContent),
        );
      assert.deepEqual(await rows(laptop), [
        'Name',
        'Music',
        'Effects',
        'Auto-accelerate',
        'Steering help',
        'Quality',
        'Reduced motion',
      ]);
      // Steering help: a switch that is off, says what it does, and sets the setting the race reads.
      const help = laptop.locator('.nd-settings [role="switch"][aria-label="Steering help"]');
      assert.equal(await help.getAttribute('aria-checked'), 'false', 'Steering help is off by default');
      assert.match(await laptop.textContent('.nd-settings'), /Keeps you away from walls and edges/);
      await help.click();
      assert.ok((await calls(laptop)).includes('setSettings({"steerAssist":true})'));
      assert.equal(await help.getAttribute('aria-checked'), 'true');
      await help.click();
      assert.ok((await calls(laptop)).includes('setSettings({"steerAssist":false})'));
      const quality = laptop.locator('.nd-settings [aria-label="Picture quality"] .nd-seg__opt');
      assert.deepEqual(await quality.allTextContents(), ['Auto', 'Low', 'Medium', 'High']);
      assert.match(await laptop.textContent('.nd-settings'), /Glow and effects\. Auto picks for this device\./);
      await quality.nth(1).click();
      assert.ok((await calls(laptop)).includes('setSettings({"quality":"low"})'));
      await laptop.context().close();
      const phone = await openIn(PHONE, 'preset=settings-touch');
      assert.ok((await rows(phone)).includes('Touch steering'), 'a phone can choose its touch steering');
      assert.ok((await rows(phone)).includes('Steering help'), 'Steering help is offered on every device');
      await phone.context().close();
      // The switch is there, whole and large enough for a thumb, on the smallest phone either way up,
      // in Settings and on the how-to card, and neither panel has to scroll for it.
      for (const size of [SIDEWAYS, UPRIGHT_SMALL]) {
        for (const preset of ['settings-touch', 'howto-touch']) {
          const page = await openIn(size, `preset=${preset}`);
          await pause(400);
          const found = await page.evaluate(() => {
            const panel = document.querySelector('.nd-settings__panel, .nd-how__panel');
            const box = panel.querySelector('[role="switch"][aria-label="Steering help"]').getBoundingClientRect();
            const frame = panel.getBoundingClientRect();
            return {
              scrolls: panel.scrollHeight > panel.clientHeight + 1,
              inside: box.top >= frame.top && box.bottom <= frame.bottom && box.left >= frame.left && box.right <= frame.right,
              onScreen: frame.top >= -0.5 && frame.bottom <= window.innerHeight + 0.5,
              target: Math.min(box.width + 8, box.height + 14),
            };
          });
          const where = `${preset} at ${size.viewport.width}x${size.viewport.height}`;
          assert.equal(found.scrolls, false, `${where}: the panel fits without scrolling`);
          assert.ok(found.inside && found.onScreen, `${where}: the Steering help switch is on show`);
          assert.ok(found.target >= 44, `${where}: the switch is a thumb-sized target (${found.target})`);
          await page.locator('[role="switch"][aria-label="Steering help"]:visible').tap();
          assert.ok((await calls(page)).includes('setSettings({"steerAssist":true})'), `${where}: a tap switches it on`);
          await page.context().close();
        }
      }
    }

    // ---- the how-to card follows the controls in use ---------------------------------------------
    {
      const page = await openIn(PHONE, 'preset=howto-touch');
      const text = () => page.textContent('.nd-how');
      assert.match(await text(), /Slide your left thumb to steer\. Your kart speeds up by itself\./);
      assert.match(await text(), /Flying start: tap DRIFT just as the countdown hits GO/);
      await page.evaluate(() => {
        const s = window.__uiPreview.state();
        window.__uiPreview.set({ settings: { ...s.settings, touchScheme: 'buttons', autoAccel: 'off' } });
      });
      assert.match(await text(), /Steer with the two arrow buttons\. Hold GO to drive\./);
      assert.doesNotMatch(await text(), /left thumb|by itself/);
      await page.evaluate(() => {
        const s = window.__uiPreview.state();
        window.__uiPreview.set({ settings: { ...s.settings, touchScheme: 'tilt', autoAccel: 'auto' } });
      });
      assert.match(await text(), /Tilt your phone like a steering wheel/);
      // A beginner can switch Steering help on right on the card, and the card follows the setting.
      assert.match(await text(), /Steering help\s*Keeps you away from walls and edges/);
      const help = page.locator('.nd-how [role="switch"][aria-label="Steering help"]');
      assert.equal(await help.getAttribute('aria-checked'), 'false');
      await help.tap();
      assert.ok((await calls(page)).includes('setSettings({"steerAssist":true})'));
      assert.equal(await help.getAttribute('aria-checked'), 'true');
      await page.context().close();

      const keys = await openIn(LAPTOP, 'preset=howto');
      assert.match(await keys.textContent('.nd-how'), /← → or A D.*Shift or Space.*E or Enter.*Esc pauses, Q looks back/s);
      await keys.context().close();
      // With a controller plugged in, its buttons are named instead.
      const pad = await openIn(LAPTOP, 'preset=howto', () => {
        const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false }));
        navigator.getGamepads = () => [{ connected: true, axes: [0, 0, 0, 0], buttons, index: 0, id: 'pad' }];
      });
      assert.match(await pad.textContent('.nd-how'), /stick or d-pad.*A or RT.*RB or X.*LB or Y.*Start pauses/s);
      await pad.context().close();
    }

    // ---- the draft shows what you own -------------------------------------------------------------
    {
      const page = await openIn(PHONE, 'preset=draft-mine&touch=1');
      const free = await page.evaluate(() => {
        const s = window.__uiPreview.state();
        const cup = s.room.cup;
        const open = cup.draft.cards.filter((c) => c.takenBy === null).map((c) => c.upgrade);
        // The player already owns the first free card's upgrade twice over: make it each kind in turn.
        const cards = cup.draft.cards.map((c) => ({ ...c }));
        const slots = cards.filter((c) => c.takenBy === null);
        slots[0].upgrade = 'launchControl';
        slots[1].upgrade = 'overclock';
        const entrants = cup.entrants.map((e) =>
          e.id === s.myPlayerId ? { ...e, upgrades: ['launchControl', 'overclock'] } : e,
        );
        window.__uiPreview.set({ room: { ...s.room, cup: { ...cup, entrants, draft: { ...cup.draft, cards } } } });
        return open.length;
      });
      assert.ok(free >= 3, 'the preset leaves cards to choose from');
      const card = (name) => page.locator(`.nd-upgrade:not(.nd-upgrade--taken):has(.nd-upgrade__name:text-is("${name}"))`).first();
      assert.equal(await card('Launch Control').isDisabled(), true, 'a second Launch Control is not offered');
      assert.match(await card('Launch Control').textContent(), /You have this/);
      assert.equal(await card('Overclock').isDisabled(), false, 'a second Overclock stacks and can be taken');
      assert.match(await card('Overclock').textContent(), /You have one: stacks/);
      assert.match(await page.textContent('.nd-draft__turn'), /You have Launch Control, Overclock\./);
      await card('Launch Control').tap({ force: true });
      assert.deepEqual((await calls(page)).filter((c) => c.startsWith('pickUpgrade')), []);
      await page.context().close();
    }

    // ---- one Esc, one step back --------------------------------------------------------------------
    {
      const page = await openIn(LAPTOP, 'screen=race&role=solo&overlay=settings', () => {
        // Stands in for the driving keys' listener (src/input), which toggles the pause menu on Esc.
        window.__escSeen = 0;
        window.addEventListener('keydown', (event) => {
          if (event.key === 'Escape') window.__escSeen += 1;
        });
      });
      await page.keyboard.press('Escape');
      assert.equal((await state(page)).overlay, 'pause', 'Esc in Settings goes back to the pause menu');
      assert.equal(await page.evaluate(() => window.__escSeen), 0, 'and the same press goes no further');
      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => window.__escSeen), 1, 'Esc on the pause menu is the input layer\'s');
      await page.context().close();
    }

    // ---- the HUD's small print -----------------------------------------------------------------------
    for (const device of [PHONE, SIDEWAYS]) {
      const page = await openIn(device, 'screen=race&role=guest&players=4&touch=1');
      const hud = await page.evaluate(() => {
        const small = [];
        for (const node of document.querySelectorAll('.nd-layer--hud *')) {
          if (node.closest('svg, canvas')) continue;
          const size = parseFloat(getComputedStyle(node).fontSize);
          if (size < 11.95) small.push(`${node.className}: ${size}`);
        }
        return { small, host: document.querySelector('.nd-hud-host')?.textContent ?? '' };
      });
      assert.deepEqual(hud.small, [], 'no HUD text is under 12 px on a phone');
      assert.equal(hud.host, 'Waiting for the host…', 'two seconds of silence is "waiting", not "lost"');
      await page.context().close();
    }

    // ---- fullscreen: only from the Join tap of a phone -------------------------------------------------
    {
      const stub = () => {
        window.__fullscreenAsked = 0;
        Object.defineProperty(document, 'fullscreenEnabled', { get: () => true });
        Element.prototype.requestFullscreen = function () {
          window.__fullscreenAsked += 1;
          return Promise.resolve();
        };
      };
      const phone = await openIn(PHONE, 'preset=join', stub);
      assert.equal(await phone.evaluate(() => window.__fullscreenAsked), 0, 'never before a tap');
      await phone.locator('.nd-join button:has-text("Join")').tap();
      assert.equal(await phone.evaluate(() => window.__fullscreenAsked), 1, 'the Join tap asks for the whole screen');
      assert.ok((await calls(phone)).some((c) => c.startsWith('joinRoom')));
      await phone.context().close();
      const laptop = await openIn(LAPTOP, 'screen=join&code=KQ7WM', stub);
      await laptop.locator('.nd-join button:has-text("Join")').click();
      assert.equal(await laptop.evaluate(() => window.__fullscreenAsked), 0, 'a laptop keeps its window');
      await laptop.context().close();
    }

    // ---- "turn sideways": once, on an upright phone ------------------------------------------------------
    {
      const page = await openIn(PHONE, 'screen=loading&role=solo&touch=1');
      const toast = () =>
        page.evaluate(() => {
          const node = document.querySelector('.nd-toast');
          return node.hidden ? '' : node.textContent;
        });
      await page.evaluate(() => window.__uiPreview.go('screen=race&role=solo&touch=1'));
      assert.match(await toast(), /Turn your phone sideways for a wider view/);
      await page.evaluate(() => window.__uiPreview.go('screen=setup&role=solo&touch=1'));
      await pause(3000);
      await page.evaluate(() => window.__uiPreview.go('screen=race&role=solo&touch=1'));
      assert.equal(await toast(), '', 'the hint shows once');
      await page.context().close();
      const sideways = await openIn(SIDEWAYS, 'screen=loading&role=solo&touch=1');
      await sideways.evaluate(() => window.__uiPreview.go('screen=race&role=solo&touch=1'));
      assert.equal(
        await sideways.evaluate(() => document.querySelector('.nd-toast').hidden),
        true,
        'no hint for a phone that is already sideways',
      );
      await sideways.context().close();
    }

    // ---- a long message: time to read it, the width of the phone, and gone when the race starts -----------
    {
      const HANDOVER =
        'You are hosting now. The race was called off because the host left. ' +
        'The cup standings are kept: Start runs this race again.';
      const page = await openIn(PHONE, 'screen=lobby&role=host&players=2&touch=1');
      await page.evaluate((text) => window.__uiPreview.set({ toast: text }), HANDOVER);
      await pause(4000);
      // The game clears its own copy after four seconds: that must not cut the message short.
      await page.evaluate(() => window.__uiPreview.set({ toast: null }));
      await pause(1500);
      const shown = await page.evaluate(() => {
        const node = document.querySelector('.nd-toast');
        const box = node.getBoundingClientRect();
        return { hidden: node.hidden, left: box.left, right: box.right, width: box.width, alert: node.className };
      });
      assert.equal(shown.hidden, false, 'still up after five seconds');
      assert.ok(shown.width > 300 && shown.left >= 0 && shown.right <= 390, `uses the phone's width: ${shown.width}`);
      assert.ok(!shown.alert.includes('alert'), 'not drawn as an alert');
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
      await page.evaluate(() => window.__uiPreview.go('screen=race&role=host&players=2&touch=1'));
      assert.ok(
        !(await page.textContent('.nd-toast')).includes('hosting now') ||
          (await page.evaluate(() => document.querySelector('.nd-toast').hidden)),
        'it does not hang over the race',
      );
      await page.context().close();
    }

    assert.deepEqual(errors, [], 'no console errors');
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
  console.log('ui-fixes: all checks passed');
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error.stack || error.message || error);
    process.exit(1);
  },
);
