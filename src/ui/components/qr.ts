/**
 * A QR code for a room link, so that a friend in the same room only has to point a phone at the
 * screen. Written from the standard (ISO/IEC 18004): bytes, error correction level M (about 15 % of
 * the picture may be unreadable), versions 1 to 9. Pure: no page, no network, no dependency.
 */

/** Per version, from 1: error-correction bytes of each block, then the data bytes of each block. */
const LEVEL_M: readonly (readonly [error: number, blocks: readonly number[]])[] = [
  [10, [16]],
  [16, [28]],
  [26, [44]],
  [18, [32, 32]],
  [24, [43, 43]],
  [16, [27, 27, 27, 27]],
  [18, [31, 31, 31, 31]],
  [22, [38, 38, 39, 39]],
  [22, [36, 36, 36, 37, 37]],
];

/** Per version, from 1: the rows and columns on which the small alignment squares are centred. */
const ALIGNMENT: readonly (readonly number[])[] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
];

/** Which squares each of the eight masks turns over (x = column, y = row). */
const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// ---- arithmetic in GF(256), x^8 + x^4 + x^3 + x^2 + 1 ------------------------------------------------

const EXP: number[] = [];
const LOG: number[] = [];
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  EXP[i + 255] = x;
  LOG[x] = i;
  x *= 2;
  if (x > 255) x ^= 0x11d;
}

function times(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!;
}

/** The Reed-Solomon bytes of one block: what is left of the data after division by the generator. */
function errorBytes(data: readonly number[], count: number): number[] {
  // The generator (x + 2^0)(x + 2^1)… , highest power first.
  let generator = [1];
  for (let i = 0; i < count; i++) {
    const next = [...generator, 0];
    generator.forEach((c, j) => (next[j + 1] = next[j + 1]! ^ times(c, EXP[i]!)));
    generator = next;
  }
  let rest = new Array<number>(count).fill(0);
  for (const byte of data) {
    const lead = byte ^ rest[0]!;
    rest = [...rest.slice(1), 0].map((r, j) => r ^ times(generator[j + 1]!, lead));
  }
  return rest;
}

// ---- from text to the stream of bytes ----------------------------------------------------------------

const room = (version: number): number => LEVEL_M[version - 1]![1].reduce((a, b) => a + b, 0);

/** The data of every block in turn, then their error-correction bytes in turn. */
function codewords(bytes: Uint8Array, version: number): number[] {
  const [errorCount, sizes] = LEVEL_M[version - 1]!;
  const capacity = room(version);
  const bits: number[] = [];
  const put = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  put(4, 4); // "bytes follow"
  put(bytes.length, 8);
  bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, bit) => a * 2 + bit, 0));
  for (let filler = 0xec; data.length < capacity; filler ^= 0xec ^ 0x11) data.push(filler);

  let from = 0;
  const blocks = sizes.map((size) => data.slice(from, (from += size)));
  const errors = blocks.map((block) => errorBytes(block, errorCount));
  const out: number[] = [];
  for (let i = 0; i < Math.max(...sizes); i++) for (const b of blocks) if (i < b.length) out.push(b[i]!);
  for (let i = 0; i < errorCount; i++) for (const e of errors) out.push(e[i]!);
  return out;
}

// ---- the picture -------------------------------------------------------------------------------------

/** `value` followed by the remainder of its division by `poly`, `length` bits long. */
function withCheck(value: number, poly: number, length: number): number {
  let rest = value << length;
  for (let bit = 31 - Math.clz32(rest); rest >= 1 << length; bit = 31 - Math.clz32(rest)) {
    rest ^= poly << (bit - length);
  }
  return (value << length) | rest;
}

/** How hard a picture is to read: the four rules of the standard; the mask with the least wins. */
function penalty(dark: readonly boolean[][]): number {
  const size = dark.length;
  let score = 0;
  let total = 0;
  const line = (at: (i: number) => boolean): void => {
    let run = 0;
    let bits = 0;
    for (let i = 0; i < size; i++) {
      run = i > 0 && at(i) === at(i - 1) ? run + 1 : 1;
      if (run === 5) score += 3;
      else if (run > 5) score += 1;
      // dark light dark-dark-dark light dark, with four light squares before or after it
      bits = ((bits << 1) & 0x7ff) | (at(i) ? 1 : 0);
      if (i >= 10 && (bits === 0b10111010000 || bits === 0b00001011101)) score += 40;
    }
  };
  for (let a = 0; a < size; a++) {
    line((i) => dark[a]![i]!);
    line((i) => dark[i]![a]!);
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = dark[y]![x]!;
      if (d) total++;
      if (x > 0 && y > 0 && d === dark[y]![x - 1] && d === dark[y - 1]![x] && d === dark[y - 1]![x - 1])
        score += 3;
    }
  }
  return score + 10 * Math.floor(Math.abs((total * 20) / (size * size) - 10));
}

/** Rows of squares, true = dark; null when the text is too long (more than 180 bytes). */
export function qrCode(text: string): boolean[][] | null {
  const bytes = new TextEncoder().encode(text);
  const version = LEVEL_M.findIndex((_, i) => room(i + 1) >= bytes.length + 2) + 1;
  if (version === 0) return null;
  const size = 17 + 4 * version;
  const last = size - 1;
  const dark = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  /** Squares with a fixed meaning: no data, no mask. */
  const fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, on: boolean): void => {
    if (x < 0 || y < 0 || x > last || y > last) return;
    dark[y]![x] = on;
    fixed[y]![x] = true;
  };

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  const square = (cx: number, cy: number, reach: number, light: (ring: number) => boolean): void => {
    for (let y = -reach; y <= reach; y++)
      for (let x = -reach; x <= reach; x++) set(cx + x, cy + y, !light(Math.max(Math.abs(x), Math.abs(y))));
  };
  // the three large squares, each with its light border
  for (const [x, y] of [
    [3, 3],
    [last - 3, 3],
    [3, last - 3],
  ] as const)
    square(x, y, 4, (ring) => ring === 2 || ring === 4);
  const centres = ALIGNMENT[version - 1]!;
  const far = centres.at(-1);
  for (const y of centres)
    for (const x of centres) {
      const onLargeSquare = (x === 6 && y === 6) || (x === 6 && y === far) || (x === far && y === 6);
      if (!onLargeSquare) square(x, y, 2, (ring) => ring === 1);
    }

  /** Level and mask, written twice. */
  const format = (mask: number): void => {
    const bits = withCheck(mask, 0x537, 10) ^ 0x5412; // (level M is 00)
    const bit = (i: number): boolean => ((bits >> i) & 1) === 1;
    for (let i = 0; i < 15; i++) {
      // round the top left square, stepping over the dotted lines
      if (i < 8) set(8, i < 6 ? i : i + 1, bit(i));
      else set(i === 8 ? 7 : 14 - i, 8, bit(i));
      // the copy: right of the bottom left square and under the top right one
      if (i < 8) set(last - i, 8, bit(i));
      else set(8, size - 15 + i, bit(i));
    }
    set(8, size - 8, true);
  };
  format(0);
  if (version >= 7) {
    const bits = withCheck(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const on = ((bits >> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, on);
      set(b, a, on);
    }
  }

  // The data winds up and down in columns two squares wide, from the lower right corner.
  const stream = codewords(bytes, version);
  let next = 0;
  let up = true;
  for (let right = last; right > 0; right -= 2) {
    if (right === 6) right = 5; // (the dotted line takes a column)
    for (let i = 0; i < size; i++) {
      const y = up ? last - i : i;
      for (const x of [right, right - 1]) {
        if (fixed[y]![x]) continue;
        // (the few squares left over at the end stay light)
        dark[y]![x] = (((stream[next >> 3] ?? 0) >> (7 - (next & 7))) & 1) === 1;
        next++;
      }
    }
    up = !up;
  }

  const turnOver = (mask: number): void => {
    const flip = MASKS[mask]!;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) if (!fixed[y]![x] && flip(x, y)) dark[y]![x] = !dark[y]![x];
  };
  let best = 0;
  let least = Infinity;
  for (let mask = 0; mask < MASKS.length; mask++) {
    turnOver(mask);
    format(mask);
    const score = penalty(dark);
    if (score < least) [best, least] = [mask, score];
    turnOver(mask); // (twice is as it was)
  }
  turnOver(best);
  format(best);
  return dark;
}

/** Light squares around the code that a reader needs to find it. */
export const QR_MARGIN = 4;

/** The dark squares as one SVG path, a unit per square, with the margin included. */
export function qrPath(code: readonly (readonly boolean[])[]): string {
  let path = '';
  code.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      const from = x;
      while (row[x + 1]) x++;
      path += `M${from + QR_MARGIN} ${y + QR_MARGIN}h${x + 1 - from}v1H${from + QR_MARGIN}z`;
    }
  });
  return path;
}
