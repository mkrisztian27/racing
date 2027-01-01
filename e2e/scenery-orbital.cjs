// Pictures of Halo Station's scenery around the lap, for looking at, plus the draw-call and
// triangle counts the renderer reports.
//   node e2e/scenery-orbital.cjs              every shot
//   node e2e/scenery-orbital.cjs ring hull    only shots whose name contains one of the words
//   node e2e/scenery-orbital.cjs --fast       one small picture per place
// Pictures land in e2e/out/scenery-orbital-<name>-<quality>-<size>.png.

'use strict';

const { SIZES, withPreview, shoot, pictureStats } = require('./render-lib.cjs');

const BASE = 'track=orbital&hud=0';
// s = metres along the lap (start line at 40): see the tags in src/tracks/orbital.ts.
const PLACES = [
  { name: 'grid', query: 'pause=1' },
  { name: 'hangar', query: 's=75' },
  { name: 'airlock', query: 's=112' },
  { name: 'bridge', query: 's=178' },
  { name: 'turn1', query: 's=222' },
  { name: 'glass1', query: 's=268' },
  { name: 'glass2', query: 's=330' },
  { name: 'turn2', query: 's=392' },
  { name: 'portal', query: 's=410' },
  { name: 'ring-in', query: 's=475' },
  { name: 'ring-rise', query: 's=560' },
  { name: 'ring-top', query: 's=650' },
  { name: 'ring-fall', query: 's=745' },
  { name: 'ring-out', query: 's=815' },
  { name: 'jump-run', query: 's=858' },
  { name: 'jump-lip', query: 's=884' },
  { name: 'jump-air', query: 's=897' },
  { name: 'landing', query: 's=925' },
  { name: 'hull', query: 's=968' },
  { name: 'hull2', query: 's=1000' },
  { name: 'cargo', query: 's=1052' },
  { name: 'tube-leg', query: 's=1085' },
  { name: 'hairpin', query: 's=1105' },
  { name: 'drone-leg', query: 's=1160' },
  { name: 'cargo-out', query: 's=1192' },
  { name: 'last-turn', query: 's=1228' },
  { name: 'wide-intro', query: 'cam=intro&t=-3.2' },
  { name: 'wide-intro2', query: 'cam=intro&t=-1.6' },
  { name: 'wide-finish', query: 'cam=finish&s=640' },
  { name: 'back-hull', query: 'cam=lookBack&s=990' },
  { name: 'back-tube', query: 'cam=lookBack&s=300' },
];
// the whole lap on High at desktop size; a handful on Low, on desktop and on a phone in landscape
const LOW = ['grid', 'airlock', 'glass1', 'ring-in', 'ring-top', 'jump-air', 'hull', 'hairpin', 'wide-intro'];
const PHONE = ['grid', 'glass2', 'ring-rise', 'hull', 'cargo'];

// --fast: every place once, small and on High only, for a quick look while iterating
const fast = process.argv.includes('--fast');
const words = process.argv.slice(2).filter((w) => !w.startsWith('--'));
const wanted = (name) => words.length === 0 || words.some((w) => name.includes(w));

withPreview(async ({ open }) => {
  const rows = [];
  for (const place of PLACES) {
    const runs = [['high', fast ? 'small' : 'desktop']];
    if (!fast && LOW.includes(place.name)) runs.push(['low', 'desktop']);
    if (!fast && PHONE.includes(place.name)) runs.push(['low', 'phoneWide']);
    for (const [quality, size] of runs) {
      const name = `${place.name}-${quality}-${size}`;
      if (!wanted(name)) continue;
      const cam = place.query.includes('cam=') ? '' : '&cam=chase';
      await open(`${BASE}&quality=${quality}${cam}&${place.query}`, SIZES[size], async (page, problems) => {
        const stats = await page.evaluate(() => ({ ...window.__rp.stats(), ...window.__rp.info() }));
        const picture = await pictureStats(page);
        const file = await shoot(page, `scenery-orbital-${name}`);
        rows.push({ name, calls: stats.drawCalls, triangles: stats.triangles });
        console.log(`${file}  calls=${stats.drawCalls} tris=${stats.triangles} s=${stats.s.toFixed(0)} t=${stats.time.toFixed(1)} lit=${picture.lit.toFixed(2)}${problems.length ? '  PROBLEMS: ' + problems.join(' | ') : ''}`);
        if (problems.length) process.exitCode = 1;
      });
    }
  }
  for (const quality of ['high', 'low']) {
    const set = rows.filter((r) => r.name.includes(`-${quality}-`));
    if (set.length === 0) continue;
    console.log(`${quality}: up to ${Math.max(...set.map((r) => r.calls))} draw calls and ${Math.max(...set.map((r) => r.triangles))} triangles in a frame (whole scene: track, karts, effects and scenery)`);
  }
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
