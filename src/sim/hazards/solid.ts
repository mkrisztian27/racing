/** Features that block the road: pillars (round) and gates (a barrier across half the road). */
import { gateBlockedSide } from '@/core/hazards';
import { addScaled, dot, normalize } from '@/core/math';
import type { KartState } from '@/core/sim';
import type { GateRuntime, PillarRuntime } from '@/core/track';
import { kartMemo } from '../kart/memo';
import { DT, KART } from '../tuning';
import type { World } from '../world';
import { shiftKart, syncSpeed, type Local, type Site } from './geometry';
import { HAZARD, hitStrength } from './tuning';

function emitHit(world: World, k: KartState, impactSpeed: number): void {
  if (impactSpeed >= HAZARD.minHitSpeed)
    world.emit({ type: 'wallHit', kart: k.id, strength: hitStrength(impactSpeed) });
}

/**
 * Round wall. `prev` and `cur` are the kart's last and current positions in the pillar's plane
 * (origin at its centre). The path between them is swept so a fast kart cannot skip through.
 */
export function collidePillar(
  world: World,
  k: KartState,
  site: Site<PillarRuntime>,
  prev: Local,
  cur: Local,
): void {
  // Warp flies the kart down the centre line whatever stands there: a pillar would hold it for
  // most of the item, since the warp steers it straight back in every tick.
  if (k.warpT > 0) return;
  if (cur.z > HAZARD.pillarHeight || cur.z < -HAZARD.surfaceReach) return;
  const R = site.feature.radius + KART.radius;
  const RR = R * R;

  // Where the kart touches: the first point of its path on the circle, or where it is now if it
  // was already inside (pushed in by another kart, or placed there).
  let hx = cur.x;
  let hy = cur.y;
  let swept = false;
  const c0 = prev.x * prev.x + prev.y * prev.y - RR;
  if (c0 >= 0) {
    const dx = cur.x - prev.x;
    const dy = cur.y - prev.y;
    const a = dx * dx + dy * dy;
    const b = prev.x * dx + prev.y * dy;
    const disc = b * b - a * c0;
    if (a > 1e-12 && b < 0 && disc >= 0) {
      const u = (-b - Math.sqrt(disc)) / a;
      if (u <= 1) {
        const uc = u < 0 ? 0 : u;
        hx = prev.x + dx * uc;
        hy = prev.y + dy * uc;
        swept = true;
      }
    }
  }
  if (!swept && cur.x * cur.x + cur.y * cur.y >= RR) return;

  // Contact normal, pointing from the pillar to the kart. Dead centre has none: back out the way
  // the kart came from.
  let nx = hx;
  let ny = hy;
  let len = Math.hypot(nx, ny);
  if (len < 1e-6) {
    nx = -dot(k.fwd, site.r);
    ny = -dot(k.fwd, site.t);
    len = Math.hypot(nx, ny);
    if (len < 1e-6) {
      nx = 0;
      ny = -1;
      len = 1;
    }
  }
  nx /= len;
  ny /= len;

  const out = R + HAZARD.skin;
  const vx = dot(k.vel, site.r);
  const vy = dot(k.vel, site.t);
  const vn = vx * nx + vy * ny;
  if (vn >= 0) {
    shiftKart(world, k, site, nx * out - cur.x, ny * out - cur.y);
    return;
  }
  const impact = -vn;

  // Pressed against the stem: carry the kart round it, the way its nose points. Dead centre the
  // nose picks no side, so it goes round on the side of the middle of the road, where the room is.
  let tx = -ny;
  let ty = nx;
  const nose = dot(k.fwd, site.r) * tx + dot(k.fwd, site.t) * ty;
  const turn = Math.abs(nose) > HAZARD.slideNose ? nose : site.feature.d > 0 ? -tx : tx;
  if (turn < 0) {
    tx = -tx;
    ty = -ty;
  }
  const arc = (HAZARD.slideSpeed * DT) / out;
  const px = nx * Math.cos(arc) + tx * Math.sin(arc);
  const py = ny * Math.cos(arc) + ty * Math.sin(arc);
  shiftKart(world, k, site, px * out - cur.x, py * out - cur.y);

  const push = (impact < HAZARD.restSpeed ? 1 : 1 + HAZARD.pillarBounce) * impact;
  addScaled(k.vel, k.vel, site.r, nx * push);
  addScaled(k.vel, k.vel, site.t, ny * push);
  // A square hit costs the most; a graze (impact small next to the speed) costs next to nothing.
  const keep = 1 - (HAZARD.pillarScrub * impact) / Math.hypot(vx, vy);
  k.vel.x *= keep;
  k.vel.y *= keep;
  k.vel.z *= keep;
  syncSpeed(k);
  emitHit(world, k, impact);
}

/**
 * Barrier across the blocked half of the road, 1 m thick. In the gate's plane (origin on the
 * centre line) it fills |y| < thickness/2 on the blocked side; a kart's centre may not come within
 * `hs` of its middle plane there.
 */
export function collideGate(
  world: World,
  k: KartState,
  site: Site<GateRuntime>,
  prev: Local,
  cur: Local,
): void {
  if (k.warpT > 0) return;
  if (cur.z > HAZARD.gateHeight || cur.z < -HAZARD.surfaceReach) return;
  const side = gateBlockedSide(site.feature, world.time);
  const hs = HAZARD.gateHalfThickness + KART.radius;
  const outer = site.halfWidth + (side < 0 ? site.shoulderL : site.shoulderR) + HAZARD.gateOverhang;
  // The barrier stops a kart whose centre is in its half, and the centre line belongs to the right
  // half alone. So no place is blocked in both phases of a gate (a kart waiting there would never
  // get through), and two gates on one spot, out of step, leave no slit between their leaves.
  const inHalf = (x: number): boolean => (side < 0 ? x < 0 : x >= 0);
  const blocked = (x: number): boolean => inHalf(x) && side * x < outer;

  const alongside = Math.abs(cur.y) < hs;
  if (Math.abs(prev.y) >= hs) {
    // Last tick the kart was in front of the barrier or behind it. Did it reach the face on its side?
    const face = prev.y < 0 ? -hs : hs;
    const reached = face < 0 ? cur.y > face : cur.y < face;
    if (!reached) return;
    const u = (face - prev.y) / (cur.y - prev.y);
    const xAtFace = prev.x + (cur.x - prev.x) * u;
    if (blocked(xAtFace)) stopAtFace(world, k, site, cur, face, side);
    // Passed the face in the open lane, then cut across into the end of the barrier.
    else if (alongside && blocked(cur.x) && !inHalf(xAtFace)) pushToOpenLane(world, k, site, cur, side);
    return;
  }

  if (!alongside || !blocked(cur.x)) return;
  if (!blocked(prev.x)) {
    // Came sideways out of the open lane into the end of the barrier. (From beyond the outer end
    // there is no road to come from, so that case is left alone.)
    if (!inHalf(prev.x)) pushToOpenLane(world, k, site, cur, side);
    return;
  }
  // Inside the barrier already: the gate swapped sides around the kart (or it was put here).
  // Move it out the shortest way and leave its velocity alone.
  const toFront = cur.y + hs;
  const toBack = hs - cur.y;
  const toLane = side * cur.x;
  if (toLane < toFront && toLane < toBack) shiftKart(world, k, site, -side * (toLane + HAZARD.skin), 0);
  else if (toFront <= toBack) shiftKart(world, k, site, 0, -(toFront + HAZARD.skin));
  else shiftKart(world, k, site, 0, toBack + HAZARD.skin);
}

/**
 * Puts the kart back on the face it ran into and turns its speed along the road around. A kart
 * that is pressing on the barrier is carried along it toward the open half, so whatever the driver
 * does (or does not do) it gets through: a gate costs time, it never holds a kart for good.
 */
function stopAtFace(world: World, k: KartState, site: Site, cur: Local, face: number, side: -1 | 1): void {
  const away = face < 0 ? -1 : 1;
  const into = -away * dot(k.vel, site.t);
  // (no further than the end of this leaf: another gate may stand on the same spot, the other way round)
  const slide = into > 0 ? -side * Math.min(HAZARD.slideSpeed * DT, side * cur.x + HAZARD.skin) : 0;
  shiftKart(world, k, site, slide, face + away * HAZARD.skin - cur.y);
  if (into > 0) {
    // ... and its nose is kept from pointing into the shut half, so that at the end of the leaf
    // it drives through instead of veering back behind it.
    const lean = side * dot(k.fwd, site.r);
    if (lean > 0) {
      addScaled(k.fwd, k.fwd, site.r, -side * lean);
      normalize(k.fwd, k.fwd);
    }
  }
  // Waiting at a door is not being stuck: it opens within half a cycle, so the rescue holds off.
  kartMemo(world, k).stuckT = 0;
  if (into <= 0) return;
  addScaled(k.vel, k.vel, site.t, away * (into < HAZARD.restSpeed ? 1 : 1 + HAZARD.gateBounce) * into);
  addScaled(k.vel, k.vel, site.r, (HAZARD.gateLateralKeep - 1) * dot(k.vel, site.r));
  syncSpeed(k);
  emitHit(world, k, into);
}

/** The end of the barrier works like a short wall along the road: slide the kart back into the open lane. */
function pushToOpenLane(world: World, k: KartState, site: Site, cur: Local, side: -1 | 1): void {
  shiftKart(world, k, site, -side * HAZARD.skin - cur.x, 0);
  const into = side * dot(k.vel, site.r);
  if (into <= 0) return;
  addScaled(k.vel, k.vel, site.r, -side * (1 + HAZARD.gateBounce) * into);
  syncSpeed(k);
  emitHit(world, k, into);
}
