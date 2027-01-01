/**
 * Steering help (design §5.2): a helper for the LOCAL player's kart that steers gently away from
 * walls and firmly away from open edges, so that a first-time player gets round without grinding
 * along the walls and without falling off.
 *
 * It is a pure function of the world and the player's input. The game calls it once per tick for
 * the local kart when the player's setting is on, and hands the result to world.setInput(); with
 * the setting off it is not called at all. Computer drivers and other players' karts never see it.
 *
 * How it works, in the track's own frame (t forward, r right — never world up):
 *  - It predicts where across the road (d) the kart will be a moment ahead from its heading, its
 *    slide and the bend of the road. While that stays inside the middle band of the road, the
 *    input is returned untouched.
 *  - Outside the band it puts a CEILING on steering toward that side, falling from "full lock
 *    allowed" to "must steer away" the further the prediction is past the band. A player already
 *    steering away is never touched; nobody is steered across the middle of the road.
 *  - A second ceiling comes from the room the kart needs to turn parallel to the edge at the speed
 *    it is closing on it: steep, fast approaches are answered early and fully.
 *  - Walls: the ceiling is blended in, and only steering changes. Open edges (a drop beyond): the
 *    ceiling is applied in full with a wider margin, and when steering alone cannot keep the kart
 *    on the road the pedal is eased and the brake comes on — except on the run-up to a jump, which
 *    must be taken at speed.
 *  - During a drift only open edges count, and only the second (last-moment) ceiling; a drift that
 *    is carrying the kart over an edge is let go, and no new one starts until the edge is clear.
 *  - A side where another road joins (a shortcut entrance or exit) is left alone: the player picks.
 *  - A wall correction that would push the kart into a pillar, a sweeper or an erupting vent just
 *    ahead is dropped (gates need no care: the help never steers a kart across the middle).
 *  - A kart that faces backwards gets no help at all: turning round always means steering at a wall
 *    or an edge first.
 */
import { geyserPhase, sweeperActive, sweeperD } from '@/core/hazards';
import { copyInput, type InputState } from '@/core/input';
import type { IWorld, KartState } from '@/core/sim';
import {
  EDGE_JUNCTION,
  EDGE_OPEN,
  SURF_GAP,
  SURF_LAUNCH,
  type RibbonRuntime,
  type TrackRuntime,
} from '@/core/track';
import { KART, TOP_SPEED } from './tuning';

export const ASSIST = {
  /** Below this speed (m/s) the help is off: standing still, pulling away, reversing. */
  minSpeed: 1.5,
  /** How far ahead the kart's path is predicted, seconds. */
  look: 0.7,
  /** Share of the slide (velocity not yet along the heading) that lasts over the look-ahead; while drifting. */
  slide: 0.15,
  slideDrift: 0.45,
  /** Share of the kart's own turning that the prediction trusts to continue. */
  ownTurn: 0.5,
  /** The middle of the road that is the player's, as a share of the room up to a wall / an open edge. */
  band: 0.66,
  bandOpen: 0.5,
  /** Room kept to a wall (beyond the kart's own radius) and to an open edge, metres. */
  wallMargin: 0.3,
  openMargin: 1.5,
  /** How much of the correction is applied at a wall; at an open edge it is all of it. */
  wallBlend: 0.85,
  /** Seconds before a change of steering moves the kart sideways (steering ramp + grip). */
  lag: 0.22,
  /** Share of the full steering lock the help counts on when working out the room to turn. */
  authority: 0.8,
  /** Needed room / room left: the ceiling falls from full lock allowed to full lock away between these. */
  urgeFrom: 0.45,
  urgeTo: 0.85,
  /** Open edges: the pedal is eased from `ease` and the brake is full at `brake` (same ratio). */
  ease: 0.8,
  brake: 1.15,
  /** A drift toward an open edge is let go at this ratio. */
  driftOff: 0.7,
  /** No braking with a launch span or a gap this close ahead: seconds of travel, and at least metres. */
  jumpLook: 2.2,
  jumpRoom: 34,
  /** Hazards this close ahead (seconds of travel) are not steered into; metres of air kept to them. */
  hazardLook: 1.1,
  hazardGap: 3,
} as const;

/**
 * What the two sides of the road ask for this tick (module state, so that nothing is allocated):
 * the lowest ceiling on steering toward a wall and toward an open edge, which side each is on
 * (+1 right, −1 left, 0 none), how hard to slow down (0..1+) and whether to let a drift go.
 */
let ceilWall = 1;
let ceilWallSide = 0;
let ceilOpen = 1;
let ceilOpenSide = 0;
let slow = 0;
let dropDrift = false;

function sampleIndex(rb: RibbonRuntime, s: number): number {
  let i = Math.round(s / rb.step);
  if (rb.closed) {
    i %= rb.n;
    if (i < 0) i += rb.n;
  } else if (i < 0) i = 0;
  else if (i > rb.n - 1) i = rb.n - 1;
  return i;
}

/** Distance along the ribbon from `from` to `to`, the short way round (negative: behind). */
function aheadOf(rb: RibbonRuntime, from: number, to: number): number {
  let a = to - from;
  if (rb.closed) {
    a %= rb.length;
    if (a < -rb.length / 2) a += rb.length;
    else if (a > rb.length / 2) a -= rb.length;
  }
  return a;
}

/** True when a jump (a launch span or a gap) begins within `reach` metres ahead, or the kart is on one. */
function jumpAhead(rb: RibbonRuntime, s: number, reach: number): boolean {
  for (let a = 0; a <= reach; a += rb.step) {
    if ((rb.surface[sampleIndex(rb, s + a)]! & (SURF_GAP | SURF_LAUNCH)) !== 0) return true;
  }
  return false;
}

/**
 * True when moving the kart toward the middle from side `side` could take it into a pillar, a
 * sweeper or an erupting vent just ahead: one that its present path passes on that side, or clips.
 * `u` is the kart's speed across the road toward that side.
 */
function hazardInside(
  world: IWorld,
  track: TrackRuntime,
  rb: RibbonRuntime,
  k: KartState,
  side: number,
  v: number,
  u: number,
): boolean {
  const features = track.features;
  const reach = v * ASSIST.hazardLook;
  const p = side * k.at.d;
  for (let i = 0; i < features.length; i++) {
    const f = features[i]!;
    if (f.ribbon !== k.at.ribbon || f.type === 'boostPad' || f.type === 'gate') continue;
    const ahead = aheadOf(rb, k.at.s, f.s);
    const body = f.radius + KART.radius;
    if (ahead < -body || ahead > reach + body) continue;
    const after = Math.max(0, ahead) / v;
    const when = world.time + after;
    let d: number;
    if (f.type === 'pillar') d = f.d;
    else if (f.type === 'sweeper') {
      if (!sweeperActive(f, when)) continue;
      d = sweeperD(f, when);
    } else {
      if (geyserPhase(f, when) === 0) continue;
      d = f.d;
    }
    // Air between the kart and the hazard as it passes, measured toward the middle of the road.
    const gap = p + u * after - side * d - body;
    if (gap > -body && gap < ASSIST.hazardGap) return true;
  }
  return false;
}

/**
 * Works out the steering ceiling for one side of the road (`side` +1 right, −1 left) and folds it
 * into ceilWall / ceilOpen / slow. All lengths are measured toward that side.
 */
function lookSide(
  side: number,
  open: boolean,
  full: number,
  p: number,
  u: number,
  bend: number,
  own: number,
  turnRoom: number,
  drifting: boolean,
): void {
  const limit = open ? full - ASSIST.openMargin : full - KART.radius - ASSIST.wallMargin;
  if (limit <= 0.2) return;
  const T = ASSIST.look;
  let ceiling = 1;

  if (!drifting) {
    const band = limit * (open ? ASSIST.bandOpen : ASSIST.band);
    const predicted = p + u * T + 0.5 * (bend + ASSIST.ownTurn * own) * T * T;
    const past = (predicted - band) / (limit - band);
    if (past > 0) ceiling = Math.max(-1, 1 - 2 * past);
  }

  // The room needed to turn parallel to the edge at this closing speed, against the room left.
  let urge = 0;
  if (u > 0.05) {
    const room = limit - p;
    const grip = Math.max(turnRoom - Math.max(0, bend), 2);
    const lag = ASSIST.lag + (drifting ? 0.15 : 0);
    const needed = u * lag + (u * u) / (2 * grip);
    urge = room > 0.05 ? needed / room : 9;
  } else if (p > limit && open) {
    // Already over the safe line and not coming back by itself.
    urge = u > -0.5 ? ASSIST.urgeTo : 0;
  }
  if (urge > ASSIST.urgeFrom) {
    const x = Math.min(1, (urge - ASSIST.urgeFrom) / (ASSIST.urgeTo - ASSIST.urgeFrom));
    ceiling = Math.min(ceiling, 1 - 2 * x);
  }
  if (ceiling >= 1) return;

  if (open) {
    if (ceilOpenSide === 0 || ceiling < ceilOpen) {
      ceilOpen = ceiling;
      ceilOpenSide = side;
    }
    if (urge > ASSIST.ease) slow = Math.max(slow, (urge - ASSIST.ease) / (ASSIST.brake - ASSIST.ease));
    if (drifting && urge > ASSIST.driftOff) dropDrift = true;
  } else if (ceilWallSide === 0 || ceiling < ceilWall) {
    ceilWall = ceiling;
    ceilWallSide = side;
  }
}

/**
 * Fills `out` with the input to use for kart `kartId` this tick: the player's `input`, with the
 * steering (and at open edges, if need be, the pedals) corrected. `input` itself is never changed.
 * Call it for the local kart only, right before world.setInput(), and only when the help is on.
 */
export function helpSteer(world: IWorld, kartId: number, input: InputState, out: InputState): InputState {
  copyInput(out, input);
  const k = world.karts[kartId];
  // (The countdown ends on the tick that starts at time 0: the phase still reads 'countdown' then.)
  if (!k || world.phase === 'over' || world.time < 0 || k.finished || !k.grounded) return out;
  if (k.spinT > 0 || k.respawnT > 0 || k.warpT > 0 || k.stallT > 0) return out;
  if (!(k.speed >= ASSIST.minSpeed)) return out;
  const steer = input.steer;
  if (!Number.isFinite(steer)) return out;

  const track = world.track;
  const rb = track.ribbons[k.at.ribbon];
  if (!rb) return out;
  const i0 = sampleIndex(rb, k.at.s);
  const o = i0 * 3;
  const tx = rb.tan[o]!;
  const ty = rb.tan[o + 1]!;
  const tz = rb.tan[o + 2]!;
  const rx = rb.right[o]!;
  const ry = rb.right[o + 1]!;
  const rz = rb.right[o + 2]!;

  // Motion in the road's own frame: along (s) and across (d), whatever way up the road is.
  const vs = k.vel.x * tx + k.vel.y * ty + k.vel.z * tz;
  const vd = k.vel.x * rx + k.vel.y * ry + k.vel.z * rz;
  const hs = k.fwd.x * tx + k.fwd.y * ty + k.fwd.z * tz;
  const hd = k.fwd.x * rx + k.fwd.y * ry + k.fwd.z * rz;
  const v = Math.sqrt(vs * vs + vd * vd);
  if (v < ASSIST.minSpeed) return out;
  // A kart that faces backwards must be free to turn round: held parallel to the walls it never could.
  if (hs < 0) return out;

  const reach = vs * ASSIST.look;
  const i1 = sampleIndex(rb, k.at.s + reach * 0.5);
  const i2 = sampleIndex(rb, k.at.s + reach);
  const bendRight = -((rb.curvature[i0]! + rb.curvature[i1]! + rb.curvature[i2]!) / 3) * vs * vs;

  const drifting = k.driftDir !== 0;
  const share = drifting ? ASSIST.slideDrift : ASSIST.slide;
  const across = v * hd + (vd - v * hd) * share;
  const top = TOP_SPEED[world.setup.speed] * k.mods.topSpeed;
  const lock =
    Math.min(v / KART.yawSpeedDiv, KART.yawMax * (1 - KART.yawFalloff * Math.min(1, v / Math.max(top, 1)))) *
    k.mods.turn;
  const turnRoom = v * lock * ASSIST.authority * Math.abs(hs);
  const ownRight = v * k.yawRate * hs;

  ceilWall = 1;
  ceilOpen = 1;
  ceilWallSide = 0;
  ceilOpenSide = 0;
  slow = 0;
  dropDrift = false;

  // Right side, then left. A side where another road joins, here or just ahead, is the player's.
  const eR0 = rb.edgeR[i0]!;
  const eR1 = rb.edgeR[i1]!;
  const eR2 = rb.edgeR[i2]!;
  if (eR0 !== EDGE_JUNCTION && eR1 !== EDGE_JUNCTION && eR2 !== EDGE_JUNCTION) {
    const open = eR0 === EDGE_OPEN || eR1 === EDGE_OPEN || eR2 === EDGE_OPEN;
    if (open || !drifting) {
      const full = Math.min(
        rb.halfWidth[i0]! + rb.shoulderR[i0]!,
        rb.halfWidth[i1]! + rb.shoulderR[i1]!,
        rb.halfWidth[i2]! + rb.shoulderR[i2]!,
      );
      lookSide(1, open, full, k.at.d, across, bendRight, ownRight, turnRoom, drifting);
    }
  }
  const eL0 = rb.edgeL[i0]!;
  const eL1 = rb.edgeL[i1]!;
  const eL2 = rb.edgeL[i2]!;
  if (eL0 !== EDGE_JUNCTION && eL1 !== EDGE_JUNCTION && eL2 !== EDGE_JUNCTION) {
    const open = eL0 === EDGE_OPEN || eL1 === EDGE_OPEN || eL2 === EDGE_OPEN;
    if (open || !drifting) {
      const full = Math.min(
        rb.halfWidth[i0]! + rb.shoulderL[i0]!,
        rb.halfWidth[i1]! + rb.shoulderL[i1]!,
        rb.halfWidth[i2]! + rb.shoulderL[i2]!,
      );
      lookSide(-1, open, full, -k.at.d, -across, -bendRight, -ownRight, turnRoom, drifting);
    }
  }
  if (ceilWallSide === 0 && ceilOpenSide === 0) return out;

  // Steering as the road sees it: positive moves the kart to the road's right.
  const asked = Math.max(-1, Math.min(1, steer));
  let use = asked;
  if (ceilWallSide !== 0) {
    const toward = use * ceilWallSide;
    if (toward > ceilWall && !hazardInside(world, track, rb, k, ceilWallSide, v, ceilWallSide * across)) {
      use = (toward + (ceilWall - toward) * ASSIST.wallBlend) * ceilWallSide;
    }
  }
  if (ceilOpenSide !== 0) {
    const toward = use * ceilOpenSide;
    if (toward > ceilOpen) use = ceilOpen * ceilOpenSide;
  }
  if (use !== asked) out.steer = use;

  // With the button still held the sim would take the next tick for a new press: no new drift while an
  // open edge is being kept clear of, nor toward the other side than the player steers.
  if (dropDrift || (!drifting && (ceilOpenSide !== 0 || use * asked < 0))) out.drift = false;
  if (slow > 0 && !jumpAhead(rb, k.at.s, Math.max(v * ASSIST.jumpLook, ASSIST.jumpRoom))) {
    const x = Math.min(1, slow);
    out.throttle = Math.min(out.throttle, 1 - x);
    out.brake = Math.max(out.brake, x);
  }
  return out;
}
