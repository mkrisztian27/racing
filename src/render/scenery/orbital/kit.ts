/** What every Halo Station set piece gets: the track, seeded randomness, colours and the shared builders. */
import type { Vec3 } from '@/core/math';
import { Rng } from '@/core/rng';
import { makeFrame, type GateRuntime, type RibbonRuntime, type TrackRuntime } from '@/core/track';
import type { Quality } from '@/core/types';
import { linear, PALETTES } from '../../core/palette';
import { NEON_GAIN } from '../../track/ribbonGeometry';
import { roadClearance } from '../common/placement';
import { Vector3 } from 'three';
import { at, cross, dot, Geo, mad, norm, vec, type Basis, type FxParams, type RGB, type V } from './geo';
import type { Fx } from './shaders';

/** A position with a local frame: what a set piece is attached to (a track prop, a roadside spot). */
export interface Place {
  pos: Vec3;
  fwd: Vec3;
  up: Vec3;
  right: Vec3;
}

const pal = PALETTES.orbital;

/** Lit paint. */
export const C = {
  white: linear(0xd3dce8),
  steel: linear(pal.wall),
  mid: linear(0x6f8299),
  dark: linear(0x3a4a60),
  shadow: linear(0x1d2838),
  deckA: linear(0x2d3d55),
  deckB: linear(0x364963),
  deckC: linear(0x44597a),
  orange: linear(0xf2872a),
  teal: linear(0x2aa6c8),
  solar: linear(0x12307a),
  hot: linear(0x5a2a1c),
} satisfies Record<string, RGB>;

/** Unlit glow (brighter than 1, so it saturates and feeds the bloom). */
export const N = {
  cyan: linear(pal.glowL, NEON_GAIN),
  orange: linear(pal.glowR, NEON_GAIN),
  red: linear(pal.kerb, NEON_GAIN),
  white: linear(0xffffff, 1.35),
  warm: linear(0xffd9a0, 1.4),
  blue: linear(0x2f7fd8, 1.25),
  green: linear(pal.boost, NEON_GAIN),
  dim: linear(0x1c5f96, 1),
} satisfies Record<string, RGB>;

/** A lamp whose colour follows one or more gates: lit "open" while every gate blocks `blockedSide`. */
export interface SignalLamp {
  gates: GateRuntime[];
  blockedSide: -1 | 1;
  basis: Basis;
  size: readonly [number, number, number];
}

export interface Kit {
  readonly track: TrackRuntime;
  readonly quality: Quality;
  /** 0.4 / 0.7 / 1: how much of the optional dressing is built. */
  readonly density: number;
  readonly rng: Rng;
  /** The clock, tier and sun every material of this world shares. */
  readonly fx: Fx;
  /**
   * Static lit geometry; lit parts that move (see Geo.motion); glow (its `fx` picks the animation);
   * chase lamps (u = place along the run; drawn with the glow); and see-through light added on top.
   */
  readonly lit: Geo;
  readonly mov: Geo;
  readonly neon: Geo;
  readonly chase: Geo;
  readonly field: Geo;
  /** The deck plane every flat part of the station stands on: a point on it and its normal. */
  readonly deckO: V;
  readonly deckN: V;
  readonly signals: SignalLamp[];
  /** Spots already taken by a set piece; the roadside scatter keeps out. */
  readonly reserved: Array<{ c: V; r: number }>;
}

/** How far the deck lies under the road plane: enough for the low edge of a banked turn. */
export const DECK_DROP = 1.5;

export function createKit(track: TrackRuntime, quality: Quality, calm = false): Kit {
  const start = placeAt(track, 0, track.startS);
  const deckN = vec(start.up);
  const sun = norm(pal.sunDir);
  const chase = new Geo('fx');
  chase.fx = [1, 1, 0, 0];
  return {
    track,
    quality,
    fx: { time: { value: 0 }, quality, calm, sun: new Vector3(sun[0], sun[1], sun[2]) },
    density: quality === 'low' ? 0.4 : quality === 'medium' ? 0.7 : 1,
    rng: new Rng(track.def.scenery.seed),
    lit: new Geo('panel'),
    mov: new Geo('panel', true),
    neon: new Geo('fx'),
    chase,
    field: new Geo('fx', true),
    deckO: mad(vec(start.pos), deckN, -DECK_DROP),
    deckN,
    signals: [],
    reserved: [],
  };
}

export function placeAt(track: TrackRuntime, ribbon: number, s: number, d = 0, h = 0): Place {
  const f = track.frameAt(ribbon, s, makeFrame());
  return {
    pos: { x: f.p.x + f.r.x * d + f.n.x * h, y: f.p.y + f.r.y * d + f.n.y * h, z: f.p.z + f.r.z * d + f.n.z * h },
    fwd: { ...f.t },
    up: { ...f.n },
    right: { ...f.r },
  };
}

/** The basis of a place (x = right, y = up, z = forward), optionally shifted in its own coordinates. */
export function basisOf(p: Place, d = 0, h = 0, along = 0): Basis {
  const x = vec(p.right);
  const y = vec(p.up);
  const z = vec(p.fwd);
  return { o: mad(mad(mad(vec(p.pos), x, d), y, h), z, along), x, y, z };
}

/** Which sample a row number means: rows wrap on a closed ribbon and stop at the end of an open one. */
export const sampleOf = (rb: RibbonRuntime, row: number): number => (rb.closed ? ((row % rb.n) + rb.n) % rb.n : Math.max(0, Math.min(rb.n - 1, row)));

/** One of a ribbon's frame vectors (`rb.up`, `rb.right`, `rb.tan`) at a sample row. */
export function ribbonAxis(rb: RibbonRuntime, a: Float32Array, row: number): V {
  const i = sampleOf(rb, row) * 3;
  return [a[i]!, a[i + 1]!, a[i + 2]!];
}

/** pos + right·d + up·h at a sample row of a ribbon. */
export function ribbonPoint(rb: RibbonRuntime, row: number, d: number, h: number): V {
  const i = sampleOf(rb, row) * 3;
  const { pos, right, up } = rb;
  return [pos[i]! + right[i]! * d + up[i]! * h, pos[i + 1]! + right[i + 1]! * d + up[i + 1]! * h, pos[i + 2]! + right[i + 2]! * d + up[i + 2]! * h];
}

/** Height of a point above the deck plane. */
export const deckHeight = (kit: Kit, p: V): number => (p[0] - kit.deckO[0]) * kit.deckN[0] + (p[1] - kit.deckO[1]) * kit.deckN[1] + (p[2] - kit.deckO[2]) * kit.deckN[2];

/** The point straight below (or above) `p` on the deck plane. */
export const onDeck = (kit: Kit, p: V): V => mad(p, kit.deckN, -deckHeight(kit, p));

/**
 * A basis standing upright on the deck under a place: for things that must not lean with a banked
 * road. The forward axis keeps the place's heading.
 */
export function deckBasis(kit: Kit, p: Place, d = 0, along = 0): Basis {
  const y = kit.deckN;
  const f = vec(p.fwd);
  const z = norm(mad(f, y, -dot(f, y)));
  const x = norm(cross(z, y));
  const o = onDeck(kit, mad(mad(vec(p.pos), vec(p.right), d), vec(p.fwd), along));
  return { o, x, y, z };
}

/** Clearance from every road with a generous height window, so tall things count too. */
export const clearance = (kit: Kit, p: V, above = 12, below = 4): number => roadClearance(kit.track, p[0], p[1], p[2], above, below);

export const isReserved = (kit: Kit, p: V): boolean => kit.reserved.some((z) => Math.hypot(p[0] - z.c[0], p[1] - z.c[1], p[2] - z.c[2]) < z.r);

/** Distance along the main ribbon of a tag, or null when the layout has no such tag. */
export function tagS(track: TrackRuntime, name: string): number | null {
  const t = track.tags.get(name);
  return t && t.ribbon === 0 ? t.s : null;
}

/**
 * A row of made-up glyphs: blocky symbols on a 3 x 5 grid, mirrored left to right so they read as
 * designed signs rather than noise. Drawn in the x-y plane of the basis, centred on its origin.
 */
export function glyphs(geo: Geo, b: Basis, count: number, size: number, color: RGB, rng: Rng): void {
  const cell = size / 5;
  const pitch = cell * 4.2;
  const x0 = -(count * pitch - cell * 1.2) / 2;
  for (let g = 0; g < count; g++) {
    for (let row = 0; row < 5; row++) {
      const left = rng.chance(0.55);
      const mid = rng.chance(0.6);
      for (let colI = 0; colI < 3; colI++) {
        if (!(colI === 1 ? mid : left)) continue;
        const x = x0 + g * pitch + colI * cell;
        const y = -size / 2 + row * cell;
        const p = (px: number, py: number): V => [b.o[0] + b.x[0] * px + b.y[0] * py, b.o[1] + b.x[1] * px + b.y[1] * py, b.o[2] + b.x[2] * px + b.y[2] * py];
        geo.quad(p(x, y), p(x + cell * 0.92, y), p(x + cell * 0.92, y + cell * 0.92), p(x, y + cell * 0.92), color);
      }
    }
  }
}

/** Runs `build` with an effect set on a glow or light builder, then puts the steady one back. */
export function withFx(geo: Geo, fx: FxParams, build: () => void, metres = false): void {
  const before = geo.fx;
  const m = geo.metres;
  geo.fx = fx;
  geo.metres = metres;
  build();
  geo.fx = before;
  geo.metres = m;
}

/**
 * A soft round card of light that always faces the camera. The Low tier has no bloom, so the
 * lights that matter get one there; pass `always` for lights that want a halo on every tier.
 */
export function halo(kit: Kit, p: V, size: number, color: RGB, options: { always?: boolean; rate?: number; phase?: number; flicker?: number } = {}): void {
  if (kit.quality !== 'low' && !options.always) return;
  const g = kit.field;
  const fx = g.fx;
  const motion = g.motion;
  g.fx = [0, options.rate ?? 0, options.phase ?? 0, options.flicker ?? 0];
  g.motion = { kind: 5, pivot: p, axis: [0, 1, 0], rate: 0, phase: 0, amp: size };
  const c: RGB = kit.quality === 'low' ? [color[0] * 0.55, color[1] * 0.55, color[2] * 0.55] : [color[0] * 0.4, color[1] * 0.4, color[2] * 0.4];
  g.quad(p, p, p, p, c, [0, 0, 1, 1]);
  g.fx = fx;
  g.motion = motion;
}

/** A pane of lit windows: `w` x `h` metre panes, some dark, a few switching now and then. */
export function windows(kit: Kit, a: V, b: V, c: V, d: V, color: RGB, w: number, h: number, seed: number): void {
  withFx(kit.neon, [4, w, h, seed], () => kit.neon.quad(a, b, c, d, color), true);
}

/** A screen of scrolling data. */
export function screen(kit: Kit, a: V, b: V, c: V, d: V, color: RGB, cols: number, rows: number, seed: number): void {
  withFx(kit.neon, [5, cols, rows, seed], () => kit.neon.quad(a, b, c, d, color));
}

/** A basis standing at a point of another, same axes. */
export const standAt = (b: Basis, x: number, y: number, z: number): Basis => ({ o: at(b, x, y, z), x: b.x, y: b.y, z: b.z });
