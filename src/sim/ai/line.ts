/**
 * The racing line: for every ribbon of a track, a lateral offset d(s) that cuts the corners
 * inside the road, the curvature of that line, and where drifting pays off. Baked once per
 * TrackRuntime and cached.
 *
 * The line is found in track coordinates from the ribbon's own lateral curvature, so it holds on
 * banked corners and inside the ring; its final curvature is measured on the actual 3D points.
 */
import { clamp, wrap, wrapDelta } from '@/core/math';
import {
  EDGE_OPEN,
  makeFrame,
  makeTrackPos,
  type PillarRuntime,
  type RibbonRuntime,
  type TrackRuntime,
} from '@/core/track';
import { KART } from '../tuning';
import { AI } from '../tuning-ai';
import type { SpeedProfile } from './profile';

export interface BakedRibbon {
  readonly index: number;
  readonly n: number;
  readonly step: number;
  readonly length: number;
  readonly closed: boolean;
  /** Racing line: lateral offset per sample. */
  readonly d: Float32Array;
  /** Where the kart's centre may be: inside the walls with a margin. lo ≤ 0 ≤ hi. */
  readonly lo: Float32Array;
  readonly hi: Float32Array;
  /** Signed curvature of the line, 1/m, positive = turning right. */
  readonly curv: Float32Array;
  /** Drift zones: -1 drift left, +1 drift right, 0 do not drift. */
  readonly drift: Int8Array;
  /** Branches: where the first and last point sit on the main ribbon (s); 0 on main. */
  readonly entryS: number;
  readonly exitS: number;
}

export interface BakedTrack {
  readonly ribbons: readonly BakedRibbon[];
  /** Speed profiles per top speed, filled on demand by profile.ts. */
  readonly profiles: Map<number, SpeedProfile[]>;
}

const cache = new WeakMap<TrackRuntime, BakedTrack>();

export function bakedTrack(track: TrackRuntime): BakedTrack {
  let baked = cache.get(track);
  if (!baked) {
    baked = { ribbons: track.ribbons.map((rb) => bakeRibbon(track, rb)), profiles: new Map() };
    cache.set(track, baked);
  }
  return baked;
}

/** Linear interpolation of a per-sample array at distance s (wraps on closed ribbons). */
export function sampleAt(
  values: Float32Array,
  rb: { n: number; step: number; length: number; closed: boolean },
  s: number,
): number {
  const { n, step } = rb;
  if (rb.closed) {
    const x = wrap(s, rb.length) / step;
    let i = Math.floor(x);
    if (i >= n) i = n - 1;
    const f = x - i;
    return values[i]! + (values[(i + 1) % n]! - values[i]!) * f;
  }
  const x = clamp(s, 0, rb.length) / step;
  const i = Math.min(Math.floor(x), n - 1);
  const j = Math.min(i + 1, n - 1);
  return values[i]! + (values[j]! - values[i]!) * (x - i);
}

/** Index of the sample nearest to s. */
export function sampleIndex(
  rb: { n: number; step: number; length: number; closed: boolean },
  s: number,
): number {
  if (rb.closed) return Math.round(wrap(s, rb.length) / rb.step) % rb.n;
  return clamp(Math.round(s / rb.step), 0, rb.n - 1);
}

function wallBounds(rb: RibbonRuntime): { lo: Float32Array; hi: Float32Array } {
  const lo = new Float32Array(rb.n);
  const hi = new Float32Array(rb.n);
  const base = KART.radius + AI.wallMargin;
  for (let i = 0; i < rb.n; i++) {
    const w = rb.halfWidth[i]!;
    lo[i] = -Math.max(0, w - base - (rb.edgeL[i] === EDGE_OPEN ? AI.openEdgeMargin : 0));
    hi[i] = Math.max(0, w - base - (rb.edgeR[i] === EDGE_OPEN ? AI.openEdgeMargin : 0));
  }
  return { lo, hi };
}

/**
 * One level of the relaxation: `m` nodes spread evenly along the ribbon, started from `from`
 * (a per-sample line) and written back into a per-sample line by interpolation.
 *
 * A line offset by d from a centre line of curvature k bends by about  k + k²·d + d''.
 * Each pass moves every node to the offset that minimises the sum of bend² − lineShorten·k·d
 * over its neighbourhood (the second term rewards the shorter, inside path), inside the bounds.
 * The problem is convex, so the sweeps settle on the one best line.
 */
function relaxLevel(
  rb: RibbonRuntime,
  lo: Float32Array,
  hi: Float32Array,
  from: Float32Array,
  spacing: number,
  iterations: number,
): Float32Array {
  const closed = rb.closed;
  const exact = spacing <= rb.step;
  const m = exact
    ? rb.n
    : closed
      ? Math.max(8, Math.round(rb.length / spacing))
      : Math.max(4, Math.round(rb.length / spacing) + 1);
  const ds = exact ? rb.step : closed ? rb.length / m : rb.length / (m - 1);
  const nodeLo = new Float64Array(m);
  const nodeHi = new Float64Array(m);
  const kappa = new Float64Array(m);
  const d = new Float64Array(m);
  const reach = Math.max(0, Math.floor(ds / rb.step / 2));
  for (let j = 0; j < m; j++) {
    const s = j * ds;
    // A coarse node stands for every sample around it: the tightest bounds and the mean curvature.
    const centre = sampleIndex(rb, s);
    let a = -Infinity;
    let b = Infinity;
    let sum = 0;
    let count = 0;
    for (let k = -reach; k <= reach; k++) {
      let i = centre + k;
      if (closed) i = ((i % rb.n) + rb.n) % rb.n;
      else if (i < 0 || i >= rb.n) continue;
      a = Math.max(a, lo[i]!);
      b = Math.min(b, hi[i]!);
      sum += rb.curvature[i]!;
      count++;
    }
    if (a > b) a = b = (a + b) / 2;
    nodeLo[j] = a;
    nodeHi[j] = b;
    kappa[j] = count > 0 ? sum / count : 0;
    d[j] = clamp(sampleAt(from, rb, s), a, b);
  }
  const first = closed ? 0 : 2;
  const last = closed ? m - 1 : m - 3;
  const at = (j: number): number => (closed ? ((j % m) + m) % m : j);
  const c1 = 1 / (ds * ds);
  // bend(j) without the terms that hold d[skip]
  const rest = (j: number, skip: number): number => {
    const a = at(j - 1);
    const b = at(j + 1);
    let e = kappa[j]!;
    if (j !== skip) e += (kappa[j]! * kappa[j]! - 2 * c1) * d[j]!;
    if (a !== skip) e += c1 * d[a]!;
    if (b !== skip) e += c1 * d[b]!;
    return e;
  };
  for (let it = 0; it < iterations; it++) {
    for (let j = first; j <= last; j++) {
      const c0 = kappa[j]! * kappa[j]! - 2 * c1;
      const pull =
        c1 * rest(at(j - 1), j) +
        c0 * rest(j, j) +
        c1 * rest(at(j + 1), j) -
        (AI.lineShorten * kappa[j]!) / 2;
      d[j] = clamp(-pull / (2 * c1 * c1 + c0 * c0), nodeLo[j]!, nodeHi[j]!);
    }
  }
  const out = new Float32Array(rb.n);
  const nodes = { n: m, step: ds, length: rb.length, closed };
  const asFloat = Float32Array.from(d);
  for (let i = 0; i < rb.n; i++)
    out[i] = clamp(exact ? d[i]! : sampleAt(asFloat, nodes, i * rb.step), lo[i]!, hi[i]!);
  return out;
}

function solveLine(rb: RibbonRuntime, lo: Float32Array, hi: Float32Array): Float32Array {
  let line: Float32Array = new Float32Array(rb.n);
  // Coarse to fine: the coarse levels find the out-in-out shape of whole corners quickly, the
  // fine ones round it off and fit it around narrow constraints.
  const levels: [number, number][] = [
    [16, 300],
    [8, 200],
    [4, 120],
    [rb.step, 60],
  ];
  for (const [spacing, iterations] of levels) {
    if (spacing > rb.length / 8) continue;
    line = relaxLevel(rb, lo, hi, line, spacing, iterations);
  }
  return line;
}

/** Narrows the bounds around each pillar so the line passes it on the side it already favours. */
function avoidPillars(
  rb: RibbonRuntime,
  pillars: PillarRuntime[],
  line: Float32Array,
  lo: Float32Array,
  hi: Float32Array,
): void {
  for (const p of pillars) {
    const clear = p.radius + KART.radius + AI.hazardMargin;
    const c = sampleIndex(rb, p.s);
    const roomRight = hi[c]! - (p.d + clear);
    const roomLeft = p.d - clear - lo[c]!;
    let right = line[c]! >= p.d;
    if (right && roomRight < 0 && roomLeft > roomRight) right = false;
    else if (!right && roomLeft < 0 && roomRight > roomLeft) right = true;
    const reach = Math.ceil((clear + 2) / rb.step);
    for (let k = -reach; k <= reach; k++) {
      let i = c + k;
      if (rb.closed) i = ((i % rb.n) + rb.n) % rb.n;
      else if (i < 0 || i >= rb.n) continue;
      if (right) lo[i] = Math.min(hi[i]!, Math.max(lo[i]!, p.d + clear));
      else hi[i] = Math.max(lo[i]!, Math.min(hi[i]!, p.d - clear));
    }
  }
}

function lineCurvature(track: TrackRuntime, rb: RibbonRuntime, line: Float32Array): Float32Array {
  const { n, closed } = rb;
  const frame = makeFrame();
  const P = new Float64Array(n * 3);
  const R = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const f = track.frameAt(rb.index, i * rb.step, frame);
    P[i * 3] = f.p.x + f.r.x * line[i]!;
    P[i * 3 + 1] = f.p.y + f.r.y * line[i]!;
    P[i * 3 + 2] = f.p.z + f.r.z * line[i]!;
    R[i * 3] = f.r.x;
    R[i * 3 + 1] = f.r.y;
    R[i * 3 + 2] = f.r.z;
  }
  // Two samples each way: a 4 m baseline keeps the second difference from amplifying noise.
  const span = 2;
  let curv = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let a = i - span;
    let b = i + span;
    if (closed) {
      a = (a + n) % n;
      b = b % n;
    } else {
      a = Math.max(0, a);
      b = Math.min(n - 1, b);
      if (i - a !== b - i) continue;
    }
    const ax = P[i * 3]! - P[a * 3]!;
    const ay = P[i * 3 + 1]! - P[a * 3 + 1]!;
    const az = P[i * 3 + 2]! - P[a * 3 + 2]!;
    const bx = P[b * 3]! - P[i * 3]!;
    const by = P[b * 3 + 1]! - P[i * 3 + 1]!;
    const bz = P[b * 3 + 2]! - P[i * 3 + 2]!;
    const la = Math.hypot(ax, ay, az) || 1;
    const lb = Math.hypot(bx, by, bz) || 1;
    const lateral = (bx - ax) * R[i * 3]! + (by - ay) * R[i * 3 + 1]! + (bz - az) * R[i * 3 + 2]!;
    curv[i] = lateral / (la * lb);
  }
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = closed ? (i - 1 + n) % n : Math.max(0, i - 1);
      const b = closed ? (i + 1) % n : Math.min(n - 1, i + 1);
      next[i] = (curv[a]! + 2 * curv[i]! + curv[b]!) / 4;
    }
    curv = next;
  }
  return curv;
}

/** Marks stretches where the line turns one way tighter than the drift radius for long enough. */
function driftZones(rb: RibbonRuntime, curv: Float32Array): Int8Array {
  const { n, closed } = rb;
  const zones = new Int8Array(n);
  const limit = 1 / AI.driftRadius;
  const side = (i: number): number => (curv[i]! > limit ? 1 : curv[i]! < -limit ? -1 : 0);
  // On a closed ribbon start scanning where no zone is running, so a zone across the seam stays whole.
  let start = 0;
  if (closed) {
    while (start < n && side(start) !== 0) start++;
    if (start === n) start = 0;
  }
  let i = 0;
  while (i < n) {
    const a = (start + i) % n;
    const dir = side(a);
    if (dir === 0) {
      i++;
      continue;
    }
    let len = 1;
    while (i + len < n && side((start + i + len) % n) === dir) len++;
    if (len * rb.step >= AI.driftMinLength) {
      for (let k = 0; k < len; k++) zones[(start + i + k) % n] = dir;
    }
    i += len;
  }
  return zones;
}

function bakeRibbon(track: TrackRuntime, rb: RibbonRuntime): BakedRibbon {
  const { lo, hi } = wallBounds(rb);
  let line = solveLine(rb, lo, hi);
  const pillars = track.features.filter(
    (f): f is PillarRuntime => f.type === 'pillar' && f.ribbon === rb.index,
  );
  if (pillars.length > 0) {
    const lo2 = lo.slice();
    const hi2 = hi.slice();
    avoidPillars(rb, pillars, line, lo2, hi2);
    line = solveLine(rb, lo2, hi2);
  }
  const curv = lineCurvature(track, rb, line);
  let entryS = 0;
  let exitS = 0;
  if (rb.index !== 0) {
    const tp = makeTrackPos();
    const p = { x: rb.pos[0]!, y: rb.pos[1]!, z: rb.pos[2]! };
    entryS = track.locate(0, rb.mainFrom, p, tp, 40).s;
    const e = (rb.n - 1) * 3;
    p.x = rb.pos[e]!;
    p.y = rb.pos[e + 1]!;
    p.z = rb.pos[e + 2]!;
    exitS = track.locate(0, rb.mainTo, p, tp, 40).s;
  }
  return {
    index: rb.index,
    n: rb.n,
    step: rb.step,
    length: rb.length,
    closed: rb.closed,
    d: line,
    lo,
    hi,
    curv,
    drift: driftZones(rb, curv),
    entryS,
    exitS,
  };
}

/** Distance from s to `to` going forward round a loop of the given length, in [0, length). */
export function forwardDistance(s: number, to: number, length: number): number {
  return wrap(to - s, length);
}

/** Signed short-way distance from s to `to` round a loop. */
export function signedDistance(s: number, to: number, length: number): number {
  return wrapDelta(to - s, length);
}
