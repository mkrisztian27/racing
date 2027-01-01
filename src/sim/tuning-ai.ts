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
  easy: { speed: 0.9, mistakes: 1, drift: false, itemSkill: 0.4, reaction: 0.35, corner: 0.8, shortcut: 0 },
  normal: {
    speed: 0.96,
    mistakes: 0.5,
    drift: true,
    itemSkill: 0.7,
    reaction: 0.2,
    corner: 0.93,
    shortcut: 0,
  },
  hard: { speed: 1, mistakes: 0.15, drift: true, itemSkill: 1, reaction: 0.1, corner: 1.03, shortcut: 0.85 },
};
/** Mild rubber band for computer drivers: top-speed change at most this far ahead of / behind the humans. */
export const CPU_RUBBER_BAND = 0.05;

/** Rubber band: nothing inside `near` metres of the humans, full strength at `far`, off for the first `delay` seconds. */
export const RUBBER_BAND = { near: 30, far: 120, delay: 10 } as const;

/**
 * How the drivers read the track. What the kart itself can do (turn-rate limit, drift arc, charge
 * rates) is read from sim/tuning.ts, so the drivers follow any retuning of the driving model.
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
  /** A drifting kart answers the stick more slowly, so it looks further ahead. */
  lookTimeDrift: 0.42,

  // ---- drifting ----
  /**
   * A drifting kart cannot turn less than a set share of its turn-rate limit. A drift zone starts
   * where the line needs that share plus driftEnterMargin and lasts while it needs at least the
   * share plus driftStayMargin.
   */
  driftEnterMargin: 0.15,
  driftStayMargin: 0.08,
  /** A zone is worth drifting if the charge it gives is at least this multiple of the first tier. */
  driftWorth: 1.15,
  /** …and a drift is only started while what is left of the zone still gives this multiple. */
  driftWorthLeft: 1.05,
  /** Press Drift this long before the zone starts (the hop takes a moment). */
  driftLead: 0.12,
  driftMinSpeedShare: 0.55,

  // ---- traffic and hazards ----
  /** Each driver's own line sits up to this far either side of the baked one. */
  laneSpread: 0.6,
  /** Corner speed given up per metre off the line (passing, dodging), up to offLineMax. */
  offLineSlow: 0.03,
  offLineMax: 0.15,
  /** How far ahead hazards are considered: horizonBase + horizonTime × speed. */
  horizonBase: 18,
  horizonTime: 2.3,
  /** A hazard this many seconds away or less is dealt with before any kart. */
  hazardFirst: 1.6,
  /** Extra room kept from the end of a gate barrier, metres. */
  gateClear: 1.2,
  /** Share of top speed a driver eases to while no way past a moving hazard is open. */
  hazardEase: 0.6,
  /** To get past something a driver will use this much of the wall margin. */
  dodgeSqueeze: 0.6,
  /** How fast the driver moves its line sideways, m/s. */
  offsetRate: 5,
  /** Sideways speed the driver counts on when judging whether it can get round something in time. */
  lateralSpeed: 4,
  /** Sideways room given to another kart when passing. */
  passGap: 2.8,
  /** A kart counts as alongside from this far ahead of the driver to this far behind it. */
  besideFront: 4.5,
  besideBack: 3.5,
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
