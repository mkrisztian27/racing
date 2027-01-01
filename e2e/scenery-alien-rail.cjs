// Chase-camera pictures of Glowmoss Canyon at chosen distances, on the rail (no race, no boosts).
//   node e2e/scenery-alien-rail.cjs 948 985 [quality=high|low] [ribbon=1] [phone]
// Pictures land in e2e/out/scenery-alien-rail-<ribbon>-<s>-<quality>.png.

'use strict';

const { SIZES, withPreview, shoot } = require('./render-lib.cjs');

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : fallback;
};
const quality = option('quality', 'high');
const ribbon = option('ribbon', '0');
const size = args.includes('phone') ? SIZES.phoneWide : SIZES.desktop;
const stops = args.filter((a) => /^\d+$/.test(a));

withPreview(async ({ open }) => {
  for (const s of stops) {
    await open(`track=alien&hud=0&quality=${quality}&rail=1&ribbon=${ribbon}&s=${s}`, size, async (page, problems) => {
      const file = await shoot(page, `scenery-alien-rail-${ribbon}-${String(s).padStart(4, '0')}-${quality}${args.includes('phone') ? '-phone' : ''}`);
      console.log(`${file}${problems.length ? '  PROBLEMS: ' + problems.join(' | ') : ''}`);
      if (problems.length) process.exitCode = 1;
    });
  }
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
