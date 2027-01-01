/**
 * Where a sound sits for the local player: how loud and how far left or right. Pure.
 *
 * Tracks loop, bank and run along walls, so "right" is never a world axis: it is the local kart's
 * own right vector, forward x up (the track frame's r = t x n).
 */
import type { Vec3 } from '@/core/math';

export interface Placement {
  gain: number;
  /** -1 = hard left, +1 = hard right. */
  pan: number;
}

/** Distance at which a sound has dropped to half loudness, metres. */
export const HALF_DISTANCE = 16;
/** Sounds of other karts never reach the level of your own. */
export const OTHER_GAIN = 0.7;
const MAX_PAN = 0.85;

export function place(listener: Vec3, fwd: Vec3, up: Vec3, source: Vec3, out: Placement): Placement {
  const dx = source.x - listener.x;
  const dy = source.y - listener.y;
  const dz = source.z - listener.z;
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  // right = fwd x up
  const rx = fwd.y * up.z - fwd.z * up.y;
  const ry = fwd.z * up.x - fwd.x * up.z;
  const rz = fwd.x * up.y - fwd.y * up.x;
  const ratio = distance / HALF_DISTANCE;
  out.gain = OTHER_GAIN / (1 + ratio * ratio);
  // Very close sources stay near the middle instead of flipping from ear to ear.
  const side = (dx * rx + dy * ry + dz * rz) / Math.max(distance, 4);
  out.pan = Math.max(-MAX_PAN, Math.min(MAX_PAN, side));
  if (!Number.isFinite(out.gain) || !Number.isFinite(out.pan)) {
    out.gain = 0;
    out.pan = 0;
  }
  return out;
}
