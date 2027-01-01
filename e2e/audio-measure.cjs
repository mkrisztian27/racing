// Audio check for a machine with no ears: renders each theme offline through the game's own audio graph and
// measures it, then plays every effect once in a live AudioContext and looks for a signal.
//
// Usage: node e2e/audio-measure.cjs        Screenshot lands in e2e/out/audio-preview.png.

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'e2e', 'out');
const SECONDS = 20;
/** Final-lap tempo multiplier (FINAL_TEMPO in src/audio/music/compose.ts). */
const FINAL_TEMPO = 1.12;

/** Ratio between two tempos with factors of two removed. */
function fold(ratio) {
  while (ratio > Math.SQRT2) ratio /= 2;
  while (ratio < Math.SQRT1_2) ratio *= 2;
  return ratio;
}

const fmt = (n) => n.toFixed(3);

async function main() {
  const { chromium } = require('playwright');
  const { createServer } = await import('vite');
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const server = await createServer({
    root: ROOT,
    logLevel: 'error',
    // node_modules is shared between worktrees: keep this server's cache to itself.
    cacheDir: path.join(ROOT, '.vite', 'audio-preview'),
    server: { port: 5400 + Math.floor(Math.random() * 400), host: '127.0.0.1' },
  });
  let browser = null;
  try {
    await server.listen();
    const url = `${server.resolvedUrls.local[0]}tools/audio-preview/index.html`;
    browser = await chromium.launch();
    const context = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 960, height: 900 } });
    const page = await context.newPage();
    const problems = [];
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') problems.push(`${message.type()}: ${message.text()}`);
    });
    page.on('pageerror', (error) => problems.push(`uncaught: ${error.message}`));
    await page.goto(url);
    await page.waitForFunction(() => window.__audio !== undefined, null, { timeout: 30_000 });

    // ---- 1. the score, rendered offline ----
    const themes = await page.evaluate(() => window.__audio.themes);
    const defs = await page.evaluate(() => window.__audio.themeDefs);
    const results = {};
    for (const theme of themes) {
      const started = Date.now();
      const normal = await page.evaluate(([t, s]) => window.__audio.renderTheme(t, s, { intensity: 2, skipIntro: true }), [theme, SECONDS]);
      const race = theme !== 'menu';
      const final = race ? await page.evaluate(([t, s]) => window.__audio.renderTheme(t, s, { finalLap: true, skipIntro: true }), [theme, SECONDS]) : null;
      const firstLap = race ? await page.evaluate(([t, s]) => window.__audio.renderTheme(t, s, { intensity: 0, skipIntro: true }), [theme, SECONDS]) : null;
      results[theme] = { normal, final, firstLap };
      console.log(`${theme}: rendered in ${((Date.now() - started) / 1000).toFixed(1)} s`);
      for (const [label, s] of [['lap 1 ', firstLap], ['lap 3 ', normal], ['final ', final]]) {
        if (!s) continue;
        console.log(
          `  ${label} peak ${fmt(s.peak)} rms ${fmt(s.rms)} | low ${fmt(s.low)} mid ${fmt(s.mid)} high ${fmt(s.high)} centroid ${s.centroid.toFixed(0)} Hz` +
            ` | lowCrest ${s.lowCrest.toFixed(1)} lowHits/s ${s.lowHitsPerSecond.toFixed(2)} onsets/s ${s.onsetsPerSecond.toFixed(2)} tempo ${s.tempo.toFixed(1)}`,
        );
      }
    }
    const intro = await page.evaluate(() => window.__audio.renderTheme('city', 5, {}));
    console.log(`city intro: peak ${fmt(intro.peak)} rms ${fmt(intro.rms)}`);
    // Leave a picture of a full arrangement on the page for the screenshot.
    await page.evaluate(([s]) => window.__audio.renderTheme('city', s, { finalLap: true, skipIntro: true }), [SECONDS]);

    assert.ok(intro.rms > 0.01, 'the intro is silent');
    for (const theme of themes) {
      const { normal, final, firstLap } = results[theme];
      const bpm = defs[theme] === 'menu' ? 84 : defs[theme].bpm;
      for (const [label, s] of [['normal', normal], ['final lap', final]]) {
        if (!s) continue;
        const name = `${theme} (${label})`;
        assert.ok(s.rms > 0.03, `${name} is silent or nearly so: rms ${s.rms}`);
        assert.ok(s.peak < 1, `${name} clips: peak ${s.peak}`);
        assert.ok(s.peak > 0.2, `${name} is far too quiet: peak ${s.peak}`);
        // The drums live in the low band: a good share of the energy, arriving as hits and not as a drone.
        assert.ok(s.low > 0.15, `${name}: the low band holds only ${fmt(s.low)} of the energy`);
        assert.ok(s.lowCrest > 1.8, `${name}: the low band is flat (crest ${s.lowCrest})`);
        assert.ok(s.lowHitsPerSecond > 0.3, `${name}: no drum hits found in the low band`);
      }
      const ratio = fold(normal.tempo / bpm);
      assert.ok(Math.abs(ratio - 1) < 0.04, `${theme}: measured tempo ${normal.tempo} does not match ${bpm} bpm`);
      if (final) {
        const lift = fold(final.tempo / normal.tempo);
        assert.ok(Math.abs(lift - FINAL_TEMPO) < 0.04, `${theme}: the final lap is ${lift.toFixed(3)}x the tempo, expected ${FINAL_TEMPO}x`);
        // Fuller: louder overall, and above all more orchestra over the drums (energy above 150 Hz).
        const body = (s) => (s.mid + s.high) * s.rms * s.rms;
        assert.ok(final.rms > firstLap.rms, `${theme}: the final lap is not louder than lap 1 (rms ${final.rms} vs ${firstLap.rms})`);
        assert.ok(body(final) > body(firstLap) * 1.3, `${theme}: the final lap is not fuller than lap 1`);
        assert.ok(body(normal) > body(firstLap) * 1.15, `${theme}: lap 3 is not fuller than lap 1`);
        assert.ok(body(final) > body(normal), `${theme}: the final lap is not fuller than lap 3`);
        assert.ok(final.centroid > firstLap.centroid, `${theme}: the final lap is not brighter than lap 1`);
      }
    }
    // The three race themes must not sound alike: different pulse, different spectrum.
    const race = ['city', 'space', 'jungle'];
    for (let i = 0; i < race.length; i++) {
      for (let j = i + 1; j < race.length; j++) {
        const a = results[race[i]].normal;
        const b = results[race[j]].normal;
        const tempoGap = Math.abs(fold(a.tempo / b.tempo) - 1);
        const spectrumGap = Math.abs(a.low - b.low) + Math.abs(a.mid - b.mid) + Math.abs(a.high - b.high);
        const centroidGap = Math.abs(a.centroid - b.centroid) / Math.max(a.centroid, b.centroid);
        console.log(`${race[i]} vs ${race[j]}: tempo gap ${fmt(tempoGap)}, spectrum gap ${fmt(spectrumGap)}, centroid gap ${fmt(centroidGap)}`);
        assert.ok(tempoGap > 0.05, `${race[i]} and ${race[j]} have the same tempo`);
        assert.ok(spectrumGap > 0.03 || centroidGap > 0.05, `${race[i]} and ${race[j]} have the same spectrum`);
      }
    }

    // ---- 2. a live context: unlock with a real click, play music, play every effect ----
    assert.equal((await page.evaluate(() => window.__audio.state())).context, 'none', 'no context may exist before a gesture');
    await page.click('#music button'); // "city"
    await page.waitForFunction(() => window.__audio.state().context === 'running', null, { timeout: 10_000 });
    await page.waitForTimeout(1500);
    let live = await page.evaluate(() => ({ peak: window.__audio.outputPeak(), state: window.__audio.state() }));
    console.log(`live intro: output peak ${fmt(live.peak)}, bar ${live.state.position.bar}`);
    assert.ok(live.peak > 0.005, 'live music makes no sound');
    assert.ok(live.state.position.bar < 2, 'a race theme must wait in its intro until GO');
    await page.waitForTimeout(4500);
    live = await page.evaluate(() => window.__audio.state());
    assert.ok(live.position.bar < 2, 'the intro must keep looping while the countdown lasts');
    await page.evaluate(() => window.__audio.engine.debug.player.go());
    await page.waitForTimeout(1200);
    live = await page.evaluate(() => ({ peak: window.__audio.outputPeak(), state: window.__audio.state() }));
    console.log(`live after GO: output peak ${fmt(live.peak)}, bar ${live.state.position.bar}`);
    assert.ok(live.state.position.bar >= 2, 'GO must start the main section');
    assert.ok(live.peak > 0.02 && live.peak < 1, `live output peak out of range: ${live.peak}`);

    // Suspend and resume, as when the tab is hidden and shown again.
    await page.evaluate(() => window.__audio.engine.suspend());
    await page.waitForFunction(() => window.__audio.state().context === 'suspended', null, { timeout: 5000 });
    await page.evaluate(() => window.__audio.engine.resume());
    await page.waitForFunction(() => window.__audio.state().context === 'running', null, { timeout: 5000 });

    // A whole race as the game drives it: countdown, GO, laps, final lap, rematch.
    const flow = await page.evaluate(() => window.__audio.raceFlow());
    console.log(`race flow: ${JSON.stringify(flow)}`);
    assert.ok(flow.countdown.waiting && flow.countdown.bar < 2, 'the music must hold its intro during the countdown');
    assert.ok(!flow.go.waiting && flow.go.bar >= 2, 'GO must start the main section');
    assert.equal(flow.lap3.intensity, 2, 'the music must grow with the lap');
    assert.equal(flow.finalLap.finalLap, true, 'the final-lap event must switch the final-lap arrangement on');
    assert.ok(flow.rematch.waiting && flow.rematch.bar < 2 && flow.rematch.finalLap === false, 'a rematch must start again from the intro');

    await page.evaluate(() => window.__audio.engine.playMusic(null));
    await page.waitForTimeout(2500);
    const effects = await page.evaluate(() => window.__audio.effects);
    const quiet = [];
    const levels = [];
    for (const name of effects) {
      const peak = await page.evaluate((n) => window.__audio.measureEffect(n), name);
      levels.push(`${name} ${peak.toFixed(2)}`);
      if (!(peak > 0.01)) quiet.push(`${name} (${peak.toFixed(4)})`);
    }
    console.log(`effects (${effects.length}): ${levels.join(', ')}`);
    assert.deepEqual(quiet, [], 'these effects made no sound');

    await page.screenshot({ path: path.join(OUT_DIR, 'audio-preview.png'), fullPage: true });
    assert.deepEqual(problems, [], 'the page reported problems');
    console.log('audio: all checks passed');
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
