// Takes pictures of the render preview for a human (or a reviewer with an image viewer) to look at.
//   node e2e/render-shots.cjs            every shot
//   node e2e/render-shots.cjs loop gap   only shots whose name contains one of the words
// Pictures land in e2e/out/render-<name>-<size>.png.

'use strict';

const { SIZES, withPreview, shoot } = require('./render-lib.cjs');

// s= values are distances along the test loop (see tools/render-preview/testTrack.ts).
const SHOTS = [
  { name: 'grid', query: 'track=test&pause=1&humans=4', sizes: ['desktop', 'phoneWide', 'phoneTall'] },
  { name: 'hill', query: 'track=test&s=185', sizes: ['desktop'] },
  { name: 'loop-entry', query: 'track=test&s=250', sizes: ['desktop', 'phoneTall'] },
  { name: 'loop-top', query: 'track=test&s=325', sizes: ['desktop', 'phoneWide'] },
  { name: 'banked', query: 'track=test&s=500', sizes: ['desktop'] },
  { name: 'gap', query: 'track=test&s=600', sizes: ['desktop', 'phoneWide'] },
  { name: 'gapair', query: 'track=test&s=622', sizes: ['desktop'] },
  { name: 'gate', query: 'track=test&s=655', sizes: ['desktop'] },
  { name: 'tunnel', query: 'track=test&s=700', sizes: ['desktop', 'phoneTall'] },
  { name: 'glass', query: 'track=test&s=765', sizes: ['desktop'] },
  { name: 'branch', query: 'track=test&s=800', sizes: ['desktop'] },
  { name: 'lowgrav', query: 'track=test&s=835', sizes: ['desktop', 'phoneWide'] },
  { name: 'orbital', query: 'track=test&theme=orbital&s=325', sizes: ['desktop'] },
  { name: 'alien', query: 'track=test&theme=alien&s=835', sizes: ['desktop'] },
  { name: 'oval-megacity', query: 'track=megacity&t=6', sizes: ['desktop'] },
  { name: 'oval-orbital', query: 'track=orbital&t=14', sizes: ['phoneWide'] },
  { name: 'oval-alien', query: 'track=alien&t=22', sizes: ['phoneTall'] },
  { name: 'high', query: 'track=test&quality=high&s=700', sizes: ['desktop'] },
  { name: 'low', query: 'track=test&quality=low&s=250', sizes: ['phoneWide'] },
  { name: 'intro', query: 'track=test&cam=intro&t=-0.5', sizes: ['desktop'] },
  { name: 'finish', query: 'track=test&cam=finish&s=150', sizes: ['desktop'] },
  { name: 'lookback', query: 'track=test&cam=lookBack&s=150&humans=8', sizes: ['desktop'] },
  { name: 'spectate', query: 'track=test&cam=spectate&s=500', sizes: ['desktop'] },
  { name: 'menu', query: 'menu=1&humans=5', sizes: ['desktop', 'phoneTall'] },
];

const words = process.argv.slice(2);

withPreview(async ({ open }) => {
  for (const shot of SHOTS) {
    if (words.length > 0 && !words.some((w) => shot.name.includes(w))) continue;
    for (const size of shot.sizes) {
      await open(shot.query, SIZES[size], async (page, problems) => {
        const stats = await page.evaluate(() => ({ ...window.__rp.stats(), ...window.__rp.info() }));
        const file = await shoot(page, `render-${shot.name}-${size}`);
        console.log(`${file}  calls=${stats.drawCalls} tris=${stats.triangles} q=${stats.quality} s=${stats.s.toFixed(0)} t=${stats.time.toFixed(1)}${problems.length ? '  PROBLEMS: ' + problems.join(' | ') : ''}`);
      });
    }
  }
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
