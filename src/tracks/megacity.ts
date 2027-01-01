/**
 * Neon Heights — the megacity track and the easy opener of the cup (design §6.7).
 *
 * Plan view, metres: x runs east, z runs south, y is up. The lap is a figure of eight.
 *
 *   boulevard (east along z = 0)  →  sweeping right down into the underpass (south along x = 206)
 *   →  spiral ramp, 270° to the left around a tower, climbing 16 m  →  out across a bridge over the
 *   underpass onto the rooftops (west along z = 104)  →  boosted jump between two towers
 *   →  S-bend down to street level  →  cross-traffic intersection  →  wide right-hand hairpin
 *   (the arcade alley cuts inside it)  →  left-right chicane  →  back onto the boulevard.
 *
 * Data only: the helpers below just spell out points on circles.
 */
import type { BranchDef, ControlPoint, FeatureDef, PropDef, TrackDef } from '@/core/track';

const HALF_WIDTH = 9;
const ALLEY_HALF_WIDTH = 4;

/** Street level west of the rooftops: the intersection, the hairpin and the alley are all flat. */
const STREET_Y = 2;
const UNDERPASS_Y = -6;
const ROOF_Y = 10.5;

interface ArcOptions {
  /** Height at the first and last angle; linear in between. */
  y: [number, number];
  bank?: number;
  /** Tags by angle in degrees. */
  tags?: Record<number, string>;
}

/**
 * Control points on a circle in plan view, every `stepDeg` from `fromDeg` to `toDeg` inclusive.
 * Angles are measured from east toward south, so a rising angle is a right-hand turn.
 */
function arc(
  cx: number,
  cz: number,
  radius: number,
  fromDeg: number,
  toDeg: number,
  stepDeg: number,
  options: ArcOptions,
): ControlPoint[] {
  const count = Math.round(Math.abs(toDeg - fromDeg) / stepDeg);
  const out: ControlPoint[] = [];
  for (let k = 0; k <= count; k++) {
    const f = k / count;
    const deg = fromDeg + (toDeg - fromDeg) * f;
    const a = (deg * Math.PI) / 180;
    const point: ControlPoint = {
      p: [
        round(cx + radius * Math.cos(a)),
        round(options.y[0] + (options.y[1] - options.y[0]) * f),
        round(cz + radius * Math.sin(a)),
      ],
    };
    if (options.bank !== undefined) point.bank = options.bank;
    const tag = options.tags?.[Math.round(deg)];
    if (tag !== undefined) point.tag = tag;
    out.push(point);
  }
  return out;
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

// ---- main road ----------------------------------------------------------------------------------

const SPIRAL = { x: 238, z: 136, radius: 32 };
const HAIRPIN = { x: -160, z: 86.28, radius: 34 };
/** The westbound street after the S-bend, and the eastbound one after the hairpin. */
const AVENUE_Z = HAIRPIN.z + HAIRPIN.radius;
const RETURN_Z = HAIRPIN.z - HAIRPIN.radius;

const mainPoints: ControlPoint[] = [
  // boulevard, heading east; the chicane lets out at x = -72
  { p: [-56, 0, 0], w: HALF_WIDTH, tag: 'finishStraight' },
  { p: [-30, 0, 0] },
  { p: [0, 0, 0], tag: 'start' },
  { p: [45, 0, 0] },
  { p: [90, 0, 0], tag: 'boulevard' },
  { p: [135, 0, 0] },
  { p: [160, 0, 0], tag: 'sweep' },
  // sweeping right, diving 6 m into the underpass
  ...arc(160, 46, 46, -75, 0, 15, { y: [-0.3, -4.9], bank: 4 }),
  { p: [206, UNDERPASS_Y, 62], tag: 'underpass' },
  { p: [206, UNDERPASS_Y, 84] },
  // the rooftop bridge passes 16 m overhead here
  { p: [206, UNDERPASS_Y, 104], tag: 'underBridge' },
  { p: [206, UNDERPASS_Y, 120], tag: 'underpassOut' },
  // spiral ramp: 270° to the left around the tower at a steady 9.6 % climb
  ...arc(SPIRAL.x, SPIRAL.z, SPIRAL.radius, 180, -75, 15, {
    y: [-4.47, 9.2],
    bank: -5,
    tags: { 180: 'spiralIn', 90: 'spiralQuarter', 0: 'spiralMid' },
  }),
  { p: [238, 10, 104], tag: 'spiralOut' },
  { p: [222, 10.4, 104] },
  // rooftops, heading west
  { p: [206, ROOF_Y, 104], tag: 'rooftop' },
  { p: [184, ROOF_Y, 104], tag: 'jumpPads' },
  { p: [166, ROOF_Y, 104], tag: 'ramp' },
  // the ramp rises at 19 %; the far roof starts 6 m on and 2.2 m lower, and keeps falling away:
  // driven on the real physics that is a clean landing from 16 m/s up (the slowest kart does 23.5)
  { p: [157, 12.21, 104] },
  { p: [151, 13.35, 104] },
  { p: [148, 13.92, 104], tag: 'lip' },
  { p: [142, 11.7, 104], tag: 'landing' },
  { p: [126, 10.6, 104] },
  { p: [110, 9.5, 104], tag: 'descent' },
  { p: [100, 8.9, 104] },
  // S-bend down to the street: left 35°, right 35°, which carries the road 16 m further south
  ...arc(90, 149, 45, 270, 235, 17.5, { y: [8.4, 6], tags: { 270: 'sBend' } }),
  ...arc(38.38, AVENUE_Z - 45, 45, 72.5, 90, 17.5, { y: [4.8, 3.6] }),
  { p: [24, 2.5, AVENUE_Z] },
  { p: [10, STREET_Y, AVENUE_Z] },
  { p: [-10, STREET_Y, AVENUE_Z], tag: 'intersection' },
  { p: [-38, STREET_Y, AVENUE_Z], tag: 'avenue' },
  { p: [-66, STREET_Y, AVENUE_Z], tag: 'alleyIn' },
  { p: [-100, STREET_Y, AVENUE_Z] },
  { p: [-135, STREET_Y, AVENUE_Z] },
  // hairpin: 180° to the right, wide enough to take flat out
  ...arc(HAIRPIN.x, HAIRPIN.z, HAIRPIN.radius, 90, 270, 15, {
    y: [STREET_Y, STREET_Y],
    bank: 5,
    tags: { 180: 'hairpin' },
  }),
  { p: [-136, STREET_Y, RETURN_Z] },
  { p: [-122, STREET_Y, RETURN_Z], tag: 'alleyOut' },
  // chicane: left 90°, a breath, right 90° onto the boulevard
  ...arc(-112, RETURN_Z - 20, 20, 90, 0, 15, { y: [STREET_Y, 1], tags: { 90: 'chicane' } }),
  { p: [-92, 0.7, 26] },
  ...arc(-72, 20, 20, 180, 270, 15, { y: [0.5, 0] }),
];

// ---- the shortcut -------------------------------------------------------------------------------

/**
 * The arcade alley: a narrow walled lane that runs round the inside of the hairpin at little more
 * than half its radius. About 45 m shorter, but only a clean drift gets through without scraping.
 */
const arcade: BranchDef = {
  id: 'arcade',
  from: { tag: 'alleyIn' },
  to: { tag: 'alleyOut' },
  points: [
    { p: [-70, STREET_Y, AVENUE_Z - 4.5], w: ALLEY_HALF_WIDTH, tag: 'arcadeIn' },
    { p: [-88, STREET_Y, AVENUE_Z - 5.2] },
    { p: [-110, STREET_Y, AVENUE_Z - 9.8] },
    { p: [-136, STREET_Y, AVENUE_Z - 14.2] },
    ...arc(HAIRPIN.x, HAIRPIN.z, 19.5, 90, 270, 30, {
      y: [STREET_Y, STREET_Y],
      tags: { 180: 'arcadeMid' },
    }),
    { p: [-144, STREET_Y, RETURN_Z + 14.3] },
    { p: [-129, STREET_Y, RETURN_Z + 10.5] },
    { p: [-114, STREET_Y, RETURN_Z + 4.5], tag: 'arcadeOut' },
  ],
};

// ---- features -----------------------------------------------------------------------------------

/** Hover-buses cross on three lanes, one at a time, so there is always a lane to aim for. */
const BUS = { radius: 2.2, period: 8, duty: 0.3, reach: 15 };

const features: FeatureDef[] = [
  { type: 'itemRow', at: { tag: 'boulevard' }, count: 5 },
  { type: 'itemRow', at: { tag: 'spiralMid' }, count: 4 },
  { type: 'itemRow', at: { tag: 'sBend', m: 28 }, count: 4 },
  // round the outside of the hairpin only: the alley trades these away
  { type: 'itemRow', at: { tag: 'hairpin' }, count: 5 },

  // the underpass: a line of pads down the middle
  { type: 'boostPad', at: { tag: 'underpass', m: -6 }, length: 7 },
  { type: 'boostPad', at: { tag: 'underpass', m: 12 }, length: 7 },
  { type: 'boostPad', at: { tag: 'underpass', m: 30 }, length: 7 },
  // the jump: pads right across the road, so nobody reaches the ramp without one
  { type: 'boostPad', at: { tag: 'jumpPads' }, d: -6, width: 5.6, length: 7 },
  { type: 'boostPad', at: { tag: 'jumpPads' }, d: 0, width: 5.6, length: 7 },
  { type: 'boostPad', at: { tag: 'jumpPads' }, d: 6, width: 5.6, length: 7 },
  // and again at the foot of the ramp: the rescue drone sets a fallen kart down just before it,
  // so the second attempt always starts with a boost
  { type: 'boostPad', at: { tag: 'ramp', m: 2 }, d: -6, width: 5.6, length: 7 },
  { type: 'boostPad', at: { tag: 'ramp', m: 2 }, d: 0, width: 5.6, length: 7 },
  { type: 'boostPad', at: { tag: 'ramp', m: 2 }, d: 6, width: 5.6, length: 7 },
  // and a last row near the top of the ramp, for a kart that was stopped on the ramp itself (a
  // pile-up behind somebody's spin): from a standstill on these it still clears the gap
  { type: 'boostPad', at: { tag: 'ramp', m: 13 }, d: -6, width: 5.6, length: 7 },
  { type: 'boostPad', at: { tag: 'ramp', m: 13 }, d: 0, width: 5.6, length: 7 },
  { type: 'boostPad', at: { tag: 'ramp', m: 13 }, d: 6, width: 5.6, length: 7 },
  // a reward for a tidy chicane
  { type: 'boostPad', at: { tag: 'finishStraight', m: 4 } },

  {
    type: 'sweeper',
    at: { tag: 'intersection', m: -6 },
    motion: 'cross',
    look: 'hoverBus',
    radius: BUS.radius,
    period: BUS.period,
    duty: BUS.duty,
    phase: 0,
    from: -BUS.reach,
    to: BUS.reach,
  },
  {
    type: 'sweeper',
    at: { tag: 'intersection' },
    motion: 'cross',
    look: 'hoverBus',
    radius: BUS.radius,
    period: BUS.period,
    duty: BUS.duty,
    phase: 1 / 3,
    from: BUS.reach,
    to: -BUS.reach,
  },
  {
    type: 'sweeper',
    at: { tag: 'intersection', m: 6 },
    motion: 'cross',
    look: 'hoverBus',
    radius: BUS.radius,
    period: BUS.period,
    duty: BUS.duty,
    phase: 2 / 3,
    from: -BUS.reach,
    to: BUS.reach,
  },
];

// ---- set-piece markers for the scenery builder ---------------------------------------------------

const props: PropDef[] = [
  { kind: 'hologramGantry', at: { tag: 'start' } },
  { kind: 'tunnelPortal', at: { tag: 'underpass', m: -14 } },
  { kind: 'tunnelPortal', at: { tag: 'underpassOut', m: 2 }, rot: 180 },
  { kind: 'spiralTower', pos: [SPIRAL.x, UNDERPASS_Y, SPIRAL.z], params: { radius: 20, height: 70 } },
  // the two roofs of the jump: the road runs along each one's length
  { kind: 'rooftopTower', pos: [170, ROOF_Y, 104], params: { length: 44, width: 40, side: 'takeoff' } },
  { kind: 'rooftopTower', pos: [125, 10.8, 104], params: { length: 30, width: 40, side: 'landing' } },
  { kind: 'jumpArch', at: { tag: 'lip', m: -2 } },
  { kind: 'trafficLights', at: { tag: 'intersection', m: -30 } },
  { kind: 'crossStreet', at: { tag: 'intersection' }, params: { lanes: 3, laneSpacing: 6 } },
  { kind: 'arcadeSign', at: { tag: 'arcadeIn', m: 14 }, ribbon: 'arcade', h: 6 },
  { kind: 'hologramBillboard', at: { tag: 'hairpin' }, d: -16, h: 8, rot: 90 },
  { kind: 'hologramBillboard', at: { tag: 'boulevard', m: 40 }, d: -15, h: 10, rot: 90 },
];

export const megacity: TrackDef = {
  id: 'megacity',
  name: 'Neon Heights',
  theme: 'megacity',
  blurb: 'Rain-slick streets between the towers: an underpass, a spiral ramp and a rooftop leap.',
  difficulty: 1,
  laps: 3,
  main: {
    points: mainPoints,
    edges: [
      // only the take-off roof has no walls (a straight, 18 m wide run onto the pads); the bridge
      // over the underpass keeps its own, and the landing roof has a parapet, because that is
      // where a kart that steered in the air comes down crooked
      { from: { tag: 'rooftop', m: 14 }, to: { tag: 'landing' }, side: 'LR', edge: 'open' },
    ],
    surfaces: [
      { from: { tag: 'underpass', m: -14 }, to: { tag: 'underpassOut', m: 2 }, kind: 'tunnel' },
      { from: { tag: 'ramp' }, to: { tag: 'landing' }, kind: 'launch' },
      { from: { tag: 'lip' }, to: { tag: 'landing' }, kind: 'gap' },
    ],
  },
  branches: [arcade],
  features,
  start: { tag: 'start' },
  minimap: { kind: 'top' },
  scenery: {
    seed: 2187,
    props,
    params: { rain: true, trafficBelow: true },
  },
  music: { bpm: 124, root: 38, scale: 'dorian', mood: 'city', seed: 4107 },
};
