/**
 * Turns a TrackDef (what authors write) into a TrackRuntime (what the game reads): resamples the
 * splines at a uniform spacing, builds the local frames, resolves spans and features to metres,
 * and answers position queries. See core/track.ts for the conventions.
 */
import {
  EDGE_JUNCTION,
  EDGE_OPEN,
  EDGE_WALL,
  SURF_GAP,
  SURF_GLASS,
  SURF_LAUNCH,
  SURF_LOWGRAV,
  SURF_ROUGH,
  SURF_TUNNEL,
  makeFrame,
  makeTrackPos,
  type FeatureDef,
  type FeatureRuntime,
  type Frame,
  type GridSlot,
  type ItemBoxRuntime,
  type Loc,
  type MinimapDef,
  type MinimapRuntime,
  type PropDef,
  type PropRuntime,
  type RibbonDef,
  type RibbonLink,
  type RibbonRuntime,
  type SurfaceKind,
  type TagRuntime,
  type TrackDef,
  type TrackPos,
  type TrackRuntime,
} from '@/core/track';
import { DEG, clamp, mix, smoothstep, vec3, wrap, wrapDelta, type Vec3 } from '@/core/math';
import { KART, RACE } from '../tuning';

/** Target spacing of runtime samples, metres. */
export const SAMPLE_STEP = 2;
const DENSE_STEP = 0.5;

const SURFACE_BITS: Record<SurfaceKind, number> = {
  gap: SURF_GAP,
  launch: SURF_LAUNCH,
  lowgrav: SURF_LOWGRAV,
  rough: SURF_ROUGH,
  tunnel: SURF_TUNNEL,
  glass: SURF_GLASS,
};

interface Point {
  x: number;
  y: number;
  z: number;
  w: number;
  sl: number;
  sr: number;
  bank: number;
  ux: number;
  uy: number;
  uz: number;
  tag: string | undefined;
}

/** A ribbon while it is being built: the runtime arrays plus the u ↔ s mapping for Loc lookups. */
interface BuiltRibbon {
  rt: RibbonRuntime;
  def: RibbonDef;
  points: Point[];
  /** Distance along the ribbon of control-point parameter u. */
  sOfU(u: number): number;
  /** Distance along the ribbon of a Loc. */
  sOf(loc: Loc): number;
}

function resolvePoints(def: RibbonDef, label: string): Point[] {
  if (def.points.length < (label === 'main' ? 4 : 2)) {
    throw new Error(`track ribbon "${label}" needs more control points`);
  }
  const out: Point[] = [];
  let w = 8;
  let sl = 0;
  let sr = 0;
  let ux = 0;
  let uy = 1;
  let uz = 0;
  for (const cp of def.points) {
    if (cp.w !== undefined) w = cp.w;
    if (cp.sl !== undefined) sl = cp.sl;
    if (cp.sr !== undefined) sr = cp.sr;
    if (cp.up !== undefined) {
      const l = Math.hypot(cp.up[0], cp.up[1], cp.up[2]) || 1;
      ux = cp.up[0] / l;
      uy = cp.up[1] / l;
      uz = cp.up[2] / l;
    }
    out.push({
      x: cp.p[0],
      y: cp.p[1],
      z: cp.p[2],
      w,
      sl,
      sr,
      bank: (cp.bank ?? 0) * DEG,
      ux,
      uy,
      uz,
      tag: cp.tag,
    });
  }
  return out;
}

/** Centripetal Catmull-Rom between p1 and p2 at t in [0,1]. */
function catmullRom(
  p0: Point | Vec3,
  p1: Point | Vec3,
  p2: Point | Vec3,
  p3: Point | Vec3,
  t: number,
  out: Vec3,
): Vec3 {
  const d01 = Math.sqrt(Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z)) || 1e-4;
  const d12 = Math.sqrt(Math.hypot(p2.x - p1.x, p2.y - p1.y, p2.z - p1.z)) || 1e-4;
  const d23 = Math.sqrt(Math.hypot(p3.x - p2.x, p3.y - p2.y, p3.z - p2.z)) || 1e-4;
  const t0 = 0;
  const t1 = t0 + d01;
  const t2 = t1 + d12;
  const t3 = t2 + d23;
  const tt = t1 + (t2 - t1) * t;
  const a1 = (t1 - tt) / (t1 - t0);
  const a1b = (tt - t0) / (t1 - t0);
  const a2 = (t2 - tt) / (t2 - t1);
  const a2b = (tt - t1) / (t2 - t1);
  const a3 = (t3 - tt) / (t3 - t2);
  const a3b = (tt - t2) / (t3 - t2);
  const b1 = (t2 - tt) / (t2 - t0);
  const b1b = (tt - t0) / (t2 - t0);
  const b2 = (t3 - tt) / (t3 - t1);
  const b2b = (tt - t1) / (t3 - t1);
  const A1x = a1 * p0.x + a1b * p1.x;
  const A1y = a1 * p0.y + a1b * p1.y;
  const A1z = a1 * p0.z + a1b * p1.z;
  const A2x = a2 * p1.x + a2b * p2.x;
  const A2y = a2 * p1.y + a2b * p2.y;
  const A2z = a2 * p1.z + a2b * p2.z;
  const A3x = a3 * p2.x + a3b * p3.x;
  const A3y = a3 * p2.y + a3b * p3.y;
  const A3z = a3 * p2.z + a3b * p3.z;
  const B1x = b1 * A1x + b1b * A2x;
  const B1y = b1 * A1y + b1b * A2y;
  const B1z = b1 * A1z + b1b * A2z;
  const B2x = b2 * A2x + b2b * A3x;
  const B2y = b2 * A2y + b2b * A3y;
  const B2z = b2 * A2z + b2b * A3z;
  out.x = a2 * B1x + a2b * B2x;
  out.y = a2 * B1y + a2b * B2y;
  out.z = a2 * B1z + a2b * B2z;
  return out;
}

function buildRibbon(def: RibbonDef, index: number, id: string, closed: boolean): BuiltRibbon {
  const pts = resolvePoints(def, id);
  const N = pts.length;
  const segCount = closed ? N : N - 1;

  const ctl = (k: number): Point | Vec3 => {
    if (closed) return pts[((k % N) + N) % N] as Point;
    if (k < 0) {
      const a = pts[0] as Point;
      const b = pts[1] as Point;
      return { x: 2 * a.x - b.x, y: 2 * a.y - b.y, z: 2 * a.z - b.z };
    }
    if (k >= N) {
      const a = pts[N - 1] as Point;
      const b = pts[N - 2] as Point;
      return { x: 2 * a.x - b.x, y: 2 * a.y - b.y, z: 2 * a.z - b.z };
    }
    return pts[k] as Point;
  };

  // ---- dense polyline with its control-point parameter u and cumulative length ----
  const dx: number[] = [];
  const dy: number[] = [];
  const dz: number[] = [];
  const du: number[] = [];
  const tmp = vec3();
  for (let k = 0; k < segCount; k++) {
    const a = ctl(k);
    const b = ctl(k + 1);
    const chord = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    const m = Math.max(4, Math.ceil(chord / DENSE_STEP));
    for (let j = 0; j < m; j++) {
      catmullRom(ctl(k - 1), a, b, ctl(k + 2), j / m, tmp);
      dx.push(tmp.x);
      dy.push(tmp.y);
      dz.push(tmp.z);
      du.push(k + j / m);
    }
  }
  if (!closed) {
    const last = pts[N - 1] as Point;
    dx.push(last.x);
    dy.push(last.y);
    dz.push(last.z);
    du.push(N - 1);
  }
  const M = dx.length;
  const dlen: number[] = [0];
  for (let i = 1; i < M; i++) {
    dlen.push(
      (dlen[i - 1] as number) + Math.hypot(dx[i]! - dx[i - 1]!, dy[i]! - dy[i - 1]!, dz[i]! - dz[i - 1]!),
    );
  }
  const closing = closed ? Math.hypot(dx[0]! - dx[M - 1]!, dy[0]! - dy[M - 1]!, dz[0]! - dz[M - 1]!) : 0;
  const total = (dlen[M - 1] as number) + closing;

  // ---- uniform resample ----
  const n = closed
    ? Math.max(8, Math.round(total / SAMPLE_STEP))
    : Math.max(2, Math.round(total / SAMPLE_STEP) + 1);
  const step = closed ? total / n : total / (n - 1);
  const pos = new Float32Array(n * 3);
  const tan = new Float32Array(n * 3);
  const up = new Float32Array(n * 3);
  const right = new Float32Array(n * 3);
  const halfWidth = new Float32Array(n);
  const shoulderL = new Float32Array(n);
  const shoulderR = new Float32Array(n);
  const curvature = new Float32Array(n);
  const bank = new Float32Array(n);
  const hint = new Float32Array(n * 3);

  let j = 0;
  for (let i = 0; i < n; i++) {
    const target = Math.min(i * step, total);
    while (j < M - 1 && (dlen[j + 1] as number) <= target) j++;
    const j1 = j + 1 < M ? j + 1 : closed ? 0 : j;
    const segStart = dlen[j] as number;
    const segLen = j + 1 < M ? (dlen[j + 1] as number) - segStart : closing;
    const f = segLen > 1e-9 ? clamp((target - segStart) / segLen, 0, 1) : 0;
    pos[i * 3] = mix(dx[j]!, dx[j1]!, f);
    pos[i * 3 + 1] = mix(dy[j]!, dy[j1]!, f);
    pos[i * 3 + 2] = mix(dz[j]!, dz[j1]!, f);
    const u0 = du[j] as number;
    const u1 = j + 1 < M ? (du[j + 1] as number) : segCount;
    const u = mix(u0, u1, f);
    // attributes at u
    const k = Math.min(Math.floor(u), segCount - 1);
    const a = pts[closed ? k % N : k] as Point;
    const b = pts[closed ? (k + 1) % N : Math.min(k + 1, N - 1)] as Point;
    const e = smoothstep(u - k);
    halfWidth[i] = mix(a.w, b.w, e);
    shoulderL[i] = mix(a.sl, b.sl, e);
    shoulderR[i] = mix(a.sr, b.sr, e);
    bank[i] = mix(a.bank, b.bank, e);
    hint[i * 3] = mix(a.ux, b.ux, e);
    hint[i * 3 + 1] = mix(a.uy, b.uy, e);
    hint[i * 3 + 2] = mix(a.uz, b.uz, e);
  }

  // ---- frames ----
  let pnx = 0;
  let pny = 1;
  let pnz = 0;
  for (let i = 0; i < n; i++) {
    const ia = closed ? (i - 1 + n) % n : Math.max(i - 1, 0);
    const ib = closed ? (i + 1) % n : Math.min(i + 1, n - 1);
    let tx = pos[ib * 3]! - pos[ia * 3]!;
    let ty = pos[ib * 3 + 1]! - pos[ia * 3 + 1]!;
    let tz = pos[ib * 3 + 2]! - pos[ia * 3 + 2]!;
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl;
    ty /= tl;
    tz /= tl;
    // up hint made perpendicular to the tangent
    let hx = hint[i * 3]!;
    let hy = hint[i * 3 + 1]!;
    let hz = hint[i * 3 + 2]!;
    const hd = hx * tx + hy * ty + hz * tz;
    hx -= tx * hd;
    hy -= ty * hd;
    hz -= tz * hd;
    let hl = Math.hypot(hx, hy, hz);
    if (hl < 1e-3) {
      // hint parallel to the tangent: carry the previous normal
      const pd = pnx * tx + pny * ty + pnz * tz;
      hx = pnx - tx * pd;
      hy = pny - ty * pd;
      hz = pnz - tz * pd;
      hl = Math.hypot(hx, hy, hz) || 1;
    }
    hx /= hl;
    hy /= hl;
    hz /= hl;
    // r0 = t × n0
    const rx0 = ty * hz - tz * hy;
    const ry0 = tz * hx - tx * hz;
    const rz0 = tx * hy - ty * hx;
    // bank: tilt the normal toward the right so the right edge drops
    const c = Math.cos(bank[i]!);
    const s = Math.sin(bank[i]!);
    const nx = hx * c + rx0 * s;
    const ny = hy * c + ry0 * s;
    const nz = hz * c + rz0 * s;
    const rx = ty * nz - tz * ny;
    const ry = tz * nx - tx * nz;
    const rz = tx * ny - ty * nx;
    tan[i * 3] = tx;
    tan[i * 3 + 1] = ty;
    tan[i * 3 + 2] = tz;
    up[i * 3] = nx;
    up[i * 3 + 1] = ny;
    up[i * 3 + 2] = nz;
    right[i * 3] = rx;
    right[i * 3 + 1] = ry;
    right[i * 3 + 2] = rz;
    pnx = nx;
    pny = ny;
    pnz = nz;
  }
  for (let i = 0; i < n; i++) {
    const ia = closed ? (i - 1 + n) % n : Math.max(i - 1, 0);
    const ib = closed ? (i + 1) % n : Math.min(i + 1, n - 1);
    const span = (closed ? 2 : ib - ia) * step || step;
    const ddx = tan[ib * 3]! - tan[ia * 3]!;
    const ddy = tan[ib * 3 + 1]! - tan[ia * 3 + 1]!;
    const ddz = tan[ib * 3 + 2]! - tan[ia * 3 + 2]!;
    curvature[i] = (ddx * right[i * 3]! + ddy * right[i * 3 + 1]! + ddz * right[i * 3 + 2]!) / span;
  }

  const length = closed ? total : step * (n - 1);
  const rt: RibbonRuntime = {
    index,
    id,
    closed,
    n,
    step,
    length,
    pos,
    tan,
    up,
    right,
    halfWidth,
    shoulderL,
    shoulderR,
    curvature,
    edgeL: new Uint8Array(n).fill(EDGE_WALL),
    edgeR: new Uint8Array(n).fill(EDGE_WALL),
    surface: new Uint8Array(n),
    gravity: new Float32Array(n).fill(1),
    links: [],
    mainFrom: 0,
    mainTo: 0,
  };

  // ---- u → s ----
  const sOfU = (uIn: number): number => {
    const u = closed ? wrap(uIn, segCount) : clamp(uIn, 0, segCount);
    // dense points are ordered by u; binary search
    let lo = 0;
    let hi = M - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((du[mid] as number) <= u) lo = mid;
      else hi = mid - 1;
    }
    const uA = du[lo] as number;
    const uB = lo + 1 < M ? (du[lo + 1] as number) : segCount;
    const sA = dlen[lo] as number;
    const sB = lo + 1 < M ? (dlen[lo + 1] as number) : total;
    const f = uB > uA ? clamp((u - uA) / (uB - uA), 0, 1) : 0;
    return clamp(mix(sA, sB, f), 0, length);
  };
  const sOf = (loc: Loc): number => {
    let s: number;
    if (typeof loc === 'number') {
      s = sOfU(loc);
    } else {
      const k = pts.findIndex((p) => p.tag === loc.tag);
      if (k < 0) throw new Error(`track ribbon "${id}": unknown tag "${loc.tag}"`);
      s = sOfU(k) + (loc.m ?? 0);
    }
    return closed ? wrap(s, length) : clamp(s, 0, length);
  };

  return { rt, def, points: pts, sOfU, sOf };
}

/** Calls fn(i) for every sample whose distance lies in [s0, s1] (wrapping on closed ribbons). */
function forSamplesIn(rt: RibbonRuntime, s0: number, s1: number, fn: (i: number) => void): void {
  const { n, step, closed } = rt;
  if (!closed && s1 < s0) {
    const t = s0;
    s0 = s1;
    s1 = t;
  }
  const i0 = Math.ceil(s0 / step - 1e-6);
  const i1 = Math.floor(s1 / step + 1e-6);
  if (closed && s1 < s0) {
    for (let i = i0; i < n; i++) fn(i);
    for (let i = 0; i <= Math.min(i1, n - 1); i++) fn(i);
  } else {
    for (let i = Math.max(i0, 0); i <= Math.min(i1, n - 1); i++) fn(i);
  }
}

function applySpans(b: BuiltRibbon): void {
  const { rt, def } = b;
  for (const span of def.edges ?? []) {
    const code = span.edge === 'open' ? EDGE_OPEN : EDGE_WALL;
    forSamplesIn(rt, b.sOf(span.from), b.sOf(span.to), (i) => {
      if (span.side !== 'R') rt.edgeL[i] = code;
      if (span.side !== 'L') rt.edgeR[i] = code;
    });
  }
  for (const span of def.surfaces ?? []) {
    const bit = SURFACE_BITS[span.kind];
    forSamplesIn(rt, b.sOf(span.from), b.sOf(span.to), (i) => {
      rt.surface[i] = (rt.surface[i] as number) | bit;
      if (span.kind === 'lowgrav') rt.gravity[i] = span.value ?? KART.lowGravity;
    });
  }
}

class Track implements TrackRuntime {
  readonly def: TrackDef;
  readonly ribbons: RibbonRuntime[];
  readonly main: RibbonRuntime;
  readonly length: number;
  features: FeatureRuntime[] = [];
  itemBoxes: ItemBoxRuntime[] = [];
  startS = 0;
  grid: GridSlot[] = [];
  minimap!: MinimapRuntime;
  tags = new Map<string, TagRuntime>();
  props: PropRuntime[] = [];
  /** Loc → distance, one function per ribbon (set by buildTrack). */
  locators: Array<(loc: Loc) => number> = [];

  private readonly fA = makeFrame();
  private readonly fB = makeFrame();
  private readonly tp = makeTrackPos();
  /** Lap distance per sample of each branch, built on first use (see mainS). */
  private readonly mainTables: Array<Float64Array | undefined> = [];

  constructor(def: TrackDef, ribbons: RibbonRuntime[]) {
    this.def = def;
    this.ribbons = ribbons;
    this.main = ribbons[0] as RibbonRuntime;
    this.length = this.main.length;
  }

  frameAt(ribbon: number, s: number, out: Frame): Frame {
    const rb = this.ribbons[ribbon] as RibbonRuntime;
    const { n, step } = rb;
    let i: number;
    let j: number;
    let f: number;
    if (rb.closed) {
      const x = wrap(s, rb.length) / step;
      i = Math.floor(x);
      if (i >= n) i = n - 1;
      f = x - i;
      j = (i + 1) % n;
    } else {
      const x = clamp(s, 0, rb.length) / step;
      i = Math.min(Math.floor(x), n - 1);
      f = x - i;
      j = Math.min(i + 1, n - 1);
    }
    const i3 = i * 3;
    const j3 = j * 3;
    const P = rb.pos;
    const T = rb.tan;
    const U = rb.up;
    out.p.x = mix(P[i3]!, P[j3]!, f);
    out.p.y = mix(P[i3 + 1]!, P[j3 + 1]!, f);
    out.p.z = mix(P[i3 + 2]!, P[j3 + 2]!, f);
    let tx = mix(T[i3]!, T[j3]!, f);
    let ty = mix(T[i3 + 1]!, T[j3 + 1]!, f);
    let tz = mix(T[i3 + 2]!, T[j3 + 2]!, f);
    // Not Math.hypot, here and below: on V8 it allocates on every call, and this is the hottest
    // function of the tick.
    const tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
    tx /= tl;
    ty /= tl;
    tz /= tl;
    const ux = mix(U[i3]!, U[j3]!, f);
    const uy = mix(U[i3 + 1]!, U[j3 + 1]!, f);
    const uz = mix(U[i3 + 2]!, U[j3 + 2]!, f);
    // r = t × n, then n = r × t so the three stay orthonormal
    let rx = ty * uz - tz * uy;
    let ry = tz * ux - tx * uz;
    let rz = tx * uy - ty * ux;
    const rl = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
    rx /= rl;
    ry /= rl;
    rz /= rl;
    out.t.x = tx;
    out.t.y = ty;
    out.t.z = tz;
    out.r.x = rx;
    out.r.y = ry;
    out.r.z = rz;
    out.n.x = ry * tz - rz * ty;
    out.n.y = rz * tx - rx * tz;
    out.n.z = rx * ty - ry * tx;
    out.halfWidth = mix(rb.halfWidth[i]!, rb.halfWidth[j]!, f);
    out.shoulderL = mix(rb.shoulderL[i]!, rb.shoulderL[j]!, f);
    out.shoulderR = mix(rb.shoulderR[i]!, rb.shoulderR[j]!, f);
    out.curvature = mix(rb.curvature[i]!, rb.curvature[j]!, f);
    const near = f < 0.5 ? i : j;
    out.edgeL = rb.edgeL[near]!;
    out.edgeR = rb.edgeR[near]!;
    out.surface = rb.surface[near]!;
    out.gravity = rb.gravity[near]!;
    return out;
  }

  toWorld(ribbon: number, s: number, d: number, h: number, out: Vec3): Vec3 {
    const F = this.frameAt(ribbon, s, this.fA);
    out.x = F.p.x + F.r.x * d + F.n.x * h;
    out.y = F.p.y + F.r.y * d + F.n.y * h;
    out.z = F.p.z + F.r.z * d + F.n.z * h;
    return out;
  }

  locate(ribbon: number, sHint: number, pos: Vec3, out: TrackPos, window = 8): TrackPos {
    const rb = this.ribbons[ribbon] as RibbonRuntime;
    const { n, step, closed } = rb;
    const P = rb.pos;
    const i0 = Math.round((closed ? wrap(sHint, rb.length) : clamp(sHint, 0, rb.length)) / step);
    let best = -1;
    let bestD = Infinity;
    for (let k = -window; k <= window; k++) {
      let i = i0 + k;
      if (closed) i = ((i % n) + n) % n;
      else if (i < 0 || i >= n) continue;
      const ax = pos.x - P[i * 3]!;
      const ay = pos.y - P[i * 3 + 1]!;
      const az = pos.z - P[i * 3 + 2]!;
      const d2 = ax * ax + ay * ay + az * az;
      if (d2 < bestD) {
        bestD = d2;
        best = i;
      }
    }
    if (best < 0) best = clamp(i0, 0, n - 1);
    return this.refine(rb, best, pos, out);
  }

  locateGlobal(pos: Vec3, out: TrackPos): TrackPos {
    let bestRibbon = 0;
    let best = 0;
    let bestD = Infinity;
    for (const rb of this.ribbons) {
      const P = rb.pos;
      for (let i = 0; i < rb.n; i++) {
        const ax = pos.x - P[i * 3]!;
        const ay = pos.y - P[i * 3 + 1]!;
        const az = pos.z - P[i * 3 + 2]!;
        const d2 = ax * ax + ay * ay + az * az;
        if (d2 < bestD) {
          bestD = d2;
          best = i;
          bestRibbon = rb.index;
        }
      }
    }
    return this.refine(this.ribbons[bestRibbon] as RibbonRuntime, best, pos, out);
  }

  /** From the nearest sample, finds the exact distance along the adjacent segments, then d and h. */
  private refine(rb: RibbonRuntime, best: number, pos: Vec3, out: TrackPos): TrackPos {
    const { n, step, closed } = rb;
    const P = rb.pos;
    let bestS = best * step;
    let bestD = Infinity;
    for (let side = -1; side <= 0; side++) {
      let a = best + side;
      let b = a + 1;
      if (closed) {
        a = (a + n) % n;
        b = b % n;
      } else if (a < 0 || b >= n) {
        continue;
      }
      const ax = P[a * 3]!;
      const ay = P[a * 3 + 1]!;
      const az = P[a * 3 + 2]!;
      const ex = P[b * 3]! - ax;
      const ey = P[b * 3 + 1]! - ay;
      const ez = P[b * 3 + 2]! - az;
      const el = ex * ex + ey * ey + ez * ez || 1;
      const u = clamp(((pos.x - ax) * ex + (pos.y - ay) * ey + (pos.z - az) * ez) / el, 0, 1);
      const cx = pos.x - (ax + ex * u);
      const cy = pos.y - (ay + ey * u);
      const cz = pos.z - (az + ez * u);
      const d2 = cx * cx + cy * cy + cz * cz;
      if (d2 < bestD) {
        bestD = d2;
        bestS = (best + side + u) * step;
      }
    }
    const s = closed ? wrap(bestS, rb.length) : clamp(bestS, 0, rb.length);
    const F = this.frameAt(rb.index, s, this.fA);
    const px = pos.x - F.p.x;
    const py = pos.y - F.p.y;
    const pz = pos.z - F.p.z;
    out.ribbon = rb.index;
    out.s = s;
    out.d = px * F.r.x + py * F.r.y + pz * F.r.z;
    out.h = px * F.n.x + py * F.n.y + pz * F.n.z;
    return out;
  }

  resolve(pos: Vec3, current: TrackPos, out: TrackPos): TrackPos {
    this.locate(current.ribbon, current.s, pos, out);
    const rb = this.ribbons[out.ribbon] as RibbonRuntime;
    if (rb.links.length === 0) return out;
    const F = this.frameAt(out.ribbon, out.s, this.fB);
    const side = out.d < -(F.halfWidth + F.shoulderL) ? 'L' : out.d > F.halfWidth + F.shoulderR ? 'R' : null;
    const atEnd = !rb.closed && (out.s <= 0.05 || out.s >= rb.length - 0.05);
    if (side === null && !atEnd) return out;
    const cand = this.tp;
    for (const link of rb.links) {
      const half = (link.to - link.from) / 2 + 1;
      const mid = (link.from + link.to) / 2;
      const off = rb.closed ? wrapDelta(out.s - mid, rb.length) : out.s - mid;
      if (off < -half || off > half) continue;
      if (!atEnd && link.side !== side) continue;
      this.locate(link.other, link.otherS, pos, cand, 30);
      const G = this.frameAt(cand.ribbon, cand.s, this.fB);
      if (
        cand.d >= -(G.halfWidth + G.shoulderL) &&
        cand.d <= G.halfWidth + G.shoulderR &&
        Math.abs(cand.h) < 2.5
      ) {
        out.ribbon = cand.ribbon;
        out.s = cand.s;
        out.d = cand.d;
        out.h = cand.h;
        return out;
      }
    }
    return out;
  }

  sOf(loc: Loc, ribbon = 0): number {
    const locate = this.locators[ribbon];
    if (!locate) throw new Error(`track has no ribbon ${ribbon}`);
    return locate(loc);
  }

  mainS(ribbon: number, s: number): number {
    if (ribbon === 0) return wrap(s, this.length);
    const rb = this.ribbons[ribbon] as RibbonRuntime;
    const table = (this.mainTables[ribbon] ??= this.buildMainTable(rb));
    const x = clamp(s, 0, rb.length) / rb.step;
    const i = Math.min(Math.floor(x), rb.n - 1);
    const j = Math.min(i + 1, rb.n - 1);
    return wrap(mix(table[i]!, table[j]!, x - i), this.length);
  }

  /**
   * Lap distance for every sample of a branch (unwrapped: it may run past the lap length).
   * Where the branch runs alongside the main road (its two junctions, where karts change ribbon)
   * it is the main-road distance of the point beside it, so progress does not step when a kart
   * crosses from one to the other; in between it is spread evenly. It never runs backwards.
   */
  private buildMainTable(rb: RibbonRuntime): Float64Array {
    const L = this.length;
    const tp = makeTrackPos();
    const p = vec3();
    const table = new Float64Array(rb.n);
    let startTo = 0;
    let endFrom = rb.length;
    for (const link of rb.links) {
      if (link.other !== 0) continue;
      if (link.from <= 0.05) startTo = Math.max(startTo, link.to);
      if (link.to >= rb.length - 0.05) endFrom = Math.min(endFrom, link.from);
    }
    if (startTo >= endFrom) startTo = endFrom = rb.length / 2;
    const project = (i: number, atStart: boolean): number => {
      p.x = rb.pos[i * 3]!;
      p.y = rb.pos[i * 3 + 1]!;
      p.z = rb.pos[i * 3 + 2]!;
      const hint = atStart ? rb.mainFrom : rb.mainTo;
      const at = this.locate(0, hint, p, tp, 45).s;
      return atStart ? rb.mainFrom + wrapDelta(at - rb.mainFrom, L) : rb.mainFrom + wrap(at - rb.mainFrom, L);
    };
    const a = Math.min(rb.n - 1, Math.floor(startTo / rb.step));
    const b = Math.max(a + 1, Math.min(rb.n - 1, Math.ceil(endFrom / rb.step)));
    for (let i = 0; i <= a; i++) table[i] = project(i, true);
    for (let i = b; i < rb.n; i++) table[i] = project(i, false);
    const from = table[a]!;
    const to = Math.max(from, table[Math.min(b, rb.n - 1)]!);
    for (let i = a + 1; i < b; i++) table[i] = from + ((to - from) * (i - a)) / (b - a);
    for (let i = 1; i < rb.n; i++) if (table[i]! < table[i - 1]!) table[i] = table[i - 1]!;
    return table;
  }
}

/** True when a world point lies on the drivable surface of a ribbon (searching near sHint). */
function onSurface(
  track: Track,
  rb: RibbonRuntime,
  sHint: number,
  p: Vec3,
  window: number,
  tp: TrackPos,
  f: Frame,
): boolean {
  track.locate(rb.index, sHint, p, tp, window);
  track.frameAt(rb.index, tp.s, f);
  // Open ribbons clamp s at their ends: a point beyond an end is not on the ribbon.
  const along = (p.x - f.p.x) * f.t.x + (p.y - f.p.y) * f.t.y + (p.z - f.p.z) * f.t.z;
  if (Math.abs(along) > rb.step) return false;
  const margin = 0.3;
  return (
    tp.d >= -(f.halfWidth + f.shoulderL + margin) &&
    tp.d <= f.halfWidth + f.shoulderR + margin &&
    Math.abs(tp.h) < 2
  );
}

/**
 * Finds where a branch overlaps the main ribbon at one of its ends and opens the edges there:
 * a stretch of edge becomes EDGE_JUNCTION exactly where the other ribbon's surface lies beyond it,
 * so the opening in the main road is as wide as the branch and the branch's outer side keeps its
 * own wall. Records the link on both ribbons for Track.resolve().
 */
function linkBranchEnd(track: Track, branch: RibbonRuntime, atStart: boolean): void {
  const main = track.main;
  const L = main.length;
  const tp = makeTrackPos();
  const f = makeFrame();
  const p = vec3();
  const reach = Math.min(80, branch.length / 2);
  const hint = atStart ? branch.mainFrom : branch.mainTo;
  const mainWindow = 45;

  // 1. The zone: branch samples near this end whose road touches the main road.
  let relMin = Infinity;
  let relMax = -Infinity;
  let dSum = 0;
  let count = 0;
  let zoneEnd = 0;
  for (let i = 0; i < branch.n; i++) {
    const sb = i * branch.step;
    const fromEnd = atStart ? sb : branch.length - sb;
    if (fromEnd > reach) continue;
    p.x = branch.pos[i * 3]!;
    p.y = branch.pos[i * 3 + 1]!;
    p.z = branch.pos[i * 3 + 2]!;
    track.locate(0, hint, p, tp, mainWindow);
    const k = Math.round(tp.s / main.step) % main.n;
    const limit =
      main.halfWidth[k]! + Math.max(main.shoulderL[k]!, main.shoulderR[k]!) + branch.halfWidth[i]!;
    if (Math.abs(tp.d) <= limit && Math.abs(tp.h) < 2) {
      const rel = wrapDelta(tp.s - hint, L);
      relMin = Math.min(relMin, rel);
      relMax = Math.max(relMax, rel);
      dSum += tp.d;
      count++;
      zoneEnd = Math.max(zoneEnd, fromEnd);
    }
  }
  if (count === 0) return;
  const side: 'L' | 'R' = dSum < 0 ? 'L' : 'R';
  const branchHint = atStart ? zoneEnd / 2 : branch.length - zoneEnd / 2;
  const branchWindow = Math.ceil(reach / branch.step) + 8;

  // 2. Open the main road's edge where the branch's surface lies beyond it.
  let openMin = Infinity;
  let openMax = -Infinity;
  const k0 = Math.floor((hint + relMin - 12) / main.step);
  const k1 = Math.ceil((hint + relMax + 12) / main.step);
  for (let kk = k0; kk <= k1; kk++) {
    const k = ((kk % main.n) + main.n) % main.n;
    const reachOut = main.halfWidth[k]! + (side === 'L' ? main.shoulderL[k]! : main.shoulderR[k]!) + 0.6;
    const sign = side === 'L' ? -1 : 1;
    p.x = main.pos[k * 3]! + main.right[k * 3]! * reachOut * sign;
    p.y = main.pos[k * 3 + 1]! + main.right[k * 3 + 1]! * reachOut * sign;
    p.z = main.pos[k * 3 + 2]! + main.right[k * 3 + 2]! * reachOut * sign;
    if (!onSurface(track, branch, branchHint, p, branchWindow, tp, f)) continue;
    if (side === 'L') main.edgeL[k] = EDGE_JUNCTION;
    else main.edgeR[k] = EDGE_JUNCTION;
    const rel = kk * main.step - hint;
    openMin = Math.min(openMin, rel);
    openMax = Math.max(openMax, rel);
  }
  if (openMin === Infinity) {
    // The branch never crosses the main road's edge here (it starts or ends inside the road):
    // fall back to the whole zone so karts can still change ribbon.
    openMin = relMin;
    openMax = relMax;
  }
  // The link spans the whole stretch where the two roads run together, not just the opening, so
  // tools can tell an intended junction from an accidental overlap. `from` <= `to` always; on a
  // junction that straddles the start of the lap they run below 0 or beyond the lap length.
  main.links.push({
    side,
    from: hint + Math.min(relMin, openMin) - 3,
    to: hint + Math.max(relMax, openMax) + 3,
    other: branch.index,
    otherS: branchHint,
  });

  // 3. Open each side of the branch where the main road's surface lies beyond it.
  let bMin = Infinity;
  let bMax = -Infinity;
  for (let i = 0; i < branch.n; i++) {
    const sb = i * branch.step;
    const fromEnd = atStart ? sb : branch.length - sb;
    if (fromEnd > zoneEnd + 6) continue;
    for (const sign of [-1, 1] as const) {
      const reachOut = branch.halfWidth[i]! + (sign < 0 ? branch.shoulderL[i]! : branch.shoulderR[i]!) + 0.6;
      p.x = branch.pos[i * 3]! + branch.right[i * 3]! * reachOut * sign;
      p.y = branch.pos[i * 3 + 1]! + branch.right[i * 3 + 1]! * reachOut * sign;
      p.z = branch.pos[i * 3 + 2]! + branch.right[i * 3 + 2]! * reachOut * sign;
      if (!onSurface(track, main, hint, p, mainWindow, tp, f)) continue;
      if (sign < 0) branch.edgeL[i] = EDGE_JUNCTION;
      else branch.edgeR[i] = EDGE_JUNCTION;
      bMin = Math.min(bMin, sb);
      bMax = Math.max(bMax, sb);
    }
  }
  const bFrom = atStart ? 0 : Math.min(bMin, branch.length - zoneEnd);
  const bTo = atStart ? Math.max(bMax, zoneEnd) : branch.length;
  const mainS = wrap(hint + (relMin + relMax) / 2, L);
  branch.links.push(
    { side: 'L', from: bFrom, to: bTo, other: 0, otherS: mainS },
    { side: 'R', from: bFrom, to: bTo, other: 0, otherS: mainS },
  );
}

function buildTags(track: Track, built: BuiltRibbon[]): void {
  for (const b of built) {
    for (const point of b.points) {
      // The main ribbon is first, so its tags win over a branch that reuses a name.
      if (point.tag === undefined || track.tags.has(point.tag)) continue;
      track.tags.set(point.tag, { ribbon: b.rt.index, s: b.sOf({ tag: point.tag }) });
    }
  }
}

function buildProps(track: Track, built: BuiltRibbon[], defs: readonly PropDef[]): void {
  const F = makeFrame();
  for (const def of defs) {
    const prop: PropRuntime = {
      kind: def.kind,
      pos: vec3(),
      fwd: vec3(0, 0, -1),
      up: vec3(0, 1, 0),
      right: vec3(1, 0, 0),
      ribbon: -1,
      s: 0,
      d: def.d ?? 0,
      h: def.h ?? 0,
      scale: def.scale ?? 1,
      params: def.params ?? {},
    };
    if (def.pos) {
      prop.pos.x = def.pos[0];
      prop.pos.y = def.pos[1];
      prop.pos.z = def.pos[2];
    } else {
      const b = def.ribbon === undefined ? built[0] : built.find((x) => x.rt.id === def.ribbon);
      if (!b) throw new Error(`track prop "${def.kind}" refers to unknown ribbon "${def.ribbon}"`);
      prop.ribbon = b.rt.index;
      prop.s = b.sOf(def.at ?? 0);
      track.frameAt(prop.ribbon, prop.s, F);
      track.toWorld(prop.ribbon, prop.s, prop.d, prop.h, prop.pos);
      prop.fwd = vec3(F.t.x, F.t.y, F.t.z);
      prop.up = vec3(F.n.x, F.n.y, F.n.z);
      prop.right = vec3(F.r.x, F.r.y, F.r.z);
    }
    const a = (def.rot ?? 0) * DEG;
    if (a !== 0) {
      // turn forward and right about the local up axis (positive = clockwise seen from above)
      const c = Math.cos(a);
      const sn = Math.sin(a);
      const { fwd, right } = prop;
      const fx = fwd.x * c + right.x * sn;
      const fy = fwd.y * c + right.y * sn;
      const fz = fwd.z * c + right.z * sn;
      right.x = right.x * c - fwd.x * sn;
      right.y = right.y * c - fwd.y * sn;
      right.z = right.z * c - fwd.z * sn;
      fwd.x = fx;
      fwd.y = fy;
      fwd.z = fz;
    }
    track.props.push(prop);
  }
}

function buildFeatures(track: Track, built: BuiltRibbon[], defs: readonly FeatureDef[]): void {
  const F = makeFrame();
  let nextId = 0;
  for (const def of defs) {
    const b = def.ribbon === undefined ? built[0] : built.find((x) => x.rt.id === def.ribbon);
    if (!b) throw new Error(`track feature refers to unknown ribbon "${def.ribbon}"`);
    const ribbon = b.rt.index;
    const s = b.sOf(def.at);
    track.frameAt(ribbon, s, F);
    switch (def.type) {
      case 'boostPad':
        track.features.push({
          type: 'boostPad',
          id: nextId++,
          ribbon,
          s,
          d: def.d ?? 0,
          width: def.width ?? 4,
          length: def.length ?? 6,
        });
        break;
      case 'itemRow': {
        const count = def.count ?? 4;
        const spread = def.spread ?? F.halfWidth * 0.65;
        const centre = def.d ?? 0;
        for (let i = 0; i < count; i++) {
          const d = count === 1 ? centre : centre + spread * (-1 + (2 * i) / (count - 1));
          track.itemBoxes.push({ id: track.itemBoxes.length, ribbon, s, d });
        }
        break;
      }
      case 'pillar':
        track.features.push({
          type: 'pillar',
          id: nextId++,
          ribbon,
          s,
          d: def.d,
          radius: def.radius,
          look: def.look ?? 'pillar',
        });
        break;
      case 'sweeper':
        track.features.push({
          type: 'sweeper',
          id: nextId++,
          ribbon,
          s,
          radius: def.radius,
          period: def.period,
          motion: def.motion ?? 'pingpong',
          phase: def.phase ?? 0,
          duty: def.duty ?? 0.35,
          from: def.from ?? -(F.halfWidth - def.radius),
          to: def.to ?? F.halfWidth - def.radius,
          look: def.look ?? 'sweeper',
        });
        break;
      case 'gate':
        track.features.push({
          type: 'gate',
          id: nextId++,
          ribbon,
          s,
          period: def.period,
          phase: def.phase ?? 0,
          look: def.look ?? 'gate',
        });
        break;
      case 'geyser':
        track.features.push({
          type: 'geyser',
          id: nextId++,
          ribbon,
          s,
          d: def.d,
          radius: def.radius,
          period: def.period,
          phase: def.phase ?? 0,
          warn: def.warn ?? 1.2,
          power: def.power ?? 16,
        });
        break;
    }
  }
}

function buildMinimap(track: Track, def: MinimapDef): MinimapRuntime {
  let raw: (p: Vec3, out: [number, number]) => void;
  if (def.kind === 'top') {
    raw = (p, out) => {
      out[0] = p.x;
      out[1] = p.z;
    };
  } else if (def.kind === 'plane') {
    const [ux, uy, uz] = def.u;
    const [vx, vy, vz] = def.v;
    raw = (p, out) => {
      out[0] = p.x * ux + p.y * uy + p.z * uz;
      out[1] = p.x * vx + p.y * vy + p.z * vz;
    };
  } else {
    // ring: angle around the axis becomes the angle on the map; distance along the axis becomes radius
    const c = def.center;
    const al = Math.hypot(def.axis[0], def.axis[1], def.axis[2]) || 1;
    const ax = def.axis[0] / al;
    const ay = def.axis[1] / al;
    const az = def.axis[2] / al;
    // two unit vectors spanning the plane perpendicular to the axis
    let e1x = Math.abs(ay) < 0.9 ? 0 : 1;
    let e1y = Math.abs(ay) < 0.9 ? 1 : 0;
    let e1z = 0;
    const dp = e1x * ax + e1y * ay + e1z * az;
    e1x -= ax * dp;
    e1y -= ay * dp;
    e1z -= az * dp;
    const l1 = Math.hypot(e1x, e1y, e1z) || 1;
    e1x /= l1;
    e1y /= l1;
    e1z /= l1;
    const e2x = ay * e1z - az * e1y;
    const e2y = az * e1x - ax * e1z;
    const e2z = ax * e1y - ay * e1x;
    raw = (p, out) => {
      const x = p.x - c[0];
      const y = p.y - c[1];
      const z = p.z - c[2];
      const a = Math.atan2(x * e2x + y * e2y + z * e2z, x * e1x + y * e1y + z * e1z);
      const along = x * ax + y * ay + z * az;
      const radius = 100 + along;
      out[0] = Math.cos(a) * radius;
      out[1] = Math.sin(a) * radius;
    };
  }

  // bounds from the main ribbon, then a uniform scale into [0,1] with a small margin
  const q: [number, number] = [0, 0];
  const p = vec3();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const rb of track.ribbons) {
    for (let i = 0; i < rb.n; i++) {
      p.x = rb.pos[i * 3]!;
      p.y = rb.pos[i * 3 + 1]!;
      p.z = rb.pos[i * 3 + 2]!;
      raw(p, q);
      minX = Math.min(minX, q[0]);
      maxX = Math.max(maxX, q[0]);
      minY = Math.min(minY, q[1]);
      maxY = Math.max(maxY, q[1]);
    }
  }
  const size = Math.max(maxX - minX, maxY - minY, 1e-3);
  const margin = 0.06;
  const k = (1 - 2 * margin) / size;
  const offX = margin + (1 - 2 * margin - (maxX - minX) * k) / 2;
  const offY = margin + (1 - 2 * margin - (maxY - minY) * k) / 2;
  const toMap = (pt: Vec3, out: [number, number]): [number, number] => {
    raw(pt, out);
    out[0] = offX + (out[0] - minX) * k;
    out[1] = offY + (out[1] - minY) * k;
    return out;
  };
  const outlines = track.ribbons.map((rb) => {
    const arr = new Float32Array(rb.n * 2);
    for (let i = 0; i < rb.n; i++) {
      p.x = rb.pos[i * 3]!;
      p.y = rb.pos[i * 3 + 1]!;
      p.z = rb.pos[i * 3 + 2]!;
      toMap(p, q);
      arr[i * 2] = q[0];
      arr[i * 2 + 1] = q[1];
    }
    return arr;
  });
  const w = vec3();
  return {
    outlines,
    project(ribbon, s, d, out) {
      track.toWorld(ribbon, s, d, 0, w);
      return toMap(w, out);
    },
  };
}

export function buildTrack(def: TrackDef): TrackRuntime {
  const built: BuiltRibbon[] = [buildRibbon(def.main, 0, 'main', true)];
  for (const br of def.branches ?? []) {
    if (br.id === 'main') throw new Error('a branch cannot be called "main"');
    built.push(buildRibbon(br, built.length, br.id, false));
  }
  for (const b of built) applySpans(b);

  const track = new Track(
    def,
    built.map((b) => b.rt),
  );
  const mainBuilt = built[0] as BuiltRibbon;
  track.locators = built.map((b) => b.sOf);
  buildTags(track, built);

  (def.branches ?? []).forEach((br, i) => {
    const rt = (built[i + 1] as BuiltRibbon).rt;
    rt.mainFrom = mainBuilt.sOf(br.from);
    rt.mainTo = mainBuilt.sOf(br.to);
    linkBranchEnd(track, rt, true);
    linkBranchEnd(track, rt, false);
  });

  track.startS = mainBuilt.sOf(def.start);
  for (let i = 0; i < 8; i++) {
    const s = wrap(track.startS - RACE.gridFirstRow - i * RACE.gridRowSpacing, track.length);
    const k = Math.round(s / track.main.step) % track.main.n;
    const column = Math.min(RACE.gridColumnOffset, track.main.halfWidth[k]! * 0.45);
    track.grid.push({ s, d: i % 2 === 0 ? -column : column });
  }

  buildFeatures(track, built, def.features);
  buildProps(track, built, def.scenery.props ?? []);
  track.minimap = buildMinimap(track, def.minimap ?? { kind: 'top' });
  return track;
}
