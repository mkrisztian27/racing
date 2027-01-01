// Pictures of the whole picture for a person to look at: the real renderer (render preview, rail
// mode) with the painted sky, the scenery and the screen effects, at chosen places on each track.
// Saves e2e/out/look-<set>-<name>.png and contact sheets look-<set>-sheet<n>.png.
//
//   node e2e/post-look.cjs <set ...> [megacity|orbital|alien ...] [quality=high|medium|low] [size=desktop|phoneWide]
//
// Sets:
//   spots   five places on each track, the dark ones included (underpass, tube, cave)
//   tiers   one open place on each track at Low, Medium and High
//   sky     a low camera looking out over each world and one looking up
//   fx      boost, warp and hit on one place, with reduced motion off and on
//   menu    the home screen's launch pad at each tier
//   finish  the results backdrop (the finish orbit) and the start grid on each track
//   hdr     8-bit buffers (no half-float render targets) next to the normal chain, and no chain at all
//   context a lost and restored WebGL context in a race and on the home screen: fails unless the
//           picture, the sky and the effects come back
//   switch  a tier changed in the middle of a race (as Auto or Settings would)
//
// It asserts only what needs no eyes: no page errors, the expected number of passes per tier.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { SIZES, OUT_DIR, withPreview, shoot, pictureStats } = require('./render-lib.cjs');

const TRACKS = ['megacity', 'orbital', 'alien'];
const SETS = ['spots', 'tiers', 'sky', 'fx', 'menu', 'finish', 'hdr', 'context', 'switch'];
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : fallback;
};
const tracks = args.filter((a) => TRACKS.includes(a));
const trackList = tracks.length ? tracks : TRACKS;
const sets = args.filter((a) => SETS.includes(a));
const QUALITY = option('quality', 'high');
const SIZE = SIZES[option('size', 'desktop')] || SIZES.desktop;

/** [name, tag, metres after the tag, ribbon]: open road, a set piece, and the darkest places. */
const SPOTS = {
  megacity: [
    ['start', 'start', 10, 0],
    ['underpass', 'underpass', 22, 0],
    ['rooftop', 'rooftop', 10, 0],
    ['avenue', 'avenue', 0, 0],
    ['arcade', 'arcadeMid', 0, 1],
  ],
  orbital: [
    ['start', 'startLine', 10, 0],
    ['glass', 'glassS1', 0, 0],
    ['ring-top', 'ringTop', 0, 0],
    ['hull', 'hullMid', 0, 0],
    ['tube', 'tubeDoor', -12, 1],
  ],
  alien: [
    ['start', 'startLine', 10, 0],
    ['canyon', 'canyonDrop', 0, 0],
    ['geysers', 'geysers', 0, 0],
    ['bridge', 'bridgeMid', 0, 0],
    ['cave', 'caveMid', 0, 1],
  ],
};
/** One open place per track where sky, scenery, road and karts are all in the picture. */
const OPEN = { megacity: ['rooftop', 10, 0], orbital: ['hullMid', 0, 0], alien: ['bridgeMid', 0, 0] };
/** Passes the chain draws per tier (the scene itself is not a pass). */
const PASSES = { low: 1, medium: 6, high: 12 };

const failures = [];
const saved = [];

async function sheet(browser, label, files) {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1110 }, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    for (let i = 0; i < files.length; i += 6) {
      const tiles = files.slice(i, i + 6).map((f) => {
        const data = fs.readFileSync(f.file).toString('base64');
        return `<figure><img src="data:image/png;base64,${data}"><figcaption>${f.name}</figcaption></figure>`;
      });
      await page.setContent(`<style>body{margin:0;background:#000;display:grid;grid-template-columns:repeat(3,640px);grid-auto-rows:370px;align-content:start;gap:0}figure{margin:0;position:relative;width:640px;height:370px}img{width:640px;height:360px;object-fit:contain;display:block}figcaption{position:absolute;left:4px;top:2px;font:700 15px monospace;color:#fff;text-shadow:0 0 3px #000,0 0 3px #000}</style>${tiles.join('')}`);
      const file = path.join(OUT_DIR, `look-${label}-sheet${i / 6 + 1}.png`);
      await page.screenshot({ path: file, clip: { x: 0, y: 0, width: 1920, height: 370 * Math.ceil(tiles.length / 3) } });
      saved.push(file);
    }
  } finally {
    await context.close();
  }
}

const query = (track, quality, extra = '') => `track=${track}&rail=1&quality=${quality}&hud=0&humans=3${extra}`;

async function at(page, layout, tag, offset, ribbon) {
  const t = layout.tags[tag];
  assert.ok(t, `no tag ${tag}`);
  await page.evaluate(([s, r]) => window.__rp.railTo(s, 0, r), [t.s + offset, ribbon]);
}

async function checkPasses(page, quality, where) {
  const post = await page.evaluate(() => window.__rp.post());
  if (!post) failures.push(`${where}: no screen effects`);
  else if (post.passes !== PASSES[quality]) failures.push(`${where}: ${post.passes} passes on ${quality}, expected ${PASSES[quality]}`);
  return post;
}

async function spots(open, browser) {
  for (const track of trackList) {
    const files = [];
    await open(query(track, QUALITY), SIZE, async (page, problems) => {
      const layout = await page.evaluate(() => window.__rp.layout());
      for (const [name, tag, offset, ribbon] of SPOTS[track]) {
        await at(page, layout, tag, offset, ribbon);
        files.push({ name: `${track} ${name} ${QUALITY}`, file: await shoot(page, `look-spots-${QUALITY}-${track}-${name}`) });
      }
      await checkPasses(page, QUALITY, `${track} spots`);
      failures.push(...problems.map((p) => `${track} spots: ${p}`));
    });
    await sheet(browser, `spots-${QUALITY}-${track}`, files);
  }
}

async function tiers(open, browser) {
  const files = [];
  for (const track of trackList) {
    for (const quality of ['low', 'medium', 'high']) {
      await open(query(track, quality), SIZE, async (page, problems) => {
        const layout = await page.evaluate(() => window.__rp.layout());
        const [tag, offset, ribbon] = OPEN[track];
        await at(page, layout, tag, offset, ribbon);
        files.push({ name: `${track} ${quality}`, file: await shoot(page, `look-tiers-${track}-${quality}`) });
        await checkPasses(page, quality, `${track} tiers`);
        const cost = await page.evaluate(() => ({ stats: window.__rp.stats(), memory: window.__rp.memory(), post: window.__rp.post() }));
        console.log(`${track} ${quality}: ${cost.post.passes} passes, ${cost.stats.drawCalls} draw calls, ${cost.stats.triangles} triangles, ${cost.memory.programs} programs, ${cost.memory.textures} textures`);
        failures.push(...problems.map((p) => `${track} ${quality}: ${p}`));
      });
    }
  }
  await sheet(browser, 'tiers', files);
}

async function sky(open, browser) {
  const files = [];
  for (const track of trackList) {
    await open(query(track, QUALITY), SIZE, async (page, problems) => {
      const layout = await page.evaluate(() => window.__rp.layout());
      const [tag, offset] = OPEN[track];
      const s = layout.tags[tag].s + offset;
      // a camera beside the road looking along it with the horizon in the middle, one looking
      // well up, and one from high above looking back across the world
      const views = [
        ['out', { s, back: 30, height: 14, side: 0, lookS: s + 400 }],
        ['far', { s, back: 10, height: 60, side: 0, lookS: s + 160 }],
        ['back', { s: s + 40, back: -60, height: 45, side: 0, lookS: s - 200 }],
      ];
      for (const [name, shot] of views) {
        await page.evaluate((v) => window.__rp.photo(v), shot);
        files.push({ name: `${track} ${name} ${QUALITY}`, file: await shoot(page, `look-sky-${QUALITY}-${track}-${name}`) });
      }
      failures.push(...problems.map((p) => `${track} sky: ${p}`));
    });
  }
  await sheet(browser, `sky-${QUALITY}`, files);
}

async function fx(open, browser) {
  for (const track of trackList) {
    const files = [];
    for (const reduced of [false, true]) {
      await open(query(track, QUALITY, reduced ? '&reduced=1' : ''), SIZE, async (page, problems) => {
        const layout = await page.evaluate(() => window.__rp.layout());
        const [tag, offset, ribbon] = OPEN[track];
        await at(page, layout, tag, offset, ribbon);
        const tail = reduced ? 'reduced' : 'motion';
        const take = async (name, state, frames) => {
          await page.evaluate(([st, n]) => window.__rp.fx(st, n, 0.05), [state, frames]);
          files.push({ name: `${track} ${name} ${tail} ${QUALITY}`, file: await shoot(page, `look-fx-${QUALITY}-${track}-${name}-${tail}`) });
        };
        await take('boost', { boost: 3, warp: 0 }, 14);
        await take('idle', { boost: 0, warp: 0 }, 40);
        await take('hit', { hit: true }, 2);
        await take('idle2', {}, 40);
        await take('warp', { warp: 3 }, 16);
        failures.push(...problems.map((p) => `${track} fx: ${p}`));
      });
    }
    await sheet(browser, `fx-${QUALITY}-${track}`, files.filter((f) => !f.name.includes('idle2')));
  }
}

async function menu(open, browser) {
  const files = [];
  for (const quality of ['low', 'medium', 'high']) {
    await open(`menu=1&quality=${quality}&hud=0&humans=4`, SIZE, async (page, problems) => {
      await page.waitForTimeout(600);
      files.push({ name: `menu ${quality}`, file: await shoot(page, `look-menu-${quality}`) });
      await page.waitForTimeout(2500);
      files.push({ name: `menu ${quality} later`, file: await shoot(page, `look-menu-${quality}-later`) });
      await checkPasses(page, quality, 'menu');
      failures.push(...problems.map((p) => `menu ${quality}: ${p}`));
    });
  }
  await sheet(browser, 'menu', files);
}

async function finish(open, browser) {
  const files = [];
  for (const track of trackList) {
    for (const [name, q] of [['grid', `track=${track}&pause=1&quality=${QUALITY}&hud=0&humans=3`], ['finish-orbit', `track=${track}&cam=finish&t=8&quality=${QUALITY}&hud=0&humans=3`]]) {
      await open(q, SIZE, async (page, problems) => {
        files.push({ name: `${track} ${name} ${QUALITY}`, file: await shoot(page, `look-finish-${QUALITY}-${track}-${name}`) });
        failures.push(...problems.map((p) => `${track} ${name}: ${p}`));
      });
    }
  }
  await sheet(browser, `finish-${QUALITY}`, files);
}

async function hdr(open, browser) {
  const files = [];
  for (const track of trackList) {
    for (const [name, extra, quality] of [['hdr', '', 'medium'], ['8bit', '&hdr=0', 'medium'], ['8bit-high', '&hdr=0', 'high'], ['nochain', '&post=0', 'medium'], ['lowglow', '&lowglow=1', 'low']]) {
      await open(query(track, quality, extra), SIZE, async (page, problems) => {
        const layout = await page.evaluate(() => window.__rp.layout());
        const [tag, offset, ribbon] = OPEN[track];
        await at(page, layout, tag, offset, ribbon);
        files.push({ name: `${track} ${name} ${quality}`, file: await shoot(page, `look-hdr-${track}-${name}`) });
        const post = await page.evaluate(() => window.__rp.post());
        if (name === 'nochain') assert.equal(post, null, 'post=0 must draw without a chain');
        else if (name.startsWith('8bit')) assert.equal(post.hdr, false, 'hdr=0 must use 8-bit buffers');
        else if (name === 'lowglow') assert.equal(post.passes, 4, 'the small glow chain is four passes');
        else if (post.hdr !== true) console.log(`note: ${track}: half-float render targets are not available here; the normal chain is the 8-bit one`);
        const stats = await pictureStats(page);
        if (stats.lit < 0.3 || stats.colours < 20) failures.push(`${track} ${name}: the picture is nearly empty (${JSON.stringify(stats)})`);
        failures.push(...problems.map((p) => `${track} ${name}: ${p}`));
      });
    }
  }
  await sheet(browser, 'hdr', files);
}

/** Mean absolute difference of two screenshots, 0..255, on a coarse grid. */
async function difference(page, a, b) {
  const lab = await page.context().newPage();
  try {
    return await lab.evaluate(async ([one, two]) => {
      const load = async (base64) => {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      };
      const p = await load(one);
      const q = await load(two);
      let sum = 0;
      let n = 0;
      for (let i = 0; i < p.data.length; i += 4 * 7) {
        sum += Math.abs(p.data[i] - q.data[i]) + Math.abs(p.data[i + 1] - q.data[i + 1]) + Math.abs(p.data[i + 2] - q.data[i + 2]);
        n += 3;
      }
      return sum / n;
    }, [fs.readFileSync(a).toString('base64'), fs.readFileSync(b).toString('base64')]);
  } finally {
    await lab.close();
  }
}

async function context(open, browser) {
  const files = [];
  const cases = [];
  for (const track of trackList) for (const quality of ['medium', 'high', 'low']) cases.push([track, quality, query(track, quality)]);
  cases.push(['menu', 'medium', 'menu=1&quality=medium&hud=0&humans=4&reduced=1']);
  for (const [track, quality, q] of cases) {
    await open(q, SIZE, async (page, problems) => {
      const where = `${track} ${quality}`;
      if (track !== 'menu') {
        const layout = await page.evaluate(() => window.__rp.layout());
        const [tag, offset, ribbon] = OPEN[track];
        await at(page, layout, tag, offset, ribbon);
        // a camera that shows a good piece of sky, so a sky that did not come back is noticed
        const s = layout.tags[tag].s + offset;
        await page.evaluate((v) => window.__rp.photo(v), { s, back: 30, height: 14, side: 0, lookS: s + 400 });
      } else {
        await page.waitForTimeout(500);
      }
      const before = await shoot(page, `look-context-${track}-${quality}-before`);
      const buildsBefore = (await page.evaluate(() => window.__rp.post())).builds;
      await page.evaluate(() => window.__rp.loseContext());
      await page.waitForTimeout(400);
      await page.evaluate(() => window.__rp.restoreContext());
      await page.waitForTimeout(track === 'menu' ? 300 : 1500);
      const after = await shoot(page, `look-context-${track}-${quality}-after`);
      files.push({ name: `${where} before`, file: before }, { name: `${where} restored`, file: after });
      const post = await checkPasses(page, quality, `${where} after restore`);
      if (post && post.chain && post.builds <= buildsBefore) failures.push(`${where}: the chain was not rebuilt after the context came back`);
      // the menu camera keeps orbiting, so only the paused race pictures can be compared closely
      const diff = await difference(page, before, after);
      const limit = track === 'menu' ? 40 : 6;
      console.log(`${where}: picture differs by ${diff.toFixed(2)} of 255 after the context came back`);
      if (diff > limit) failures.push(`${where}: the picture after a restored context differs by ${diff.toFixed(1)} (limit ${limit})`);
      // three.js itself logs the loss and the restore; anything else is a problem
      failures.push(...problems.filter((p) => !/Context (Lost|Restored)/i.test(p)).map((p) => `${where}: ${p}`));
    });
  }
  await sheet(browser, 'context', files);
}

async function tierSwitch(open, browser) {
  const files = [];
  for (const track of trackList) {
    await open(query(track, 'medium'), SIZE, async (page, problems) => {
      const layout = await page.evaluate(() => window.__rp.layout());
      const [tag, offset, ribbon] = OPEN[track];
      await at(page, layout, tag, offset, ribbon);
      const memory = await page.evaluate(() => window.__rp.memory());
      for (const quality of ['medium', 'high', 'medium', 'low', 'medium']) {
        await page.evaluate((q) => {
          window.__rp.setOptions({ quality: q });
          window.__rp.fx({}, 2, 0);
        }, quality);
        files.push({ name: `${track} now ${quality}`, file: await shoot(page, `look-switch-${track}-${files.length}-${quality}`) });
        await checkPasses(page, quality, `${track} switched to ${quality}`);
      }
      // the scene was never rebuilt: same geometries and textures as before the switches
      const after = await page.evaluate(() => window.__rp.memory());
      if (after.geometries !== memory.geometries || after.textures > memory.textures) failures.push(`${track}: tier switches changed the scene's GPU objects: ${JSON.stringify(memory)} -> ${JSON.stringify(after)}`);
      failures.push(...problems.map((p) => `${track} switch: ${p}`));
    });
  }
  await sheet(browser, 'switch', files);
}

withPreview(async ({ open, browser }) => {
  const run = { spots, tiers, sky, fx, menu, finish, hdr, context, switch: tierSwitch };
  for (const set of sets.length ? sets : ['spots']) await run[set](open, browser);
})
  .then(() => {
    for (const file of saved) console.log(file);
    if (failures.length) {
      console.error('FAIL\n' + failures.join('\n'));
      process.exit(1);
    }
    console.log('PASS');
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
