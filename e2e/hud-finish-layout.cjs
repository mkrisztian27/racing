// The finish strip (the standings shown while the others are still racing) against the touch controls,
// which stay on screen until the race is over. Uses the dev harness (tools/hud-preview), where the
// finished state can be held: in a solo race it lasts under a second. On both phone shapes the strip
// must not run under a driving button, must stay on screen, and must show whole names.
//
// Usage: node e2e/hud-finish-layout.cjs

'use strict';

const assert = require('node:assert/strict');
const { run, withPreview } = require('./hud-lib.cjs');

const overlap = (a, b) =>
  a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;

run(async ({ browser, url }) => {
  for (const layout of ['landscape', 'portrait']) {
    for (const scheme of ['pad', 'buttons']) {
      await withPreview(
        browser,
        url,
        layout,
        `state=finished-all&readout=0&scheme=${scheme}`,
        async (page) => {
          await page.waitForTimeout(700); // the banner drops in
          const seen = await page.evaluate(() => {
            const box = (node) => {
              const b = node.getBoundingClientRect();
              return { name: node.className, left: b.left, top: b.top, right: b.right, bottom: b.bottom };
            };
            const shown = (node) => getComputedStyle(node).display !== 'none';
            return {
              view: { width: window.innerWidth, height: window.innerHeight },
              rows: [...document.querySelectorAll('.nd-hud-standing')].map(box),
              banner: box(document.querySelector('.nd-hud-finish')),
              buttons: [...document.querySelectorAll('.nd-tbtn')].filter(shown).map(box),
              cut: [...document.querySelectorAll('.nd-hud-standing-name')]
                .filter((node) => node.scrollWidth > node.clientWidth + 1)
                .map((node) => node.textContent),
            };
          });
          const where = `${layout} ${scheme}`;
          assert.equal(seen.rows.length, 8, `${where}: eight rows in the strip`);
          assert.ok(seen.buttons.length >= 4, `${where}: the touch controls are up`);
          for (const row of seen.rows) {
            assert.ok(
              row.left >= 4 && row.right <= seen.view.width - 4 && row.bottom <= seen.view.height - 4,
              `${where}: a row of the strip leaves the screen`,
            );
            assert.ok(!overlap(row, seen.banner), `${where}: the strip runs into the FINISH banner`);
            for (const button of seen.buttons) {
              assert.ok(!overlap(row, button), `${where}: the strip runs under ${button.name}`);
            }
          }
          assert.deepEqual(seen.cut, [], `${where}: names cut short in the strip`);
          console.log(`${where}: strip clear of ${seen.buttons.length} controls, all names whole`);
        },
      );
    }
  }
});
