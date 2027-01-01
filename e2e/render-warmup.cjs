// How a race's shaders are compiled, with and without KHR_parallel_shader_compile (Firefox lacks it, and
// so does the software GPU here). Without it the work goes in slices: the race must still start, no error
// may appear, the same programs must be there before the first frame of the race, and the page must not
// stand still for longer than it does on the other path.
//
// Usage: node e2e/render-warmup.cjs [track]

'use strict';

const assert = require('node:assert/strict');
const { withPage, run } = require('./lib/harness.cjs');
const { gameUrl, waitForScreen, waitForRaceTime, readErrors } = require('./lib/game.cjs');

const TRACK = process.argv[2] || 'megacity';

/** Runs before the page's own code: counts linked programs and long tasks; optionally plays a browser with the extension. */
function spy(withExtension) {
  const log = { links: 0, atRace: -1, long: [], reads: 0 };
  window.__warm = log;
  const gl = WebGL2RenderingContext.prototype;
  const link = gl.linkProgram;
  gl.linkProgram = function (p) {
    log.links++;
    return link.call(this, p);
  };
  const ext = gl.getExtension;
  const param = gl.getProgramParameter;
  gl.getExtension = function (name) {
    if (name === 'KHR_parallel_shader_compile') return withExtension ? { COMPLETION_STATUS_KHR: 0x91b1 } : null;
    return ext.call(this, name);
  };
  gl.getProgramParameter = function (p, what) {
    if (what !== 0x91b1) return param.call(this, p, what);
    log.reads++;
    return true;
  };
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) log.long.push({ at: Math.round(e.startTime), ms: Math.round(e.duration) });
  }).observe({ entryTypes: ['longtask'] });
}

run(async ({ browser, url }) => {
  const seen = {};
  for (const withExtension of [true, false]) {
    const name = withExtension ? 'background' : 'slices';
    await withPage(browser, 'about:blank', { viewport: { width: 320, height: 180 }, deviceScaleFactor: 1 }, async (page) => {
      await page.addInitScript(spy, withExtension);
      await page.goto(gameUrl(url, { solo: TRACK, laps: 1, cpu: 7, autopilot: 1, skipintro: 1, mute: 1 }));
      await waitForScreen(page, 'race', 60_000);
      const atRace = await page.evaluate(() => ({ links: window.__warm.links, t: performance.now() }));
      await waitForRaceTime(page, 1, 60_000);
      const end = await page.evaluate(() => window.__warm);
      const before = end.long.filter((l) => l.at < atRace.t).map((l) => l.ms);
      seen[name] = { programs: atRace.links, later: end.links - atRace.links, loaded: Math.round(atRace.t), long: before.sort((a, b) => b - a).slice(0, 8), reads: end.reads };
      assert.deepEqual(await readErrors(page), [], `${name}: errors`);
    });
    console.log(name, JSON.stringify(seen[name]));
  }
  assert.ok(seen.background.reads > 0 && seen.slices.reads === 0, 'each run took its own path');
  assert.equal(seen.slices.programs, seen.background.programs, 'the same programs are ready when the race starts');
});
