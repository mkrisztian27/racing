/**
 * Steering, grip, drift and speed (design §18.3). The kart has a heading; steering sets the yaw
 * rate of the heading; the direction of travel swings round toward the heading at the grip rate.
 * Grip rotates the velocity and never shortens it: speed is controlled separately.
 * Everything happens in the local frame: "up" is the frame's n, never world +Y.
 */
import {
  addScaled,
  approach,
  clamp,
  copy,
  cross,
  dot,
  length,
  lengthSq,
  normalize,
  projectOnPlane,
  rotateAround,
  scale,
  vec3,
  type Vec3,
} from '@/core/math';
import type { KartState } from '@/core/sim';
import { SURF_LAUNCH, type Frame } from '@/core/track';
import { applyBoost } from '../actions';
import { HIT } from '../tuning-items';
import { BOOST, DRIFT, KART, TOP_SPEED } from '../tuning';
import type { World } from '../world';
import { kartMemo, type KartMemo } from './memo';

const vp = vec3();
const dir = vec3();
const tgt = vec3();
const tmp = vec3();

/** Top speed of this kart with no boost, on the road. */
export function topSpeed(world: World, k: KartState): number {
  return TOP_SPEED[world.setup.speed] * k.mods.topSpeed;
}

export function yawLimit(v: number, top: number): number {
  return Math.min(v / KART.yawSpeedDiv, KART.yawMax * (1 - KART.yawFalloff * Math.min(1, v / top)));
}

/** Angle that turns unit `a` into unit `b` about the axis `n` (right-hand rule). */
function signedAngle(a: Vec3, b: Vec3, n: Vec3): number {
  cross(tmp, a, b);
  return Math.atan2(dot(tmp, n), dot(a, b));
}

/** Lays the heading flat on the surface. */
function flattenHeading(k: KartState, f: Frame): void {
  projectOnPlane(k.fwd, k.fwd, f.n);
  if (lengthSq(k.fwd) < 1e-6) copy(k.fwd, f.t);
  normalize(k.fwd, k.fwd);
}

function steerInput(k: KartState): number {
  const s = k.input.steer;
  return k.spinT > 0 || !Number.isFinite(s) ? 0 : clamp(s, -1, 1);
}

/** True when the driver is asking to go forward and the kart can answer. */
function pedalDown(k: KartState): boolean {
  const throttle = k.input.throttle || 0;
  return k.spinT <= 0 && k.stallT <= 0 && throttle > 0.5 && throttle > (k.input.brake || 0);
}

function endDrift(world: World, k: KartState, fire: boolean): void {
  const tier = fire ? k.driftTier : 0;
  k.driftDir = 0;
  k.driftCharge = 0;
  k.driftTier = 0;
  if (tier > 0) applyBoost(world, k, 'drift', BOOST.drift, DRIFT.boost[tier - 1]!, tier);
  world.emit({ type: 'driftEnd', kart: k.id, tier });
}

/** Cancels a running drift without its boost (wall hit, too slow). */
export function cancelDrift(world: World, k: KartState): void {
  if (k.driftDir !== 0) endDrift(world, k, false);
}

/** Drift button: start, charge through the tiers, release for the boost. */
export function updateDrift(world: World, k: KartState, m: KartMemo, dt: number): void {
  const held = k.input.drift === true;
  const pressed = held && !m.prevDrift;
  m.prevDrift = held;
  if (pressed) {
    m.driftArmed = true;
    if (m.trickT > 0 && !k.grounded) k.trickArmed = true;
  }
  if (!held) m.driftArmed = false;

  // A hit or a rescue ended the drift behind our back: tell the effects.
  if (m.wasDrifting && k.driftDir === 0) world.emit({ type: 'driftEnd', kart: k.id, tier: 0 });

  if (k.driftDir === 0) {
    const steer = steerInput(k);
    if (
      m.driftArmed &&
      k.grounded &&
      k.spinT <= 0 &&
      k.speed >= DRIFT.minSpeed &&
      Math.abs(steer) >= DRIFT.minSteer
    ) {
      m.driftArmed = false;
      k.driftDir = steer > 0 ? 1 : -1;
      k.driftCharge = 0;
      k.driftTier = 0;
      k.hopT = DRIFT.hopTime;
      world.emit({ type: 'driftStart', kart: k.id, dir: k.driftDir });
    }
  } else if (!held) {
    endDrift(world, k, true);
  } else if (k.spinT > 0 || k.speed < DRIFT.minSpeed * DRIFT.keepSpeed) {
    endDrift(world, k, false);
  } else if (k.grounded && !(m.wallT > 0 && m.wallSide === k.driftDir)) {
    // (No charge while leaning on the inside wall: pinned there the kart drives straight, it does not drift.)
    const into = clamp(k.steer * k.driftDir, 0, DRIFT.chargeFullSteer) / DRIFT.chargeFullSteer;
    k.driftCharge +=
      (DRIFT.chargeBase + (DRIFT.chargeMax - DRIFT.chargeBase) * into) * k.mods.driftCharge * dt;
    const tiers: readonly number[] = DRIFT.tiers;
    while (k.driftTier < 3 && k.driftCharge >= tiers[k.driftTier]!) {
      k.driftTier = (k.driftTier + 1) as 1 | 2 | 3;
      world.emit({ type: 'driftTier', kart: k.id, tier: k.driftTier as 1 | 2 | 3 });
    }
  }
  m.wasDrifting = k.driftDir !== 0;
}

/**
 * Speed a bump added above the kart's own cap goes quickly; the speed it had before the bump (the
 * tail of a boost, say) is kept and fades at the ordinary rate.
 */
function bleedShove(world: World, k: KartState, s: number, dt: number): number {
  const m = kartMemo(world, k);
  if (m.shoveT <= 0) return s;
  const cap = topSpeed(world, k) * (k.boostT > 0 ? Math.max(1, k.boostMul) : 1);
  const keep = Math.max(cap, m.shoveKeep);
  m.shoveKeep = cap + (keep - cap) * Math.exp(-KART.excessDecay * dt);
  return s > keep ? keep + (s - keep) * Math.exp(-KART.shoveDecay * dt) : s;
}

/**
 * New signed speed along the heading: boost, throttle, brake then reverse, coasting, the off-road
 * cap and the bleed-off of speed above the cap.
 */
function controlSpeed(world: World, k: KartState, s: number, dt: number, onRamp: boolean): number {
  const top = topSpeed(world, k);
  s = bleedShove(world, k, s, dt);
  if (k.spinT > 0) {
    // Spinning karts slide on at the spin speed; one already slower just keeps sliding. On the
    // ramp of a jump a spin takes less: the kart keeps the speed that carries it over the gap,
    // or being hit on the run-up would be a hit and a fall and a rescue.
    const floor = Math.max(HIT.spinSpeed * top, onRamp ? KART.rampCarry : 0);
    if (s < 0) return approach(s, 0, KART.coast * dt);
    return s > floor ? Math.max(floor, s - KART.brake * dt) : s;
  }
  const boosting = k.boostT > 0;
  let cap = top * (boosting ? Math.max(1, k.boostMul) : 1);
  if (k.offroad && !boosting) cap *= 1 - (1 - KART.offroadSpeed) * k.mods.offroadPenalty;

  const stalled = k.stallT > 0;
  const throttle = stalled ? 0 : clamp(k.input.throttle || 0, 0, 1);
  const brake = clamp(k.input.brake || 0, 0, 1);

  if (brake > 0.05 && brake >= throttle) {
    if (s > 0) return Math.max(0, s - KART.brake * brake * dt);
    return Math.max(-KART.reverseMax, s - KART.reverseAccel * brake * dt);
  }
  if (boosting && !stalled) {
    if (s < cap)
      return Math.min(cap, s + Math.min(KART.boostAccel, KART.boostAccelGain * (cap - s) + 2) * dt);
    // Faster than this boost can make it (a warp or a stronger boost just ended): the excess bleeds.
    return cap + (s - cap) * Math.exp(-KART.excessDecay * dt);
  }
  if (s > cap) {
    // Over the cap: after a boost, or arriving on the rough. The excess bleeds off, it is not cut.
    const rate = k.offroad ? KART.offroadDecay : KART.excessDecay;
    s = cap + (s - cap) * Math.exp(-rate * dt);
  }
  if (throttle > 0.05) {
    if (s < 0) return Math.min(0, s + KART.brake * dt);
    const want = cap * throttle;
    if (s < want)
      return Math.min(
        want,
        s + Math.min(KART.accel, KART.accelGain * (cap - s) + 0.5) * k.mods.accel * throttle * dt,
      );
    // Easing off the pedal coasts down to the speed it asks for; speed above the cap only bleeds.
    return s > want && s <= cap ? Math.max(want, s - KART.coast * dt) : s;
  }
  return approach(s, 0, KART.coast * dt);
}

/**
 * One tick of driving on the ground. `sticky` = the kart is glued to the surface (anywhere but on
 * a launch span): its speed survives the frame tilting over crests and dips.
 */
export function driveGrounded(world: World, k: KartState, f: Frame, dt: number, sticky: boolean): void {
  const n = f.n;
  const top = topSpeed(world, k);
  flattenHeading(k, f);

  let vn = dot(k.vel, n);
  projectOnPlane(vp, k.vel, n);
  const planar = length(vp);
  let v = sticky ? length(k.vel) : planar;
  // (The threshold is far below one tick of the gentlest reverse, or a light brake could never back up.)
  if (planar > 1e-4) scale(dir, vp, 1 / planar);
  else copy(dir, k.fwd);

  // Rolling backwards slowly is reversing: the travel direction then follows the tail.
  const sgn = dot(dir, k.fwd) < 0 && v < KART.reverseMax * 1.5 ? -1 : 1;

  k.steer = approach(k.steer, steerInput(k), dt / KART.steerRamp);
  // Pedal down at a crawl (pulling away, or pressed against something solid): the wheel still
  // turns the nose, and the way the driver means, whichever way a bounce has the kart rolling.
  // It turns the nose along an obstacle, never on round to face back down the track.
  const crawling =
    v < KART.crawlSteer &&
    pedalDown(k) &&
    (dot(k.fwd, f.t) > KART.crawlFacing || k.steer * dot(k.fwd, f.r) <= 0);
  const limit = yawLimit(crawling ? KART.crawlSteer : v, top) * k.mods.turn;
  let yaw: number;
  let grip: number;
  if (k.driftDir !== 0) {
    const s = clamp(k.steer * k.driftDir, -1, 1);
    yaw = k.driftDir * limit * (DRIFT.arcBase + DRIFT.arcSteer * s);
    grip = DRIFT.grip;
  } else {
    yaw = k.steer * limit * (crawling ? 1 : sgn);
    grip = KART.grip;
  }
  k.yawRate = yaw;
  // Rotating about n by a positive angle turns left, so a right turn is negative.
  rotateAround(k.fwd, k.fwd, n, -yaw * dt);
  normalize(k.fwd, k.fwd);

  scale(tgt, k.fwd, sgn);
  const slip = signedAngle(dir, tgt, n);
  rotateAround(dir, dir, n, slip * (1 - Math.exp(-grip * dt)));
  v -= KART.slipScrub * Math.min(Math.abs(slip), 1.5) * v * dt;

  const s = controlSpeed(world, k, sgn * v, dt, (f.surface & SURF_LAUNCH) !== 0);
  if (s !== 0 && Math.sign(s) !== sgn) scale(dir, k.fwd, Math.sign(s));
  scale(k.vel, dir, Math.abs(s));
  if (!sticky) {
    // On a launch span nothing holds the kart down but gravity.
    vn -= (vn > 0 ? KART.gravityRise : KART.gravity) * f.gravity * dt;
    addScaled(k.vel, k.vel, n, vn);
  }
}

/** One tick in the air: ballistic, with a little steering so a landing can be lined up. */
export function driveAirborne(world: World, k: KartState, f: Frame, dt: number): void {
  const n = f.n;
  flattenHeading(k, f);
  let vn = dot(k.vel, n);
  projectOnPlane(vp, k.vel, n);
  const v = length(vp);
  if (v > 0.05) scale(dir, vp, 1 / v);
  else copy(dir, k.fwd);

  k.steer = approach(k.steer, steerInput(k), dt / KART.steerRamp);
  const yaw = k.steer * yawLimit(v, topSpeed(world, k)) * k.mods.turn * KART.airControl;
  k.yawRate = yaw;
  rotateAround(k.fwd, k.fwd, n, -yaw * dt);
  normalize(k.fwd, k.fwd);

  if (dot(dir, k.fwd) > 0) {
    const slip = signedAngle(dir, k.fwd, n);
    rotateAround(dir, dir, n, slip * (1 - Math.exp(-KART.grip * KART.airControl * dt)));
  }
  vn -= (vn > 0 ? KART.gravityRise : KART.gravity) * f.gravity * dt;
  vn = Math.max(vn, -KART.maxFallSpeed);
  scale(k.vel, dir, v);
  addScaled(k.vel, k.vel, n, vn);
}
