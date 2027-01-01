// Screenshots of every HUD state in the three layouts, plus contact sheets for looking through
// them quickly. Nothing is asserted about the pictures: they are for a person to look at.
//
// Usage: node e2e/hud-shots.cjs [layout ...] [--states=a,b,c] [--scheme=pad|buttons|tilt]
// Output: e2e/out/hud-<layout>-<state>.png and e2e/out/hud-sheet-<layout>-<n>.png

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, LAYOUTS, run, withPreview } = require('./hud-lib.cjs');

const args = process.argv.slice(2);
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.split('=')[1];
const layouts = args.filter((arg) => !arg.startsWith('--'));
const onlyStates = option('states')?.split(',');
const scheme = option('scheme') || 'pad';

// How many pictures go on one contact sheet, and how much they are shrunk.
const SHEETS = {
  landscape: { columns: 2, rows: 4, scale: 1 },
  portrait: { columns: 4, rows: 2, scale: 1 },
  desktop: { columns: 2, rows: 4, scale: 0.5 },
};

async function contactSheets(browser, layout, shots) {
  const { columns, rows, scale } = SHEETS[layout];
  const { width, height } = LAYOUTS[layout].viewport;
  const perSheet = columns * rows;
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  try {
    for (let first = 0, n = 1; first < shots.length; first += perSheet, n++) {
      const cells = shots
        .slice(first, first + perSheet)
        .map(
          (shot) =>
            `<figure><img src="${shot.file}" width="${width * scale}" height="${height * scale}"><figcaption>${shot.state}</figcaption></figure>`,
        )
        .join('');
      const html = `<!doctype html><style>body{margin:0;background:#222;display:grid;grid-template-columns:repeat(${columns},max-content);gap:4px}figure{margin:0;position:relative}img{display:block}figcaption{position:absolute;left:2px;bottom:2px;font:12px monospace;color:#fff;background:#000c;padding:1px 6px}</style>${cells}`;
      const sheetHtml = path.join(OUT_DIR, `hud-sheet-${layout}.html`);
      fs.writeFileSync(sheetHtml, html);
      await page.goto(`file://${sheetHtml}`);
      await page.setViewportSize({
        width: Math.ceil(columns * (width * scale + 4)),
        height: Math.ceil(Math.min(rows, Math.ceil((shots.length - first) / columns)) * (height * scale + 4)),
      });
      await page.screenshot({ path: path.join(OUT_DIR, `hud-sheet-${layout}-${n}.png`) });
      fs.rmSync(sheetHtml);
    }
  } finally {
    await page.close();
  }
}

run(async ({ browser, url }) => {
  for (const layout of layouts.length > 0 ? layouts : Object.keys(LAYOUTS)) {
    assert.ok(LAYOUTS[layout], `unknown layout "${layout}"`);
    const shots = [];
    await withPreview(browser, url, layout, `state=racing&readout=0&scheme=${scheme}`, async (page) => {
      const states = await page.evaluate(() => window.__hud.states);
      for (const state of onlyStates || states) {
        await page.evaluate((name) => window.__hud.set(name), state);
        await page.waitForFunction((name) => window.__hud.state === name, state);
        await page.waitForTimeout(550); // entrance animations settle
        const file = path.join(OUT_DIR, `hud-${layout}-${state}.png`);
        await page.screenshot({ path: file });
        shots.push({ state, file: path.basename(file) });
      }
    });
    await contactSheets(browser, layout, shots);
    console.log(`${layout}: ${shots.length} states`);
  }
  // The nine item icons on their own, large and at HUD size.
  await withPreview(browser, url, 'desktop', 'state=racing&readout=0&icons=1', async (page) => {
    await page.setViewportSize({ width: 720, height: 620 });
    await page.screenshot({ path: path.join(OUT_DIR, 'hud-icons.png') });
  });
});
