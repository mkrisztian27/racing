/**
 * The little circuit that loops behind the launch deck: a closed curve through a few points,
 * sampled once at even steps of distance into flat arrays, so that placing a kart on it every
 * frame is two array reads and a blend. Pure numbers (tested in Node).
 */
export type P3 = readonly [number, number, number];

export interface Circuit {
  readonly count: number;
  /** Metres once round. */
  readonly length: number;
  /** count x 3 each: position, unit direction of travel, unit "up" of the banked road. */
  readonly pos: Float32Array;
  readonly dir: Float32Array;
  readonly up: Float32Array;
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t3);
}

/** A closed curve through `points`. `bank` is how far the road leans into its bends. */
export function buildCircuit(points: readonly P3[], count = 256, bank = 9): Circuit {
  const n = points.length;
  const fine = count * 4;
  const raw = new Float64Array((fine + 1) * 3);
  const along = new Float64Array(fine + 1);
  for (let i = 0; i <= fine; i++) {
    const f = ((i % fine) / fine) * n;
    const k = Math.floor(f) % n;
    const t = f - Math.floor(f);
    for (let c = 0; c < 3; c++) {
      const at = (j: number): number => (points[(k + j + n) % n] as P3)[c] as number;
      raw[i * 3 + c] = catmull(at(-1), at(0), at(1), at(2), t);
    }
    if (i > 0) along[i] = (along[i - 1] as number) + Math.hypot(raw[i * 3]! - raw[i * 3 - 3]!, raw[i * 3 + 1]! - raw[i * 3 - 2]!, raw[i * 3 + 2]! - raw[i * 3 - 1]!);
  }
  const length = along[fine] as number;
  const pos = new Float32Array(count * 3);
  const dir = new Float32Array(count * 3);
  const up = new Float32Array(count * 3);
  let j = 0;
  for (let i = 0; i < count; i++) {
    const want = (i / count) * length;
    while (j < fine - 1 && (along[j + 1] as number) < want) j++;
    const span = (along[j + 1] as number) - (along[j] as number) || 1;
    const t = (want - (along[j] as number)) / span;
    for (let c = 0; c < 3; c++) pos[i * 3 + c] = raw[j * 3 + c]! + (raw[j * 3 + 3 + c]! - raw[j * 3 + c]!) * t;
  }
  for (let i = 0; i < count; i++) {
    const a = ((i + count - 1) % count) * 3;
    const b = ((i + 1) % count) * 3;
    const x = pos[b]! - pos[a]!;
    const y = pos[b + 1]! - pos[a + 1]!;
    const z = pos[b + 2]! - pos[a + 2]!;
    const l = Math.hypot(x, y, z) || 1;
    dir[i * 3] = x / l;
    dir[i * 3 + 1] = y / l;
    dir[i * 3 + 2] = z / l;
  }
  const step = length / count;
  for (let i = 0; i < count; i++) {
    // how fast the direction turns, over a few samples so the lean is smooth
    const a = ((i + count - 3) % count) * 3;
    const b = ((i + 3) % count) * 3;
    const k = bank / (6 * step);
    let x = (dir[b]! - dir[a]!) * k;
    let y = 1;
    let z = (dir[b + 2]! - dir[a + 2]!) * k;
    // keep it square to the direction of travel
    const d = x * dir[i * 3]! + y * dir[i * 3 + 1]! + z * dir[i * 3 + 2]!;
    x -= d * dir[i * 3]!;
    y -= d * dir[i * 3 + 1]!;
    z -= d * dir[i * 3 + 2]!;
    const l = Math.hypot(x, y, z) || 1;
    up[i * 3] = x / l;
    up[i * 3 + 1] = y / l;
    up[i * 3 + 2] = z / l;
  }
  return { count, length, pos, dir, up };
}

/** Writes the blend of the two samples round `u` (0..1, wraps) of `field` into `out` at `offset`. */
export function sampleCircuit(field: Float32Array, count: number, u: number, out: Float32Array | number[], offset = 0): void {
  const f = (u - Math.floor(u)) * count;
  const i = Math.floor(f) % count;
  const t = f - Math.floor(f);
  const a = i * 3;
  const b = ((i + 1) % count) * 3;
  out[offset] = field[a]! + (field[b]! - field[a]!) * t;
  out[offset + 1] = field[a + 1]! + (field[b + 1]! - field[a + 1]!) * t;
  out[offset + 2] = field[a + 2]! + (field[b + 2]! - field[a + 2]!) * t;
}
