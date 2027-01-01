// Quick chase-camera pictures of Halo Station from one page: the kart rides the centre line (rail
// mode) and is moved from place to place, so nothing is loaded twice.
//   node e2e/scenery-orbital-rail.cjs 180 270 410            metres along the lap
//   node e2e/scenery-orbital-rail.cjs quality=low 180 900
//   node e2e/scenery-orbital-rail.cjs size=phoneWide 330
//   node e2e/scenery-orbital-rail.cjs ribbon=1 40 58         the shortcut
//   node e2e/scenery-orbital-rail.cjs tag=a 180              a word put into the file names
// Pictures land in e2e/out/halo-<tag><quality>-<size>-<s>.png.

'use strict';

const { SIZES, withPreview, shoot } = require('./render-lib.cjs');

const option = (name, fallback) => {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : fallback;
};
const quality = option('quality', 'high');
const sizeName = option('size', 'mid');
const ribbon = Number(option('ribbon', '0'));
const tag = option('tag', '');
const extra = option('query', '');
const size = sizeName === 'mid' ? { width: 960, height: 540 } : SIZES[sizeName];
const places = process.argv
  .slice(2)
  .filter((a) => !a.includes('='))
  .map(Number)
  .filter(Number.isFinite);

withPreview(async ({ open }) => {
  await open(`track=orbital&rail=1&quality=${quality}&hud=0${extra ? '&' + extra : ''}`, size, async (page, problems) => {
    for (const s of places) {
      await page.evaluate(([at, rb]) => window.__rp.railTo(at, 0, rb), [s, ribbon]);
      const stats = await page.evaluate(() => window.__rp.stats());
      const file = await shoot(page, `halo-${tag}${quality}-${sizeName}-${ribbon ? 'b' : ''}${String(Math.round(s)).padStart(4, '0')}`);
      console.log(`${file}  calls=${stats.drawCalls} tris=${stats.triangles}`);
    }
    if (problems.length) {
      console.log('PROBLEMS: ' + problems.join(' | '));
      process.exitCode = 1;
    }
  });
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
