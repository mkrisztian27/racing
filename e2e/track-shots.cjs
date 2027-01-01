// Chase-camera pictures of chosen spots of a real track, from one page of the render preview in
// rail mode (the followed kart glides down the centre line, so nothing depends on driving).
//
//   node e2e/track-shots.cjs megacity 560 600 640                  metres along the lap
//   node e2e/track-shots.cjs orbital quality=low 250 290 900
//   node e2e/track-shots.cjs alien ribbon=1 20 60                  a shortcut
//   node e2e/track-shots.cjs orbital t=3.2 120                     race clock at the picture (gates, lamps)
//   node e2e/track-shots.cjs megacity photo=600:30:12:14:620       s:back:height:side:lookS, a fixed camera
//   node e2e/track-shots.cjs megacity tags                         prints the track's tags and ribbons
//   tag=a puts a word into the file names; size=mid|small|desktop|phoneWide; d=2 rides off the centre line
//
// Pictures land in e2e/out/track-<track>-<tag><quality>-<s>.png, with the frame's draw calls and
// triangles printed beside each.

'use strict';

const { SIZES, withPreview, shoot } = require('./render-lib.cjs');

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : fallback;
};
const track = args.find((a) => ['megacity', 'orbital', 'alien'].includes(a)) || 'megacity';
const quality = option('quality', 'medium');
const sizeName = option('size', 'mid');
const ribbon = Number(option('ribbon', '0'));
const offset = Number(option('d', '0'));
const tag = option('tag', '');
const clock = option('t', '');
const extra = option('query', '');
const size = sizeName === 'mid' ? { width: 960, height: 540 } : SIZES[sizeName];
const places = args.filter((a) => !a.includes('=') && Number.isFinite(Number(a))).map(Number);
const photos = args.filter((a) => a.startsWith('photo=')).map((a) => a.slice(6).split(':').map(Number));

withPreview(async ({ open }) => {
  const query = `track=${track}&rail=1&quality=${quality}&hud=0${clock ? `&t=${clock}` : ''}${extra ? '&' + extra : ''}`;
  await open(query, size, async (page, problems) => {
    if (args.includes('tags')) {
      const layout = await page.evaluate(() => window.__rp.layout());
      console.log(`length ${layout.length.toFixed(0)} start ${layout.startS.toFixed(0)}`);
      console.log(layout.ribbons.map((r, i) => `ribbon ${i} ${r.id} ${r.length.toFixed(0)} m`).join('\n'));
      console.log(Object.entries(layout.tags).map(([name, at]) => `${name}: ribbon ${at.ribbon} s=${at.s.toFixed(0)}`).join('\n'));
    }
    const name = (label) => `track-${track}-${tag}${quality}-${ribbon ? 'b' : ''}${label}`;
    for (const s of places) {
      await page.evaluate(([at, d, rb]) => {
        window.__rp.photo(null);
        window.__rp.railTo(at, d, rb);
      }, [s, offset, ribbon]);
      const stats = await page.evaluate(() => window.__rp.stats());
      const file = await shoot(page, name(String(Math.round(s)).padStart(4, '0')));
      console.log(`${file}  calls=${stats.drawCalls} tris=${stats.triangles}`);
    }
    for (const [s, back = 30, height = 10, side = 0, lookS = s] of photos) {
      await page.evaluate((shot) => {
        window.__rp.railTo(shot.s, 0, shot.ribbon);
        window.__rp.photo(shot);
      }, { s, ribbon, back, height, side, lookS });
      const file = await shoot(page, name(`p${String(Math.round(s)).padStart(4, '0')}`));
      console.log(file);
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
