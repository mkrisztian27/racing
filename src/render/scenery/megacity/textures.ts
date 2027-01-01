/** The three small generated textures of the city: tower windows, made-up sign glyphs, the streets far below. */
import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NearestFilter,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
} from 'three';
import type { Rng } from '@/core/rng';

const SIZE = 256;

function finish(data: Uint8Array, crisp: boolean): DataTexture {
  const t = new DataTexture(data, SIZE, SIZE, RGBAFormat);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  t.magFilter = crisp ? NearestFilter : LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

function put(data: Uint8Array, x: number, y: number, r: number, g: number, b: number): void {
  const i = (((y % SIZE) + SIZE) % SIZE) * SIZE * 4 + (((x % SIZE) + SIZE) % SIZE) * 4;
  data[i] = r;
  data[i + 1] = g;
  data[i + 2] = b;
  data[i + 3] = 255;
}

const WINDOW_TINTS: ReadonlyArray<readonly [number, number, number]> = [
  [255, 190, 96],
  [110, 232, 255],
  [255, 110, 214],
  [232, 240, 255],
];

/** One tile is 16 windows by 16 floors. Whole floors are dark or brightly lit, as offices are. */
export function makeWindowTexture(rng: Rng): DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const cell = 16;
  for (let row = 0; row < SIZE / cell; row++) {
    const kind = rng.next();
    const lit = kind < 0.22 ? 0.05 : kind > 0.88 ? 0.85 : 0.36;
    const floorTint = rng.weighted([5, 3, 1.2, 1.5]);
    for (let column = 0; column < SIZE / cell; column++) {
      const on = rng.chance(lit);
      const tint = WINDOW_TINTS[rng.chance(0.7) ? floorTint : rng.weighted([5, 3, 1.2, 1.5])]!;
      const level = 0.62 + 0.38 * rng.next();
      for (let y = 0; y < cell; y++) {
        for (let x = 0; x < cell; x++) {
          const glass = x >= 3 && x <= 12 && y >= 4 && y <= 12;
          if (glass && on)
            put(data, column * cell + x, row * cell + y, tint[0] * level, tint[1] * level, tint[2] * level);
          else if (glass) put(data, column * cell + x, row * cell + y, 17, 21, 54);
          else if (y <= 1) put(data, column * cell + x, row * cell + y, 24, 27, 70);
          else put(data, column * cell + x, row * cell + y, 36, 40, 96);
        }
      }
    }
  }
  return finish(data, true);
}

export const GLYPH_CELLS = 8;
/** Rows of the glyph sheet that hold letters; the rows above hold the icons below. */
export const GLYPH_ROWS = 6;
export const ICON_ROW = 6;
export const ICON_CHEVRON = 0;
export const ICON_ARROW_DOWN = 1;
export const ICON_RING = 2;
export const ICON_BARS = 3;
export const ICON_DIAMOND = 4;
export const ICON_CROSS = 5;
export const ICON_CHEVRON_UP = 6;
export const ICON_DOTS = 7;
/** Row 7 holds fills: a solid block, scan lines, a soft vertical fade. */
export const FILL_ROW = 7;
export const FILL_SOLID = 0;
export const FILL_SCAN = 1;
export const FILL_FADE = 2;

/**
 * Letters of an alphabet nobody reads: strokes between the points of a 3 × 4 lattice. White on
 * black, because signs are drawn additively and black adds nothing.
 */
export function makeGlyphTexture(rng: Rng): DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const cell = SIZE / GLYPH_CELLS;
  const plot = (cx: number, cy: number, x: number, y: number, v: number): void => {
    if (x < 1 || y < 1 || x > cell - 2 || y > cell - 2) return;
    const i = (cy * cell + Math.round(y)) * SIZE * 4 + (cx * cell + Math.round(x)) * 4;
    const level = Math.max(data[i]!, v);
    data[i] = level;
    data[i + 1] = level;
    data[i + 2] = level;
  };
  const stroke = (
    cx: number,
    cy: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    width = 3,
  ): void => {
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0)) * 2 + 1;
    for (let k = 0; k <= steps; k++) {
      const x = x0 + ((x1 - x0) * k) / steps;
      const y = y0 + ((y1 - y0) * k) / steps;
      for (let dy = -width / 2; dy <= width / 2; dy++)
        for (let dx = -width / 2; dx <= width / 2; dx++) plot(cx, cy, x + dx, y + dy, 255);
    }
  };
  const xs = [7, 16, 25];
  const ys = [5, 12, 19, 26];
  for (let cy = 0; cy < GLYPH_ROWS; cy++) {
    for (let cx = 0; cx < GLYPH_CELLS; cx++) {
      let strokes = 0;
      while (strokes < 4) {
        for (let j = 0; j < 4; j++) {
          for (let i = 0; i < 3; i++) {
            if (i < 2 && rng.chance(0.3)) {
              stroke(cx, cy, xs[i]!, ys[j]!, xs[i + 1]!, ys[j]!);
              strokes++;
            }
            if (j < 3 && rng.chance(0.34)) {
              stroke(cx, cy, xs[i]!, ys[j]!, xs[i]!, ys[j + 1]!);
              strokes++;
            }
            if (i < 2 && j < 3 && rng.chance(0.07)) {
              stroke(cx, cy, xs[i]!, ys[j]!, xs[i + 1]!, ys[j + 1]!);
              strokes++;
            }
          }
        }
      }
    }
  }
  const iy = ICON_ROW;
  // chevron pointing +u, arrow pointing -v, ring, bars, diamond, cross, chevron pointing +v, dots
  stroke(ICON_CHEVRON, iy, 9, 5, 22, 16, 5);
  stroke(ICON_CHEVRON, iy, 22, 16, 9, 27, 5);
  stroke(ICON_ARROW_DOWN, iy, 16, 27, 16, 6, 5);
  stroke(ICON_ARROW_DOWN, iy, 6, 15, 16, 5, 5);
  stroke(ICON_ARROW_DOWN, iy, 26, 15, 16, 5, 5);
  for (let k = 0; k < 40; k++) {
    const a0 = (k / 40) * Math.PI * 2;
    const a1 = ((k + 1) / 40) * Math.PI * 2;
    stroke(
      ICON_RING,
      iy,
      16 + Math.cos(a0) * 10,
      16 + Math.sin(a0) * 10,
      16 + Math.cos(a1) * 10,
      16 + Math.sin(a1) * 10,
      4,
    );
  }
  for (const y of [7, 16, 25]) stroke(ICON_BARS, iy, 4, y, 27, y, 4);
  stroke(ICON_DIAMOND, iy, 16, 4, 27, 16, 4);
  stroke(ICON_DIAMOND, iy, 27, 16, 16, 27, 4);
  stroke(ICON_DIAMOND, iy, 16, 27, 5, 16, 4);
  stroke(ICON_DIAMOND, iy, 5, 16, 16, 4, 4);
  stroke(ICON_CROSS, iy, 6, 6, 26, 26, 5);
  stroke(ICON_CROSS, iy, 26, 6, 6, 26, 5);
  stroke(ICON_CHEVRON_UP, iy, 5, 9, 16, 22, 5);
  stroke(ICON_CHEVRON_UP, iy, 16, 22, 27, 9, 5);
  for (const y of [8, 16, 24]) for (const x of [8, 16, 24]) stroke(ICON_DOTS, iy, x, y, x, y, 4);
  // fills reach the cell edge on purpose: they are stretched over whole panels
  for (let y = 0; y < cell; y++) {
    for (let x = 0; x < cell; x++) {
      const set = (cx: number, v: number): void => {
        const i = (FILL_ROW * cell + y) * SIZE * 4 + (cx * cell + x) * 4;
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
      };
      set(FILL_SOLID, 255);
      set(FILL_SCAN, y % 4 < 2 ? 255 : 70);
      set(FILL_FADE, Math.round(255 * (1 - y / (cell - 1)) ** 2));
    }
  }
  return finish(data, false);
}

/** The streets far below: a faint grid, brighter avenues and a scatter of lights. Tiles seamlessly. */
export function makeStreetTexture(rng: Rng): DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) put(data, x, y, 20, 12, 54);
  // lit blocks
  for (let by = 0; by < 8; by++) {
    for (let bx = 0; bx < 8; bx++) {
      const glow = rng.next();
      if (glow < 0.45) continue;
      const tint = glow > 0.85 ? [70, 30, 120] : glow > 0.7 ? [24, 44, 110] : [34, 18, 80];
      for (let y = 4; y < 29; y++)
        for (let x = 4; x < 29; x++) put(data, bx * 32 + x, by * 32 + y, tint[0]!, tint[1]!, tint[2]!);
    }
  }
  for (let k = 0; k < SIZE; k++) {
    for (let line = 0; line < 8; line++) {
      const avenue = line % 4 === 0;
      const c = avenue ? [255, 90, 220] : line % 2 === 0 ? [60, 200, 255] : [110, 60, 190];
      const width = avenue ? 3 : 1;
      for (let w = 0; w < width; w++) {
        put(data, k, line * 32 + w, c[0]!, c[1]!, c[2]!);
        put(data, line * 32 + w, k, c[0]!, c[1]!, c[2]!);
      }
    }
  }
  for (let k = 0; k < 900; k++) {
    const tint = WINDOW_TINTS[rng.weighted([4, 3, 2, 1])]!;
    const x = rng.int(SIZE);
    const y = rng.int(SIZE);
    put(data, x, y, tint[0], tint[1], tint[2]);
    if (rng.chance(0.3)) put(data, x + 1, y, tint[0], tint[1], tint[2]);
  }
  return finish(data, false);
}
