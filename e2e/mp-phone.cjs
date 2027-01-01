// A phone-sized guest with a laptop-sized host: every button on every screen can be reached with a thumb,
// and there is always a way to the race menu (and out of the race) — as a player and as a spectator.
//
//   node e2e/mp-phone.cjs            both phone sizes: 750x340 (held sideways) and 390x664 (upright)
//   node e2e/mp-phone.cjs 750x340    one size
//
// Pages of one touch-screen browser context talk through the same-browser transport; the host's page is
// sized like a laptop. The real scenes are drawn (small), because what is on the screen is the point here.
// Pictures go to e2e/out/mp-phone-<size>-<screen>.png.

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, readState, readRace, waitForRaceTime, act, readErrors, setHidden } = require('./lib/game.cjs');
const { waitStates, sleep } = require('./lib/mp.cjs');

const SIZES = process.argv.filter((a) => /^\d+x\d+$/.test(a));
const ALL = SIZES.length > 0 ? SIZES : ['750x340', '390x664'];
const FLAGS = { transport: 'local', mute: 1, skipintro: 1, laps: 1, cpu: 1, autopilot: 1, speed: 'hyper', quality: 'low' };

/**
 * Every button a player can see must be inside the screen and on top (a tap on its middle reaches it).
 * Returns the labels of the buttons found; fails listing those that cannot be reached.
 */
async function reachable(page, what) {
  const found = await page.evaluate(() => {
    const out = [];
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (const b of document.querySelectorAll('button, [role="button"], [role="radio"], input, select, a[href]')) {
      const style = getComputedStyle(b);
      const box = b.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || style.visibility === 'hidden' || style.display === 'none' || b.disabled) continue;
      if (b.closest('[hidden], [aria-hidden="true"], [inert]')) continue;
      const label = (b.innerText || b.getAttribute('aria-label') || b.className || b.tagName).toString().trim().split('\n')[0].slice(0, 40);
      let problem = '';
      // A button further down a list that scrolls is reachable by scrolling to it.
      b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = b.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (r.left < -1 || r.top < -1 || r.right > w + 1 || r.bottom > h + 1) problem = `outside the screen (${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} on ${w}x${h})`;
      else {
        const top = document.elementFromPoint(cx, cy);
        if (!top || !(top === b || b.contains(top) || top.contains(b))) problem = `covered by ${top ? top.className || top.tagName : 'nothing'}`;
        else if (Math.min(r.width, r.height) < 24) problem = `too small to tap (${Math.round(r.width)}x${Math.round(r.height)})`;
      }
      out.push({ label, problem });
    }
    return out;
  });
  const bad = found.filter((b) => b.problem);
  assert.deepEqual(bad.map((b) => `${b.label}: ${b.problem}`), [], `${what}: buttons that cannot be reached`);
  return found.map((b) => b.label);
}

/** The touch controls a player can see right now, by class. */
function touchButtons(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.nd-touch .nd-tbtn, .nd-touch [class*="nd-t"]')]
      .filter((e) => {
        const box = e.getBoundingClientRect();
        const style = getComputedStyle(e);
        return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      })
      .map((e) => e.className.toString().split(' ').find((c) => c.startsWith('nd-t') && c !== 'nd-tbtn') || e.className),
  );
}

async function onePhone({ browser, url }, size) {
  const [width, height] = size.split('x').map(Number);
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  const problems = [];
  const shot = (page, name) => page.screenshot({ path: path.join(OUT_DIR, `mp-phone-${size}-${name}.png`) });
  const open = async (name) => {
    const page = await context.newPage();
    page.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));
    return page;
  };
  try {
    // ---- a laptop-sized host opens a cup; the phone joins by the link
    const host = await open('host');
    await host.setViewportSize({ width: 960, height: 540 });
    await host.goto(gameUrl(url, FLAGS));
    await waitForScreen(host, 'home');
    await act(host, 'setProfile', { name: 'Laptop' });
    await act(host, 'createRoom');
    await waitForScreen(host, 'lobby', 40_000);
    await act(host, 'setRaceSettings', { mode: 'cup' });
    const code = (await readState(host)).room.roomCode;

    const phone = await open('phone');
    await phone.goto(gameUrl(url, { ...FLAGS, r: code }));
    await waitForScreen(phone, 'join');
    await act(phone, 'setProfile', { name: 'Phone' });
    const joinButtons = await reachable(phone, `${size} join card`);
    await shot(phone, 'join');
    // A real tap on the button that joins.
    const join = phone.getByRole('button', { name: /join/i }).filter({ visible: true }).first();
    await join.tap({ timeout: 10_000 });
    await waitForScreen(phone, 'lobby', 40_000);
    // A first visit: the how-to card is up. It must fit the phone, and one tap puts it away.
    if ((await readState(phone)).overlay === 'howto') {
      await reachable(phone, `${size} how-to card`);
      await shot(phone, 'howto');
      await phone.getByRole('button', { name: 'Got it!' }).filter({ visible: true }).first().tap({ timeout: 10_000 });
      await phone.waitForFunction(() => window.__nd.state().overlay === 'none', null, { timeout: 10_000 });
    }
    const lobbyButtons = await reachable(phone, `${size} lobby`);
    assert.ok(lobbyButtons.some((l) => /leave/i.test(l)), `the lobby has a Leave button: ${lobbyButtons.join(' | ')}`);
    await shot(phone, 'lobby');
    console.log(`[${size}] join card: ${joinButtons.join(' | ')}`);
    console.log(`[${size}] lobby: ${lobbyButtons.join(' | ')}`);

    // ---- race 1: the phone is a player
    await act(host, 'startRace');
    for (const page of [host, phone]) await waitForScreen(page, 'race', 180_000);
    await waitForRaceTime(phone, 1.5, 90_000);
    const racing = await touchButtons(phone);
    assert.ok(racing.includes('nd-tbtn-pause'), `a pause button while racing: ${racing.join(', ')}`);
    assert.ok(racing.length >= 4, `driving buttons while racing: ${racing.join(', ')}`);
    await reachable(phone, `${size} race`);
    await shot(phone, 'race');

    // A thumb that is down when the page is hidden is never reported as lifted: the button must be let go.
    const drift = await phone.locator('.nd-tbtn-drift').boundingBox();
    const cdp = await context.newCDPSession(phone);
    const point = { x: Math.round(drift.x + drift.width / 2), y: Math.round(drift.y + drift.height / 2), id: 7 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await phone.waitForFunction(() => document.querySelector('.nd-tbtn-drift').classList.contains('is-down'), null, { timeout: 5000 });
    await setHidden(phone, true);
    await sleep(100);
    assert.equal(
      await phone.evaluate(() => document.querySelectorAll('.nd-touch .is-down').length),
      0,
      'a button held when the page is hidden is let go',
    );
    await setHidden(phone, false);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await cdp.detach();
    // The phone is turned: the steering zone is laid out for the new screen, and back again.
    const zoneBox = () =>
      phone.evaluate(() => {
        const zone = [...document.querySelectorAll('.nd-touch *')].find((e) => /zone/.test(e.className.toString()));
        const r = zone.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: window.innerWidth, h: window.innerHeight };
      });
    await phone.setViewportSize({ width: height, height: width });
    await phone.waitForFunction(
      () => {
        const zone = [...document.querySelectorAll('.nd-touch *')].find((e) => /zone/.test(e.className.toString()));
        const r = zone.getBoundingClientRect();
        return r.width > 40 && r.height > 40 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1 && r.right <= window.innerWidth * 0.75;
      },
      null,
      { timeout: 5000 },
    ).catch(async () => assert.fail(`the steering zone does not fit the turned screen: ${JSON.stringify(await zoneBox())}`));
    await phone.setViewportSize({ width, height });
    await sleep(300);
    const zone = await zoneBox();
    assert.ok(zone.right <= zone.w + 1 && zone.bottom <= zone.h + 1 && zone.bottom > zone.h * 0.6, `the steering zone fits the screen again: ${JSON.stringify(zone)}`);

    // The pause button opens the race menu; the race goes on underneath (nobody can stop a shared race).
    await phone.locator('.nd-tbtn-pause').tap({ timeout: 10_000 });
    await phone.waitForFunction(() => window.__nd.state().overlay === 'pause', null, { timeout: 10_000 });
    const menu = await reachable(phone, `${size} race menu`);
    assert.ok(menu.some((l) => /leave race/i.test(l)), `the race menu has "Leave race": ${menu.join(' | ')}`);
    await shot(phone, 'race-menu');
    console.log(`[${size}] race menu: ${menu.join(' | ')}`);
    const resume = phone.getByRole('button', { name: /resume|back to the race|continue/i }).filter({ visible: true }).first();
    if ((await resume.count()) > 0) await resume.tap({ timeout: 10_000 });
    else await act(phone, 'setOverlay', 'none');
    await phone.waitForFunction(() => window.__nd.state().overlay === 'none', null, { timeout: 10_000 });

    // ---- a second phone arrives during the race: it will watch the rest of the cup
    const watcher = await open('watcher');
    await watcher.goto(gameUrl(url, { ...FLAGS, r: code }));
    await waitForScreen(watcher, 'join');
    await act(watcher, 'setProfile', { name: 'Watcher' });
    await act(watcher, 'joinRoom', code);
    await waitForScreen(watcher, 'lobby', 40_000);
    await reachable(watcher, `${size} lobby during a race`);
    await shot(watcher, 'lobby-during-race');

    for (const page of [host, phone]) await waitForScreen(page, 'results', 300_000);
    const resultButtons = await reachable(phone, `${size} results`);
    assert.ok(resultButtons.some((l) => /leave/i.test(l)), `the results have a Leave button: ${resultButtons.join(' | ')}`);
    assert.deepEqual(await touchButtons(phone), [], 'no driving buttons on the results');
    await shot(phone, 'results');
    console.log(`[${size}] results: ${resultButtons.join(' | ')}`);

    // ---- the draft on the phone
    await act(host, 'advance');
    await waitForScreen(phone, 'draft', 30_000);
    await sleep(300);
    const draftButtons = await reachable(phone, `${size} draft`);
    await shot(phone, 'draft');
    console.log(`[${size}] draft: ${draftButtons.join(' | ')}`);
    // Let the draft run its course (every pick is made by the clock after 8 s at most).
    const started = Date.now();
    for (;;) {
      const s = await readState(host);
      if (s.screen !== 'draft') break;
      const draft = s.room.cup.draft;
      if (!draft || draft.turn >= draft.order.length) await act(host, 'advance');
      else if (draft.order[draft.turn] === s.myPlayerId) await act(host, 'pickUpgrade', draft.cards.findIndex((c) => c.takenBy === null));
      else if (draft.order[draft.turn] === (await readState(phone)).myPlayerId) {
        // A real tap on the first card that can be taken.
        const card = phone.locator('button:not([disabled])').filter({ hasText: /./ }).filter({ visible: true });
        const before = draft.turn;
        const labels = await card.allInnerTexts();
        const index = labels.findIndex((l) => !/leave|settings|how to|sound/i.test(l));
        if (index >= 0) await card.nth(index).tap({ timeout: 5000 }).catch(() => {});
        await sleep(400);
        const now = (await readState(host)).room.cup.draft;
        if (now && now.turn === before) await act(phone, 'pickUpgrade', draft.cards.findIndex((c) => c.takenBy === null));
      }
      await sleep(250);
      assert.ok(Date.now() - started < 90_000, 'the draft does not finish');
    }

    // ---- race 2: the second phone watches
    for (const page of [host, phone, watcher]) await waitForScreen(page, 'race', 180_000);
    await waitForRaceTime(watcher, 1.5, 90_000);
    const watching = await readRace(watcher);
    assert.equal(watching.myKart, -1, 'someone who joined after the cup began watches');
    const spectator = await touchButtons(watcher);
    assert.deepEqual(spectator, ['nd-tbtn-pause'], `a spectator has the pause button and nothing to drive with: ${spectator.join(', ')}`);
    await reachable(watcher, `${size} watching`);
    await shot(watcher, 'watching');
    await watcher.locator('.nd-tbtn-pause').tap({ timeout: 10_000 });
    await watcher.waitForFunction(() => window.__nd.state().overlay === 'pause', null, { timeout: 10_000 });
    const watcherMenu = await reachable(watcher, `${size} race menu while watching`);
    assert.ok(watcherMenu.some((l) => /leave race/i.test(l)), `a spectator can leave: ${watcherMenu.join(' | ')}`);
    await shot(watcher, 'watching-menu');
    await watcher.getByRole('button', { name: /leave race/i }).filter({ visible: true }).first().tap({ timeout: 10_000 });
    await waitForScreen(watcher, 'home', 20_000);
    await reachable(watcher, `${size} home`);
    await waitStates([host, phone], (all) => all.every((s) => !s.room.players.some((p) => p.name === 'Watcher' && p.connected)), 20_000, 'the spectator has left');
    console.log(`[${size}] spectator: pause button, race menu (${watcherMenu.join(' | ')}), left by "Leave race"`);

    // The player leaves through the race menu too.
    await phone.locator('.nd-tbtn-pause').tap({ timeout: 10_000 });
    await phone.waitForFunction(() => window.__nd.state().overlay === 'pause', null, { timeout: 10_000 });
    await phone.getByRole('button', { name: /leave race/i }).filter({ visible: true }).first().tap({ timeout: 10_000 });
    await waitForScreen(phone, 'home', 20_000);
    assert.equal((await readState(phone)).joinCode, null, 'a room left on purpose is not offered again');
    await shot(phone, 'home');

    for (const page of [host, phone, watcher]) assert.deepEqual(await readErrors(page), [], 'the game recorded problems');
    assert.deepEqual(problems, [], 'the pages reported problems');
  } finally {
    await context.close().catch(() => {});
  }
}

run(async (env) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const size of ALL) await onePhone(env, size);
});
