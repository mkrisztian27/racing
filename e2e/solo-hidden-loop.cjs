// The main loop's heartbeat in a real browser (src/game/browser/loop.ts): animation frames while the page
// is visible, and a Web Worker timer at full rate while it is hidden — a hidden page's own timers drop to
// one a second, which would freeze a multiplayer race for everyone else.
//
// The module is loaded straight from a Vite dev server into an empty page, so this tests the real code
// without needing a multiplayer session. Usage: node e2e/solo-hidden-loop.cjs

'use strict';

const assert = require('node:assert/strict');
const { ROOT, launchBrowser } = require('./lib/harness.cjs');

async function main() {
  const { createServer } = await import('vite');
  const server = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { port: 0, host: '127.0.0.1' },
  });
  let browser;
  try {
    await server.listen();
    const address = server.httpServer.address();
    browser = await launchBrowser();
    const page = await browser.newPage();
    const problems = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
    await page.goto(`http://127.0.0.1:${address.port}/e2e/lib/blank.html`, { waitUntil: 'load' });

    const counts = await page.evaluate(async () => {
      const { startLoop } = await import('/src/game/browser/loop.ts');
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      const setHidden = (value) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
        document.dispatchEvent(new Event('visibilitychange'));
      };
      const seen = { visible: 0, hidden: 0, maxDt: 0, workers: 0 };
      const RealWorker = window.Worker;
      window.Worker = function (url, options) {
        seen.workers += 1;
        return new RealWorker(url, options);
      };
      let every = 16;
      const loop = startLoop(
        (dt, hidden) => {
          seen[hidden ? 'hidden' : 'visible'] += 1;
          seen.maxDt = Math.max(seen.maxDt, dt);
        },
        () => every,
      );

      await wait(500);
      const visiblePhase = { ...seen };
      setHidden(true);
      await wait(1000);
      const hiddenPhase = { ...seen };
      // The rate can change while hidden (a race ends, only the lobby needs ticking).
      every = 250;
      await wait(300);
      const before = seen.hidden;
      await wait(1000);
      const slowTicks = seen.hidden - before;
      // No ticks wanted at all.
      every = 0;
      await wait(400);
      const beforeNone = seen.hidden;
      await wait(500);
      const noneTicks = seen.hidden - beforeNone;
      setHidden(false);
      await wait(300);
      const afterVisible = seen.hidden;
      await wait(300);
      const back = { hiddenStopped: seen.hidden === afterVisible, visible: seen.visible };
      loop.stop();
      const stoppedAt = seen.visible + seen.hidden;
      await wait(200);
      return {
        visiblePhase,
        hiddenPhase,
        slowTicks,
        noneTicks,
        back,
        stopped: seen.visible + seen.hidden === stoppedAt,
        maxDt: seen.maxDt,
      };
    });

    assert.ok(
      counts.visiblePhase.visible >= 5,
      `animation frames tick while visible (${counts.visiblePhase.visible})`,
    );
    assert.equal(counts.visiblePhase.hidden, 0, 'no background ticks while visible');
    assert.equal(counts.visiblePhase.workers, 0, 'no worker until the page is hidden');
    assert.equal(counts.hiddenPhase.workers, 1, 'one worker drives the hidden page');
    assert.ok(
      counts.hiddenPhase.hidden >= 30,
      `the worker ticks at game rate while hidden (${counts.hiddenPhase.hidden} in 1 s)`,
    );
    assert.ok(
      counts.slowTicks >= 2 && counts.slowTicks <= 6,
      `the rate follows what is asked for (${counts.slowTicks} in 1 s at 250 ms)`,
    );
    assert.equal(counts.noneTicks, 0, 'no ticks when none are wanted');
    assert.ok(counts.back.hiddenStopped, 'background ticks stop when the page is visible again');
    assert.ok(counts.stopped, 'stop() stops everything');
    assert.ok(counts.maxDt <= 0.25 + 1e-9, 'a tick never reports more than a quarter of a second');
    assert.deepEqual(problems, [], 'page problems');
    console.log(
      `loop: ${counts.visiblePhase.visible} frames in 0.5 s visible; hidden: ${counts.hiddenPhase.hidden} worker ticks in 1 s at 16 ms, ${counts.slowTicks} in 1 s at 250 ms`,
    );
    console.log('PASS');
  } catch (error) {
    console.error(`FAIL: ${error.name === 'AssertionError' ? error.message : error.stack || error}`);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    await server.close();
  }
}

main();
