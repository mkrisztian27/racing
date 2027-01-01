/**
 * Where to draw a kart between two simulation ticks. Pure maths on plain vectors.
 *
 * Model space is +X right, +Y up, -Z forward. The basis is rebuilt from the interpolated forward
 * and up every frame and made orthonormal, so small errors in the state never skew a model.
 */
import type { Vec3 } from '@/core/math';
import type { KartState } from '@/core/sim';

export interface Pose {
  pos: Vec3;
  /** Unit axes of the kart in world space. */
  right: Vec3;
  up: Vec3;
  fwd: Vec3;
}

export function makePose(): Pose {
  return { pos: { x: 0, y: 0, z: 0 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, fwd: { x: 0, y: 0, z: -1 } };
}

/** A kart moved further than this in one tick was teleported (rescue, warp): do not slide it. */
const TELEPORT = 12;

function mixInto(out: Vec3, a: Vec3, b: Vec3, t: number): void {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
}

function normalizeOr(out: Vec3, fallback: Vec3): boolean {
  const l = Math.hypot(out.x, out.y, out.z);
  if (!(l > 1e-6)) {
    out.x = fallback.x;
    out.y = fallback.y;
    out.z = fallback.z;
    return false;
  }
  out.x /= l;
  out.y /= l;
  out.z /= l;
  return true;
}

/** Fills `out` with the pose at `alpha` in [0,1] between the previous and the current tick. */
export function kartPose(k: KartState, alpha: number, out: Pose): Pose {
  const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
  const jump = Math.hypot(k.pos.x - k.prevPos.x, k.pos.y - k.prevPos.y, k.pos.z - k.prevPos.z);
  const t = jump > TELEPORT || !Number.isFinite(jump) ? 1 : a;
  mixInto(out.pos, k.prevPos, k.pos, t);
  if (!Number.isFinite(out.pos.x + out.pos.y + out.pos.z)) {
    out.pos.x = out.pos.y = out.pos.z = 0;
  }
  mixInto(out.fwd, k.prevFwd, k.fwd, t);
  normalizeOr(out.fwd, k.fwd);
  mixInto(out.up, k.prevUp, k.up, t);
  normalizeOr(out.up, k.up);
  // right = fwd × up, then up = right × fwd: forward wins, up is corrected
  const f = out.fwd;
  const u = out.up;
  const r = out.right;
  r.x = f.y * u.z - f.z * u.y;
  r.y = f.z * u.x - f.x * u.z;
  r.z = f.x * u.y - f.y * u.x;
  if (!normalizeOr(r, r)) {
    // forward and up are parallel (or garbage): pick any axis perpendicular to forward
    const ax = Math.abs(f.x) < 0.9 ? 1 : 0;
    const ay = ax ? 0 : 1;
    r.x = f.y * 0 - f.z * ay;
    r.y = f.z * ax - f.x * 0;
    r.z = f.x * ay - f.y * ax;
    if (!normalizeOr(r, r)) {
      r.x = 1;
      r.y = 0;
      r.z = 0;
      f.x = 0;
      f.y = 0;
      f.z = -1;
    }
  }
  u.x = r.y * f.z - r.z * f.y;
  u.y = r.z * f.x - r.x * f.z;
  u.z = r.x * f.y - r.y * f.x;
  return out;
}
