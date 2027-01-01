/**
 * The states in which a kart does not drive itself normally: waiting on the grid, being carried
 * back by the rescue drone, warping — plus the start boost and the slipstream.
 */
import {
  addScaled,
  clamp,
  copy,
  damp,
  dot,
  isFiniteVec,
  lerp,
  normalize,
  set,
  smoothstep,
  sub,
  vec3,
  wrap,
} from '@/core/math';
import type { KartState } from '@/core/sim';
import { makeFrame, makeTrackPos } from '@/core/track';
import { applyBoost } from '../actions';
import { clearLane } from '../hazards/lane';
import { BOOST, KART } from '../tuning';
import type { World } from '../world';
import { topSpeed } from './drive';
import type { KartMemo } from './memo';

const frame = makeFrame();
const target = vec3();
const diff = vec3();
const joinAt = makeTrackPos();
/** How far (metres, either way) from a branch's anchor its real meeting point is searched for. */
const JOIN_SEARCH = 80;

/** Sits still on the grid and watches the pedal for the start boost. */
export function holdOnGrid(world: World, k: KartState, m: KartMemo): void {
  const track = world.track;
  track.resolve(k.pos, k.at, k.at);
  const f = track.frameAt(k.at.ribbon, k.at.s, frame);
  set(k.vel, 0, 0, 0);
  k.speed = 0;
  k.yawRate = 0;
  k.steer = 0;
  k.grounded = true;
  k.airTime = 0;
  copy(k.up, f.n);
  m.wasGrounded = true;

  const throttle = k.input.throttle > 0.5;
  const drift = k.input.drift === true;
  // The first tick tells us nothing: a pedal that is already down (auto-accelerate) is not a press.
  const pressed =
    (m.prevThrottle === false && throttle) || (m.prevThrottle !== null && drift && !m.prevDrift);
  m.prevThrottle = throttle;
  m.prevDrift = drift;
  if (pressed) {
    if (world.time >= -BOOST.startWindow) m.startGood = true;
    else if (world.time >= -BOOST.startEarly) m.startJumped = true;
  }
}

/** Decides the start on the first racing tick: boost, stall or a plain start. */
export function decideStart(world: World, k: KartState, m: KartMemo): void {
  m.started = true;
  // A kart handed to this device mid-race (a guest dropped) has no start to decide.
  if (world.time > 0.1) return;
  if (k.mods.startBoost || (m.startGood && !m.startJumped)) {
    applyBoost(world, k, 'start', BOOST.start, BOOST.startTime);
  } else if (m.startJumped) {
    k.stallT = BOOST.stallTime;
    world.emit({ type: 'stall', kart: k.id });
  }
}

/** Puts the kart on the road at its last safe place, still, facing forward. */
function placeAtLastSafe(world: World, k: KartState): void {
  const track = world.track;
  const safe = k.lastSafe;
  const ribbon = Number.isInteger(safe.ribbon) && track.ribbons[safe.ribbon] ? safe.ribbon : 0;
  const s = Number.isFinite(safe.s) ? safe.s : track.startS;
  const f = track.frameAt(ribbon, s, frame);
  const limit = Math.max(0, f.halfWidth - KART.radius - 0.5);
  // Never straight at a stem or at the shut half of a door: the set-down is moved across the road.
  const d = clearLane(
    track,
    ribbon,
    s,
    Number.isFinite(safe.d) ? clamp(safe.d, -limit, limit) : 0,
    limit,
    world.time + Math.max(0, k.respawnT),
  );
  k.at.ribbon = ribbon;
  k.at.s = track.ribbons[ribbon]!.closed
    ? wrap(s, track.ribbons[ribbon]!.length)
    : clamp(s, 0, track.ribbons[ribbon]!.length);
  k.at.d = d;
  k.at.h = 0;
  track.toWorld(ribbon, k.at.s, d, 0, target);
}

function settle(k: KartState): void {
  set(k.vel, 0, 0, 0);
  k.speed = 0;
  k.yawRate = 0;
  k.steer = 0;
  k.airTime = 0;
  k.offroad = false;
  k.trickArmed = false;
}

/** The rescue flight: carries the kart to its last safe place, then hands it back, briefly untouchable. */
export function stepRespawn(world: World, k: KartState, m: KartMemo, dt: number): void {
  if (!m.carrying) {
    m.carrying = true;
    copy(m.carryFrom, k.pos);
    copy(m.carryFwd, k.fwd);
  }
  placeAtLastSafe(world, k);
  const f = world.track.frameAt(k.at.ribbon, k.at.s, frame);
  k.respawnT = Math.max(0, k.respawnT - dt);
  settle(k);
  if (k.respawnT > 0) {
    const p = smoothstep(1 - k.respawnT / KART.respawnTime);
    lerp(k.pos, m.carryFrom, target, p);
    addScaled(k.pos, k.pos, f.n, KART.respawnLift * Math.sin(Math.PI * p) + 0.6 * (1 - p));
    lerp(k.fwd, m.carryFwd, f.t, p);
    normalize(k.fwd, k.fwd);
    if (dot(k.fwd, k.fwd) < 0.5) copy(k.fwd, f.t);
    lerp(k.up, k.up, f.n, p);
    normalize(k.up, k.up);
    k.grounded = false;
    return;
  }
  copy(k.pos, target);
  copy(k.fwd, f.t);
  copy(k.up, f.n);
  k.grounded = true;
  k.invulnT = Math.max(k.invulnT, KART.respawnInvuln);
  m.carrying = false;
  m.wasGrounded = true;
  m.stuckT = 0;
  m.driftArmed = false;
  world.emit({ type: 'respawn', kart: k.id });
}

/** Last resort when a kart's numbers have gone bad: put it back on the road at once. */
export function hardReset(world: World, k: KartState, m: KartMemo): void {
  placeAtLastSafe(world, k);
  const f = world.track.frameAt(k.at.ribbon, k.at.s, frame);
  copy(k.pos, target);
  copy(k.fwd, f.t);
  copy(k.up, f.n);
  settle(k);
  k.grounded = true;
  k.driftDir = 0;
  k.driftCharge = 0;
  k.driftTier = 0;
  k.respawnT = 0;
  m.carrying = false;
  m.wasGrounded = true;
}

export function isSane(k: KartState): boolean {
  return (
    isFiniteVec(k.pos) &&
    isFiniteVec(k.vel) &&
    isFiniteVec(k.fwd) &&
    isFiniteVec(k.up) &&
    Number.isFinite(k.at.s + k.at.d + k.at.h)
  );
}

/** Warp: the kart flies itself down the centre line, ignoring input; it cannot fall off. */
export function stepWarp(world: World, k: KartState, m: KartMemo, dt: number): void {
  const track = world.track;
  const v = BOOST.warp * topSpeed(world, k);
  let ribbon = k.at.ribbon;
  let rb = track.ribbons[ribbon]!;
  let s = k.at.s + v * dt;
  if (rb.closed) {
    s = wrap(s, rb.length);
  } else if (s >= rb.length) {
    // End of a shortcut: carry on along the main road from where the branch really meets it.
    // mainTo is only the author's anchor for lap progress and may lie many metres from that place.
    const over = s - rb.length;
    track.toWorld(ribbon, rb.length, k.at.d, 0, diff);
    track.locate(0, rb.mainTo, diff, joinAt, Math.ceil(JOIN_SEARCH / track.main.step));
    s = wrap(joinAt.s + over, track.length);
    k.at.d = joinAt.d;
    ribbon = 0;
    rb = track.main;
  }
  k.at.ribbon = ribbon;
  k.at.s = s;
  k.at.d = damp(k.at.d, 0, 4, dt);
  k.at.h = Math.max(0, damp(k.at.h, 0, 8, dt));
  const f = track.frameAt(ribbon, s, frame);
  track.toWorld(ribbon, s, k.at.d, k.at.h, k.pos);
  copy(k.fwd, f.t);
  copy(k.up, f.n);
  k.vel.x = f.t.x * v;
  k.vel.y = f.t.y * v;
  k.vel.z = f.t.z * v;
  k.speed = v;
  k.yawRate = v * f.curvature;
  k.steer = clamp(f.curvature * 20, -1, 1);
  k.grounded = true;
  k.airTime = 0;
  k.offroad = false;
  k.trickArmed = false;
  m.wasGrounded = true;
  m.stuckT = 0;
}

/** Slipstream: time spent close behind another kart, roughly in line, earns a boost. */
export function updateSlipstream(world: World, k: KartState, dt: number): void {
  let inWake = false;
  if (k.grounded && k.speed >= BOOST.slipMinSpeed) {
    for (const o of world.karts) {
      if (o === k || !o.grounded || o.respawnT > 0) continue;
      sub(diff, o.pos, k.pos);
      const ahead = dot(diff, k.fwd);
      if (ahead < BOOST.slipNear || ahead > BOOST.slipRange) continue;
      const distSq = dot(diff, diff);
      const side = Math.sqrt(Math.max(0, distSq - ahead * ahead));
      if (side > BOOST.slipWidth) continue;
      if (dot(o.fwd, k.fwd) < 0.7 || dot(o.vel, k.fwd) < BOOST.slipMinSpeed * 0.8) continue;
      inWake = true;
      break;
    }
  }
  if (!inWake) {
    k.slipT = Math.max(0, k.slipT - 2 * dt);
    return;
  }
  k.slipT += dt * k.mods.slipCharge;
  if (k.slipT >= BOOST.slipCharge) {
    k.slipT = 0;
    applyBoost(world, k, 'slip', BOOST.slip, BOOST.slipTime);
  }
}
