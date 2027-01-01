/** Computer-driver numbers (design §6.3). Starting values: tune against the automated races. */
import type { CpuLevel } from '@/core/types';

export interface CpuProfile {
  /** Share of the kart's top speed the driver aims for on the straights. */
  speed: number;
  /** How often the driver slips up: 1 = about every 40 s, 0.5 = every 80 s. */
  mistakes: number;
  drift: boolean;
  /** 0..1: how well items are timed and aimed. */
  itemSkill: number;
  /** Seconds before the driver acts on something it has seen. */
  reaction: number;
  /** Share of the corner-speed limit the driver dares to use. */
  corner: number;
  /** Chance of taking a shortcut when it comes up without a boost. */
  shortcut: number;
}

export const CPU: Record<CpuLevel, CpuProfile> = {
  easy: { speed: 0.9, mistakes: 1, drift: false, itemSkill: 0.4, reaction: 0.35, corner: 0.86, shortcut: 0 },
  normal: {
    speed: 0.96,
    mistakes: 0.5,
    drift: true,
    itemSkill: 0.7,
    reaction: 0.2,
    corner: 0.93,
    shortcut: 0,
  },
  hard: { speed: 1, mistakes: 0.15, drift: true, itemSkill: 1, reaction: 0.1, corner: 1, shortcut: 0.85 },
};
/** Mild rubber band for computer drivers: top-speed change at most this far ahead of / behind the humans. */
export const CPU_RUBBER_BAND = 0.05;

/** Rubber band: nothing inside `near` metres of the humans, full strength at `far`, off for the first `delay` seconds. */
export const RUBBER_BAND = { near: 30, far: 120, delay: 10 } as const;

/**
 * How the drivers read the track and the kart. The steering numbers mirror the driving model
 * (design §18.3) so that a wanted turn rate can be turned into a stick position.
 */
export const AI = {
  // ---- racing line ----
  /** Gap kept between the kart's edge and a wall when the line is baked. */
  wallMargin: 1.0,
  /** Extra gap on sides where the road has no wall. */
  openEdgeMargin: 1.2,
  /** Gap kept to pillars by the baked line, and to any hazard when dodging. */
  hazardMargin: 0.9,
  /**
   * How much the line prefers the shorter inside path over the least-bending one, 1/m²:
   * 0 = widest arcs, large = hug the inside of every corner.
   */
  lineShorten: 0.005,

  // ---- the kart as the driver understands it ----
  /** Turn-rate limit: min(v / yawLowSpeed, yawMax × (1 − yawFalloff × v / vmax)) rad/s. */
  yawMax: 1.9,
  yawFalloff: 0.25,
  yawLowSpeed: 3.5,
  /** A drifting kart turns at limit × (driftYawBase + driftYawRange × steer-into-the-corner). */
  driftYawBase: 0.8,
  driftYawRange: 0.5,

  // ---- speed profile ----
  /** Share of the theoretical corner speed used when baking the profile. */
  cornerSafety: 0.94,
  /** Corner speed allowed in a drift zone relative to gripping through it. */
  driftCornerGain: 1.12,
  /** Braking the profile plans with, m/s² (the kart brakes harder than this). */
  brakeDecel: 17,
  /** The profile is capped at this multiple of top speed so boosted karts still brake for corners. */
  profileCap: 1.4,

  // ---- steering ----
  /** Look-ahead distance = lookBase + lookTime × speed. */
  lookBase: 5,
  lookTime: 0.3,

  // ---- drifting ----
  /** Drift where the line's radius is under this. */
  driftRadius: 60,
  /** Zones shorter than this are not worth a drift (no time to reach the first tier). */
  driftMinLength: 26,
  /** Press Drift this long before the zone starts (the hop takes a moment). */
  driftLead: 0.12,
  driftMinSpeedShare: 0.55,

  // ---- traffic and hazards ----
  /** How far ahead hazards are considered: horizonBase + horizonTime × speed. */
  horizonBase: 18,
  horizonTime: 2.3,
  /** How fast the driver moves its line sideways, m/s. */
  offsetRate: 5,
  /** Sideways speed the driver counts on when judging whether it can get round something in time. */
  lateralSpeed: 4,
  /** Sideways room given to another kart when passing. */
  passGap: 2.6,
  /** A kart ahead matters inside passRange metres, or passTime seconds at the closing speed if that is further. */
  passRange: 14,
  passTime: 1.7,

  // ---- stuck ----
  stuckSpeed: 2,
  stuckTime: 1.2,
  reverseTime: 1.1,
  /** After this many failed attempts in a row the driver calls the rescue drone. */
  stuckRescueAfter: 3,
} as const;

/** What a mistake does while it lasts. */
export const MISTAKE = {
  /** Seconds between mistakes at CPU.mistakes = 1 (jittered ×0.6–1.4). */
  interval: 40,
  duration: 3,
  /** Late braking: the driver overestimates corner speeds by this factor. */
  lateBrake: 1.12,
  /** Running wide: metres off the line. */
  wide: 2.2,
  /** Lifting: share of speed given up. */
  lift: 0.06,
} as const;

/** When to use items (design §6.3). Distances in metres along the track. */
export const ITEM_AI = {
  fireRange: 25,
  fireAlign: 2.2,
  mineRange: 8,
  seekerRange: 90,
  pulseRange: 16,
  /** A threat this close behind (bolt) is worth a shield. */
  threatRange: 30,
  /** Seconds after which a held item is used anyway so the slot frees up. */
  patience: 14,
  /** Comets cannot be called this early in the race. */
  cometEarliest: 30,
  /** A turbo wants this many seconds of straight road ahead. */
  turboStraight: 1.6,
} as const;
