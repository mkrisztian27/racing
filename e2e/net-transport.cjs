// Browser test of the transports (src/net/transport) through the bench page in tools/net-test.
//
//   local: two pages of ONE browser context talk over BroadcastChannel.
//   peer:  two SEPARATE browsers meet through the real public PeerJS broker and talk over WebRTC.
//
// Usage: node e2e/net-transport.cjs [--local-only] [--require-peer]
//   Without --require-peer, a broker that cannot be reached skips the peer part (and says so loudly).
// Screenshots land in e2e/out/.

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'e2e', 'out');
const BENCH_PATH = '/tools/net-test/index.html';
const VIEWPORT = { width: 640, height: 420 };
const COUNT = 200;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRTUVWXY346789';

const args = new Set(process.argv.slice(2));

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** The Vite dev server, rooted at the repository so that the bench page can import from src/ with "@/". */
async function startDevServer() {
  const { createServer } = await import('vite');
  const server = await createServer({
    root: ROOT,
    configFile: path.join(ROOT, 'vite.config.ts'),
    // node_modules is shared between checkouts: keep this server's dependency cache to itself.
    cacheDir: path.join(OUT_DIR, '.vite-net-test'),
    logLevel: 'error',
    clearScreen: false,
    // Bundled before the first page load; otherwise Vite reloads the page when it discovers PeerJS.
    optimizeDeps: { entries: ['tools/net-test/index.html'], include: ['peerjs'] },
    server: { host: '127.0.0.1', port: await freePort(), strictPort: true, hmr: false, watch: null },
  });
  await server.listen();
  const { port } = server.httpServer.address();
  return { url: `http://127.0.0.1:${port}${BENCH_PATH}`, close: () => server.close() };
}

function randomCode() {
  let code = '';
  for (let i = 0; i < 5; i++)
    code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
  return code;
}

const range = (count, from = 0, tag = null) =>
  Array.from({ length: count }, (_, i) => (tag === null ? from + i : `${tag}${i}`));

/** Opens the bench in a new page of `context` and records anything the page complains about. */
async function openBench(context, url, problems, name) {
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`${name}: console error: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`${name}: uncaught error: ${error.message}`));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.__t), null, { polling: 50, timeout: 20_000 });
  return page;
}

const bench = {
  host: (page, kind, code) =>
    page.evaluate(([k, c]) => window.__t.host(k, c ?? undefined), [kind, code ?? null]),
  join: (page, kind, code) => page.evaluate(([k, c]) => window.__t.join(k, c), [kind, code]),
  send: (page, link, channel, data) =>
    page.evaluate(([l, c, d]) => window.__t.send(l, c, d), [link, channel, data]),
  burst: (page, link, count, tag, from) =>
    page.evaluate(([l, n, t, f]) => window.__t.burst(l, n, t, f), [link, count, tag, from]),
  summary: (page, link) => page.evaluate((l) => window.__t.summary(l), link),
  closeLink: (page, link) => page.evaluate((l) => window.__t.closeLink(l), link),
  closeRoom: (page) => page.evaluate(() => window.__t.closeRoom()),
  /** Waits until `test(summary, extra)` holds for a link; polled on a timer, never on frames. */
  until: (page, link, test, extra, what, timeout = 10_000) =>
    page
      .waitForFunction(
        ([l, source, x]) => {
          const summary = window.__t.summary(l);
          return summary !== null && new Function('s', 'x', `return (${source})(s, x)`)(summary, x);
        },
        [link, test.toString(), extra ?? null],
        { polling: 50, timeout },
      )
      .catch(() => assert.fail(`timed out waiting for ${what}`)),
};

const received = (s, n) => s.texts.reliable.length >= n && s.numbers.fast.length >= n;
const closed = (s) => s.closes.length > 0;

/** Both pages send 200 ordered texts and 200 binary packets to each other at the same time. */
async function exchange(hostPage, hostLink, guestPage, guestLink, { lossy }) {
  await Promise.all([
    bench.burst(hostPage, hostLink, COUNT, 'h', 1000),
    bench.burst(guestPage, guestLink, COUNT, 'g', 0),
  ]);
  const enough = lossy ? Math.floor(COUNT * 0.9) : COUNT;
  const done = (s, n) => s.texts.reliable.length >= n[0] && s.numbers.fast.length >= n[1];
  await bench.until(hostPage, hostLink, done, [COUNT, enough], 'the host to receive the burst');
  await bench.until(guestPage, guestLink, done, [COUNT, enough], 'the guest to receive the burst');
  if (lossy) await hostPage.waitForTimeout(300); // stragglers on the lossy channel

  const atHost = await bench.summary(hostPage, hostLink);
  const atGuest = await bench.summary(guestPage, guestLink);
  assert.deepEqual(
    atHost.texts.reliable,
    range(COUNT, 0, 'g'),
    'reliable texts at the host: complete and in order',
  );
  assert.deepEqual(
    atGuest.texts.reliable,
    range(COUNT, 0, 'h'),
    'reliable texts at the guest: complete and in order',
  );
  for (const [side, summary, from] of [
    ['host', atHost, 0],
    ['guest', atGuest, 1000],
  ]) {
    const numbers = summary.numbers.fast;
    if (lossy) {
      assert.ok(numbers.length >= enough, `${side}: only ${numbers.length} of ${COUNT} fast packets arrived`);
      assert.equal(new Set(numbers).size, numbers.length, `${side}: a fast packet arrived twice`);
      assert.ok(
        numbers.every((n) => n >= from && n < from + COUNT),
        `${side}: a fast packet was damaged`,
      );
    } else {
      assert.deepEqual(numbers, range(COUNT, from), `${side}: fast packets complete and in order`);
    }
    assert.deepEqual(summary.texts.fast, [], `${side}: nothing else on the fast channel`);
    assert.deepEqual(summary.numbers.reliable, [], `${side}: nothing else on the reliable channel`);
  }
  return { atHost, atGuest };
}

/** Text on the fast channel and bytes on the reliable one keep their channel and their type. */
async function exchangeOddOnes(fromPage, fromLink, toPage, toLink) {
  const before = await bench.summary(toPage, toLink);
  await bench.send(fromPage, fromLink, 'reliable', 4242);
  await bench.send(fromPage, fromLink, 'fast', 'fast text');
  await bench.until(
    toPage,
    toLink,
    (s, x) => s.numbers.reliable.length > x[0] && s.texts.fast.length > x[1],
    [before.numbers.reliable.length, before.texts.fast.length],
    'reliable bytes and fast text',
  );
  const after = await bench.summary(toPage, toLink);
  assert.equal(after.numbers.reliable.at(-1), 4242);
  assert.equal(after.texts.fast.at(-1), 'fast text');
}

/** A guest says "bye" and closes at once: the host must get the message, then exactly one close. */
async function goodbye(guestPage, guestLink, hostPage, hostLink) {
  await guestPage.evaluate((l) => {
    window.__t.send(l, 'reliable', 'bye');
    window.__t.closeLink(l);
  }, guestLink);
  await bench.until(hostPage, hostLink, closed, null, 'the host to see the guest leave', 5000);
  await hostPage.waitForTimeout(150);
  const atHost = await bench.summary(hostPage, hostLink);
  const atGuest = await bench.summary(guestPage, guestLink);
  assert.equal(atHost.texts.reliable.at(-1), 'bye', 'the goodbye sent just before close() arrived');
  assert.deepEqual(atHost.closes, ['remote']);
  assert.deepEqual(atGuest.closes, ['local']);
  assert.equal(atHost.open, false);
}

async function testLocal(browser, url, problems) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  try {
    const hostPage = await openBench(context, url, problems, 'local host');
    const guestPage = await openBench(context, url, problems, 'local guest');

    const room = await bench.host(hostPage, 'local');
    assert.equal(room.ok, true, `hosting failed: ${room.message}`);
    assert.match(room.code, /^[ABCDEFGHJKMNPQRTUVWXY346789]{5}$/);
    const joined = await bench.join(guestPage, 'local', room.code);
    assert.equal(joined.ok, true, `joining failed: ${joined.message}`);
    await hostPage.waitForFunction(() => window.__t.linkCount() === 1, null, { polling: 50, timeout: 5000 });

    await exchange(hostPage, 0, guestPage, joined.link, { lossy: false });
    await exchangeOddOnes(hostPage, 0, guestPage, joined.link);
    await exchangeOddOnes(guestPage, joined.link, hostPage, 0);
    console.log(`  local: room ${room.code}, ${COUNT} reliable + ${COUNT} fast each way, in order`);

    const missing = await bench.join(guestPage, 'local', randomCode());
    assert.equal(missing.ok, false);
    assert.equal(missing.kind, 'room-not-found');
    assert.ok(missing.ms > 1200 && missing.ms < 3000, `unknown room took ${missing.ms} ms`);
    console.log(`  local: unknown room -> room-not-found after ${missing.ms} ms`);

    const clash = await bench.host(guestPage, 'local', room.code);
    assert.equal(clash.ok, false, 'a second host must not get a code that is in use');
    assert.equal(clash.kind, 'closed');

    const leaverPage = await openBench(context, url, problems, 'local leaver');
    const leaver = await bench.join(leaverPage, 'local', room.code);
    assert.equal(leaver.ok, true);
    await hostPage.waitForFunction(() => window.__t.linkCount() === 2, null, { polling: 50, timeout: 5000 });
    await goodbye(leaverPage, leaver.link, hostPage, 1);
    await leaverPage.close();
    console.log('  local: "bye" then close() -> the host got the message and one close');

    const beforeClose = Date.now();
    await guestPage.close();
    await bench.until(hostPage, 0, closed, null, 'the host to notice the closed guest page', 5000);
    await hostPage.waitForTimeout(150);
    const afterGuestLeft = await bench.summary(hostPage, 0);
    assert.deepEqual(afterGuestLeft.closes, ['remote'], 'onClose fired exactly once');
    console.log(`  local: guest page closed -> host onClose within ${Date.now() - beforeClose} ms`);

    await hostPage.screenshot({ path: path.join(OUT_DIR, 'net-transport-local.png') });

    // The host page is reloaded and re-opens the same code; a guest can join it again.
    await hostPage.reload({ waitUntil: 'load' });
    await hostPage.waitForFunction(() => Boolean(window.__t), null, { polling: 50, timeout: 20_000 });
    const reopened = await bench.host(hostPage, 'local', room.code);
    assert.equal(reopened.ok, true, `re-opening failed: ${reopened.message}`);
    assert.equal(reopened.code, room.code);
    const returningPage = await openBench(context, url, problems, 'local returning guest');
    const returned = await bench.join(returningPage, 'local', room.code);
    assert.equal(returned.ok, true, `joining the re-opened room failed: ${returned.message}`);
    console.log(`  local: host(${room.code}) re-opened after a reload and took a guest`);
  } finally {
    await context.close();
  }
}

async function testPeer(hostBrowser, guestBrowser, url, problems) {
  const hostContext = await hostBrowser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  const guestContext = await guestBrowser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  try {
    // Lets the test cut the host's broker socket: every WebSocket the page opens to another machine is kept
    // in a list (the dev server's own socket is not).
    await hostContext.addInitScript(() => {
      const sockets = (window.__sockets = []);
      window.WebSocket = class extends window.WebSocket {
        constructor(...parameters) {
          super(...parameters);
          if (new URL(this.url).host !== location.host) sockets.push(this);
        }
      };
    });
    const hostPage = await openBench(hostContext, url, problems, 'peer host');
    const room = await bench.host(hostPage, 'peer');
    if (!room.ok && room.kind === 'signaling' && !args.has('--require-peer')) {
      console.log(`  peer: SKIPPED, the public broker cannot be reached from here (${room.message})`);
      problems.length = 0;
      return 'skipped';
    }
    assert.equal(room.ok, true, `hosting failed: ${room.kind} ${room.message}`);
    console.log(`  peer: room ${room.code} registered with the broker in ${room.ms} ms`);

    const guestPage = await openBench(guestContext, url, problems, 'peer guest');
    const joined = await bench.join(guestPage, 'peer', room.code.toLowerCase());
    assert.equal(joined.ok, true, `joining failed: ${joined.kind} ${joined.message}`);
    await hostPage.waitForFunction(() => window.__t.linkCount() === 1, null, { polling: 50, timeout: 5000 });
    console.log(`  peer: guest in a separate browser joined in ${joined.ms} ms`);

    // The lossy channel comes up a moment after the link: wait for it, so the burst measures that channel.
    const native = (s) => s.diagnostics.fastIsNative;
    await bench.until(hostPage, 0, native, null, 'the lossy channel to open at the host', 8000);
    await bench.until(guestPage, joined.link, native, null, 'the lossy channel to open at the guest', 8000);

    const { atHost, atGuest } = await exchange(hostPage, 0, guestPage, joined.link, { lossy: true });
    for (const [side, summary] of [
      ['host', atHost],
      ['guest', atGuest],
    ]) {
      const d = summary.diagnostics;
      assert.deepEqual(
        d.fastChannel,
        { state: 'open', negotiated: true, id: 100, ordered: false, maxRetransmits: 0 },
        `${side}: the fast channel is the negotiated, unordered, no-retransmit one`,
      );
      assert.equal(d.sent.fastNative, COUNT, `${side}: every fast packet left on the lossy channel`);
      assert.equal(d.sent.fastFallback, 0, `${side}: no fast packet used the reliable channel`);
      assert.equal(
        d.received.fastNative,
        summary.numbers.fast.length,
        `${side}: fast packets arrived on the lossy channel`,
      );
      assert.equal(d.received.fastFallback, 0);
      assert.equal(d.received.reliable, COUNT);
    }
    await exchangeOddOnes(hostPage, 0, guestPage, joined.link);
    await exchangeOddOnes(guestPage, joined.link, hostPage, 0);
    console.log(
      `  peer: ${COUNT} reliable each way in order; fast ${atHost.numbers.fast.length}/${COUNT} and ` +
        `${atGuest.numbers.fast.length}/${COUNT} over channel id 100 (unordered, maxRetransmits 0)`,
    );

    // A guest that never opens the lossy channel: fast data must still arrive, over the reliable channel.
    const plainPage = await openBench(guestContext, `${url}?fast=0`, problems, 'peer guest without fast');
    const plain = await bench.join(plainPage, 'peer', room.code);
    assert.equal(plain.ok, true, `joining without the lossy channel failed: ${plain.kind} ${plain.message}`);
    await hostPage.waitForFunction(() => window.__t.linkCount() === 2, null, { polling: 50, timeout: 5000 });
    const fallback = await exchange(hostPage, 1, plainPage, plain.link, { lossy: false });
    assert.equal(fallback.atHost.diagnostics.fastIsNative, false);
    assert.equal(fallback.atHost.diagnostics.sent.fastFallback, COUNT);
    assert.equal(fallback.atHost.diagnostics.received.fastFallback, COUNT);
    assert.equal(fallback.atGuest.diagnostics.fastChannel, null);
    assert.equal(fallback.atGuest.diagnostics.received.fastFallback, COUNT);
    console.log(
      `  peer: without the lossy channel, ${COUNT} fast packets each way arrived over the reliable one, in order`,
    );

    await goodbye(plainPage, plain.link, hostPage, 1);
    await plainPage.close();
    console.log('  peer: "bye" then close() -> the host got the message and one close');

    // The broker socket drops: the link that exists keeps working, and the room comes back for new guests.
    const beforeDrop = Date.now();
    assert.equal(await hostPage.evaluate(() => window.__sockets.length), 1, 'one broker socket so far');
    await hostPage.evaluate(() => window.__sockets[0].close());
    await bench.send(guestPage, joined.link, 'reliable', 'no broker needed');
    await bench.until(
      hostPage,
      0,
      (s) => s.texts.reliable.includes('no broker needed'),
      null,
      'a message while the broker is away',
    );
    await hostPage
      .waitForFunction(() => window.__sockets.length === 2 && window.__sockets[1].readyState === 1, null, {
        polling: 50,
        timeout: 10_000,
      })
      .catch(() => assert.fail('the host did not reconnect to the broker'));
    const reconnected = Date.now() - beforeDrop;
    const latePage = await openBench(guestContext, url, problems, 'peer late guest');
    const late = await bench.join(latePage, 'peer', room.code);
    assert.equal(late.ok, true, `joining after the broker came back failed: ${late.kind} ${late.message}`);
    assert.deepEqual(
      await hostPage.evaluate(() => window.__t.roomErrors()),
      [],
      'a short broker outage is not a room error',
    );
    await latePage.close();
    console.log(
      `  peer: broker socket cut -> back after ${reconnected} ms, link unaffected, a new guest joined in ${late.ms} ms`,
    );

    const missing = await bench.join(guestPage, 'peer', randomCode());
    assert.equal(missing.ok, false);
    assert.equal(missing.kind, 'room-not-found', `unknown room gave ${missing.kind}: ${missing.message}`);
    assert.ok(missing.ms < 8000, `unknown room took ${missing.ms} ms`);
    console.log(`  peer: unknown room -> room-not-found after ${missing.ms} ms`);

    const clash = await bench.host(guestPage, 'peer', room.code);
    assert.equal(clash.ok, false, 'a second host must not get a code that is in use');
    assert.equal(clash.kind, 'closed');
    console.log(`  peer: host(${room.code}) from another browser -> closed after ${clash.ms} ms`);

    // Closing the guest's page: the host hears of it at once, exactly once.
    const beforeClose = Date.now();
    await guestPage.close();
    await bench.until(hostPage, 0, closed, null, 'the host to notice the closed guest page', 8000);
    const noticed = Date.now() - beforeClose;
    await hostPage.waitForTimeout(300);
    assert.deepEqual((await bench.summary(hostPage, 0)).closes, ['remote'], 'onClose fired exactly once');
    console.log(`  peer: guest page closed -> host onClose within ${noticed} ms`);

    await hostPage.screenshot({ path: path.join(OUT_DIR, 'net-transport-peer.png') });

    // The host page is reloaded (as after a suspended phone tab comes back) and re-opens the same code.
    const watcherPage = await openBench(guestContext, url, problems, 'peer watcher');
    const watcher = await bench.join(watcherPage, 'peer', room.code);
    assert.equal(watcher.ok, true, `joining failed: ${watcher.kind} ${watcher.message}`);
    await hostPage.reload({ waitUntil: 'load' });
    await hostPage.waitForFunction(() => Boolean(window.__t), null, { polling: 50, timeout: 20_000 });
    await bench.until(watcherPage, watcher.link, closed, null, 'the guest to notice the host reload', 8000);
    assert.deepEqual((await bench.summary(watcherPage, watcher.link)).closes, ['remote']);
    const reopened = await bench.host(hostPage, 'peer', room.code);
    assert.equal(reopened.ok, true, `re-opening failed: ${reopened.kind} ${reopened.message}`);
    assert.equal(reopened.code, room.code);
    const back = await bench.join(watcherPage, 'peer', room.code);
    assert.equal(back.ok, true, `joining the re-opened room failed: ${back.kind} ${back.message}`);
    await hostPage.waitForFunction(() => window.__t.linkCount() === 1, null, { polling: 50, timeout: 5000 });
    await bench.send(watcherPage, back.link, 'reliable', 'back again');
    await bench.until(
      hostPage,
      0,
      (s) => s.texts.reliable.includes('back again'),
      null,
      'a message in the re-opened room',
    );
    console.log(
      `  peer: host(${room.code}) re-opened in ${reopened.ms} ms after a reload; the guest rejoined in ${back.ms} ms`,
    );

    // Closing the room closes its links.
    await bench.closeRoom(hostPage);
    await bench.until(watcherPage, back.link, closed, null, 'the guest to see the room close', 5000);
    assert.deepEqual((await bench.summary(watcherPage, back.link)).closes, ['remote']);
    assert.deepEqual(
      await hostPage.evaluate(() => window.__t.roomErrors()),
      [],
      'no room error was reported',
    );
    console.log('  peer: closing the room closed the guest link');
    return 'passed';
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
}

async function main() {
  const { chromium } = require('playwright');
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const problems = [];
  let server;
  let first;
  let second;
  try {
    server = await startDevServer();
    first = await chromium.launch();
    console.log('local transport');
    await testLocal(first, server.url, problems);
    assert.deepEqual(problems, [], 'the pages reported problems');

    let peer = 'skipped';
    if (args.has('--local-only')) {
      console.log('peer transport: not run (--local-only)');
    } else {
      console.log('peer transport');
      second = await chromium.launch();
      peer = await testPeer(first, second, server.url, problems);
      assert.deepEqual(problems, [], 'the pages reported problems');
    }
    console.log(peer === 'passed' ? 'PASS' : 'PASS (local only: the peer part did not run)');
  } catch (error) {
    console.error(`FAIL: ${error.name === 'AssertionError' ? error.message : error.stack || error}`);
    for (const problem of problems) console.error(`  ${problem}`);
    process.exitCode = 1;
  } finally {
    if (second) await second.close().catch(() => {});
    if (first) await first.close().catch(() => {});
    if (server) await server.close().catch(() => {});
  }
}

main();
