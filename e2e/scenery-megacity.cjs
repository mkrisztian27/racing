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

const words = process.argv.slice(2);

withPreview(async ({ open }) => {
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
