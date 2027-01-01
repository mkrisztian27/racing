/**
 * One tick of one kart (design §8.3, §18.3): where am I on the track → drive in the local frame →
 * move → edges → ground. The pieces live next door: drive.ts (steering, grip, drift, speed),
 * surface.ts (walls, floor, landing) and special.ts (grid, rescue, warp, start, slipstream).
 */
import { addScaled, clamp, copy, damp, distanceSq, dot, normalize, wrapDelta } from '@/core/math';
import type { KartState } from '@/core/sim';
import { makeFrame, SURF_LAUNCH, SURF_ROUGH } from '@/core/track';
import { rescueKart } from '../actions';
import { setBackSafePlace, setSafePlaceOver, setSafePlacePast } from '../race';
import { KART, RACE } from '../tuning';
import type { World } from '../world';
import { driveAirborne, driveGrounded, updateDrift } from './drive';
import { kartMemo, type KartMemo } from './memo';
import {
  decideStart,
  hardReset,
  holdOnGrid,
  isSane,
  stepRespawn,
  stepWarp,
  updateSlipstream,
} from './special';
import { applyEdges, applyGround, noteThrown } from './surface';

const frame = makeFrame();

/** A kart this far to the side of the whole track is lost, whatever else is going on. */
const LOST_DISTANCE = 60;

function tick(t: number, dt: number): number {
  return Number.isFinite(t) && t > dt ? t - dt : 0;
}

/** Counts down the timers this module owns (see actions.ts). respawnT is counted by the rescue flight. */
function tickTimers(k: KartState, m: KartMemo, dt: number): void {
  const boosting = k.boostT > 0;
  k.boostT = tick(k.boostT, dt);
  m.boost2T = tick(m.boost2T, dt);
  if (k.boostT <= 0) {
    // The boost ran out: a weaker one still running underneath takes over (see applyBoost). One
    // that was taken away between ticks (boostT set to 0 by a hit) takes the other with it.
    if (boosting && m.boost2T > 0) {
      k.boostT = m.boost2T;
      k.boostMul = m.boost2Mul;
    } else {
      k.boostMul = 1;
    }
    m.boost2T = 0;
  }
  k.spinT = tick(k.spinT, dt);
  k.invulnT = tick(k.invulnT, dt);
  k.stallT = tick(k.stallT, dt);
  k.warpT = tick(k.warpT, dt);
  k.hopT = tick(k.hopT, dt);
  m.trickT = tick(m.trickT, dt);
  m.wallCd = tick(m.wallCd, dt);
  m.wallT = tick(m.wallT, dt);
  m.bumpCd = tick(m.bumpCd, dt);
  m.shoveT = tick(m.shoveT, dt);
}

/**
 * Rescues a kart that is going nowhere although its driver is trying: pedal down for stuckTime
 * without getting stuckMove metres from where it was. (Distance covered, not speed: a kart sliding
 * along a barrier is on its way, one bouncing on the spot is not.)
 */
function watchStuck(world: World, k: KartState, m: KartMemo, dt: number): void {
  const trying = k.input.throttle > 0.5 && k.input.brake < 0.1 && k.spinT <= 0 && k.stallT <= 0;
  if (world.phase !== 'racing' || !trying || k.respawnT > 0) {
    m.stuckT = 0;
    return;
  }
  if (m.stuckT <= 0 || distanceSq(k.pos, m.stuckFrom) > KART.stuckMove * KART.stuckMove) {
    copy(m.stuckFrom, k.pos);
    m.stuckT = dt;
    return;
  }
  m.stuckT += dt;
  if (m.stuckT < KART.stuckTime) return;
  m.stuckT = 0;
  const here = world.track.mainS(k.at.ribbon, k.at.s);
  const again =
    world.time - m.stuckAt < KART.stuckRepeat &&
    Math.abs(wrapDelta(here - m.stuckS, world.track.length)) < KART.stuckNear;
  m.stuckAt = world.time;
  m.stuckS = here;
  // The last safe place is the spot where it is stuck: set it down a run-up back instead. Stuck
  // here twice running, it is not getting past by itself: the drone carries it over the obstacle.
  if (again) setSafePlacePast(world, k);
  else setBackSafePlace(world, k, KART.stuckRunUp);
  rescueKart(world, k);
}

/**
 * How long the kart has pointed back up the track, and how long the driver has been trying (pedal
 * down) without reaching ground the kart had not reached before. The walls use both: see hitWall().
 */
function watchLost(world: World, k: KartState, m: KartMemo, dt: number): void {
  const f = world.track.frameAt(k.at.ribbon, k.at.s, frame);
  m.backT = dot(k.fwd, f.t) < 0 ? m.backT + dt : 0;
  if (k.progress > m.lostBest + 0.5 || world.phase !== 'racing') {
    m.lostBest = Math.max(m.lostBest, k.progress);
    m.lostT = 0;
  } else if (k.input.throttle > 0.5 && k.input.brake < 0.1 && k.spinT <= 0 && k.respawnT <= 0) {
    m.lostT += dt;
  }
}

/**
 * A kart that left the road is carried back to its last safe place. One that falls again at the
 * same place is not handed the same edge a third time: it is set down beyond the stretch
 * (whoever is driving: a child holding the wheel hard over must get round too).
 */
function rescueFallen(world: World, k: KartState, m: KartMemo): void {
  if (k.respawnT > 0) return;
  // "The same place": it has not reached fallGain metres of new ground since it last fell,
  // however long it took over it (a small child can spend half a minute getting back to the edge).
  // Or the drone would put it down where it put it down last time (before a jump the set-down
  // place cannot move up): never the same spot twice running.
  const gain = k.maxProgress - m.fallBest;
  const rb = world.track.ribbons[k.lastSafe.ribbon];
  const apart = rb?.closed ? wrapDelta(k.lastSafe.s - m.fallSafeS, rb.length) : k.lastSafe.s - m.fallSafeS;
  const sameSpot =
    k.lastSafe.ribbon === m.fallSafeRibbon && Math.abs(apart) < RACE.fallSameSpot && gain < world.track.length / 2;
  const again = gain < RACE.fallGain || sameSpot;
  m.fallBest = k.maxProgress;
  m.fallSafeRibbon = k.lastSafe.ribbon;
  m.fallSafeS = k.lastSafe.s;
  if (again) {
    setSafePlaceOver(world, k);
    // the place it is carried to starts a new count
    m.fallBest = -Infinity;
    m.fallSafeRibbon = -1;
  }
  rescueKart(world, k);
}

/** Advances one owned kart ('local' or 'ai') by dt seconds using k.input. */
export function stepKart(world: World, k: KartState, dt: number): void {
  const track = world.track;
  const m = kartMemo(world, k);
  dt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.05);
  if (!isSane(k)) hardReset(world, k, m);
  tickTimers(k, m, dt);

  if (k.respawnT > 0) {
    stepRespawn(world, k, m, dt);
    return;
  }
  m.carrying = false;
  if (world.phase === 'countdown') {
    holdOnGrid(world, k, m);
    return;
  }
  if (!m.started) decideStart(world, k, m);
  if (k.warpT > 0) {
    stepWarp(world, k, m, dt);
    return;
  }

  // Where am I? Everything below works in this frame: t forward, n up, r right.
  track.resolve(k.pos, k.at, k.at);
  let f = track.frameAt(k.at.ribbon, k.at.s, frame);
  if (m.wasGrounded && !k.grounded) noteThrown(world, k, m);
  const wasGrounded = k.grounded;
  const hBefore = k.at.h;

  updateDrift(world, k, m, dt);
  if (wasGrounded) driveGrounded(world, k, f, dt, (f.surface & SURF_LAUNCH) === 0);
  else driveAirborne(world, k, f, dt);

  addScaled(k.pos, k.pos, k.vel, dt);
  track.resolve(k.pos, k.at, k.at);
  f = track.frameAt(k.at.ribbon, k.at.s, frame);
  applyEdges(world, k, m, f, dt);
  applyGround(world, k, m, f, wasGrounded, hBefore);

  if (k.grounded) {
    k.airTime = 0;
    k.offroad = Math.abs(k.at.d) > f.halfWidth || (f.surface & SURF_ROUGH) !== 0;
    k.up.x = damp(k.up.x, f.n.x, 15, dt);
    k.up.y = damp(k.up.y, f.n.y, 15, dt);
    k.up.z = damp(k.up.z, f.n.z, 15, dt);
    normalize(k.up, k.up);
    if (dot(k.up, f.n) < 0.2) copy(k.up, f.n);
  } else {
    k.airTime += dt;
    k.offroad = false;
    const lost = Math.abs(k.at.d) > f.halfWidth + LOST_DISTANCE || Math.abs(k.at.h) > LOST_DISTANCE;
    if (k.at.h < -KART.fallDepth || k.airTime > KART.maxAirTime || lost) rescueFallen(world, k, m);
  }
  k.speed = dot(k.vel, k.fwd);
  m.wasGrounded = k.grounded;

  updateSlipstream(world, k, dt);
  watchLost(world, k, m, dt);
  watchStuck(world, k, m, dt);
  if (!isSane(k)) hardReset(world, k, m);
}
