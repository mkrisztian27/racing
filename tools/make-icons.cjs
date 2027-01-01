#!/usr/bin/env node
// Draws the Nebula Dash logo and writes every image in public/ that is made from it:
//
//   icon.svg                the logo itself (browser tab icon, and the source of the PNGs below)
//   icon-192.png, icon-512.png, apple-touch-icon.png (180)   home-screen icons
//   og.png (1200x630)       the picture shown when the link is shared
//
// The logo is original geometry computed here: a comet whose tail curls into a loop of track. No outside art
// and no font files; the words on og.png are drawn in the system font of the machine that runs this script.
//
// Usage: node tools/make-icons.cjs     (needs Playwright with Chromium, like the e2e scripts; see the README)

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const NAVY = '#070a1a';
const CYAN = '#29e6ff';
const VIOLET = '#8f5bff';
const MAGENTA = '#ff3df2';
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

const round = (n) => Math.round(n * 10) / 10;

/**
 * The comet's path: a straight streak with one curl in it (a point circling a centre that moves steadily
 * forward, the circle shrinking to nothing away from the middle), tilted so that the comet climbs to the
 * right. Returns evenly spaced samples with position, unit normal and half-width. Everything but the faint
 * start of the tail is fitted into a circle of `radius` around (cx, cy).
 */
function cometPath({ cx, cy, radius }) {
  const CURL = 2.5; // loop radius
  const SPREAD = 2.0; // how quickly the curl dies away either side of the loop
  const ADVANCE = 0.45; // forward travel per radian: smaller means a rounder loop
  const T0 = -9;
  const T1 = 3.9;
  const TILT = (-20 * Math.PI) / 180;
  const SAMPLES = 150;
  const FIT_FROM = 0.3; // the part of the streak, by length, that must fit the circle

  // Trace the curve finely, then resample it at equal distances.
  const fine = [];
  let length = 0;
  for (let i = 0; i <= 2000; i++) {
    const t = T0 + ((T1 - T0) * i) / 2000;
    const curl = CURL * Math.exp(-((t / SPREAD) ** 2));
    const x = ADVANCE * t - curl * Math.sin(t);
    const y = -curl * Math.cos(t);
    const p = { x: x * Math.cos(TILT) - y * Math.sin(TILT), y: x * Math.sin(TILT) + y * Math.cos(TILT) };
    if (i > 0) length += Math.hypot(p.x - fine[i - 1].x, p.y - fine[i - 1].y);
    fine.push({ ...p, s: length });
  }
  const raw = [];
  for (let i = 0, j = 0; i <= SAMPLES; i++) {
    const s = (length * i) / SAMPLES;
    while (j < fine.length - 2 && fine[j + 1].s < s) j++;
    const a = fine[j];
    const b = fine[j + 1];
    const k = (s - a.s) / (b.s - a.s || 1);
    raw.push({ u: i / SAMPLES, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
  }

  const fitted = raw.filter((p) => p.u >= FIT_FROM);
  const xs = fitted.map((p) => p.x);
  const ys = fitted.map((p) => p.y);
  const midX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const midY = (Math.min(...ys) + Math.max(...ys)) / 2;
  const reach = Math.max(...fitted.map((p) => Math.hypot(p.x - midX, p.y - midY)));
  const scale = radius / reach;
  const maxHalfWidth = radius * 0.13;

  const points = raw.map((p) => ({
    x: cx + (p.x - midX) * scale,
    y: cy + (p.y - midY) * scale,
    half: maxHalfWidth * (0.03 + 0.97 * Math.pow(p.u, 1.6)), // hair-thin tail, fat head
  }));
  for (let i = 0; i < points.length; i++) {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(points.length - 1, i + 1)];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    points[i].nx = -(b.y - a.y) / len;
    points[i].ny = (b.x - a.x) / len;
  }
  return points;
}

/**
 * The logo mark as SVG (no background), fitted to a circle around (cx, cy). `id` keeps gradient and filter
 * names unique when a document holds more than one thing with filters.
 */
function logoMark({ cx, cy, radius, id }) {
  const points = cometPath({ cx, cy, radius });
  const tail = points[0];
  const head = points[points.length - 1];
  const at = (p, side) => `${round(p.x + side * p.nx * p.half)} ${round(p.y + side * p.ny * p.half)}`;

  // Outline of the tapered streak: up one edge, round the head, back down the other edge.
  const streak =
    `M${points.map((p) => at(p, 1)).join('L')}` +
    `A${round(head.half)} ${round(head.half)} 0 0 1 ${at(head, -1)}` +
    `L${points
      .map((p) => at(p, -1))
      .reverse()
      .join('L')}Z`;
  // Lane markings down the middle of the thick part make it read as track.
  const laneStart = Math.round(points.length * 0.42);
  const lane = `M${points
    .slice(laneStart, -5)
    .map((p) => `${round(p.x)} ${round(p.y)}`)
    .join('L')}`;

  return {
    defs: `
    <linearGradient id="${id}-streak" gradientUnits="userSpaceOnUse" x1="${round(tail.x)}" y1="${round(tail.y)}" x2="${round(head.x)}" y2="${round(head.y)}">
      <stop offset="0" stop-color="${MAGENTA}" stop-opacity="0"/>
      <stop offset="0.22" stop-color="${MAGENTA}"/>
      <stop offset="0.6" stop-color="${VIOLET}"/>
      <stop offset="0.95" stop-color="${CYAN}"/>
    </linearGradient>
    <radialGradient id="${id}-head">
      <stop offset="0.35" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#9af4ff"/>
    </radialGradient>
    <filter id="${id}-glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="${round(radius * 0.055)}"/>
    </filter>
    <filter id="${id}-halo" x="-150%" y="-150%" width="400%" height="400%">
      <feGaussianBlur stdDeviation="${round(head.half * 1.1)}"/>
    </filter>`,
    body: `
  <path d="${streak}" fill="url(#${id}-streak)" filter="url(#${id}-glow)" opacity="0.8"/>
  <path d="${streak}" fill="url(#${id}-streak)"/>
  <path d="${lane}" fill="none" stroke="${NAVY}" stroke-opacity="0.5" stroke-width="${round(radius * 0.017)}" stroke-dasharray="${round(radius * 0.065)} ${round(radius * 0.06)}"/>
  <circle cx="${round(head.x)}" cy="${round(head.y)}" r="${round(head.half * 1.9)}" fill="${CYAN}" opacity="0.7" filter="url(#${id}-halo)"/>
  <circle cx="${round(head.x)}" cy="${round(head.y)}" r="${round(head.half * 1.3)}" fill="url(#${id}-head)"/>`,
  };
}

/** Background: flat navy (the page colour) and a scattering of stars. */
function sky({ width, height, starCount, seed }) {
  // Tiny deterministic random numbers, so that the stars land in the same place on every run.
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let stars = '';
  for (let i = 0; i < starCount; i++) {
    const x = round(random() * width);
    const y = round(random() * height);
    const r = round(0.6 + random() * random() * 2.2);
    const tint = [CYAN, '#ffffff', '#ffffff', MAGENTA][Math.floor(random() * 4)];
    stars += `<circle cx="${x}" cy="${y}" r="${r}" fill="${tint}" opacity="${round(0.25 + random() * 0.6)}"/>`;
  }
  return `<rect width="${width}" height="${height}" fill="${NAVY}"/>\n  ${stars}`;
}

function iconSvg() {
  const size = 512;
  // The mark stays inside the middle 80%, so a launcher may crop the icon to a circle.
  const mark = logoMark({ cx: size / 2, cy: size / 2, radius: size * 0.32, id: 'nd' });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
  <title>Nebula Dash</title>
  <defs>${mark.defs}
  </defs>
  ${sky({ width: size, height: size, starCount: 26, seed: 7 })}${mark.body}
</svg>
`;
}

function ogHtml() {
  const width = 1200;
  const height = 630;
  const mark = logoMark({ cx: 330, cy: 318, radius: 228, id: 'og' });
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; background: ${NAVY}; }
      svg { position: absolute; inset: 0; }
      .words { position: absolute; left: 640px; top: 0; bottom: 0; display: flex; flex-direction: column;
        justify-content: center; font-family: ${FONT}; color: #fff; }
      h1 { margin: 0; font-size: 132px; line-height: 0.95; font-weight: 900; font-style: italic;
        letter-spacing: -0.01em; text-transform: uppercase; }
      h1 span { display: block; width: fit-content; padding-right: 0.12em; }
      .nebula { text-shadow: 0 0 28px rgba(41, 230, 255, 0.55); }
      .dash { background: linear-gradient(90deg, ${MAGENTA}, ${VIOLET} 50%, ${CYAN}); -webkit-background-clip: text;
        background-clip: text; color: transparent; filter: drop-shadow(0 0 18px rgba(255, 61, 242, 0.45)); }
      p { margin: 34px 0 0; font-size: 33px; line-height: 1.3; font-weight: 600; color: #c9d6ff; }
    </style>
  </head>
  <body>
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">
      <defs>${mark.defs}
      </defs>
      ${sky({ width, height, starCount: 70, seed: 11 })}${mark.body}
    </svg>
    <div class="words">
      <h1><span class="nebula">Nebula</span><span class="dash">Dash</span></h1>
      <p>Sci-fi kart racing for up to 8.<br />Tap the link and race.</p>
    </div>
  </body>
</html>
`;
}

/**
 * Chromium writes screenshots quickly, not compactly. This re-encodes one with the best filter for every row
 * and maximum compression: the same pixels in roughly 60% of the bytes, which keeps the share picture small
 * enough for chat apps that skip large previews.
 */
function shrinkPng(png) {
  const paeth = (a, b, c) => {
    const pa = Math.abs(b - c);
    const pb = Math.abs(a - c);
    const pc = Math.abs(a + b - 2 * c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  const predict = (filter, a, b, c) =>
    filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, c);

  // Read: 8-bit RGB or RGBA, not interlaced, which is what a Chromium screenshot is.
  let width = 0;
  let height = 0;
  let channels = 0;
  const packedParts = [];
  for (let offset = 8; offset < png.length;) {
    const size = png.readUInt32BE(offset);
    const type = png.toString('latin1', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + size);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      channels = data[9] === 6 ? 4 : 3;
      const supported = data[8] === 8 && (data[9] === 2 || data[9] === 6) && data[12] === 0;
      if (!supported) throw new Error('Unexpected PNG format');
    }
    if (type === 'IDAT') packedParts.push(data);
    offset += size + 12;
  }
  const packed = zlib.inflateSync(Buffer.concat(packedParts));
  const rowIn = width * channels;
  const row = width * 3;
  const rgb = Buffer.alloc(row * height);
  let above = Buffer.alloc(rowIn);
  let line = Buffer.alloc(rowIn);
  for (let y = 0; y < height; y++) {
    const start = y * (rowIn + 1);
    for (let x = 0; x < rowIn; x++) {
      const left = x >= channels;
      const guess = predict(
        packed[start],
        left ? line[x - channels] : 0,
        above[x],
        left ? above[x - channels] : 0,
      );
      line[x] = (packed[start + 1 + x] + guess) & 255;
    }
    for (let x = 0; x < width; x++) line.copy(rgb, y * row + x * 3, x * channels, x * channels + 3);
    [above, line] = [line, above];
  }

  // Write: for every row keep the filter that leaves the smallest numbers for the compressor.
  const out = Buffer.alloc((row + 1) * height);
  const attempts = [0, 1, 2, 3, 4].map(() => Buffer.alloc(row));
  for (let y = 0; y < height; y++) {
    const at = y * row;
    const cost = [0, 0, 0, 0, 0];
    for (let x = 0; x < row; x++) {
      const a = x >= 3 ? rgb[at + x - 3] : 0;
      const b = y > 0 ? rgb[at - row + x] : 0;
      const c = x >= 3 && y > 0 ? rgb[at - row + x - 3] : 0;
      for (let filter = 0; filter < 5; filter++) {
        const value = (rgb[at + x] - predict(filter, a, b, c)) & 255;
        attempts[filter][x] = value;
        cost[filter] += value < 128 ? value : 256 - value;
      }
    }
    const best = cost.indexOf(Math.min(...cost));
    out[y * (row + 1)] = best;
    attempts[best].copy(out, y * (row + 1) + 1);
  }

  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits per channel
  header[9] = 2; // RGB
  return Buffer.concat([
    png.subarray(0, 8),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(out, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function main() {
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch {
    throw new Error('Playwright is not installed. See "Tests" in the README for how to get it.');
  }

  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  const svg = iconSvg();
  fs.writeFileSync(path.join(PUBLIC_DIR, 'icon.svg'), svg);
  console.log(`icon.svg  ${svg.length} bytes`);

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    const shoot = async (file, width, height, html) => {
      await page.setViewportSize({ width, height });
      await page.setContent(html, { waitUntil: 'load' });
      const png = shrinkPng(await page.screenshot({ type: 'png' }));
      fs.writeFileSync(path.join(PUBLIC_DIR, file), png);
      console.log(`${file}  ${width}x${height}  ${png.length} bytes`);
    };
    const iconPage = `<!doctype html><style>html,body{margin:0;background:${NAVY}}svg{display:block;width:100vw;height:100vh}</style>${svg}`;
    await shoot('icon-512.png', 512, 512, iconPage);
    await shoot('icon-192.png', 192, 192, iconPage);
    await shoot('apple-touch-icon.png', 180, 180, iconPage);
    await shoot('og.png', 1200, 630, ogHtml());
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
