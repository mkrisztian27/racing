// The friend journey in the REAL game, by pressing what a player sees: a host opens a room and shares the
// link, friends open the link and join, the host changes the race, removes someone, everyone races and
// comes back to the lobby. Also the ways it goes wrong: a dead link, a full room, arriving mid-race, the
// host leaving. Rooms run between tabs of one browser context (?transport=local), with no network.
//
//   node e2e/ui-real-friends.cjs [upright] [sideways] [window] [laptop] [norace]
//
// Screenshots of every step land in e2e/out/ui-real/<size>/friends-*.png. The full race (about four
// minutes on a shared machine) runs at the laptop size only; "norace" skips it.
//
// All tabs of one context share a device's storage, so they share its name and its rejoin token: the
// host's ban after removing someone therefore hits every tab. Each part that needs a fresh device uses a
// fresh context.

'use strict';

const assert = require('node:assert/strict');
const { run } = require('./lib/harness.cjs');
const L = require('./ui-real-lib.cjs');

const joinButton = (page) => page.getByRole('button', { name: 'Join', exact: true });
const option = (name) => `.nd-lobby .nd-seg__opt:has-text("${name}")`;
const checked = (page, selector) => page.locator(selector).first().getAttribute('aria-checked');

/** Waits until `check()` resolves to true. */
async function until(check, message, timeout = 10_000) {
  const end = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > end) assert.fail(message);
    await new Promise((done) => setTimeout(done, 100));
  }
}

async function closeHowTo(page) {
  await page.waitForSelector('.nd-how', { timeout: 10_000 });
  await L.press(page, 'text=Got it!');
  await page.waitForSelector('.nd-how', { state: 'detached' });
}

/** Opens a room by pressing the real button; returns the host page and the room code. */
async function openRoom(context, url, extra, problems, name = 'host') {
  const host = await L.openGame(context, url, extra, 'home', name, problems);
  await L.press(host, 'text=Race with friends');
  await L.waitForScreen(host, 'lobby');
  return { host, code: (await L.readState(host)).room.roomCode };
}

/** Opens the shared link and presses Join. */
async function joinByLink(context, url, code, extra, problems, name) {
  const guest = await L.openGame(context, url, { r: code, ...extra }, 'join', name, problems);
  await L.press(guest, joinButton(guest));
  return guest;
}

/** Home → lobby → link out → a friend joins → the host sets up the race → people come and go. */
async function lobbyJourney(browser, url, size, faults) {
  const problems = [];
  const context = await browser.newContext(L.SIZES[size]);
  // One size plays on a browser with neither a share sheet nor a clipboard (nor the old copy command).
  const bare = size === 'upright';
  if (bare) {
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'share', { value: undefined, configurable: true });
      Object.defineProperty(Navigator.prototype, 'clipboard', { value: undefined, configurable: true });
      Document.prototype.execCommand = () => false;
    });
  }
  try {
    // Two taps from the home screen to a link that has gone out.
    const host = await L.openGame(context, url, {}, 'home', 'host', problems);
    await L.look(host, size, 'friends-01-home', faults);
    await L.press(host, 'text=Race with friends');
    await L.waitForScreen(host, 'lobby');
    const opened = await L.readState(host);
    const code = opened.room.roomCode;
    assert.equal(opened.overlay, 'none', `${size}: nothing may cover the Share button of a new room`);
    assert.ok(opened.shareUrl.endsWith(`?r=${code}`), `share link lacks the code: ${opened.shareUrl}`);
    const onScreen = await host.locator('.nd-lobby__link').evaluate((node) => ({
      text: node.textContent,
      box: node.getBoundingClientRect().toJSON(),
      select: getComputedStyle(node).userSelect,
    }));
    assert.equal(onScreen.text, opened.shareUrl, 'the whole link is on the screen as text');
    assert.ok(onScreen.box.height > 0 && onScreen.box.bottom <= L.SIZES[size].viewport.height);
    assert.notEqual(onScreen.select, 'none', 'the link can be selected');
    await L.look(host, size, 'friends-02-lobby-new', faults);

    await L.press(host, 'text=Share link');
    if (bare) {
      // Nothing to share with: the link is marked and selected, ready for a copy by hand.
      await host.waitForSelector('.nd-lobby__link--pick');
      assert.equal(await host.evaluate(() => String(window.getSelection())), opened.shareUrl);
      await host.waitForSelector('.nd-toast:not([hidden])');
      assert.match(await host.textContent('.nd-toast'), /by hand/);
    } else {
      await host.waitForSelector('.nd-lobby button:has-text("Link copied!")');
      assert.equal(
        await host.evaluate(() => navigator.clipboard.readText()).catch(() => opened.shareUrl),
        opened.shareUrl,
      );
    }
    await L.shot(host, size, 'friends-03-shared');
    // The how-to card waits until the link has gone out, then shows once, with this device's controls.
    await host.waitForSelector('.nd-how', { timeout: 10_000 });
    const howTo = await host.textContent('.nd-how');
    if (!L.isPhone(size)) assert.match(howTo, /Shift or Space/);
    else assert.match(howTo, /left thumb/);
    await L.look(host, size, 'friends-04-howto', faults);
    await closeHowTo(host);
    assert.equal((await L.readState(host)).settings.seenHowTo, true);

    // A friend taps the link: the join card is already filled in, and one tap on Join is enough.
    const guest = await L.openGame(context, url, { r: code }, 'join', 'guest', problems);
    const card = await guest.evaluate(() => ({
      name: document.querySelector('.nd-join .nd-input').value,
      pilots: document.querySelectorAll('.nd-join .nd-pilot[aria-checked="true"]').length,
      code: document.querySelector('.nd-join .nd-code').textContent,
    }));
    assert.ok(card.name.trim().length >= 2, 'the name field comes filled in');
    assert.equal(card.pilots, 1, 'one pilot is already picked');
    assert.equal(card.code, code);
    await L.look(guest, size, 'friends-05-join', faults);

    // Turning the phone on the join card: the layout follows and a half-typed name survives.
    if (L.isPhone(size)) {
      const turned = size === 'upright' ? L.SIZES.sideways.viewport : L.SIZES.upright.viewport;
      await L.press(guest, '.nd-join .nd-input');
      await guest.keyboard.press('Control+A');
      await guest.keyboard.type('Half typ');
      await guest.setViewportSize(turned);
      await L.look(guest, size, 'friends-06-join-turned', faults);
      assert.equal(await guest.inputValue('.nd-join .nd-input'), 'Half typ');
      await guest.setViewportSize(L.SIZES[size].viewport);
      assert.equal(await guest.inputValue('.nd-join .nd-input'), 'Half typ');
      await guest.keyboard.type('ed');
    }
    await L.press(guest, joinButton(guest));
    await L.waitForScreen(guest, 'lobby');
    // (On a device of its own the guest would now get the how-to card; here it shares the host's storage,
    // where the card is already marked as seen. tests/ui-moments.test.ts covers that rule.)
    await host.waitForFunction(() => window.__nd.state().room.players.length === 2);

    // Both lobbies list both racers, with a face and a seat colour each, and mark the host.
    for (const [who, page] of [
      ['host', host],
      ['guest', guest],
    ]) {
      const seats = await page.evaluate(() =>
        [...document.querySelectorAll('.nd-seat[data-kind="human"]')].map((row) => ({
          name: row.querySelector('.nd-seat__name').textContent,
          face: row.querySelector('.nd-avatar svg') !== null,
          colour: getComputedStyle(row).borderLeftColor,
          host: !row.querySelector('.nd-seat__host').hidden,
          me: row.classList.contains('nd-seat--me'),
        })),
      );
      assert.equal(seats.length, 2, `${who} sees two racers`);
      assert.ok(
        seats.every((seat) => seat.face && seat.name.length > 0),
        `${who}: every racer has a name and a face`,
      );
      assert.notEqual(seats[0].colour, seats[1].colour, `${who}: seat colours differ`);
      assert.deepEqual(
        seats.map((seat) => seat.host),
        [true, false],
        `${who}: the first seat is marked as host`,
      );
      assert.deepEqual(
        seats.map((seat) => seat.me),
        who === 'host' ? [true, false] : [false, true],
      );
    }
    if (L.isPhone(size)) {
      assert.equal(
        (await L.readState(host)).room.players[1].name,
        'Half typed',
        'the name typed on the join card is used',
      );
    }

    // The host sets up the race; the guest sees every change at once and can change nothing.
    assert.equal(
      await guest.locator('.nd-lobby .nd-seg__opt:enabled, .nd-lobby .nd-track:enabled').count(),
      0,
      'a guest cannot change the race',
    );
    assert.equal(
      await guest.locator('.nd-lobby button:has-text("Start"):visible').count(),
      0,
      'a guest has no Start',
    );
    const changes = [
      ['.nd-lobby .nd-track:has-text("Halo Station")', (s) => s.track === 'orbital'],
      [option('Hyper'), (s) => s.speed === 'hyper'],
      [option('Hard'), (s) => s.cpu === 'hard' && s.fillCpu],
      [option('None'), (s) => !s.fillCpu],
      [option('Easy'), (s) => s.cpu === 'easy' && s.fillCpu],
      [option('Nebula Cup'), (s) => s.mode === 'cup'],
    ];
    for (const [selector, holds] of changes) {
      await L.press(host, selector);
      await until(
        async () => holds((await L.readState(guest)).room.settings),
        `the guest never got the change made with ${selector}`,
      );
      await until(
        async () => (await checked(guest, selector)) === 'true',
        `the guest's lobby does not show ${selector} as chosen`,
      );
      await L.press(host, option('Single race')); // a cup locks the track cards: back to a single race
    }
    await L.press(host, '.nd-lobby .nd-track:has-text("Halo Station")');
    await until(
      async () => (await checked(guest, '.nd-lobby .nd-track:has-text("Halo Station")')) === 'true',
      'track',
    );
    assert.equal(await checked(guest, '.nd-lobby .nd-track:has-text("Halo Station")'), 'true');
    await L.look(host, size, 'friends-07-lobby-host', faults);
    await L.look(guest, size, 'friends-08-lobby-guest', faults);

    // Turning the phone in the lobby loses nothing.
    if (L.isPhone(size)) {
      await host.setViewportSize(size === 'upright' ? L.SIZES.sideways.viewport : L.SIZES.upright.viewport);
      await L.look(host, size, 'friends-09-lobby-turned', faults);
      assert.equal((await L.readState(host)).room.players.length, 2);
      await host.setViewportSize(L.SIZES[size].viewport);
    }

    // A third racer joins; the second one leaves; the host removes the third.
    const third = await joinByLink(context, url, code, {}, problems, 'third');
    await L.waitForScreen(third, 'lobby');
    await host.waitForFunction(() => window.__nd.state().room.players.length === 3);
    await L.look(host, size, 'friends-10-lobby-three', faults);
    await L.press(guest, '.nd-lobby button:has-text("Leave")');
    await L.waitForScreen(guest, 'home');
    await host.waitForFunction(() => window.__nd.state().room.players.length === 2);
    assert.equal((await L.readState(guest)).toast, null, 'leaving by choice needs no message');
    // Removing is two steps: the seat's button only asks, by name; Cancel keeps the friend.
    await L.press(host, '.nd-seat button[aria-label^="Remove"]:visible');
    await host.waitForSelector('.nd-remove:not([hidden])');
    assert.match(await host.textContent('.nd-remove .nd-heading'), /^Remove .+\?$/);
    await L.look(host, size, 'friends-10b-remove-ask', faults);
    await L.press(host, '.nd-remove button:has-text("Cancel")');
    await host.waitForSelector('.nd-remove', { state: 'hidden' });
    assert.equal((await L.readState(host)).room.players.length, 2, 'Cancel removes nobody');
    assert.equal(await third.evaluate(() => window.__nd.phase), 'lobby');
    await L.press(host, '.nd-seat button[aria-label^="Remove"]:visible');
    await L.press(host, '.nd-remove button.nd-remove__yes');
    await L.waitForScreen(third, 'home');
    await third.waitForSelector('.nd-toast--alert:not([hidden])');
    assert.match(await third.textContent('.nd-toast'), /removed you/);
    await L.shot(third, size, 'friends-11-removed');
    await host.waitForFunction(() => window.__nd.state().room.players.length === 1);

    assert.deepEqual(problems, [], `${size}: the pages reported problems`);
  } finally {
    await context.close();
  }
}

/** A dead link, a host who leaves, a guest who reloads, a host whose page just goes away. */
async function troubleJourney(browser, url, size, faults) {
  const problems = [];
  const context = await browser.newContext(L.SIZES[size]);
  try {
    // A link whose room is gone: one sentence, and a way on.
    const lost = await L.openGame(context, url, { r: 'ZZZZZ' }, 'join', 'lost', problems);
    await L.press(lost, joinButton(lost));
    await lost.waitForSelector('.nd-join[data-stage="failed"]');
    assert.match(await lost.textContent('.nd-join__status'), /could not be found/);
    for (const label of ['Try again', 'Race solo', 'Home']) {
      assert.ok(
        await lost.locator(`.nd-join button:has-text("${label}")`).isVisible(),
        `"${label}" is offered`,
      );
    }
    await L.look(lost, size, 'friends-20-dead-link', faults);
    await L.press(lost, 'text=Try again');
    await lost.waitForSelector('.nd-join[data-stage="failed"]');
    await L.press(lost, '.nd-join button:has-text("Home")');
    await L.waitForScreen(lost, 'home');
    await lost.close();

    const { host, code } = await openRoom(context, url, {}, problems);
    await host.evaluate(() => window.__nd.actions.setSettings({ seenHowTo: true }));
    const guest = await joinByLink(context, url, code, {}, problems, 'guest');
    await L.waitForScreen(guest, 'lobby');

    // A guest who reloads the page is back in the room with the same link and one tap.
    await guest.reload();
    await L.waitForScreen(guest, 'join');
    await L.press(guest, joinButton(guest));
    await L.waitForScreen(guest, 'lobby');
    await host.waitForFunction(() => {
      const players = window.__nd.state().room.players;
      return players.length === 2 && players.every((p) => p.connected);
    });

    // The host leaves: the room goes on under the guest, who is told so and gets the Start button.
    const nowHosting = (page) =>
      page.waitForFunction(
        () => {
          const node = document.querySelector('.nd-toast');
          return !node.hidden && /You are hosting now/.test(node.textContent);
        },
        undefined,
        { timeout: 40_000 },
      );
    await L.press(host, '.nd-lobby button:has-text("Leave")');
    await nowHosting(guest);
    await L.waitForScreen(guest, 'lobby');
    await L.look(guest, size, 'friends-21-host-left', faults);
    assert.ok(await guest.locator('.nd-lobby button:has-text("Start")').isVisible(), 'the new host can start');

    // The host's page simply goes away (tab closed, phone locked).
    await L.press(host, 'text=Race with friends');
    await L.waitForScreen(host, 'lobby');
    const again = (await L.readState(host)).room.roomCode;
    const other = await joinByLink(context, url, again, {}, problems, 'other');
    await L.waitForScreen(other, 'lobby');
    await host.close();
    await nowHosting(other);
    await L.waitForScreen(other, 'lobby');

    assert.deepEqual(problems, [], `${size}: the pages reported problems`);
  } finally {
    await context.close();
  }
}

/** Eight racers fit in the lobby; the ninth is told the room is full. */
async function fullRoom(browser, url, size, faults) {
  const problems = [];
  const context = await browser.newContext(L.SIZES[size]);
  try {
    const { host, code } = await openRoom(context, url, {}, problems);
    await host.evaluate(() => window.__nd.actions.setSettings({ seenHowTo: true }));
    const names = [
      'Wolfgang Mmmmmmmm',
      'مرحبا بالعالم',
      '🚀🌟🛸 Zoom 🌈',
      '   ',
      '<b>Tag</b> & co',
      'Ǫ̴̛̀wwwwwwwwwwwww',
      'Ok',
    ];
    for (const [index, name] of names.entries()) {
      const guest = await L.openGame(context, url, { r: code }, 'join', `guest ${index}`, problems);
      await guest.fill('.nd-join .nd-input', name);
      await L.press(guest, joinButton(guest));
      await L.waitForScreen(guest, 'lobby');
    }
    await host.waitForFunction(() => window.__nd.state().room.players.length === 8);
    const shown = await host.evaluate(() =>
      [...document.querySelectorAll('.nd-seat[data-kind="human"] .nd-seat__name')].map((n) => n.textContent),
    );
    assert.equal(shown.length, 8);
    assert.ok(
      shown.every((name) => name.trim().length > 0),
      `a racer has no visible name: ${JSON.stringify(shown)}`,
    );
    assert.equal(await host.locator('.nd-seat b, .nd-seat i').count(), 0, 'a name is never parsed as markup');
    await L.look(host, size, 'friends-30-lobby-eight', faults);

    const ninth = await joinByLink(context, url, code, {}, problems, 'ninth');
    await ninth.waitForSelector('.nd-join[data-stage="failed"]');
    assert.match(await ninth.textContent('.nd-join__status'), /full/);
    await L.look(ninth, size, 'friends-31-full', faults);
    assert.deepEqual(problems, [], `${size}: the pages reported problems`);
  } finally {
    await context.close();
  }
}

/** Host and guest race (computer drivers at the wheel), see the results, and go back to the lobby. */
async function raceJourney(browser, url, size, faults) {
  const problems = [];
  const context = await browser.newContext(L.SIZES[size]);
  const drive = { laps: 1, cpu: 1, autopilot: 1 };
  try {
    const { host, code } = await openRoom(context, url, drive, problems);
    await host.evaluate(() => window.__nd.actions.setSettings({ seenHowTo: true }));
    const guest = await joinByLink(context, url, code, drive, problems, 'guest');
    await L.waitForScreen(guest, 'lobby');
    await L.press(host, '.nd-lobby button:has-text("Start race")');
    await Promise.all([L.waitForScreen(host, 'race', 90_000), L.waitForScreen(guest, 'race', 90_000)]);

    // Someone who arrives while the race is on waits in the lobby and is told so.
    const late = await joinByLink(context, url, code, drive, problems, 'late');
    await L.waitForScreen(late, 'lobby');
    assert.match(await late.textContent('.nd-lobby__waiting'), /race is on/i);
    await L.look(late, size, 'friends-40-arrived-mid-race', faults);

    await Promise.all([
      L.waitForScreen(host, 'results', 420_000),
      L.waitForScreen(guest, 'results', 420_000),
    ]);
    for (const [who, page] of [
      ['host', host],
      ['guest', guest],
    ]) {
      const rows = await page.evaluate(() =>
        [...document.querySelectorAll('.nd-result')].map((row) =>
          row.textContent.replace(/\s+/g, ' ').trim(),
        ),
      );
      assert.equal(rows.length, 3, `${who}: two racers and a computer driver: ${JSON.stringify(rows)}`);
      assert.match(rows[0], /^1st/);
      assert.ok(
        rows.every((row) => /\d:\d\d\.\d/.test(row) || /Did not finish/.test(row)),
        `${who}: every row has a time`,
      );
      assert.equal(await page.locator('.nd-result--me').count(), 1, `${who}: my own row is marked`);
    }
    assert.ok(await guest.locator('.nd-results .nd-waiting').isVisible(), 'the guest waits for the host');
    assert.equal(await guest.locator('.nd-results button:has-text("Race again"):visible').count(), 0);
    await L.look(host, size, 'friends-41-results-host', faults);
    await L.look(guest, size, 'friends-42-results-guest', faults);

    await L.press(host, '.nd-results button:has-text("Back to lobby")');
    await Promise.all([L.waitForScreen(host, 'lobby'), L.waitForScreen(guest, 'lobby')]);
    await late.waitForFunction(() =>
      /Waiting for the host/.test(document.querySelector('.nd-lobby__waiting').textContent),
    );
    assert.equal((await L.readState(host)).room.players.length, 3);
    assert.deepEqual(problems, [], `${size}: the pages reported problems`);
  } finally {
    await context.close();
  }
}

run(async ({ browser, url }) => {
  const faults = [];
  const sizes = L.pickSizes();
  for (const size of sizes) {
    await lobbyJourney(browser, url, size, faults);
    console.log(`${size}: home → lobby → link → join → settings → leave and remove: ok`);
    await troubleJourney(browser, url, size, faults);
    console.log(`${size}: dead link, reload, host leaving: ok`);
  }
  if (sizes.includes('sideways')) {
    await fullRoom(browser, url, 'sideways', faults);
    console.log('sideways: eight racers fit, the ninth is turned away: ok');
  }
  if (sizes.includes('laptop') && !process.argv.includes('norace')) {
    await raceJourney(browser, url, 'laptop', faults);
    console.log('laptop: race → results → back to the lobby: ok');
  }
  L.report(faults, 'layout faults (see e2e/out/ui-real)');
});
