/**
 * Target speeds along the racing line: the corner-speed limit from the line's curvature, then a
 * backward pass so the driver starts braking early enough for every corner.
 */
import type { TrackRuntime } from '@/core/track';
import { AI } from '../tuning-ai';
import { bakedTrack, type BakedRibbon, type BakedTrack } from './line';

export interface SpeedProfile {
  /** Corner-speed limit per sample when gripping, m/s. */
  readonly limit: Float32Array;
  /** Target speed per sample for a driver who never drifts. */
  readonly grip: Float32Array;
  /** Target speed per sample for a driver who drifts the drift zones. */
  readonly drift: Float32Array;
}

/**
 * The fastest a kart can hold a corner of the given radius. Follows from the turn-rate limit
 * yawMax × (1 − yawFalloff × v / vmax): solve v = radius × limit(v) for v.
 */
export function cornerSpeed(radius: number, vmax: number, yawGain = 1): number {
  const yaw = AI.yawMax * yawGain;
  return (yaw * radius) / (1 + (yaw * AI.yawFalloff * radius) / vmax);
}

function brakingPass(rb: BakedRibbon, limit: Float32Array, endSpeed: number): Float32Array {
  const { n, step } = rb;
  const v = Float32Array.from(limit);
  const gain = 2 * AI.brakeDecel * step;
  if (rb.closed) {
    // Twice round so a corner just after the seam slows the samples just before it.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const next = v[(i + 1) % n]!;
        v[i] = Math.min(v[i]!, Math.sqrt(next * next + gain));
      }
    }
  } else {
    v[n - 1] = Math.min(v[n - 1]!, endSpeed);
    for (let i = n - 2; i >= 0; i--) {
      const next = v[i + 1]!;
      v[i] = Math.min(v[i]!, Math.sqrt(next * next + gain));
    }
  }
  return v;
}

function buildProfiles(baked: BakedTrack, vmax: number): SpeedProfile[] {
  const cap = vmax * AI.profileCap;
  const limits = baked.ribbons.map((rb) => {
    const grip = new Float32Array(rb.n);
    const drift = new Float32Array(rb.n);
    for (let i = 0; i < rb.n; i++) {
      const k = Math.abs(rb.curv[i]!);
      const g = k < 1e-5 ? cap : Math.min(cap, cornerSpeed(1 / k, vmax) * AI.cornerSafety);
      grip[i] = g;
      drift[i] = rb.drift[i] !== 0 ? Math.min(cap, g * AI.driftCornerGain) : g;
    }
    return { grip, drift };
  });
  const main = baked.ribbons[0]!;
  const mainGrip = brakingPass(main, limits[0]!.grip, cap);
  const mainDrift = brakingPass(main, limits[0]!.drift, cap);
  return baked.ribbons.map((rb, r) => {
    const l = limits[r]!;
    if (r === 0) return { limit: l.grip, grip: mainGrip, drift: mainDrift };
    // A branch must hand the kart back to the main road at a speed the main profile accepts.
    const i = Math.round(rb.exitS / main.step) % main.n;
    return {
      limit: l.grip,
      grip: brakingPass(rb, l.grip, mainGrip[i]!),
      drift: brakingPass(rb, l.drift, mainDrift[i]!),
    };
  });
}

/** Speed profiles of every ribbon for karts with the given top speed (cached per track). */
export function speedProfiles(track: TrackRuntime, vmax: number): SpeedProfile[] {
  const baked = bakedTrack(track);
  const key = Math.round(vmax * 100);
  let profiles = baked.profiles.get(key);
  if (!profiles) {
    profiles = buildProfiles(baked, vmax);
    baked.profiles.set(key, profiles);
  }
  return profiles;
}
