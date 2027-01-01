/**
 * Track format (what track authors write) and track runtime (what the game reads).
 *
 * CONVENTIONS — every module relies on these:
 *  - Units: metres, seconds, radians (bank angles in the authoring format are DEGREES).
 *  - A track is a closed MAIN ribbon plus optional open BRANCH ribbons (shortcuts).
 *  - Along a ribbon, `s` is distance in metres from its first control point, in the driving
 *    direction. On the closed main ribbon s wraps at `length`.
 *  - The local frame at s:  t = forward (direction of travel), n = up (surface normal),
 *    r = right = t × n.   (With t = -Z and n = +Y this gives r = +X.)
 *  - Lateral offset `d` is positive to the RIGHT of the centre line. Height `h` is positive
 *    above the surface. A world position is  p(s) + r·d + n·h.
 *  - Curvature is positive when the ribbon turns RIGHT.
 *  - Bank is positive when the RIGHT edge is lower (banked for a right-hand turn).
 *  - GAMEPLAY NEVER ASSUMES WORLD +Y IS UP. Use the frame.
 */
import type { Vec3, Vec3Tuple } from './math';
import type { ThemeId, TrackId } from './types';

// =================================================================================================
// Authoring format
// =================================================================================================

/**
 * A place along a ribbon: either a control-point parameter (3.5 = halfway between control points
 * 3 and 4) or a tagged control point plus an offset in metres (may be negative).
 */
export type Loc = number | { tag: string; m?: number };

export interface ControlPoint {
  /** World position of the centre line. */
  p: Vec3Tuple;
  /** Road half-width in metres. Inherits the previous point's value when omitted (first: 8). */
  w?: number;
  /** Drivable off-road shoulder beyond the road edge, left / right, metres. Default 0. Inherited. */
  sl?: number;
  sr?: number;
  /** Bank in degrees, positive = right edge lower. Default 0. NOT inherited. */
  bank?: number;
  /** Up hint (need not be unit or perpendicular). Default world up [0,1,0]. Inherited. */
  up?: Vec3Tuple;
  /** Name for anchoring spans and features. Must be unique within the ribbon. */
  tag?: string;
}

export type EdgeKind = 'wall' | 'open';

/** Edge type along a stretch. Anything not covered is 'wall'. */
export interface EdgeSpan {
  from: Loc;
  to: Loc;
  side: 'L' | 'R' | 'LR';
  edge: EdgeKind;
}

/**
 * Surface property along a stretch:
 *  - gap:     no floor (a hole to jump)
 *  - launch:  ground-sticking is off, so a kart leaves the surface at a crest or ramp lip
 *  - lowgrav: gravity scaled by `value` (default 0.4)
 *  - rough:   the whole road counts as off-road here
 *  - tunnel / glass: rendering only (roofed section / transparent tube)
 */
export type SurfaceKind = 'gap' | 'launch' | 'lowgrav' | 'rough' | 'tunnel' | 'glass';

export interface SurfaceSpan {
  from: Loc;
  to: Loc;
  kind: SurfaceKind;
  value?: number;
}

export interface RibbonDef {
  points: ControlPoint[];
  edges?: EdgeSpan[];
  surfaces?: SurfaceSpan[];
}

/**
 * A shortcut: an open ribbon that leaves the main ribbon near `from` and rejoins it near `to`
 * (both are places on the MAIN ribbon). Its first and last ~15 m must overlap the main road
 * surface (same height) so karts can drive across.
 */
export interface BranchDef extends RibbonDef {
  id: string;
  from: Loc;
  to: Loc;
}

interface FeatureBase {
  /** Place along the ribbon (centre of the feature). */
  at: Loc;
  /** Branch id; omitted = main ribbon. */
  ribbon?: string;
}

/** Rectangle on the road that gives a boost. Defaults: d 0, width 4, length 6. */
export interface BoostPadDef extends FeatureBase {
  type: 'boostPad';
  d?: number;
  width?: number;
  length?: number;
}

/** A row of item boxes across the road. Defaults: count 4, centred (d 0), spread 65% of half-width. */
export interface ItemRowDef extends FeatureBase {
  type: 'itemRow';
  count?: number;
  d?: number;
  spread?: number;
}

/** A static round obstacle standing in the road. */
export interface PillarDef extends FeatureBase {
  type: 'pillar';
  d: number;
  radius: number;
  look?: string;
}

/**
 * A round hazard that moves across the road. Touching it spins the kart out.
 *  - pingpong: glides back and forth between d = `from` and d = `to` once per `period`.
 *  - cross:    crosses from `from` to `to` during the first `duty` fraction of each period and is
 *              absent for the rest (cross-traffic).
 * Defaults: from/to = the road edges inset by the radius, phase 0, duty 0.35.
 * Position is a pure function of race time — see sim/hazards.ts.
 */
export interface SweeperDef extends FeatureBase {
  type: 'sweeper';
  radius: number;
  period: number;
  motion?: 'pingpong' | 'cross';
  phase?: number;
  duty?: number;
  from?: number;
  to?: number;
  look?: string;
}

/**
 * A barrier across half the road that alternates sides: the LEFT half is blocked during the first
 * half of each period, the RIGHT half during the second. 1 m thick. Hitting it is like a wall.
 */
export interface GateDef extends FeatureBase {
  type: 'gate';
  period: number;
  phase?: number;
  look?: string;
}

/**
 * A vent that erupts once per period: idle → warning (`warn` s, default 1.2) → eruption (0.5 s).
 * Karts inside the radius during the eruption are thrown upward at `power` m/s (default 16).
 */
export interface GeyserDef extends FeatureBase {
  type: 'geyser';
  d: number;
  radius: number;
  period: number;
  phase?: number;
  warn?: number;
  power?: number;
}

export type FeatureDef = BoostPadDef | ItemRowDef | PillarDef | SweeperDef | GateDef | GeyserDef;

/** How the track is flattened for the minimap. */
export type MinimapDef =
  | { kind: 'top' }
  | { kind: 'plane'; u: Vec3Tuple; v: Vec3Tuple }
  /** Unrolls a track that runs around the inside of a ring: angle around `axis` → angle on the map. */
  | { kind: 'ring'; center: Vec3Tuple; axis: Vec3Tuple };

/** A set-piece prop placed by the track author; the theme's scenery builder knows each `kind`. */
export interface PropDef {
  kind: string;
  /** Either a place in track coordinates … */
  at?: Loc;
  ribbon?: string;
  d?: number;
  h?: number;
  /** … or a world position. */
  pos?: Vec3Tuple;
  /** Rotation about the local up axis, degrees. */
  rot?: number;
  scale?: number;
  params?: Record<string, number | string | boolean>;
}

export interface SceneryDef {
  seed: number;
  props?: PropDef[];
  /** Free-form knobs for the theme's scenery builder (densities, colours, …). */
  params?: Record<string, number | string | boolean>;
}

/** Input for the generated soundtrack. The style is cinematic and epic; `mood` picks the palette. */
export interface MusicDef {
  bpm: number;
  /** MIDI note of the root, e.g. 38 = D2. */
  root: number;
  scale: 'minor' | 'dorian' | 'phrygian' | 'harmonicMinor';
  mood: 'city' | 'space' | 'jungle';
  seed: number;
}

export interface TrackDef {
  id: TrackId;
  name: string;
  theme: ThemeId;
  /** One line for the track-select card. */
  blurb: string;
  difficulty: 1 | 2 | 3;
  laps: number;
  main: RibbonDef;
  branches?: BranchDef[];
  features: FeatureDef[];
  /** Start/finish line on the main ribbon. */
  start: Loc;
  minimap?: MinimapDef;
  scenery: SceneryDef;
  music: MusicDef;
}

// =================================================================================================
// Runtime
// =================================================================================================

export const EDGE_WALL = 0;
export const EDGE_OPEN = 1;
/** No wall here because another ribbon connects; see RibbonRuntime.links. */
export const EDGE_JUNCTION = 2;

export const SURF_GAP = 1;
export const SURF_LAUNCH = 2;
export const SURF_LOWGRAV = 4;
export const SURF_ROUGH = 8;
export const SURF_TUNNEL = 16;
export const SURF_GLASS = 32;

/** A junction between two ribbons along a stretch of this ribbon's edge. */
export interface RibbonLink {
  side: 'L' | 'R';
  /**
   * Stretch of THIS ribbon (metres) along which the two roads run together. Always from <= to;
   * where a junction straddles the start of a closed ribbon they run below 0 or past its length,
   * so compare with wrapDelta() rather than directly.
   */
  from: number;
  to: number;
  /** Index of the other ribbon and roughly where on it this stretch lands. */
  other: number;
  otherS: number;
}

/**
 * A ribbon resampled at a uniform spacing. Sample i sits at s = i * step.
 * Closed ribbons have n samples and n segments (the last joins back to sample 0).
 * Open ribbons have n samples and n-1 segments; length = (n-1) * step.
 * Vector arrays hold 3 floats per sample.
 */
export interface RibbonRuntime {
  index: number;
  /** 'main' or the branch id. */
  id: string;
  closed: boolean;
  n: number;
  step: number;
  length: number;
  pos: Float32Array;
  tan: Float32Array;
  up: Float32Array;
  right: Float32Array;
  /** Road half-width. */
  halfWidth: Float32Array;
  shoulderL: Float32Array;
  shoulderR: Float32Array;
  /** Signed lateral curvature in 1/m, positive = turning right. */
  curvature: Float32Array;
  /** EDGE_* per sample. */
  edgeL: Uint8Array;
  edgeR: Uint8Array;
  /** SURF_* bit flags per sample. */
  surface: Uint8Array;
  /** Gravity multiplier per sample (1 except in lowgrav spans). */
  gravity: Float32Array;
  links: RibbonLink[];
  /** Branches only: the stretch of the main ribbon this branch stands in for (metres on main). */
  mainFrom: number;
  mainTo: number;
}

/** The local frame and surface properties at one place on a ribbon. */
export interface Frame {
  p: Vec3;
  t: Vec3;
  n: Vec3;
  r: Vec3;
  halfWidth: number;
  shoulderL: number;
  shoulderR: number;
  edgeL: number;
  edgeR: number;
  surface: number;
  gravity: number;
  curvature: number;
}

export interface TrackPos {
  ribbon: number;
  s: number;
  d: number;
  h: number;
}

export interface BoostPadRuntime {
  type: 'boostPad';
  id: number;
  ribbon: number;
  s: number;
  d: number;
  width: number;
  length: number;
}
export interface PillarRuntime {
  type: 'pillar';
  id: number;
  ribbon: number;
  s: number;
  d: number;
  radius: number;
  look: string;
}
export interface SweeperRuntime {
  type: 'sweeper';
  id: number;
  ribbon: number;
  s: number;
  radius: number;
  period: number;
  motion: 'pingpong' | 'cross';
  phase: number;
  duty: number;
  from: number;
  to: number;
  look: string;
}
export interface GateRuntime {
  type: 'gate';
  id: number;
  ribbon: number;
  s: number;
  period: number;
  phase: number;
  look: string;
}
export interface GeyserRuntime {
  type: 'geyser';
  id: number;
  ribbon: number;
  s: number;
  d: number;
  radius: number;
  period: number;
  phase: number;
  warn: number;
  power: number;
}
export type FeatureRuntime = BoostPadRuntime | PillarRuntime | SweeperRuntime | GateRuntime | GeyserRuntime;

export interface ItemBoxRuntime {
  id: number;
  ribbon: number;
  s: number;
  d: number;
}

export interface GridSlot {
  s: number;
  d: number;
}

/** Where a tagged control point ended up. */
export interface TagRuntime {
  ribbon: number;
  s: number;
}

/** A set-piece prop from the track definition, resolved to world space. */
export interface PropRuntime {
  kind: string;
  pos: Vec3;
  /** Local frame of the prop: forward, up and right (already turned by the prop's `rot`). */
  fwd: Vec3;
  up: Vec3;
  right: Vec3;
  /** The place in track coordinates, or ribbon -1 for a prop given as a world position. */
  ribbon: number;
  s: number;
  d: number;
  h: number;
  scale: number;
  params: Readonly<Record<string, number | string | boolean>>;
}

export interface MinimapRuntime {
  /** Outline of each ribbon as x,y pairs in [0,1] (aspect preserved, y down), index = ribbon index. */
  outlines: Float32Array[];
  /** Map position of a place on the track, same space as the outlines. */
  project(ribbon: number, s: number, d: number, out: [number, number]): [number, number];
}

export function makeFrame(): Frame {
  return {
    p: { x: 0, y: 0, z: 0 },
    t: { x: 0, y: 0, z: -1 },
    n: { x: 0, y: 1, z: 0 },
    r: { x: 1, y: 0, z: 0 },
    halfWidth: 8,
    shoulderL: 0,
    shoulderR: 0,
    edgeL: EDGE_WALL,
    edgeR: EDGE_WALL,
    surface: 0,
    gravity: 1,
    curvature: 0,
  };
}

export function makeTrackPos(): TrackPos {
  return { ribbon: 0, s: 0, d: 0, h: 0 };
}

/** A track ready to race on. Built by sim/track/build.ts. Immutable after construction. */
export interface TrackRuntime {
  readonly def: TrackDef;
  /** ribbons[0] is the main ribbon. */
  readonly ribbons: readonly RibbonRuntime[];
  readonly main: RibbonRuntime;
  /** Length of the main ribbon = one lap. */
  readonly length: number;
  /** Boost pads and hazards (item boxes are in `itemBoxes`). */
  readonly features: readonly FeatureRuntime[];
  readonly itemBoxes: readonly ItemBoxRuntime[];
  /** Distance of the start/finish line on the main ribbon. */
  readonly startS: number;
  /** Eight grid places on the main ribbon, pole position first. */
  readonly grid: readonly GridSlot[];
  readonly minimap: MinimapRuntime;
  /** Every tagged control point by name (scenery, audio and tests hook onto these). */
  readonly tags: ReadonlyMap<string, TagRuntime>;
  /** The author's set-piece props (`def.scenery.props`), resolved to world space. */
  readonly props: readonly PropRuntime[];

  /** Interpolated frame at distance s (wraps on closed ribbons, clamps on open ones). */
  frameAt(ribbon: number, s: number, out: Frame): Frame;
  /** World position of a place in track coordinates. */
  toWorld(ribbon: number, s: number, d: number, h: number, out: Vec3): Vec3;
  /**
   * Track coordinates of a world position, searching only near `sHint` on the given ribbon
   * (±`window` samples, default 8). Cheap; call it every tick with last tick's s.
   */
  locate(ribbon: number, sHint: number, pos: Vec3, out: TrackPos, window?: number): TrackPos;
  /** Track coordinates of a world position with no hint: searches every sample of every ribbon. */
  locateGlobal(pos: Vec3, out: TrackPos): TrackPos;
  /**
   * locate() on the current ribbon, then hops to a linked ribbon when the position has left this
   * ribbon's drivable width through a junction and lies on the other ribbon. Use this for karts
   * and anything else that drives on the surface.
   */
  resolve(pos: Vec3, current: TrackPos, out: TrackPos): TrackPos;
  /**
   * Lap progress in [0, length) for a place on any ribbon: s itself on main, or the matching
   * distance along the stretch of main that a branch stands in for.
   */
  mainS(ribbon: number, s: number): number;
  /** Distance along a ribbon (default: the main one) of a `Loc` as written in the track definition. */
  sOf(loc: Loc, ribbon?: number): number;
}
