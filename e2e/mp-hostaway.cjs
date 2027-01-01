// The most common evening: the host opens a room on a phone, shares the link and stays in the chat app. The
// phone puts the page to sleep; the friend taps the link at once.
//
//   node e2e/mp-hostaway.cjs local [seconds]    pages of one browser, same-browser transport
//   node e2e/mp-hostaway.cjs peer  [seconds]    a browser per player, the public broker, real connections
//
//   - the host's page stands still (a busy loop stands in for a sleeping phone): the friend reads that the
//     host's page is asleep, keeps waiting, and is in by himself within seconds of the host's return;
//   - peer only: the host's device loses its network instead, so that the broker forgets the room: the same.
//
// `seconds` is how long the host sleeps (default 30; more than 20 was once too long).

'use strict';

const assert = require('node:assert/strict');
const { run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, readState, readErrors, act } = require('./lib/game.cjs');
const { MODE, flags, createPlayers, sleep } = require('./lib/mp.cjs');

const SLEEP_S = Number(process.argv.find((a) => /^\d+$/.test(a)) || 30);

const cardText = (page) => page.locator('.nd-join__status').innerText();

async function openLink(players, name, code) {
  const page = await players.newPage(name, MODE === 'peer' ? { context: { viewport: { width: 320, height: 568 } } } : {});
  await page.goto(gameUrl(players.site, flags({ r: code })));
  await waitForScreen(page, 'join');
  await act(page, 'setProfile', { name });
  return page;
}

/** Waits for the friend to be in; returns the ms since `since`. */
async function getsIn(page, since, limit) {
  await waitForScreen(page, 'lobby', limit);
  return Date.now() - since;
}

async function main({ browser, url }) {
  const players = await createPlayers(browser, url);
  try {
    const { host, code } = await players.openRoom('Hosty', { mode: 'single', track: 'megacity' });
    assert.match(await host.locator('.nd-lobby__hint').innerText(), /come back here/);

    // ---- asleep, with the connection to the broker still up
    let wokeAt = 0;
    const ann = await openLink(players, 'Ann', code);
    const asleep = host
      .evaluate((ms) => {
        const until = Date.now() + ms;
        while (Date.now() < until) {
          // a phone that shows another app: nothing runs
        }
      }, SLEEP_S * 1000)
      .then(() => (wokeAt = Date.now()));
    await act(ann, 'joinRoom', code);
    await sleep(13_000);
    const text = await cardText(ann);
    if (MODE === 'peer') assert.match(text, /asleep/, `after 13 s: ${text}`);
    assert.match(text, /come back to the game|Waiting for the host/);
    assert.equal(await ann.getByRole('button', { name: 'Cancel' }).isVisible(), true, 'there is a way to stop');
    const wide = await ann.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(wide <= 0, 'the sentence fits on a narrow phone');
    await asleep;
    const ms = await getsIn(ann, wokeAt, 30_000);
    console.log(`[${MODE}] the host slept ${SLEEP_S} s; "${text}"; Ann was in ${ms} ms after the host woke`);

    // ---- the host's device drops out of the network: the broker forgets the room
    if (MODE === 'peer') {
      await host.context().setOffline(true);
      await sleep(3000);
      const bo = await openLink(players, 'Bo', code);
      await act(bo, 'joinRoom', code);
      await sleep(16_000);
      const told = await cardText(bo);
      assert.match(told, /come back to the game/, `after 16 s: ${told}`);
      await host.context().setOffline(false);
      const back = await getsIn(bo, Date.now(), 30_000);
      console.log(`[${MODE}] the host was offline; "${told}"; Bo was in ${back} ms after it was back`);
      assert.deepEqual(await readErrors(bo), []);
    }
    const names = (await readState(host)).room.players.map((p) => p.name);
    assert.ok(names.includes('Ann'), `the host sees Ann: ${names}`);
    for (const page of [host, ann]) assert.deepEqual(await readErrors(page), [], 'the game recorded problems');
  } finally {
    await players.close();
  }
}

run(main);
