/**
 * Target speeds along the racing line: the corner-speed limit from the line's curvature, then a
 * backward pass so the driver starts braking early enough for every corner. Also the drift
 * zones: the stretches where holding a drift follows the line and earns a boost.
 *
 * Both depend on the top speed (the turn-rate limit falls as speed rises), so they are built per
 * speed class and cached on the baked track.
 */
import type { TrackRuntime } from '@/core/track';
import { DRIFT, KART } from '../tuning';
import { AI } from '../tuning-ai';
import { bakedTrack, type BakedRibbon, type BakedTrack } from './line';

export interface SpeedProfile {
  /** Corner-speed limit per sample when gripping, m/s. */
  readonly limit: Float32Array;
  /** Target speed per sample for a driver who is not drifting. */
  readonly grip: Float32Array;
  /** Target speed per sample for a driver who is drifting through the drift zones. */
  readonly drift: Float32Array;
  /** Drift zones: -1 drift left, +1 drift right, 0 do not drift. */
  readonly zones: Int8Array;
  /** Drift charge a kart can still expect from here to the end of the zone (0 outside zones). */
  readonly zoneCharge: Float32Array;
}

/** The turn rate a kart can reach at speed v, rad/s (design §18.3), before the pilot's own factor. */
export function yawLimit(v: number, vmax: number): number {
  const speed = Math.max(v, 0.5);
  return Math.min(speed / KART.yawSpeedDiv, KART.yawMax * (1 - KART.yawFalloff * Math.min(1, speed / vmax)));
}

/**
 * The fastest a kart can hold a corner of the given radius. Follows from the turn-rate limit:
 * solve v = radius × yawMax × (1 − yawFalloff × v / vmax) for v.
 */
export function cornerSpeed(radius: number, vmax: number): number {
  return (KART.yawMax * radius) / (1 + (KART.yawMax * KART.yawFalloff * radius) / vmax);
}

/** Drift charge per second when the line needs `share` of the turn-rate limit. */
function chargeRate(share: number): number {
  const steerIn = (share - DRIFT.arcBase) / DRIFT.arcSteer;
  const into = Math.min(Math.max(steerIn, 0), DRIFT.chargeFullSteer) / DRIFT.chargeFullSteer;
  return DRIFT.chargeBase + (DRIFT.chargeMax - DRIFT.chargeBase) * into;
}

/**
 * A drifting kart turns at between (arcBase − arcSteer) and (arcBase + arcSteer) of the limit and
 * cannot go straighter. A zone is a stretch where the line needs at least that much turning one
 * way, long enough for the drift to charge its first tier.
 */
function driftZones(
  rb: BakedRibbon,
  limit: Float32Array,
  vmax: number,
): { zones: Int8Array; zoneCharge: Float32Array } {
  const { n, closed } = rb;
  const zones = new Int8Array(n);
  const zoneCharge = new Float32Array(n);
  const least = DRIFT.arcBase - DRIFT.arcSteer;
  const share = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = Math.min(vmax, limit[i]!);
    share[i] = (rb.curv[i]! * v) / yawLimit(v, vmax);
  }
  // Starting needs a clear margin over the least a drift can turn; once in, a little less will do.
  const enter = least + AI.driftEnterMargin;
  const stay = least + AI.driftStayMargin;
  // On a closed ribbon start scanning where no zone can be running, so a zone across the seam stays whole.
  let start = 0;
  if (closed) {
    while (start < n && Math.abs(share[start]!) >= stay) start++;
    if (start === n) start = 0;
  }
  let i = 0;
  while (i < n) {
    const first = share[(start + i) % n]!;
    if (Math.abs(first) < enter) {
      i++;
      continue;
    }
    const dir = first > 0 ? 1 : -1;
    let len = 0;
    while (i + len < n && share[(start + i + len) % n]! * dir >= stay) len++;
    // Walk the stretch backwards, adding up the charge still to come from each sample on.
    let charge = 0;
    let fits = true;
    for (let k = len - 1; k >= 0; k--) {
      const j = (start + i + k) % n;
      const v = Math.min(vmax, limit[j]!);
      charge += (chargeRate(share[j]! * dir) * rb.step) / Math.max(5, v);
      zoneCharge[j] = charge;
      // Going into a drift the kart slides outward before its low grip swings it round: about
      // (turn rate / grip) of heading error held for 1/grip seconds. A tight bend between close
      // walls has no room for that.
      const slide = (Math.abs(rb.curv[j]!) * v * v) / (DRIFT.grip * DRIFT.grip);
      if (slide > AI.driftSlideRoom * (rb.hi[j]! - rb.lo[j]!)) fits = false;
    }
    if (fits && charge >= DRIFT.tiers[0] * AI.driftWorth) {
      for (let k = 0; k < len; k++) zones[(start + i + k) % n] = dir;
    } else {
      for (let k = 0; k < len; k++) zoneCharge[(start + i + k) % n] = 0;
    }
    i += Math.max(1, len);
  }
  return { zones, zoneCharge };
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
  const parts = baked.ribbons.map((rb) => {
    const grip = new Float32Array(rb.n);
    for (let i = 0; i < rb.n; i++) {
      const k = Math.abs(rb.curv[i]!);
      // Between close walls there is no room to be a metre off the line: corner with more in hand.
      const safety = rb.hi[i]! - rb.lo[i]! < AI.narrowRoom ? AI.narrowSafety : AI.cornerSafety;
      grip[i] = k < 1e-5 ? cap : Math.min(cap, cornerSpeed(1 / k, vmax) * safety);
    }
    const { zones, zoneCharge } = driftZones(rb, grip, vmax);
    // ...and no room for the slide of a drift either.
    for (let i = 0; i < rb.n; i++) {
      if (rb.hi[i]! - rb.lo[i]! >= AI.narrowRoom) continue;
      zones[i] = 0;
      zoneCharge[i] = 0;
    }
    const drift = grip.map((g, i) => (zones[i] !== 0 ? Math.min(cap, g * AI.driftCornerGain) : g));
    return { grip, drift, zones, zoneCharge };
  });
  const main = baked.ribbons[0]!;
  const mainGrip = brakingPass(main, parts[0]!.grip, cap);
  const mainDrift = brakingPass(main, parts[0]!.drift, cap);
  return baked.ribbons.map((rb, r) => {
    const p = parts[r]!;
    if (r === 0) {
      return { limit: p.grip, grip: mainGrip, drift: mainDrift, zones: p.zones, zoneCharge: p.zoneCharge };
    }
    // A branch must hand the kart back to the main road at a speed the main profile accepts.
    const i = Math.round(rb.exitS / main.step) % main.n;
    return {
      limit: p.grip,
      grip: brakingPass(rb, p.grip, mainGrip[i]!),
      drift: brakingPass(rb, p.drift, mainDrift[i]!),
      zones: p.zones,
      zoneCharge: p.zoneCharge,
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
