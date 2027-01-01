// Browser checks for the renderer, run against the render preview (no game around it):
// every theme draws a real picture, draw-call and triangle budgets hold, stats are real numbers,
// the screen effects draw the passes their tier promises, GPU memory returns to its baseline after
// load/dispose cycles, a lost WebGL context comes back with its effects, the fallbacks (8-bit
// buffers, no chain at all) still draw, and resizing follows the canvas. Frame rate is never asserted (WebGL is software-rendered here).
//   node e2e/render-check.cjs

'use strict';

const assert = require('node:assert/strict');
const { SIZES, withPreview, pictureStats } = require('./render-lib.cjs');

// Draw calls include the full-screen passes of the screen effects (Low 1, Medium 6, High 12).
const BUDGET = { low: { calls: 100, triangles: 120_000 }, high: { calls: 250, triangles: 400_000 } };
const PASSES = { low: 1, medium: 6, high: 12 };

async function frames(page, n) {
  await page.evaluate(async (count) => {
    const start = window.__rp.frames;
    while (window.__rp.frames < start + count) await new Promise((r) => requestAnimationFrame(r));
  }, n);
}

function clean(problems, what) {
  assert.deepEqual(problems, [], `${what}: the page reported problems`);
}

async function main() {
  await withPreview(async ({ open }) => {
    // 1. every theme and viewport shape draws a picture
    for (const [query, size] of [
      ['track=test&theme=megacity&s=250', 'small'],
      ['track=test&theme=orbital&s=325', 'phoneWide'],
      ['track=test&theme=alien&s=700', 'phoneTall'],
      ['track=megacity&t=3', 'small'],
      ['track=orbital&t=3', 'small'],
      ['track=alien&t=3', 'small'],
      ['menu=1&humans=8', 'small'],
    ]) {
      await open(query, SIZES[size], async (page, problems) => {
        const picture = await pictureStats(page);
        const stats = await page.evaluate(() => window.__rp.stats());
        assert.ok(picture.lit > 0.5, `${query}: the frame is mostly black (${picture.lit.toFixed(2)} lit)`);
        assert.ok(picture.colours > 20, `${query}: the frame has only ${picture.colours} colours`);
        assert.ok(stats.drawCalls > 3 && stats.triangles > 500, `${query}: stats are not real (${JSON.stringify(stats)})`);
        clean(problems, query);
        console.log(`ok picture  ${query} @${size}  lit=${picture.lit.toFixed(2)} colours=${picture.colours} calls=${stats.drawCalls} tris=${stats.triangles}`);
      });
    }

    // 2. budgets per tier, worst case over a few places on the test loop
    for (const quality of ['low', 'high']) {
      for (const s of [130, 325, 655, 800]) {
        const query = `track=test&quality=${quality}&s=${s}&humans=8`;
        await open(query, SIZES.small, async (page, problems) => {
          const stats = await page.evaluate(() => window.__rp.stats());
          assert.equal(stats.quality, quality);
          assert.ok(stats.drawCalls <= BUDGET[quality].calls, `${query}: ${stats.drawCalls} draw calls`);
          assert.ok(stats.triangles <= BUDGET[quality].triangles, `${query}: ${stats.triangles} triangles`);
          assert.ok(stats.resolutionScale >= 0.5 && stats.resolutionScale <= 1, `${query}: resolution scale ${stats.resolutionScale}`);
          const post = await page.evaluate(() => window.__rp.post());
          assert.ok(post, `${query}: the screen effects are missing`);
          assert.equal(post.passes, PASSES[quality], `${query}: full-screen passes`);
          assert.equal(post.chain, quality !== 'low', `${query}: Low draws straight to the screen, the others through buffers`);
          clean(problems, query);
          console.log(`ok budget   ${quality} s=${s}  calls=${stats.drawCalls} tris=${stats.triangles} scale=${stats.resolutionScale.toFixed(2)}`);
        });
      }
    }

    // 3. auto starts on medium everywhere, with the glow; a tier picked by hand is what is drawn
    for (const size of ['phoneWide', 'small']) {
      await open('track=megacity&quality=auto&pause=1', SIZES[size], async (page, problems) => {
        assert.equal(await page.evaluate(() => window.__rp.stats().quality), 'medium', `auto at ${size}`);
        assert.equal(await page.evaluate(() => window.__rp.post().passes), PASSES.medium, `auto at ${size}: passes`);
        clean(problems, `auto at ${size}`);
      });
    }
    console.log('ok auto     touch and desktop both start on medium');

    // 4. dispose: GPU objects return to the baseline after three load/dispose cycles
    for (const quality of ['low', 'medium', 'high']) {
      await open(`track=test&quality=${quality}&pause=1&humans=4`, SIZES.small, async (page, problems) => {
        const { before, after } = await page.evaluate(() => window.__rp.cycle(3));
        assert.ok(before && after, 'memory counters are missing');
        assert.deepEqual(after, before, `GPU objects leaked over three races on ${quality}`);
        clean(problems, 'dispose cycles');
        console.log(`ok dispose  ${quality}: ${JSON.stringify(before)} before and after three races`);
      });
    }

    // 5. context loss and restore: the picture comes back, and so do the screen effects
    for (const quality of ['low', 'medium', 'high']) {
      await open(`track=test&s=250&quality=${quality}`, SIZES.small, async (page, problems) => {
        const builds = await page.evaluate(() => window.__rp.post().builds);
        await page.evaluate(() => window.__rp.loseContext());
        await frames(page, 5);
        await page.evaluate(() => window.__rp.restoreContext());
        await frames(page, 6);
        const picture = await pictureStats(page);
        assert.ok(picture.lit > 0.5 && picture.colours > 20, `${quality}: after a context restore the frame is empty (${JSON.stringify(picture)})`);
        const post = await page.evaluate(() => window.__rp.post());
        assert.ok(post, `${quality}: the screen effects did not survive the restore`);
        assert.equal(post.passes, PASSES[quality], `${quality}: passes after a context restore`);
        assert.ok(post.builds > builds, `${quality}: the effects were not rebuilt after the restore`);
        clean(problems.filter((p) => !/context lost|CONTEXT_LOST/i.test(p)), 'context restore');
        console.log(`ok context  ${quality}: lost and restored, lit=${picture.lit.toFixed(2)} colours=${picture.colours} passes=${post.passes}`);
      });
    }

    // 5b. the fallbacks: 8-bit buffers where half float cannot be rendered to, and no chain at all
    for (const [extra, what] of [['hdr=0', '8-bit buffers'], ['post=0', 'no chain']]) {
      for (const quality of ['medium', 'high']) {
        const query = `track=megacity&t=3&quality=${quality}&${extra}`;
        await open(query, SIZES.small, async (page, problems) => {
          const picture = await pictureStats(page);
          assert.ok(picture.lit > 0.5 && picture.colours > 20, `${query}: the frame is empty (${JSON.stringify(picture)})`);
          const post = await page.evaluate(() => window.__rp.post());
          if (extra === 'post=0') assert.equal(post, null, `${query}: expected no chain`);
          else assert.equal(post.hdr, false, `${query}: expected 8-bit buffers`);
          clean(problems, query);
          console.log(`ok fallback ${what} on ${quality}: lit=${picture.lit.toFixed(2)} colours=${picture.colours}`);
        });
      }
    }

    // 6. resize: the drawing buffer follows the canvas, and portrait still draws
    await open('track=test&s=250', SIZES.small, async (page, problems) => {
      await page.setViewportSize({ width: 300, height: 520 });
      await frames(page, 4);
      const buffer = await page.evaluate(() => {
        const c = document.getElementById('view');
        return { w: c.width, h: c.height };
      });
      assert.deepEqual(buffer, { w: 300, h: 520 });
      const picture = await pictureStats(page);
      assert.ok(picture.lit > 0.5, 'portrait frame after a resize is mostly black');
      clean(problems, 'resize');
      console.log('ok resize   buffer follows the canvas');
    });
  });
  console.log('PASS');
}

main().catch((error) => {
  console.error(`FAIL: ${error.name === 'AssertionError' ? error.message : error.stack || error}`);
  process.exitCode = 1;
});
