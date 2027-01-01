/**
 * Where the road ends and what is under the kart: walls, open edges, junctions, gaps, launch
 * spans, landing (design §8.3 steps 5–6, §18.3). Works on the kart's track position `k.at`, which
 * the caller has just resolved for the kart's new world position, and the frame `f` there.
 */
import {
  addScaled,
  clamp01,
  copy,
  dot,
  length,
  normalize,
  projectOnPlane,
  rotateAround,
  scale,
  vec3,
} from '@/core/math';
import type { KartState } from '@/core/sim';
import { EDGE_OPEN, EDGE_WALL, SURF_GAP, SURF_LAUNCH, type Frame } from '@/core/track';
import { applyBoost } from '../actions';
import { BOOST, DRIFT, KART } from '../tuning';
import type { World } from '../world';
import { cancelDrift } from './drive';
import type { KartMemo } from './memo';

const vp = vec3();

/** A kart further outside a wall line than this is not touching the wall: it is out of the track. */
const WALL_REACH = 3;
/** Walls reach this far below the road surface (and any height above it). */
const WALL_DEPTH = 2.5;
/** Slack at the rim of the floor, so a kart scraping an edge is not dropped by rounding. */
const FLOOR_SLACK = 0.3;

/**
 * Pushes the kart back inside a wall it has crossed on one side and takes speed by how squarely
 * it hit. `side` is +1 for the right edge, -1 for the left; `over` is how far past the line it is.
 */
function hitWall(
  world: World,
  k: KartState,
  m: KartMemo,
  f: Frame,
  side: 1 | -1,
  over: number,
  dt: number,
): void {
  addScaled(k.pos, k.pos, f.r, -side * over);
  k.at.d -= side * over;
  m.wallSide = side;
  m.wallT = DRIFT.wallPause;

  const out = dot(k.vel, f.r) * side;
  if (out > 0) {
    projectOnPlane(vp, k.vel, f.n);
    const speed = length(vp);
    if (out > KART.wallMinSpeed && m.wallCd <= 0) {
      const sin = clamp01(out / Math.max(speed, 1e-3));
      const keep = 1 - KART.wallScrub * sin;
      scale(k.vel, k.vel, keep);
      addScaled(k.vel, k.vel, f.r, -side * out * keep * (1 + KART.wallBounce));
      m.wallCd = KART.wallCooldown;
      if (sin > DRIFT.wallCancel) cancelDrift(world, k);
      world.emit({ type: 'wallHit', kart: k.id, strength: clamp01((out / 20) * (0.5 + 0.5 * sin) + 0.1) });
    } else {
      addScaled(k.vel, k.vel, f.r, -side * out);
    }
  }

  // Swing the nose along the wall so the kart scrapes past instead of grinding into it.
  const nose = dot(k.fwd, f.r) * side;
  if (nose > 1e-3) {
    const square = Math.asin(Math.min(1, nose));
    const facing = dot(k.fwd, f.t);
    // A nose a little past square still belongs to a kart going the racing way: swinging it on
    // round would beat the steering and send the kart off backwards along the wall. A kart that
    // has only just come to point back up the track (spun, bounced, or circling between the
    // walls on full lock) did not choose to, and one that has been getting nowhere with the pedal
    // down is lost: both are turned the racing way too. The wall is their guide.
    const along =
      facing >= KART.wallReverse || m.backT < KART.wallBackTime || m.lostT >= KART.wallLost ? 1 : -1;
    // (Turning a nose that points back up the track to the racing way goes round through square.)
    const toGo = along > 0 && facing < 0 ? Math.PI - square : square;
    rotateAround(k.fwd, k.fwd, f.n, side * along * Math.min(toGo, KART.wallAlign * dt));
    normalize(k.fwd, k.fwd);
  }
}

/** Keeps the kart inside walled edges. Open edges let it go; junction edges only stop it where nothing connects. */
export function applyEdges(world: World, k: KartState, m: KartMemo, f: Frame, dt: number): void {
  if (k.at.h < -WALL_DEPTH) return;
  const d = k.at.d;
  const fullR = f.halfWidth + f.shoulderR;
  const fullL = f.halfWidth + f.shoulderL;
  if (d > 0 && f.edgeR !== EDGE_OPEN) {
    // At a junction the kart may use the whole width; track.resolve() has already moved it onto the
    // other ribbon if there is one under it, so anything still past the rim has nowhere to go.
    const limit = f.edgeR === EDGE_WALL ? fullR - KART.radius : fullR;
    if (d > limit && d - limit < WALL_REACH) hitWall(world, k, m, f, 1, d - limit, dt);
  } else if (d < 0 && f.edgeL !== EDGE_OPEN) {
    const limit = f.edgeL === EDGE_WALL ? fullL - KART.radius : fullL;
    if (-d > limit && -d - limit < WALL_REACH) hitWall(world, k, m, f, -1, -d - limit, dt);
  }
}

/** True when there is road (or shoulder) under the kart's track position. */
export function hasFloor(world: World, k: KartState, f: Frame): boolean {
  if (f.surface & SURF_GAP) return false;
  const d = k.at.d;
  if (d > f.halfWidth + f.shoulderR + FLOOR_SLACK || d < -(f.halfWidth + f.shoulderL + FLOOR_SLACK))
    return false;
  const rb = world.track.ribbons[k.at.ribbon]!;
  if (!rb.closed) {
    // Past the end of a branch the track position sticks to the last sample; the road does not.
    const along = (k.pos.x - f.p.x) * f.t.x + (k.pos.y - f.p.y) * f.t.y + (k.pos.z - f.p.z) * f.t.z;
    if ((k.at.s <= 0.05 && along < -1.5) || (k.at.s >= rb.length - 0.05 && along > 1.5)) return false;
  }
  return true;
}

function putOnSurface(k: KartState, f: Frame): void {
  addScaled(k.pos, k.pos, f.n, -k.at.h);
  k.at.h = 0;
}

function takeOff(world: World, k: KartState, m: KartMemo, launch: boolean): void {
  k.grounded = false;
  k.airTime = 0;
  k.trickArmed = false;
  m.trickT = launch ? BOOST.trickWindow : 0;
  world.emit({ type: 'jump', kart: k.id });
}

/** Called when another module threw the kart into the air (geyser) between two of our ticks. */
export function noteThrown(world: World, k: KartState, m: KartMemo): void {
  takeOff(world, k, m, false);
}

function land(world: World, k: KartState, m: KartMemo, f: Frame): void {
  putOnSurface(k, f);
  projectOnPlane(k.vel, k.vel, f.n);
  k.grounded = true;
  world.emit({ type: 'land', kart: k.id, airTime: k.airTime });
  k.airTime = 0;
  m.trickT = 0;
  if (k.trickArmed) {
    k.trickArmed = false;
    applyBoost(world, k, 'trick', BOOST.trick, BOOST.trickTime);
  }
}

/**
 * Ground contact after the move. `wasGrounded` and `hBefore` describe the kart before it moved.
 * Grounded karts stick to the surface except on launch spans; airborne karts land only when they
 * cross the surface from above or are at most captureDepth under it.
 */
export function applyGround(
  world: World,
  k: KartState,
  m: KartMemo,
  f: Frame,
  wasGrounded: boolean,
  hBefore: number,
): void {
  const floor = hasFloor(world, k, f);
  const h = k.at.h;
  if (wasGrounded) {
    if (!floor) {
      // Leaving the ground at speed is a jump wherever it happens: into a gap (whatever the lip
      // before it did: at some speeds and lip shapes a kart never lifts off the launch span), off
      // the end of the floor or over an open edge. The trick window opens all the same.
      if (f.surface & SURF_GAP || length(k.vel) >= KART.jumpMinSpeed) {
        takeOff(world, k, m, true);
        return;
      }
      // Rolled off at a crawl: a fall, not a jump.
      k.grounded = false;
      k.airTime = 0;
      m.trickT = 0;
      return;
    }
    if (f.surface & SURF_LAUNCH) {
      if (h > KART.liftHeight) {
        takeOff(world, k, m, true);
      } else if (h < 0) {
        putOnSurface(k, f);
        const vn = dot(k.vel, f.n);
        if (vn < 0) addScaled(k.vel, k.vel, f.n, -vn);
      }
      return;
    }
    // Glued: follow the surface and keep the speed, whatever the road does underneath.
    putOnSurface(k, f);
    const speed = length(k.vel);
    projectOnPlane(vp, k.vel, f.n);
    const planar = length(vp);
    if (planar > 1e-4) scale(k.vel, vp, speed / planar);
    else copy(k.vel, vp);
    return;
  }
  if (floor && h <= 0 && (hBefore >= 0 || h >= -KART.captureDepth)) land(world, k, m, f);
}
