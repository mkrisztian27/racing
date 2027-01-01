/**
 * Where each feature stands in the world. Contacts are worked out in the flat plane of the road at
 * the feature (x to the right, y along the road, z above it), taken from the track frame there, so
 * they are right on banked, looping or upside-down road and need no wrap-around arithmetic.
 */
import { addScaled, copy, dot, vec3, type Vec3 } from '@/core/math';
import type { KartState } from '@/core/sim';
import { makeFrame, type FeatureRuntime, type TrackRuntime } from '@/core/track';
import { KART } from '../tuning';
import type { World } from '../world';
import { HAZARD } from './tuning';

export interface Site<F extends FeatureRuntime = FeatureRuntime> {
  /** Position in track.features; the per-kart memory is indexed by it. */
  index: number;
  feature: F;
  /**
   * Origin of the local plane: the feature's own centre for pads, pillars and geysers, the centre
   * line of the road for sweepers and gates (they span the road).
   */
  p: Vec3;
  t: Vec3;
  n: Vec3;
  r: Vec3;
  halfWidth: number;
  shoulderL: number;
  shoulderR: number;
  /** Karts farther than this from the origin cannot be affected (squared). */
  reachSq: number;
}

export interface Local {
  x: number;
  y: number;
  z: number;
}

const cache = new WeakMap<TrackRuntime, Site[]>();

function reachOf(f: FeatureRuntime, roadHalf: number): number {
  switch (f.type) {
    case 'boostPad':
      return f.length / 2 + f.width / 2 + HAZARD.surfaceReach;
    case 'pillar':
      return Math.hypot(f.radius + KART.radius + HAZARD.maxStep, HAZARD.pillarHeight);
    case 'sweeper':
      return (
        Math.max(Math.abs(f.from), Math.abs(f.to)) + f.radius * 3 + KART.radius + HAZARD.sweeperClearance
      );
    case 'gate':
      return Math.hypot(
        roadHalf + HAZARD.gateOverhang,
        HAZARD.gateHalfThickness + KART.radius + HAZARD.maxStep,
        HAZARD.gateHeight,
      );
    case 'geyser':
      return f.radius + HAZARD.surfaceReach;
  }
}

/** The features of a track with their frames, computed once per track. */
export function sitesFor(track: TrackRuntime): readonly Site[] {
  let sites = cache.get(track);
  if (sites) return sites;
  const frame = makeFrame();
  sites = track.features.map((feature, index) => {
    track.frameAt(feature.ribbon, feature.s, frame);
    const p = copy(vec3(), frame.p);
    if (feature.type === 'boostPad' || feature.type === 'pillar' || feature.type === 'geyser')
      addScaled(p, p, frame.r, feature.d);
    const roadHalf = frame.halfWidth + Math.max(frame.shoulderL, frame.shoulderR);
    const reach = reachOf(feature, roadHalf);
    return {
      index,
      feature,
      p,
      t: copy(vec3(), frame.t),
      n: copy(vec3(), frame.n),
      r: copy(vec3(), frame.r),
      halfWidth: frame.halfWidth,
      shoulderL: frame.shoulderL,
      shoulderR: frame.shoulderR,
      reachSq: reach * reach,
    };
  });
  cache.set(track, sites);
  return sites;
}

/** A world position in the feature's plane. */
export function toLocal(site: Site, pos: Vec3, out: Local): Local {
  const x = pos.x - site.p.x;
  const y = pos.y - site.p.y;
  const z = pos.z - site.p.z;
  out.x = x * site.r.x + y * site.r.y + z * site.r.z;
  out.y = x * site.t.x + y * site.t.y + z * site.t.z;
  out.z = x * site.n.x + y * site.n.y + z * site.n.z;
  return out;
}

/** Moves a kart by (dx, dy) in the feature's plane and brings its track coordinates along. */
export function shiftKart(world: World, k: KartState, site: Site, dx: number, dy: number): void {
  addScaled(k.pos, k.pos, site.r, dx);
  addScaled(k.pos, k.pos, site.t, dy);
  world.track.locate(k.at.ribbon, k.at.s, k.pos, k.at);
}

/** Keeps the kart's signed speed in step after its velocity was changed. */
export function syncSpeed(k: KartState): void {
  k.speed = dot(k.vel, k.fwd);
}
