// Pictures of Neon Heights for looking at, and the scene's draw calls and triangles per quality.
//   node e2e/scenery-megacity.cjs              every shot
//   node e2e/scenery-megacity.cjs spiral jump  only shots whose name contains one of the words
// Pictures land in e2e/out/scenery-megacity-<name>-<quality>-<size>.png.

'use strict';

const { SIZES, withPreview, shoot } = require('./render-lib.cjs');

// s = metres along the lap (the start line is at 56).
const PLACES = [
  { name: 'grid', query: 'pause=1' },
  { name: 'boulevard', query: 's=130' },
  { name: 'sweep', query: 's=250' },
  { name: 'underpass-in', query: 's=285' },
  { name: 'underpass-mid', query: 's=330' },
  { name: 'underpass-exit', query: 's=362' },
  { name: 'underpass-out', query: 's=398' },
  { name: 'spiral', query: 's=455' },
  { name: 'rooftop', query: 's=560' },
  // kart 3 is knocked off the roof by an item here every time (same seed), so follow another
  { name: 'ramp', query: 'kart=6&s=606' },
  { name: 'landing', query: 'kart=6&s=652' },
  { name: 'sbend', query: 's=715' },
  { name: 'intersection', query: 's=762' },
  { name: 'alley-mouth', query: 's=840' },
  // every computer driver takes the alley, so the alley is shot by race time and the hairpin from the flyover
  { name: 'alley', query: 't=60' },
  { name: 'alley-bend', query: 't=62.6' },
  { name: 'hairpin', query: 'cam=intro&t=0.9' },
  { name: 'chicane', query: 's=1122' },
  { name: 'finish', query: 's=1170' },
  { name: 'wide-intro', query: 'cam=intro&t=-2.5' },
  { name: 'wide-flyover', query: 'cam=intro&t=-0.4' },
  { name: 'lookback', query: 'cam=lookBack&s=600' },
];

// every place on High at desktop size; a spread of them on Low at desktop and phone size
const LOW = ['grid', 'sweep', 'spiral', 'ramp', 'intersection', 'alley', 'hairpin', 'finish', 'wide-intro'];
const VARIANTS = [
  { quality: 'high', size: 'desktop', names: null },
  { quality: 'low', size: 'desktop', names: LOW },
  { quality: 'low', size: 'phoneWide', names: LOW },
  { quality: 'medium', size: 'desktop', names: ['grid', 'spiral'] },
];

const words = process.argv.slice(2).filter((w) => !w.includes('='));
const option = (name, fallback) => {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : fallback;
};

// Rail mode: one page, the followed kart placed at each distance in turn (fast, and the same every time).
//   node e2e/scenery-megacity.cjs rail quality=low size=phoneWide s=0,150,300 [ribbon=1] [t=12] [label=r3]
// Wide views of the landmarks from fixed cameras:
//   node e2e/scenery-megacity.cjs views quality=high
const VIEWS = [
  { name: 'skyline-east', pos: [-40, 26, 0], look: [300, 70, 0] },
  { name: 'skyline-west', pos: [150, 30, 110], look: [-250, 80, 100] },
  { name: 'koi', pos: [-90, 20, 150], look: [-160, 82, 86] },
  { name: 'monorail', pos: [60, 44, 40], look: [150, 30, 150] },
  { name: 'stands', pos: [-24, 9, 5], look: [30, 8, -16] },
  { name: 'alley', pos: [-118, 12, 112], look: [-150, 6, 100] },
  { name: 'roofs', pos: [190, 26, 80], look: [140, 12, 106] },
  { name: 'south', pos: [40, 30, 100], look: [-30, 80, 214] },
  { name: 'north', pos: [-100, 14, 40], look: [-72, 90, -98] },
];

async function rail(open) {
  const quality = option('quality', 'high');
  const size = option('size', 'desktop');
  const label = option('label', 'rail');
  const ribbon = Number(option('ribbon', 0));
  const t = option('t', null);
  const list = option('s', '0,100,200,300,400,500,600,700,800,900,1000,1100').split(',').map(Number);
  const views = words.includes('views');
  await open(`track=megacity&rail=1&quality=${quality}&hud=0${t ? `&t=${t}` : ''}`, SIZES[size], async (page, problems) => {
    if (views) {
      for (const view of VIEWS) {
        await page.evaluate((v) => window.__rp.photo({ pos: v.pos, look: v.look, up: [0, 1, 0] }), view);
        console.log(await shoot(page, `scenery-megacity-${label}-view-${view.name}-${quality}`));
      }
    } else {
      for (const s of list) {
        await page.evaluate(([at, rb]) => window.__rp.railTo(at, 0, rb), [s, ribbon]);
        console.log(await shoot(page, `scenery-megacity-${label}-${ribbon ? 'alley' : ''}${String(s).padStart(4, '0')}-${quality}-${size}`));
      }
    }
    const stats = await page.evaluate(() => window.__rp.stats());
    console.log(`calls=${stats.drawCalls} tris=${stats.triangles}${problems.length ? '  PROBLEMS: ' + problems.join(' | ') : ''}`);
  });
}

withPreview(async ({ open }) => {
  if (words.includes('rail') || words.includes('views')) return rail(open);
  for (const variant of VARIANTS) {
    for (const place of PLACES) {
      if (variant.names && !variant.names.includes(place.name)) continue;
      const label = `${place.name}-${variant.quality}-${variant.size}`;
      if (words.length > 0 && !words.some((w) => label.includes(w))) continue;
      const query = `track=megacity&hud=0&quality=${variant.quality}&${place.query}${place.query.includes('cam=') ? '' : '&cam=chase'}`;
      await open(query, SIZES[variant.size], async (page, problems) => {
        const stats = await page.evaluate(() => ({ ...window.__rp.stats(), ...window.__rp.info() }));
        const file = await shoot(page, `scenery-megacity-${label}`);
        console.log(
          `${file}  calls=${stats.drawCalls} tris=${stats.triangles} q=${stats.quality} s=${stats.s.toFixed(0)} t=${stats.time.toFixed(1)}${problems.length ? '  PROBLEMS: ' + problems.join(' | ') : ''}`,
        );
      });
    }
  }
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
