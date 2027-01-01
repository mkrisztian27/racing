/** Computer-driver numbers (design §6.3). Starting values: tune against the automated races. */
import type { CpuLevel, TrackId } from '@/core/types';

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
  /** Chance of taking a shortcut on an approach where it pays (see ai/shortcut.ts). */
  shortcut: number;
}

/**
 * What a track does to a level (design §6.3: the levels are for people, and people lose far more
 * time on the harder tracks than a driver that knows the line by heart). `speed`, `corner` and
 * `mistakes` multiply the level's own; they are tuned on each track against the stand-in human
 * drivers of tests/sim-ai-levels.test.ts.
 *
 * A field is not seven drivers of one pace: the quickest sits `spread` above the level's pace and
 * the slowest `tail` below it (shares of speed; see ai/level.ts for the ones between), so that a
 * person always has somebody to race whatever their own pace is. On Normal the tail is long
 * enough on each track for a beginner to catch the last driver now and then.
 */
export interface TrackPace {
  speed: number;
  corner: number;
  mistakes: number;
  spread: number;
  tail: number;
}

export const CPU_TRACK: Record<TrackId, Record<CpuLevel, TrackPace>> = {
  megacity: {
    easy: { speed: 1, corner: 1, mistakes: 1, spread: 0.03, tail: 0.04 },
    normal: { speed: 1.025, corner: 1, mistakes: 1, spread: 0.025, tail: 0.08 },
    hard: { speed: 1.005, corner: 1, mistakes: 1, spread: 0.03, tail: 0.04 },
  },
  orbital: {
    easy: { speed: 0.95, corner: 0.9, mistakes: 1.3, spread: 0.03, tail: 0.04 },
    normal: { speed: 1.025, corner: 1, mistakes: 1.3, spread: 0.025, tail: 0.15 },
    hard: { speed: 0.985, corner: 1, mistakes: 1, spread: 0.03, tail: 0.04 },
  },
  alien: {
    easy: { speed: 0.93, corner: 0.82, mistakes: 1.3, spread: 0.03, tail: 0.04 },
    normal: { speed: 1.01, corner: 0.98, mistakes: 1.3, spread: 0.025, tail: 0.23 },
    hard: { speed: 0.955, corner: 0.9, mistakes: 1, spread: 0.03, tail: 0.04 },
  },
};

export const CPU: Record<CpuLevel, CpuProfile> = {
  easy: { speed: 0.9, mistakes: 1, drift: false, itemSkill: 0.4, reaction: 0.35, corner: 0.8, shortcut: 0 },
  normal: {
    speed: 0.96,
    mistakes: 0.5,
    drift: true,
    itemSkill: 0.7,
    reaction: 0.2,
    corner: 0.93,
    shortcut: 0.5,
  },
  hard: { speed: 1, mistakes: 0.15, drift: true, itemSkill: 1, reaction: 0.1, corner: 1.03, shortcut: 1 },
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
  /** Where the line has less than narrowRoom metres to move in, corners are taken at narrowSafety instead. */
  narrowRoom: 5,
  narrowSafety: 0.8,
  /** Corner speed allowed in a drift zone relative to gripping through it. */
  driftCornerGain: 1.12,
  /** Braking the profile plans with, m/s² (the kart brakes harder than this). */
  brakeDecel: 17,
  /**
   * The brake comes on once the kart is this far over its target speed (a drifting kart gets a
   * little more: braking costs it charge) and is fully on at brakeFull over, m/s.
   */
  brakeBand: 1.0,
  brakeBandDrift: 1.5,
  brakeFull: 3,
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
  /** A corner is drifted only if the slide going into it fits in this share of the room between the walls. */
  driftSlideRoom: 0.3,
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
  /**
   * Timing a gate: the half a driver uses must have been open this long before it arrives and
   * stay open this long after, plus gateSlackPerSecond for every second it still has to drive
   * (and half the driver's reaction time). Arriving early, it lifts so as to arrive on time.
   */
  gateSlack: 0.12,
  gateSlackPerSecond: 0.07,
  /** Timing a sweeper: it is taken to be anywhere it can get to within this long of the kart's arrival. */
  sweeperSlack: 0.45,
  sweeperSlackPerSecond: 0.08,
  /** A sweeper this many seconds away or less is dealt with before any kart. */
  sweeperFirst: 2.5,
  /** From this many seconds away the side picked to pass a sweeper is final. */
  sweeperCommit: 1.5,
  /** ...unless that side would now cost more than this many seconds and the other clearly less. */
  sweeperRethink: 1.2,
  /** Slowest a driver goes while letting a sweeper clear its side, m/s. */
  sweeperCrawl: 3,
  /** With the doors this many seconds away and the timing right, the driver commits to its run. */
  gateCommit: 0.9,
  /** Waiting at a shut gate, a driver stops this far short of it. */
  gateHold: 2.5,
  /** A gate this many seconds away or less is dealt with before any kart (the half is known early). */
  gateFirst: 4,
  /**
   * Caught at a shut door, a driver leans on it at gateLeanSpeed and is carried along to the open
   * half, unless waiting for it to open is not at least gateLeanGain seconds slower than that.
   */
  gateLeanSpeed: 4,
  gateLeanGain: 0.3,
  /** Share of the slide speed of hazards/tuning.ts at which a leaning kart really gets along. */
  gateLeanShare: 0.45,
  /** Passing a hazard, a driver already makes room for a gate that stands within this distance, m. */
  chainReach: 40,
  /** Share of top speed a driver eases to while no way past a moving hazard is open. */
  hazardEase: 0.6,
  /** To get past something a driver will use this much of the wall margin. */
  dodgeSqueeze: 0.6,
  /** How fast the driver moves its line sideways, m/s. */
  offsetRate: 5,
  /**
   * Passing a hazard, the driver steers by the racing line at the hazard instead of the line at
   * its look-ahead point: fully once that point reaches the hazard, not at all while the hazard
   * is aimBlend metres beyond it; the change is made at aimBiasRate m/s sideways.
   */
  aimBlend: 25,
  aimBiasRate: 8,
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

  // ---- following ----
  /**
   * Behind a kart in the same lane (within followWidth sideways, followRange ahead) a driver goes
   * no faster than that kart plus (gap − followGap) / followTime, so it arrives at followGap
   * behind it at matching speed instead of in its bumper. Never slower than followCrawl, so it
   * can still steer round something that has stopped.
   */
  followRange: 16,
  followWidth: 2.3,
  followGap: 1.2,
  followTime: 0.45,
  followCrawl: 4,
  /**
   * Single file: where the room between the wall margins is under singleFile metres, nobody
   * passes a kart unless it is doing less than singleFileSlow m/s or less than singleFileShare
   * of what the driver would do there alone.
   */
  singleFile: 9,
  singleFileSlow: 10,
  singleFileShare: 0.85,
  /** This far before a hole in the road nobody lifts for traffic: the jump needs the speed, m. */
  jumpRunUp: 50,

  // ---- shortcuts ----
  /** The choice is made once, between these distances before the junction, metres. */
  shortcutDecideAt: 40,
  shortcutDecideNear: 10,
  /** A shortcut is taken only if it saves at least this many seconds for the kart as it is now. */
  shortcutMinGain: 0.7,
  /** A shortcut with doors is left alone with another kart this close ahead or behind, metres. */
  shortcutClearAhead: 45,
  shortcutClearBehind: 15,
  /** A shortcut with doors is taken only if the doors will make the kart lose no more than this, s. */
  shortcutMaxWait: 0.4,
  /** Extra timing slack asked of doors on a shortcut: a miss there costs far more than the main road. */
  shortcutGateSlack: 0.1,
  /**
   * Rough ground without a boost: the kart bleeds down toward the off-road speed but does not
   * reach it on a short stretch (roughCarry is the share of top speed it keeps above it), and
   * then needs roughRecover seconds more than a kart that never slowed to get back up to pace.
   */
  roughCarry: 0.1,
  roughRecover: 0.5,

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
  /** Seconds after which a held item is used at the next half-decent moment so the slot frees up. */
  patience: 12,
  /** ...and after this multiple of it, at once. */
  staleAfter: 1.6,
  /** A turbo waits this long for a proper straight, then settles for any stretch without a sharp corner, s. */
  turboPatience: 5,
  /** Comets cannot be called this early in the race. */
  cometEarliest: 30,
  /** A turbo wants this many seconds of straight road ahead. */
  turboStraight: 1.6,
} as const;
