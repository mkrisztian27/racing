// Pictures of the three real tracks for a person to look at, taken with the render preview in rail
// mode (the followed kart glides down the centre line, so the pictures do not depend on anyone's
// driving): a chase-camera picture every 70 m of the lap, the shortcut, and wide views of the set
// pieces. Saves e2e/out/real-<track>-<name>.png and contact sheets real-<track>-sheet<n>.png.
//
//   node e2e/render-real-tracks.cjs [megacity|orbital|alien ...] [lap] [wide] [low] [branch] [intro] [budget]
//                                   [step=70] [quality=high] [from=0] [to=9999]
//                                   [tier=medium]   (the budget on one tier only)
//
// It also checks what can be checked without eyes: the camera stays over the road and the right
// way up at every picture, and the page reports no errors.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { SIZES, OUT_DIR, withPreview, shoot } = require('./render-lib.cjs');

const TRACKS = ['megacity', 'orbital', 'alien'];
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : fallback;
};
const tracks = args.filter((a) => TRACKS.includes(a));
const kinds = args.filter((a) => ['lap', 'wide', 'low', 'branch', 'intro', 'budget'].includes(a));
const want = (kind) => kinds.length === 0 || kinds.includes(kind);
const STEP = Number(option('step', 70));
const QUALITY = option('quality', 'high');
/** The budget on one tier only (low, medium, high). */
const TIER = option('tier', '');
const FROM = Number(option('from', 0));
const TO = Number(option('to', 99999));

/** Wide views: [name, tag, metres after the tag, camera back / height / side, metres ahead to look at]. */
const WIDE = {
  megacity: [
    ['spiral', 'spiralQuarter', 0, 70, 50, -50, 50],
    ['jump', 'lip', 0, 55, 14, 30, 10],
    ['intersection', 'intersection', 0, 45, 16, 0, 20],
    ['alley-in', 'alleyIn', 0, 35, 16, 0, 35],
    ['hairpin', 'hairpin', 0, 10, 80, 60, 0],
  ],
  orbital: [
    ['airlock', 'airlock', 0, 30, 8, 0, 10],
    ['glass', 'glassS1', 0, 50, 30, 30, 30],
    ['ring-in', 'ringIn', 0, 70, 25, 40, 60],
    ['ring-top', 'ringTop', 0, 30, 50, 0, 30],
    ['jump', 'jumpLip', 0, 45, 14, 25, 10],
    ['tube-in', 'tubeIn', 0, 35, 14, 0, 30],
    ['tube-out', 'tubeOut', 0, 45, 14, 0, -10],
  ],
  alien: [
    ['slalom', 'slalomMid', 0, 60, 18, 0, 20],
    ['canyon', 'canyonDrop', 0, 50, 30, 20, 30],
    ['geysers', 'geysers', 0, 45, 14, 0, 10],
    ['cave-in', 'waterfall', 0, 40, 14, 0, 25],
    ['crest', 'valleyCrest', 0, 45, 10, 20, 10],
    ['tail', 'tail', 0, 35, 10, 0, 5],
    ['bridge', 'bridgeMid', 0, 60, 25, 40, 0],
    ['climb', 'climb', 0, 60, 50, 40, 0],
  ],
};

/** Six pictures to a sheet, each labelled, so a lap can be looked over in four images. */
async function contactSheet(browser, track, label, files) {
  const sheets = [];
  const context = await browser.newContext({ viewport: { width: 1920, height: 1110 }, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    for (let i = 0; i < files.length; i += 6) {
      const tiles = files.slice(i, i + 6).map((f) => {
        const data = fs.readFileSync(f.file).toString('base64');
        return `<figure><img src="data:image/png;base64,${data}"><figcaption>${f.name}</figcaption></figure>`;
      });
      await page.setContent(`<style>body{margin:0;background:#000;display:grid;grid-template-columns:repeat(3,640px);grid-auto-rows:370px;align-content:start;gap:0}figure{margin:0;position:relative;width:640px;height:370px}img{width:640px;height:360px;object-fit:contain;display:block}figcaption{position:absolute;left:4px;top:2px;font:700 15px monospace;color:#fff;text-shadow:0 0 3px #000,0 0 3px #000}</style>${tiles.join('')}`);
      const file = path.join(OUT_DIR, `real-${track}-sheet-${label}${i / 6 + 1}.png`);
      await page.screenshot({ path: file, clip: { x: 0, y: 0, width: 1920, height: 370 * Math.ceil(tiles.length / 3) } });
      sheets.push(file);
    }
  } finally {
    await context.close();
  }
  return sheets;
}

const failures = [];

async function lap(open, browser, track, quality, size, label, step) {
  const files = [];
  await open(`track=${track}&rail=1&quality=${quality}&hud=0&humans=3`, SIZES[size], async (page, problems) => {
    const layout = await page.evaluate(() => window.__rp.layout());
    for (let s = Math.max(0, FROM); s < Math.min(layout.length, TO); s += step) {
      const cam = await page.evaluate((at) => {
        window.__rp.railTo(at);
        return window.__rp.cameraInfo();
      }, s);
      const name = `${label}${String(Math.round(s)).padStart(4, '0')}`;
      files.push({ name: `${track} s=${Math.round(s)}`, file: await shoot(page, `real-${track}-${name}`) });
      // the camera belongs over the road, above the surface and the same way up as the road
      if (!(cam.h > 0.8 && cam.upDot > 0.8 && Math.abs(cam.d) < cam.halfWidth + 0.5)) failures.push(`${track} s=${s}: camera at d=${cam.d.toFixed(1)} h=${cam.h.toFixed(1)} upDot=${cam.upDot.toFixed(2)}`);
    }
    const stats = await page.evaluate(() => window.__rp.stats());
    console.log(`${track} ${quality} ${size}: ${files.length} pictures, last frame ${stats.drawCalls} calls ${stats.triangles} triangles`);
    failures.push(...problems.map((p) => `${track}: ${p}`));
  });
  return contactSheet(browser, track, label, files);
}

async function branch(open, browser, track) {
  const files = [];
  await open(`track=${track}&rail=1&quality=${QUALITY}&hud=0`, SIZES.desktop, async (page, problems) => {
    const layout = await page.evaluate(() => window.__rp.layout());
    for (let ribbon = 1; ribbon < layout.ribbons.length; ribbon++) {
      const length = layout.ribbons[ribbon].length;
      for (let s = 4; s < length; s += Math.max(18, length / 9)) {
        await page.evaluate(([at, rb]) => window.__rp.railTo(at, 0, rb), [s, ribbon]);
        const name = `${layout.ribbons[ribbon].id}${String(Math.round(s)).padStart(3, '0')}`;
        files.push({ name: `${track} ${layout.ribbons[ribbon].id} s=${Math.round(s)}`, file: await shoot(page, `real-${track}-${name}`) });
      }
    }
    failures.push(...problems.map((p) => `${track}: ${p}`));
  });
  return contactSheet(browser, track, 'branch', files);
}

async function wide(open, browser, track) {
  const files = [];
  await open(`track=${track}&rail=1&quality=${QUALITY}&hud=0`, SIZES.desktop, async (page, problems) => {
    const layout = await page.evaluate(() => window.__rp.layout());
    const centre = layout.min.map((v, i) => (v + layout.max[i]) / 2);
    const span = Math.max(layout.max[0] - layout.min[0], layout.max[2] - layout.min[2]);
    await page.evaluate(([c, h]) => window.__rp.photo({ pos: [c[0], c[1] + h, c[2] + h * 0.45], look: c, up: [0, 1, 0] }), [centre, span * 0.5]);
    files.push({ name: `${track} whole`, file: await shoot(page, `real-${track}-wide-whole`) });
    for (const [name, tag, m, back, height, side, ahead] of WIDE[track]) {
      const at = layout.tags[tag];
      if (!at) {
        failures.push(`${track}: no tag ${tag}`);
        continue;
      }
      await page.evaluate((shot) => {
        window.__rp.railTo(shot.s);
        window.__rp.photo(shot);
      }, { s: at.s + m, ribbon: at.ribbon, back, height, side, lookS: at.s + m + ahead });
      files.push({ name: `${track} ${name}`, file: await shoot(page, `real-${track}-wide-${name}`) });
    }
    failures.push(...problems.map((p) => `${track}: ${p}`));
  });
  return contactSheet(browser, track, 'wide', files);
}

/** The intro flyover at four moments and the finish orbit: the two views that are not the chase camera. */
async function intro(open, browser, track) {
  const files = [];
  await open(`track=${track}&quality=${QUALITY}&hud=0&pause=1&cam=intro`, SIZES.desktop, async (page, problems) => {
    for (const t of [0.4, 1.8, 3.2, 4.6, 5.6]) {
      const cam = await page.evaluate((seconds) => {
        window.__rp.intro(seconds);
        return window.__rp.cameraInfo();
      }, t);
      files.push({ name: `${track} intro ${t}s`, file: await shoot(page, `real-${track}-intro-${String(t).replace('.', '_')}`) });
      if (!(cam.upDot > 0.5)) failures.push(`${track} intro at ${t}s: camera upDot=${cam.upDot.toFixed(2)}`);
    }
    failures.push(...problems.map((p) => `${track}: ${p}`));
  });
  await open(`track=${track}&quality=${QUALITY}&hud=0&cam=finish&t=3`, SIZES.desktop, async (page, problems) => {
    files.push({ name: `${track} finish orbit`, file: await shoot(page, `real-${track}-finish`) });
    failures.push(...problems.map((p) => `${track}: ${p}`));
  });
  return contactSheet(browser, track, 'intro', files);
}

// The whole frame: track, eight karts, effects and the world's scenery (the scenery is in the scene
// now, so Low is held to the frame total of e2e/render-check.cjs rather than to the track's share).
const BUDGET = { low: { calls: 100, triangles: 120_000 }, medium: { calls: 150, triangles: 150_000 }, high: { calls: 250, triangles: 400_000 } };

/** Draw calls and triangles with all eight karts and their effects in view: on the grid and in the pack. */
async function budget(open, track) {
  for (const quality of TIER ? [TIER] : ['low', 'medium', 'high']) {
    let calls = 0;
    let triangles = 0;
    for (const query of ['pause=1', 't=2.5', 't=9', 'cam=lookBack&kart=0&t=9']) {
      await open(`track=${track}&quality=${quality}&hud=0&humans=8&${query}`, SIZES.small, async (page, problems) => {
        const stats = await page.evaluate(() => window.__rp.stats());
        calls = Math.max(calls, stats.drawCalls);
        triangles = Math.max(triangles, stats.triangles);
        failures.push(...problems.map((p) => `${track}: ${p}`));
      });
    }
    console.log(`budget ${track} ${quality}: at most ${calls} draw calls, ${triangles} triangles (allowed ${BUDGET[quality].calls} / ${BUDGET[quality].triangles})`);
    if (calls > BUDGET[quality].calls || triangles > BUDGET[quality].triangles) failures.push(`${track} ${quality}: ${calls} draw calls, ${triangles} triangles`);
  }
}

withPreview(async ({ open, browser }) => {
  for (const track of tracks.length ? tracks : TRACKS) {
    const sheets = [];
    if (want('lap')) sheets.push(...(await lap(open, browser, track, QUALITY, 'desktop', '', STEP)));
    if (want('branch')) sheets.push(...(await branch(open, browser, track)));
    if (want('wide')) sheets.push(...(await wide(open, browser, track)));
    if (want('low')) sheets.push(...(await lap(open, browser, track, 'low', 'phoneWide', 'low', STEP * 3)));
    if (want('intro')) sheets.push(...(await intro(open, browser, track)));
    if (want('budget')) await budget(open, track);
    for (const s of sheets) console.log(s);
  }
  assert.deepEqual(failures, [], 'problems found');
  console.log('PASS');
}).catch((error) => {
  console.error(`FAIL: ${error.name === 'AssertionError' ? error.message + '\n' + failures.join('\n') : error.stack || error}`);
  process.exitCode = 1;
});
