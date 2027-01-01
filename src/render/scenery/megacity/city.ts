/** What every part of the city builder shares: the batches, the colours, and questions about the road. */
import type { Rng } from '@/core/rng';
import { makeFrame, type Frame, type TrackRuntime } from '@/core/track';
import type { Quality } from '@/core/types';
import { linear, PALETTES } from '../../core/palette';
import { NEON_GAIN } from '../../track/ribbonGeometry';
import { Batch, at, type Basis, type V3 } from './batch';
import { FILL_ROW, GLYPH_CELLS, GLYPH_ROWS, ICON_ROW } from './textures';

const pal = PALETTES.megacity;

export const NEON = {
  magenta: linear(pal.glowL, NEON_GAIN) as V3,
  cyan: linear(pal.glowR, NEON_GAIN) as V3,
  amber: linear(pal.kerb, NEON_GAIN) as V3,
  white: linear(pal.line, 1.25) as V3,
  red: linear(pal.hazard, NEON_GAIN) as V3,
  green: linear(0x48ffb0, NEON_GAIN) as V3,
};
export const NEON_LIST: readonly V3[] = [NEON.magenta, NEON.cyan, NEON.amber];

export const BODY = {
  steel: linear(0x2c3270) as V3,
  dark: linear(0x1a1d4c) as V3,
  deck: linear(0x252c5a) as V3,
  roof: linear(0x3a418c) as V3,
  panel: linear(0x0c0d26) as V3,
  light: linear(0x5560c8) as V3,
};

export const SKY = { top: 0x04051a, horizon: 0x9a2d96, fog: 0x1a1245, fogDensity: 0.0026 };

/** Low has no bloom: there the lights that matter get a halo card instead. */
export function wantsHalo(city: City): boolean {
  return city.quality === 'low';
}

/** A circle in plan that towers must keep out of (a set piece stands there). */
export interface Keepout {
  x: number;
  z: number;
  r: number;
  /** True when what stands there is low (a stand, a roof): the monorail may pass over it. */
  low: boolean;
}

export interface Beacon {
  p: V3;
  color: V3;
  size: number;
  /** Lit while fract(time / period + phase) < duty. */
  period: number;
  phase: number;
  duty: number;
}

/** A tall roof away from the road: searchlights stand on these. */
export interface Roof {
  p: V3;
  clearance: number;
}

export interface TowerTop {
  x: number;
  z: number;
  half: number;
  top: number;
  roadY: number;
  clearance: number;
}

/** A straight stream of flying traffic. Towers are kept below or out of it. */
export interface Lane {
  /** The lane runs along x (axis 0) or z (axis 2) at this cross coordinate and height. */
  axis: 0 | 2;
  cross: number;
  y: number;
  from: number;
  to: number;
}

export interface Orbit {
  x: number;
  y: number;
  z: number;
  r: number;
  /** Metres per second; negative runs the other way. */
  speed: number;
  /** Towers keep this far below and beside the circuit. */
  room: number;
  /** False for a route that only reserves air (the airship's). */
  cars: boolean;
}

export interface City {
  track: TrackRuntime;
  quality: Quality;
  /** 0.4 / 0.7 / 1.0 by quality. */
  density: number;
  rng: Rng;
  /** Window-textured tower walls. */
  towers: Batch;
  /** Everything opaque and untextured, neon included. */
  flat: Batch;
  /** The far silhouette ring: textured, not fogged. */
  far: Batch;
  /** Additive glyph signs and holograms: one mesh, animated per sign by the shader. */
  sign: Batch;
  /** Soft additive light: halo cards, beams, steam, light pools. */
  fx: Batch;
  /** Bodies the vertex shader moves a long way (the monorail train): never culled. */
  movers: Batch;
  /** Tower roofs standing above the road: sky-bridges and rooftop extras are hung on these. */
  tops: TowerTop[];
  beacons: Beacon[];
  roofs: Roof[];
  lanes: Lane[];
  /** Circuits flying cars fly round a landmark, banking. */
  orbits: Orbit[];
  /** The airship's circle, reserved before the towers are planned. */
  airship: Orbit | null;
  /** Where the hero hologram swims: the top of the arcade tower. */
  hero: { x: number; y: number; z: number } | null;
  keepouts: Keepout[];
  /** Crowd lights: x, y, z, r, g, b per point. */
  crowd: number[];
  /** The street level far below the road. */
  floorY: number;
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
}

export const WORLD: Basis = { o: [0, 0, 0], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, -1] };

export function basisOfFrame(F: Frame): Basis {
  return {
    o: [F.p.x, F.p.y, F.p.z],
    r: [F.r.x, F.r.y, F.r.z],
    u: [F.n.x, F.n.y, F.n.z],
    f: [F.t.x, F.t.y, F.t.z],
  };
}

const scratch = makeFrame();

/** The road frame at a place, as a basis, with the road's half-width including the shoulders. */
export function roadBasis(
  track: TrackRuntime,
  ribbon: number,
  s: number,
): {
  b: Basis;
  half: number;
  left: number;
  right: number;
  surface: number;
  curvature: number;
  edgeL: number;
  edgeR: number;
} {
  const F = track.frameAt(ribbon, s, scratch);
  return {
    b: basisOfFrame(F),
    half: F.halfWidth,
    left: F.halfWidth + F.shoulderL,
    right: F.halfWidth + F.shoulderR,
    surface: F.surface,
    curvature: F.curvature,
    edgeL: F.edgeL,
    edgeR: F.edgeR,
  };
}

/** An upright basis (world up) at a point, facing along a direction flattened into the ground plane. */
export function uprightBasis(o: V3, forward: V3): Basis {
  const len = Math.hypot(forward[0], forward[2]) || 1;
  const f: V3 = [forward[0] / len, 0, forward[2] / len];
  return { o, u: [0, 1, 0], f, r: [-f[2], 0, f[0]] };
}

export interface NearRoad {
  /** Distance to the outer edge of the nearest road, measured across it, at any height. */
  clearance: number;
  y: number;
  /** True when the point lies on the inside of a corner. */
  inside: boolean;
  x: number;
  z: number;
}

/**
 * The nearest road to an upright column at (x, z), whatever its height: towers are far taller
 * than roadClearance()'s height window, so every sample counts here.
 */
export function nearestRoad(track: TrackRuntime, x: number, z: number, out: NearRoad): NearRoad {
  out.clearance = Infinity;
  out.inside = false;
  for (const rb of track.ribbons) {
    const { pos: P, tan: T, right: R, halfWidth, shoulderL, shoulderR, n } = rb;
    const reach = rb.step * 1.5;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const px = x - P[i3]!;
      const pz = z - P[i3 + 2]!;
      // height is ignored: project the offset onto the sample's own ground plane
      const along = px * T[i3]! + pz * T[i3 + 2]!;
      if (along > reach || along < -reach) continue;
      const lat = px * R[i3]! + pz * R[i3 + 2]!;
      const c = lat < 0 ? -lat - halfWidth[i]! - shoulderL[i]! : lat - halfWidth[i]! - shoulderR[i]!;
      if (c < out.clearance) {
        out.clearance = c;
        out.y = P[i3 + 1]!;
        out.x = P[i3]!;
        out.z = P[i3 + 2]!;
        const k = rb.curvature[i]!;
        out.inside = Math.abs(k) > 0.008 && k * lat > 0;
      }
    }
  }
  return out;
}

export function makeNearRoad(): NearRoad {
  return { clearance: Infinity, y: 0, inside: false, x: 0, z: 0 };
}

/**
 * Height of the nearest other road passing over (+) or under (−) a point within `radius` in
 * plan, or 0 when there is none. Used to keep pylons out of a tunnel and buildings under a bridge.
 */
export function roadCrossing(track: TrackRuntime, p: V3, radius: number, minGap: number): number {
  let best = 0;
  for (const rb of track.ribbons) {
    for (let i = 0; i < rb.n; i++) {
      const i3 = i * 3;
      const dy = rb.pos[i3 + 1]! - p[1];
      if (Math.abs(dy) < minGap) continue;
      const reach = radius + rb.halfWidth[i]!;
      if (Math.hypot(rb.pos[i3]! - p[0], rb.pos[i3 + 2]! - p[2]) > reach) continue;
      if (best === 0 || Math.abs(dy) < Math.abs(best)) best = dy;
    }
  }
  return best;
}

export function keepout(city: City, p: V3, r: number, low = false): void {
  city.keepouts.push({ x: p[0], z: p[2], r, low });
}

export function inKeepout(city: City, x: number, z: number, r: number, tallOnly = false): boolean {
  for (const k of city.keepouts)
    if (!(tallOnly && k.low) && Math.hypot(k.x - x, k.z - z) < k.r + r) return true;
  return false;
}

/**
 * A line of made-up letters on an upright panel centred on the basis origin, facing along +f,
 * `width` along r and `height` along u. One quad however many letters.
 */
export function glyphLine(
  city: City,
  b: Basis,
  width: number,
  height: number,
  letters: number,
  color: V3,
  group = -1,
  mode = 0,
  param = 0,
  phase = -1,
): void {
  const n = Math.max(1, Math.min(GLYPH_CELLS, Math.round(letters)));
  const row = city.rng.int(GLYPH_ROWS);
  const first = city.rng.int(GLYPH_CELLS - n + 1);
  const batch = city.sign;
  const before = batch.aux;
  const shared = signPhase(city, group);
  batch.aux = [phase >= 0 ? phase : shared, mode, param];
  const uv = [
    first / GLYPH_CELLS,
    row / GLYPH_CELLS,
    (first + n) / GLYPH_CELLS,
    (row + 1) / GLYPH_CELLS,
  ] as const;
  batch.quad(
    at(b, -width / 2, -height / 2, 0),
    at(b, width / 2, -height / 2, 0),
    at(b, width / 2, height / 2, 0),
    at(b, -width / 2, height / 2, 0),
    color,
    true,
    undefined,
    uv,
  );
  batch.aux = before;
}

/** Parts of one sign share a phase (same group): they flicker together. */
function signPhase(city: City, group: number): number {
  const roll = city.rng.next();
  if (group < 0) return roll;
  const x = (group + 1) * 0.6180339887;
  return x - Math.floor(x);
}

/**
 * A shader-drawn hologram picture on an upright panel (sign modes 5 to 8: eye, drink, arrows,
 * backdrop). `flipU` mirrors it.
 */
export function pictogram(
  city: City,
  b: Basis,
  width: number,
  height: number,
  mode: number,
  color: V3,
  group = -1,
  flipU = false,
): void {
  const batch = city.sign;
  batch.withAux([signPhase(city, group), mode, 0], () =>
    batch.quad(
      at(b, -width / 2, -height / 2, 0),
      at(b, width / 2, -height / 2, 0),
      at(b, width / 2, height / 2, 0),
      at(b, -width / 2, height / 2, 0),
      color,
      true,
      undefined,
      flipU ? [1, 0, 0, 1] : [0, 0, 1, 1],
    ),
  );
}

/** A soft round halo that always faces the camera (for the lights that matter, mostly on Low). */
export function halo(city: City, p: V3, size: number, color: V3, strength = 0.5): void {
  city.fx.withAux([city.rng.next(), 0, size], () =>
    city.fx.quad(p, p, p, p, [color[0] * strength, color[1] * strength, color[2] * strength], true),
  );
}

/** A pool of light lying on a surface: `b` is its middle, the pool spans ±rx along r and ±rz along f. */
export function lightPool(city: City, b: Basis, rx: number, rz: number, color: V3, strength = 0.3): void {
  city.fx.withAux([city.rng.next(), 3, 0], () =>
    city.fx.quad(
      at(b, -rx, 0, -rz),
      at(b, rx, 0, -rz),
      at(b, rx, 0, rz),
      at(b, -rx, 0, rz),
      [color[0] * strength, color[1] * strength, color[2] * strength],
      true,
    ),
  );
}

/** A beam of light from a0..a1 (its narrow end) widening to b0..b1: u runs across, v along. */
export function beam(city: City, a0: V3, a1: V3, b1: V3, b0: V3, color: V3, strength = 0.25): void {
  city.fx.withAux([city.rng.next(), 1, 0], () =>
    city.fx.quad(a0, a1, b1, b0, [color[0] * strength, color[1] * strength, color[2] * strength], true),
  );
}

/** A plume of steam rising from a point. */
export function steam(city: City, p: V3, size: number, color: V3 = [0.16, 0.2, 0.34]): void {
  city.fx.withAux([city.rng.next(), 2, size], () => city.fx.quad(p, p, p, p, color, true));
}

/** One cell of the glyph sheet (an icon or a fill) on an upright panel. `flipU` mirrors it. */
export function glyphCell(
  city: City,
  b: Basis,
  width: number,
  height: number,
  row: number,
  cell: number,
  color: V3,
  group = -1,
  flipU = false,
  mode = 0,
  phase = -1,
): void {
  const batch = city.sign;
  const before = batch.aux;
  const shared = signPhase(city, group);
  batch.aux = [phase >= 0 ? phase : shared, mode, 0];
  // fills are sampled well inside their cell so the neighbour never bleeds in
  const inset = row === FILL_ROW ? 0.02 : 0;
  const u0 = cell / GLYPH_CELLS + inset;
  const u1 = (cell + 1) / GLYPH_CELLS - inset;
  const uv = [
    flipU ? u1 : u0,
    row / GLYPH_CELLS + inset,
    flipU ? u0 : u1,
    (row + 1) / GLYPH_CELLS - inset,
  ] as const;
  batch.quad(
    at(b, -width / 2, -height / 2, 0),
    at(b, width / 2, -height / 2, 0),
    at(b, width / 2, height / 2, 0),
    at(b, -width / 2, height / 2, 0),
    color,
    true,
    undefined,
    uv,
  );
  batch.aux = before;
}

export function icon(
  city: City,
  b: Basis,
  size: number,
  which: number,
  color: V3,
  group = -1,
  flipU = false,
  mode = 0,
  phase = -1,
): void {
  glyphCell(city, b, size, size, ICON_ROW, which, color, group, flipU, mode, phase);
}

/** A neon picture frame around an upright panel (four thin bars, lying just proud of it). */
export function neonFrame(
  batch: Batch,
  b: Basis,
  width: number,
  height: number,
  bar: number,
  color: V3,
): void {
  const w = width / 2;
  const h = height / 2;
  batch.box(b, -w - bar, w + bar, h, h + bar, -0.1, 0.25, color, { neon: true });
  batch.box(b, -w - bar, w + bar, -h - bar, -h, -0.1, 0.25, color, { neon: true });
  batch.box(b, -w - bar, -w, -h, h, -0.1, 0.25, color, { neon: true, skipTop: true, skipBottom: true });
  batch.box(b, w, w + bar, -h, h, -0.1, 0.25, color, { neon: true, skipTop: true, skipBottom: true });
}
