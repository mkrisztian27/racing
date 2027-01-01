/**
 * Halo Station — the orbital track (design §6.7): medium difficulty, 7–8 m half-width.
 *
 * The route runs clockwise seen from above (metres, y up, north = -Z, east = +X):
 *   hangar straight (north) → airlock → turn 1 → glass tube S-curves (east) → turn 2 →
 *   THE RING: one full turn round the inside of the habitat ring, a helix that comes back down to
 *   the deck 28 m further east → low-gravity jump over the hull gap (south) → sweep along the
 *   outer hull, open to space on its inside → cargo bay with drones, where the maintenance tube cuts off the hairpin
 *   loop → last turn into the hangar.
 * Everything except the ring, the glass-tube hump and the jump ramp lies on the deck plane y = 0.
 */
import type { BranchDef, ControlPoint, FeatureDef, PropDef, TrackDef } from '@/core/track';

/**
 * The habitat ring. Its axis runs east-west (along X), 60 m above the deck, so the road at the
 * bottom of the ring is level with the deck and heads south; from there it climbs the ring wall,
 * crosses overhead and comes back down.
 */
const RING = {
  radius: 60,
  /** Z of the axis, which is also where the road enters and leaves at the bottom. */
  z: -34.6,
  /** X of the lane going in; the lane coming out is `shift` further east. */
  xIn: 108,
  shift: 28,
  /** Sideways weave inside the ring, metres either way: something to steer through. */
  weave: 5,
} as const;

const round2 = (v: number): number => Math.round(v * 100) / 100;

/**
 * A control point `deg` degrees round the ring from the bottom. The up hint points at the ring's
 * axis, so "down" is always the ring's inner surface. The eastward shift eases in and out, which
 * keeps the first and last 25° in line with the lanes on the deck.
 */
function ringPoint(deg: number, extra: Partial<ControlPoint> = {}): ControlPoint {
  const a = (deg * Math.PI) / 180;
  const turn = deg / 360;
  const shift = RING.shift * (turn - Math.sin(2 * Math.PI * turn) / (2 * Math.PI));
  const weave = RING.weave * Math.sin(3 * a) * Math.sin(a / 2) ** 2;
  return {
    p: [
      round2(RING.xIn + shift + weave),
      round2(RING.radius * (1 - Math.cos(a))),
      round2(RING.z + RING.radius * Math.sin(a)),
    ],
    up: [0, round2(Math.cos(a)), round2(-Math.sin(a))],
    ...extra,
  };
}

const RING_TAGS: Record<number, string> = {
  0: 'ringIn',
  90: 'ringRise',
  180: 'ringTop',
  270: 'ringFall',
  360: 'ringOut',
};
const ringPoints: ControlPoint[] = [];
for (let deg = 0; deg <= 360; deg += 18) {
  ringPoints.push(ringPoint(deg, RING_TAGS[deg] === undefined ? {} : { tag: RING_TAGS[deg] }));
}

const mainPoints: ControlPoint[] = [
  // Hangar bay: the start straight, heading north
  { p: [-60, 0, 99], w: 8, tag: 'hangar' },
  { p: [-60, 0, 59], tag: 'startLine' },
  { p: [-60, 0, 4] },
  { p: [-60, 0, -36], tag: 'airlock' },
  { p: [-60, 0, -68], w: 7.5 },
  { p: [-60, 0, -96], tag: 'turn1' },
  // Turn 1: a wide right out of the airlock, heading east
  { p: [-56.8, 0, -108], bank: 6 },
  { p: [-48, 0, -116.8], bank: 6 },
  { p: [-36, 0, -120] },
  // Glass tube: banked S-curves over the planet, with a gentle hump
  { p: [-30, 0, -120], w: 7, tag: 'glassIn' },
  { p: [-21.5, 0.2, -118.1], bank: 10 },
  { p: [-14.7, 0.7, -112.9] },
  { p: [-9.5, 1.4, -106.7] },
  { p: [-2.7, 2.2, -101.5], bank: -13 },
  { p: [5.8, 3, -99.6], bank: -13, tag: 'glassS1' },
  { p: [14.2, 3.6, -101.5], bank: -13 },
  { p: [21.1, 4, -106.7] },
  { p: [26.2, 4, -112.9] },
  { p: [33.1, 3.6, -118.1], bank: 13 },
  { p: [41.6, 3, -120], bank: 13, tag: 'glassS2' },
  { p: [50, 2.2, -118.1], bank: 13 },
  { p: [56.9, 1.4, -112.9] },
  { p: [62, 0.7, -106.7] },
  { p: [68.9, 0.2, -101.5], bank: -10 },
  { p: [77.4, 0, -99.6], w: 7.5, tag: 'glassOut' },
  { p: [87, 0, -99.6], tag: 'turn2' },
  // Turn 2: a drift right onto the ring approach, heading south
  { p: [97.5, 0, -96.8], bank: 8 },
  { p: [105.2, 0, -89.1], bank: 8 },
  { p: [108, 0, -78.6] },
  { p: [108, 0, -56.6], w: 8, tag: 'ringApproach' },
  // The ring: 0° is the bottom going in, 180° is overhead, 360° is the bottom coming out
  ...ringPoints,
  // Hull gap: a low-gravity jump, heading south beside the ring
  { p: [136, 0, -18.6], tag: 'jumpRun' },
  { p: [136, 0, -6.6], tag: 'jumpRamp' },
  { p: [136, 0.9, 2.4] },
  { p: [136, 3.5, 15.4], tag: 'jumpLip' },
  // a short level shelf after the lip: karts leave the ground at the lip while there is still floor
  // under them, which is what opens the trick window; the hole starts where the shelf ends
  { p: [136, 3.4, 18.4] },
  { p: [136, 1.7, 25.4], tag: 'jumpLand' },
  { p: [136, 0.4, 48.4] },
  { p: [136, 0, 63.4] },
  { p: [136, 0, 81], w: 7.5, tag: 'hull' },
  // Outer hull: a sweep to the west, open on the inside, railed on the outside
  { p: [132.8, 0, 97.1], bank: 5 },
  { p: [123.7, 0, 110.7], bank: 5, tag: 'hullMid' },
  { p: [110.1, 0, 119.8], bank: 5 },
  { p: [94, 0, 123], tag: 'cargo' },
  // Cargo bay: drones, then the hairpin loop the maintenance tube skips
  { p: [76, 0, 123], tag: 'tubeIn' },
  { p: [60, 0, 123], w: 7 },
  { p: [50.3, 0, 125.6] },
  { p: [43.1, 0, 132.8] },
  { p: [40.5, 0, 142.5] },
  { p: [40.5, 0, 154.5], tag: 'droneLeg1' },
  { p: [37.9, 0, 164.3], bank: 10 },
  { p: [30.8, 0, 171.4], bank: 10 },
  { p: [21, 0, 174], bank: 10, tag: 'hairpin' },
  { p: [11.3, 0, 171.4], bank: 10 },
  { p: [4.1, 0, 164.3], bank: 10 },
  { p: [1.5, 0, 154.5] },
  { p: [1.5, 0, 142.5], tag: 'droneLeg2' },
  { p: [-1.1, 0, 132.8] },
  { p: [-8.2, 0, 125.6] },
  { p: [-18, 0, 123], w: 7.5 },
  { p: [-36, 0, 123], tag: 'tubeOut' },
  // Last turn: right, back into the hangar
  { p: [-48, 0, 119.8], bank: 6 },
  { p: [-56.8, 0, 111], w: 8, bank: 6 },
];

/**
 * The shortcut. It goes straight on where the cargo-bay road turns into its hairpin loop, dips
 * under the deck and comes back up where the loop ends: about 70 m shorter, but half as wide, with
 * no item boxes, a rough service trench all the way through the roofed part (nobody carries speed
 * through it without a boost) and a double door in the middle that is shut for most of each cycle.
 * Measured on the real driving model: 3.1 to 3.8 s saved through an open door, and from 2.9 s
 * saved to 1.7 s lost (0.5 to 1.1 s saved on average) when the door has to be waited for.
 */
const maintenanceTube: BranchDef = {
  id: 'tube',
  from: { tag: 'tubeIn' },
  to: { tag: 'tubeOut' },
  points: [
    { p: [76, 0, 123], w: 4 },
    { p: [60, 0, 123], tag: 'tubeMouth' },
    { p: [44, 0, 123] },
    { p: [33, 0, 123] },
    { p: [21, -1.5, 123], tag: 'tubeDoor' },
    { p: [9, 0, 123] },
    { p: [-2, 0, 123] },
    { p: [-18, 0, 123], tag: 'tubeExit' },
    { p: [-36, 0, 123] },
  ],
  surfaces: [
    { from: { tag: 'tubeMouth', m: 14 }, to: { tag: 'tubeExit', m: -14 }, kind: 'tunnel' },
    { from: { tag: 'tubeMouth', m: 14 }, to: { tag: 'tubeExit', m: -14 }, kind: 'rough' },
  ],
};

/** One cycle of the tube door, seconds: each half is open for 1.26 s, and it is shut for 3.24 s in between. */
const TUBE_DOOR_PERIOD = 9;

const features: FeatureDef[] = [
  // Airlock: the left and right doors close in turn, so one lane is always open.
  { type: 'gate', at: { tag: 'airlock' }, period: 6, look: 'airlock' },
  { type: 'itemRow', at: { tag: 'glassIn' } },
  { type: 'boostPad', at: { tag: 'glassOut', m: 5 } },
  { type: 'boostPad', at: { tag: 'ringApproach' }, d: -3.2 },
  { type: 'boostPad', at: { tag: 'ringApproach' }, d: 3.2 },
  // Inside the ring: boxes on the climb, pads on the inside of the weave on the way down.
  { type: 'itemRow', at: { tag: 'ringRise', m: 16 }, count: 5 },
  { type: 'boostPad', at: { tag: 'ringTop', m: 22 }, d: -3 },
  { type: 'boostPad', at: { tag: 'ringFall', m: -6 }, d: 3 },
  // The pads before the ramp make the jump long and floaty; the 7 m gap itself needs about 15 m/s.
  { type: 'boostPad', at: { tag: 'jumpRun' }, d: -3.2 },
  { type: 'boostPad', at: { tag: 'jumpRun' }, d: 3.2 },
  { type: 'itemRow', at: { tag: 'hull', m: -8 } },
  // Cargo drones: slow and out of step with each other.
  { type: 'sweeper', at: { tag: 'cargo', m: 7 }, radius: 1.6, period: 7, look: 'cargo-drone' },
  {
    type: 'sweeper',
    at: { tag: 'droneLeg1', m: -6 },
    radius: 1.6,
    period: 6.5,
    phase: 0.4,
    look: 'cargo-drone',
  },
  {
    type: 'sweeper',
    at: { tag: 'droneLeg2', m: -6 },
    radius: 1.6,
    period: 7.5,
    phase: 0.7,
    look: 'cargo-drone',
  },
  { type: 'itemRow', at: { tag: 'hairpin' } },
  // The tube door is two gates on one spot, 0.36 of a cycle out of step: together they leave the
  // left half open for a seventh of the cycle, the right half for another seventh, and nothing in
  // between. (They used to stand 3 m apart, and a slow kart let in by the first while the second
  // was shut was wedged in the pocket between them.)
  {
    type: 'gate',
    ribbon: 'tube',
    at: { tag: 'tubeDoor' },
    period: TUBE_DOOR_PERIOD,
    look: 'tube-door',
  },
  {
    type: 'gate',
    ribbon: 'tube',
    at: { tag: 'tubeDoor' },
    period: TUBE_DOOR_PERIOD,
    phase: 0.36,
    look: 'tube-door',
  },
];

/** Set pieces for the scenery builder; the tags on the control points mark where each one belongs. */
const props: PropDef[] = [
  { kind: 'hangar-bay', at: { tag: 'hangar', m: 75 }, params: { length: 190, width: 44, height: 16 } },
  { kind: 'start-gantry', at: { tag: 'startLine' } },
  { kind: 'airlock-frame', at: { tag: 'airlock' } },
  { kind: 'planet', pos: [-200, -650, -700], scale: 520 },
  {
    kind: 'habitat-ring',
    pos: [RING.xIn + RING.shift / 2, RING.radius, RING.z],
    params: { radius: RING.radius, width: 52, axis: 'x' },
  },
  { kind: 'ring-portal', at: { tag: 'ringIn' } },
  { kind: 'ring-portal', at: { tag: 'ringOut' } },
  { kind: 'hull-breach', at: { tag: 'jumpLip', m: 5 }, params: { length: 10 } },
  { kind: 'solar-array', at: { tag: 'hullMid' }, d: -34, h: -3, rot: 90 },
  { kind: 'antenna-mast', at: { tag: 'hullMid' }, d: 22, h: -2 },
  { kind: 'container-stack', at: { tag: 'cargo', m: 8 }, d: -16 },
  { kind: 'cargo-crane', at: { tag: 'hairpin' }, d: 16 },
  {
    kind: 'tube-door-signal',
    at: { tag: 'tubeIn', m: 4 },
    d: 9.5,
    h: 4,
    params: { ribbon: 'tube', period: TUBE_DOOR_PERIOD },
  },
];

export const orbital: TrackDef = {
  id: 'orbital',
  name: 'Halo Station',
  theme: 'orbital',
  blurb: 'Through the airlock, round the inside of the ring and out across the hull.',
  difficulty: 2,
  laps: 3,
  main: {
    points: mainPoints,
    // The inside of the sweep is open to space from 16 m after the longest flight off the jump can
    // land. The outside keeps a rail all the way round: the fastest karts (hyper class on a turbo,
    // 44 to 46 m/s) land in time but cannot hold the sweep, and used to slide off its outside.
    edges: [{ from: { tag: 'hull', m: 16 }, to: { tag: 'cargo', m: -4 }, side: 'R', edge: 'open' }],
    surfaces: [
      { from: { tag: 'airlock', m: -10 }, to: { tag: 'airlock', m: 10 }, kind: 'tunnel' },
      { from: { tag: 'glassIn' }, to: { tag: 'glassOut' }, kind: 'glass' },
      // low gravity ends soon after the landing, so the fastest karts come down before the sweep
      { from: { tag: 'jumpRamp' }, to: { tag: 'jumpLand', m: 8 }, kind: 'lowgrav' },
      // the whole ramp is a launch span: the rescue drone never sets a kart down on it, so a retry
      // after a fall has 20 m of run-up
      { from: { tag: 'jumpRamp', m: 2 }, to: { tag: 'jumpLand' }, kind: 'launch' },
      { from: { tag: 'jumpLip', m: 2.6 }, to: { tag: 'jumpLand', m: -0.5 }, kind: 'gap' },
    ],
  },
  branches: [maintenanceTube],
  features,
  start: { tag: 'startLine' },
  // The deck seen from above, sheared so that height moves a point east: the ring, which would
  // fold onto itself in a plain top view, opens out into a loop beside its two lanes.
  minimap: { kind: 'plane', u: [1, 0.5, 0], v: [0, 0, 1] },
  scenery: { seed: 4107, props, params: { starDensity: 1, planetGlow: 0.8 } },
  music: { bpm: 122, root: 40, scale: 'dorian', mood: 'space', seed: 2207 },
};
