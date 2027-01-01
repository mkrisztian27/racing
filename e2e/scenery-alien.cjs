// Pictures of the Glowmoss Canyon scenery for looking at, with the renderer's draw-call and
// triangle counts for each view.
//   node e2e/scenery-alien.cjs              every shot, every variant
//   node e2e/scenery-alien.cjs canyon tail  only shots whose name contains one of the words
//   QUICK=1 node e2e/scenery-alien.cjs      only the 1280x720 high-quality variant of each shot
//   VARIANT=low,phone node e2e/...          only these variants (high, low, phone)
// Pictures land in e2e/out/scenery-alien-<name>-<variant>.png.

'use strict';

const { SIZES, withPreview, shoot } = require('./render-lib.cjs');

const VARIANTS = {
  high: { size: SIZES.desktop, quality: 'high' },
  low: { size: SIZES.desktop, quality: 'low' },
  phone: { size: SIZES.phoneWide, quality: 'low' },
};

// s= values are metres along the lap of src/tracks/alien.ts (tags in brackets).
const SHOTS = [
  { name: 'grid', query: 'pause=1', variants: ['high', 'low', 'phone'] },
  { name: 'outpost', query: 'rail=1&s=60', variants: ['high'] }, // [startLine] 48
  { name: 'slalom', query: 'rail=1&s=112', variants: ['high', 'low', 'phone'] }, // [slalomIn] 90
  { name: 'slalom-out', query: 'rail=1&s=165', variants: ['high'] },
  { name: 'turn1', query: 'rail=1&s=225', variants: ['high'] }, // [turn1] 210
  { name: 'canyon', query: 'rail=1&s=290', variants: ['high', 'low'] }, // [canyon1] 293
  { name: 'canyon-wall', query: 'rail=1&s=335', variants: ['high', 'low'] }, // terraces, shelves and roots at kart height
  { name: 'canyon-drop', query: 'rail=1&s=380', variants: ['high', 'phone'] }, // [canyonDrop] 393
  { name: 'canyon-geode', query: 'rail=1&s=402', variants: ['high', 'low'] }, // the split geode
  { name: 'canyon-out', query: 'rail=1&s=470', variants: ['high'] }, // [canyon5] 498
  { name: 'geysers', query: 'rail=1&s=545', variants: ['high', 'low'] }, // [geyserIn] 532
  { name: 'waterfall', query: 'rail=1&s=598', variants: ['high', 'phone'] }, // [waterfall] 617
  { name: 'valley', query: 'rail=1&s=690', variants: ['high'] }, // [valley] 714
  // karts that take the cave skip main-road distances 611-797: the tail shot starts beyond it
  { name: 'sleeper-far', query: 'rail=1&s=712', variants: ['high'] }, // the face over the cave's way out, from the valley
  { name: 'sleeper', query: 'rail=1&s=738', variants: ['high', 'low', 'phone'] },
  { name: 'colossus', query: 'rail=1&s=758', variants: ['high', 'low'] }, // the sleeper, seen on the way in
  { name: 'colossus-near', query: 'rail=1&s=778', variants: ['high'] },
  { name: 'tail', query: 'rail=1&s=832', variants: ['high', 'low', 'phone'] }, // [tail] 825
  { name: 'cave-mouth', query: 'rail=1&ribbon=1&s=6', variants: ['high', 'low'] }, // boulder arch, scree and the fall
  { name: 'cave-in', query: 'rail=1&ribbon=1&s=34', variants: ['high', 'low'] }, // rock lining, seams, stalactites
  { name: 'cave-mid', query: 'rail=1&ribbon=1&s=58', variants: ['high', 'low', 'phone'] }, // the hole in the roof
  { name: 'cave-late', query: 'rail=1&ribbon=1&s=92', variants: ['high'] },
  { name: 'cave-exit', query: 'rail=1&ribbon=1&s=122', variants: ['high', 'low'] }, // out under the sleeper's chin
  { name: 'bridge', query: 'rail=1&s=868', variants: ['high', 'low'] }, // [bridgeIn] 865
  { name: 'bridge-mid', query: 'rail=1&s=892&kart=1', variants: ['high'] }, // [bridgeMid] 900
  { name: 'hairpin1', query: 'rail=1&s=965', variants: ['high'] }, // [hairpin1] 985
  { name: 'climb', query: 'rail=1&s=1040', variants: ['high', 'phone'] }, // [climb] 1058
  { name: 'hairpin2', query: 'rail=1&s=1110', variants: ['high'] }, // [hairpin2] 1125
  { name: 'final', query: 'rail=1&s=1175', variants: ['high', 'low'] }, // [finalTurn] 1190
  // wide views: the flyover before the start, the orbit after the finish, and the look back
  { name: 'wide-intro', query: 'cam=intro&t=-3', variants: ['high', 'low'] },
  { name: 'wide-intro2', query: 'cam=intro&t=-5', variants: ['high'] },
  { name: 'wide-finish', query: 'cam=finish&s=830', variants: ['high'] },
  { name: 'wide-orbit-canyon', query: 'cam=finish&s=400', variants: ['high'] },
  { name: 'lookback-slalom', query: 'cam=lookBack&s=200', variants: ['high'] },
];

const words = process.argv.slice(2);
const quick = process.env.QUICK === '1';
const only = process.env.VARIANT ? process.env.VARIANT.split(',') : null;

withPreview(async ({ open }) => {
  const worst = {};
  for (const shot of SHOTS) {
    if (words.length > 0 && !words.some((w) => shot.name.includes(w))) continue;
    for (const variant of quick ? ['high'] : shot.variants) {
      if (only && !only.includes(variant)) continue;
      const { size, quality } = VARIANTS[variant];
      await open(`track=alien&hud=0&quality=${quality}&${shot.query}`, size, async (page, problems) => {
        const stats = await page.evaluate(() => ({ ...window.__rp.stats(), ...window.__rp.info() }));
        const file = await shoot(page, `scenery-alien-${shot.name}-${variant}`);
        const w = (worst[quality] ??= { drawCalls: 0, triangles: 0 });
        w.drawCalls = Math.max(w.drawCalls, stats.drawCalls);
        w.triangles = Math.max(w.triangles, stats.triangles);
        console.log(
          `${file}  calls=${stats.drawCalls} tris=${stats.triangles} q=${stats.quality} s=${stats.s.toFixed(0)}${problems.length ? '  PROBLEMS: ' + problems.join(' | ') : ''}`,
        );
        if (problems.length) process.exitCode = 1;
      });
    }
  }
  // whole-frame numbers (track, karts and effects included), against the game's own budgets
  for (const [quality, w] of Object.entries(worst))
    console.log(`worst ${quality}: ${w.drawCalls} draw calls, ${w.triangles} triangles`);
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
