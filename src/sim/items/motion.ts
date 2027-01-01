/**
 * How entities move. Everything moves in track coordinates (ribbon, s, d) so it follows whatever
 * the road does — banked turns, the inside of a ring — and is turned into a world position last.
 */
import { addScaled, clamp01, dot, length, set, sub, vec3, wrap, wrapDelta } from '@/core/math';
import type { EntityState, KartState } from '@/core/sim';
import {
  EDGE_JUNCTION,
  EDGE_WALL,
  makeFrame,
  makeTrackPos,
  type TrackPos,
  type TrackRuntime,
} from '@/core/track';
import { ITEMS } from '../tuning-items';
import { DT } from '../tuning';
import type { World } from '../world';
import { COMET_IMPACT_AGE, normalizeS, refreshPos, syncPrevPos } from './entities';

/** How far past a junction edge an entity may drift before it counts as having left the track. */
const JUNCTION_SLACK = 4;

const frame = makeFrame();
const from = makeTrackPos();
const found = makeTrackPos();
const goal = makeTrackPos();
const p = vec3();
const v = vec3();

/**
 * Carries an entity that left its ribbon (through a junction, or off the end of a shortcut) onto
 * the ribbon that continues there. `past` is how far beyond the ribbon's end it travelled.
 */
function hop(track: TrackRuntime, e: EntityState, s: number, d: number, past: number): boolean {
  const at = e.at;
  const f = track.frameAt(at.ribbon, s, frame);
  // The direction of travel in world space, to be re-expressed in the other ribbon's frame.
  set(v, f.t.x * e.vs + f.r.x * e.vd, f.t.y * e.vs + f.r.y * e.vd, f.t.z * e.vs + f.r.z * e.vd);
  track.toWorld(at.ribbon, s, d, at.h, p);
  addScaled(p, p, f.t, past);
  from.ribbon = at.ribbon;
  from.s = s;
  from.d = d;
  from.h = at.h;
  track.resolve(p, from, found);
  if (found.ribbon === at.ribbon) return false;
  const g = track.frameAt(found.ribbon, found.s, frame);
  e.vs = dot(v, g.t);
  e.vd = dot(v, g.r);
  at.ribbon = found.ribbon;
  at.s = found.s;
  at.d = found.d;
  return true;
}

/**
 * Moves an entity along the surface by its (vs, vd). Walls either bounce it (`bounce`) or hold it
 * at the edge. Returns false when it left the track or ran out of bounces.
 */
function glide(track: TrackRuntime, e: EntityState, dt: number, bounce: boolean): boolean {
  const at = e.at;
  const rb = track.ribbons[at.ribbon];
  if (!rb) return false;
  let s = at.s + e.vs * dt;
  let d = at.d + e.vd * dt;
  if (rb.closed) {
    s = wrap(s, rb.length);
  } else if (s < 0 || s > rb.length) {
    const end = s < 0 ? 0 : rb.length;
    return hop(track, e, end, d, s - end);
  }

  const f = track.frameAt(at.ribbon, s, frame);
  if (bounce) {
    // A bolt flies straight while the road curves away under it, so its heading relative to the
    // road swings the opposite way. This is what sends it into the outside wall of a bend.
    const turn = -f.curvature * e.vs * dt;
    const c = Math.cos(turn);
    const sn = Math.sin(turn);
    const vs = e.vs * c - e.vd * sn;
    e.vd = e.vs * sn + e.vd * c;
    e.vs = vs;
  }

  const side = d < 0 ? -1 : 1;
  const edge = side < 0 ? f.edgeL : f.edgeR;
  const outer = f.halfWidth + (side < 0 ? f.shoulderL : f.shoulderR);
  const room = Math.max(0, outer - e.radius);
  const over = Math.abs(d) - room;
  if (over > 0) {
    if (edge === EDGE_WALL) {
      const outward = e.vd * side > 0;
      if (bounce && outward) {
        if (e.bounces >= ITEMS.boltBounces) return false;
        e.bounces++;
        e.vd = -e.vd;
        d = side * Math.max(0, room - over);
      } else {
        d = side * room;
      }
    } else if (Math.abs(d) > outer) {
      if (edge !== EDGE_JUNCTION) return false;
      if (hop(track, e, s, d, 0)) return true;
      if (Math.abs(d) > outer + JUNCTION_SLACK) return false;
    }
  }
  at.s = s;
  at.d = d;
  return true;
}

/** Points a seeker: along the road while far away, straight at its target once close. */
function steerSeeker(world: World, e: EntityState): void {
  const track = world.track;
  const target = world.karts[e.target];
  if (target) {
    // The gap along the lap keeps a seeker from diving at a kart that is close in space but on
    // another level of the track.
    const gap = wrapDelta(
      track.mainS(target.at.ribbon, target.at.s) - track.mainS(e.at.ribbon, e.at.s),
      track.length,
    );
    sub(v, target.pos, e.pos);
    if (length(v) < ITEMS.seekerHomeRange && Math.abs(gap) < ITEMS.seekerHomeRange * 1.5) {
      const f = track.frameAt(e.at.ribbon, e.at.s, frame);
      const along = dot(v, f.t);
      const across = dot(v, f.r);
      const len = Math.hypot(along, across);
      if (len > 1e-3) {
        e.vs = (ITEMS.seekerSpeed * along) / len;
        e.vd = (ITEMS.seekerSpeed * across) / len;
        e.phase = 1;
        return;
      }
    }
  }
  e.phase = 0;
  e.vs = ITEMS.seekerSpeed;
  // With a target it settles on the centre line; with none (the owner leads) it keeps its lane.
  e.vd = target ? Math.max(-6, Math.min(6, -e.at.d * 2)) : 0;
}

/** Where the comet should land: where the target will be at impact if it keeps its speed (§18.4). */
export function cometGoal(
  track: TrackRuntime,
  target: KartState,
  timeToImpact: number,
  out: TrackPos,
): TrackPos {
  const f = track.frameAt(target.at.ribbon, target.at.s, frame);
  const along = dot(target.vel, f.t);
  out.ribbon = target.at.ribbon;
  out.s = normalizeS(track, target.at.ribbon, target.at.s + along * timeToImpact);
  out.d = target.at.d;
  out.h = 0;
  return out;
}

function trackComet(world: World, e: EntityState, dt: number): void {
  if (e.age >= COMET_IMPACT_AGE) {
    e.phase = 2;
    return;
  }
  if (e.age >= ITEMS.cometTrack) {
    e.phase = 1;
    return;
  }
  const target = world.karts[e.target];
  if (!target) return;
  cometGoal(world.track, target, COMET_IMPACT_AGE - e.age, goal);
  const at = e.at;
  const rb = world.track.ribbons[goal.ribbon];
  if (goal.ribbon !== at.ribbon || !rb) {
    at.ribbon = goal.ribbon;
    at.s = goal.s;
    at.d = goal.d;
    return;
  }
  const k = 1 - Math.exp(-ITEMS.cometChase * dt);
  const ds = rb.closed ? wrapDelta(goal.s - at.s, rb.length) : goal.s - at.s;
  at.s = normalizeS(world.track, at.ribbon, at.s + ds * k);
  at.d += (goal.d - at.d) * k;
}

/** Ages and moves one entity. Returns false when it should be removed (left the track, spent its bounces). */
export function moveEntity(world: World, e: EntityState, dt: number): boolean {
  e.age += dt;
  switch (e.kind) {
    case 'bolt':
      return glide(world.track, e, dt, true);
    case 'seeker':
      steerSeeker(world, e);
      return glide(world.track, e, dt, false);
    case 'comet':
      trackComet(world, e, dt);
      return true;
    case 'pulse':
      e.phase = ITEMS.pulseRadius * clamp01(e.age / ITEMS.pulseTime);
      return true;
    case 'mine':
      return true;
  }
}

/**
 * Catches a freshly created entity up by `seconds`: an entity made from a network event starts
 * where its owner saw it when the event was sent. Returns false if it did not survive that long.
 * `passed` is called after every step with the time still to catch up (how long ago the entity
 * was where it is now); it returns true if the entity ended there.
 */
export function fastForward(
  world: World,
  e: EntityState,
  seconds: number,
  passed?: (ago: number) => boolean,
): boolean {
  let left = Math.min(seconds, e.ttl);
  let alive = true;
  while (alive && left > 1e-6) {
    const step = Math.min(DT, left);
    alive = moveEntity(world, e, step);
    // Seekers steer by their world position, so it has to keep up during the catch-up.
    refreshPos(world.track, e);
    left -= step;
    if (alive && passed?.(Math.max(0, left))) return false;
  }
  syncPrevPos(e);
  return alive && e.age < e.ttl;
}
