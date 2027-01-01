// The moments of a race that matter, staged on the real renderer (render preview, rail mode) for a
// person to look at: a boost, a drift at each charge, a hit taken, an item picked up, a shield
// held, a pack of karts ahead, the dark places of each world. Saves e2e/out/moments-*.png and one
// contact sheet per world, tier and size.
//
//   node e2e/fx-moments.cjs [megacity|orbital|alien ...] [quality=low|medium|high] [size=desktop|phoneWide|phoneTall] [reduced=1]
//
// It asserts only what needs no eyes: no page errors, and the whole frame inside the tier's budget.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { SIZES, OUT_DIR, withPreview, shoot } = require('./render-lib.cjs');

const TRACKS = ['megacity', 'orbital', 'alien'];
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : fallback;
};
const tracks = args.filter((a) => TRACKS.includes(a));
const trackList = tracks.length ? tracks : TRACKS;
const QUALITY = option('quality', 'medium');
const SIZE_NAME = option('size', 'desktop');
const SIZE = SIZES[SIZE_NAME] || SIZES.desktop;
const REDUCED = option('reduced', '0') === '1';

/** An open stretch and the darkest or strangest place of each world: [tag, metres after it, ribbon]. */
const OPEN = { megacity: ['rooftop', 10, 0], orbital: ['hullMid', 0, 0], alien: ['bridgeMid', 0, 0] };
const DARK = {
  megacity: [['underpass', 'underpass', 22, 0]],
  orbital: [['ring', 'ringTop', 0, 0], ['tube', 'tubeDoor', -12, 1]],
  alien: [['cave', 'caveMid', 0, 1]],
};
const BUDGET = { low: [100, 120_000], medium: [150, 150_000], high: [250, 400_000] };
const PACK = [7, 12, 18, 26, 40, 40, 60];
// Item ids as in core/types: any held item will do for the icon over the pilot.
const HELD_ITEM = 3;

const failures = [];

async function sheet(browser, label, files) {
  const w = 640;
  const h = Math.round((w * SIZE.height) / SIZE.width);
  const cols = SIZE.height > SIZE.width ? 6 : 3;
  const cw = SIZE.height > SIZE.width ? 320 : w;
  const ch = SIZE.height > SIZE.width ? Math.round((320 * SIZE.height) / SIZE.width) : h;
  const context = await browser.newContext({ viewport: { width: cols * cw, height: (ch + 2) * Math.ceil(files.length / cols) }, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    const tiles = files.map((f) => {
      const data = fs.readFileSync(f.file).toString('base64');
      return `<figure><img src="data:image/png;base64,${data}"><figcaption>${f.name}</figcaption></figure>`;
    });
    await page.setContent(`<style>body{margin:0;background:#000;display:grid;grid-template-columns:repeat(${cols},${cw}px);grid-auto-rows:${ch + 2}px;align-content:start;gap:0}figure{margin:0;position:relative;width:${cw}px;height:${ch + 2}px}img{width:${cw}px;height:${ch}px;display:block}figcaption{position:absolute;left:4px;top:2px;font:700 14px monospace;color:#fff;text-shadow:0 0 3px #000,0 0 3px #000}</style>${tiles.join('')}`);
    const file = path.join(OUT_DIR, `moments-${label}-sheet.png`);
    await page.screenshot({ path: file, clip: { x: 0, y: 0, width: cols * cw, height: (ch + 2) * Math.ceil(tiles.length / cols) } });
    console.log(`sheet ${file}`);
  } finally {
    await context.close();
  }
}

withPreview(async ({ open, browser }) => {
  for (const track of trackList) {
    const label = `${track}-${QUALITY}-${SIZE_NAME}${REDUCED ? '-reduced' : ''}`;
    const files = [];
    const query = `track=${track}&rail=1&quality=${QUALITY}&hud=0&humans=8&kart=3${REDUCED ? '&reduced=1' : ''}`;
    await open(query, SIZE, async (page, problems) => {
      const layout = await page.evaluate(() => window.__rp.layout());
      const snap = async (name) => {
        const stats = await page.evaluate(() => window.__rp.stats());
        const [calls, triangles] = BUDGET[QUALITY];
        if (stats.drawCalls > calls || stats.triangles > triangles) failures.push(`${label} ${name}: ${stats.drawCalls} calls, ${stats.triangles} triangles (budget ${calls} / ${triangles})`);
        console.log(`${label} ${name}: ${stats.drawCalls} calls, ${(stats.triangles / 1000).toFixed(1)}k triangles`);
        files.push({ name: `${name} ${stats.drawCalls}c ${(stats.triangles / 1000).toFixed(0)}k`, file: await shoot(page, `moments-${label}-${name}`) });
      };
      const go = async ([tag, offset, ribbon]) => {
        const t = layout.tags[tag];
        if (!t) throw new Error(`no tag ${tag} on ${track}`);
        await page.evaluate(([s, r]) => window.__rp.railTo(s, 0, r), [t.s + offset, ribbon]);
      };
      const stage = (state, frames, dt) => page.evaluate(([s, f, d]) => window.__rp.stage(s, f, d), [state, frames, dt]);
      const local = 3;

      await go(OPEN[track]);
      await stage({ pack: PACK }, 4);
      await snap('pack');
      await stage({ boost: 2 }, 24, 1 / 30);
      await snap('boost');
      await stage({ boost: 0 }, 30, 1 / 20);
      for (const tier of [1, 2, 3]) {
        await stage({ drift: tier, events: [{ type: 'driftTier', kart: local, tier }] }, 14, 1 / 40);
        await snap(`drift${tier}`);
      }
      await stage({ drift: 0, boost: 1.5, events: [{ type: 'boost', kart: local, kind: 'drift', tier: 3 }] }, 6, 1 / 40);
      await snap('drift-boost');
      await stage({ boost: 0 }, 30, 1 / 20);
      await stage({ spin: 1, events: [{ type: 'hit', kart: local, by: 'seeker', attacker: 1 }] }, 4, 1 / 40);
      await snap('hit');
      await stage({ spin: 0 }, 40, 1 / 20);
      await stage({ item: HELD_ITEM, events: [{ type: 'boxTaken', kart: local, box: 0 }, { type: 'itemGot', kart: local, item: HELD_ITEM }] }, 5, 1 / 40);
      await snap('pickup');
      await stage({ shield: 6, events: [{ type: 'itemUsed', kart: local, item: 6 }] }, 24, 1 / 30);
      await snap('shield');
      await stage({ shield: 0, item: 0 }, 30, 1 / 20);
      for (const [name, tag, offset, ribbon] of DARK[track]) {
        await go([tag, offset, ribbon]);
        await snap(name);
        await stage({ boost: 2 }, 20, 1 / 30);
        await snap(`${name}-boost`);
        await stage({ boost: 0 }, 20, 1 / 20);
      }
      failures.push(...problems.map((p) => `${label}: ${p}`));
    });
    await sheet(browser, label, files);
  }
  if (failures.length) throw new Error(failures.join('\n'));
}).then(
  () => console.log('moments: saved'),
  (error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  },
);
