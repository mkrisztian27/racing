/**
 * Every number that shapes how the game plays, in one place (design §6.6). These are starting
 * values: tune them against the automated races (tools/balance) and by feel.
 * Units: metres, seconds, radians unless a name says otherwise.
 */
import type { SpeedClass, WeightClass } from '@/core/types';

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
/** Seconds between the start of the countdown and GO. World.time starts at -COUNTDOWN. */
export const COUNTDOWN = 3;

export const TOP_SPEED: Record<SpeedClass, number> = { cruise: 24, race: 29, hyper: 34 };

export const KART = {
  radius: 1.1,
  /** Acceleration = min(accel, accelGain × (cap − v)): brisk at low speed, easing into the cap. */
  accel: 20,
  accelGain: 0.8,
  /** The same curve while a boost is running: hard acceleration toward the raised cap. */
  boostAccel: 45,
  boostAccelGain: 4,
  /** Speed above the cap bleeds off at this rate (1/s): after a boost, and faster off the road. */
  excessDecay: 1.2,
  offroadDecay: 3,
  brake: 32,
  coast: 6,
  reverseMax: 8,
  reverseAccel: 10,
  /**
   * Steering sets the yaw rate of the heading. Limit (rad/s) =
   * min(v / yawSpeedDiv, yawMax × (1 − yawFalloff × min(1, v / vmax))): about 21 m of radius at top speed.
   */
  yawMax: 1.9,
  yawFalloff: 0.25,
  yawSpeedDiv: 3.5,
  /**
   * With the pedal down the steering works as if the kart rolled at least this fast (m/s), so a
   * kart resting against a gate or pillar can turn its nose away and drive off …
   */
  crawlSteer: 3,
  /** … but only while the nose points down the track by more than this cosine, or the wheel is turning it back. */
  crawlFacing: 0.5,
  /** Seconds for the applied steering to follow the input from centre to full lock. */
  steerRamp: 0.15,
  /**
   * How fast the direction of travel swings round to where the kart points (per second).
   * Grip ROTATES the velocity; it never shortens it — sliding must not cost speed.
   */
  grip: 10,
  /** The only cost of sliding: speed lost per second = slipScrub × slip angle (rad) × speed. */
  slipScrub: 0.1,
  /** Top speed multiplier off the road (shoulders and rough spans); ignored while boosting. */
  offroadSpeed: 0.55,
  /** Gravity along the local "down": falling, and rising (floatier on the way up). */
  gravity: 33,
  gravityRise: 22,
  maxFallSpeed: 60,
  lowGravity: 0.4,
  /** On a launch span a kart this far above the surface has taken off. */
  liftHeight: 0.1,
  /** A kart at most this far under the surface is put back on it; deeper than that it keeps falling. */
  captureDepth: 0.8,
  /** Share of the steering (and of the grip) that still works in the air. */
  airControl: 0.4,
  /** Hitting a wall keeps speed × (1 − wallScrub × sin(angle)) and bounces back with wallBounce. */
  wallScrub: 0.5,
  wallBounce: 0.3,
  /** After a wall hit the nose swings along the wall at this rate (rad/s), so karts scrape, never stick. */
  wallAlign: 8,
  /** The swing turns the nose to face back down the track only if it points further back than this (cosine). */
  wallReverse: -0.5,
  /**
   * … unless it has pointed back up the track for less than wallBackTime seconds (it was turned
   * round, it did not turn round), or has had the pedal down for wallLost seconds without
   * reaching new ground: then every wall it noses into turns it the racing way.
   */
  wallBackTime: 3,
  wallLost: 5,
  /** Outward speed (m/s) below which touching a wall is a slide, not a hit; seconds between hits. */
  wallMinSpeed: 1,
  wallCooldown: 0.25,
  /** Falling below the surface by this much, or this long in the air, triggers a rescue. */
  fallDepth: 14,
  maxAirTime: 4,
  respawnTime: 1.3,
  respawnInvuln: 2,
  /** Height of the arc the rescue drone carries the kart along. */
  respawnLift: 3,
  /** Throttle held for stuckTime without getting stuckMove metres away → rescue. */
  stuckMove: 4,
  stuckTime: 3,
  /** A stuck kart is set down this far back from where it stood, so it arrives with speed and steering. */
  stuckRunUp: 15,
  /**
   * Stuck again within stuckRepeat seconds and stuckNear metres of the last time: the kart is set
   * down beyond the obstacle (stuckPast metres after it) instead of behind it once more.
   */
  stuckRepeat: 10,
  stuckNear: 25,
  stuckPast: 8,
  /** Share of the overlap removed per tick when karts touch, bounce, and the extra shove (m/s). */
  bumpStiffness: 0.5,
  bumpBounce: 0.3,
  bumpShove: 1.5,
  bumpCooldown: 0.3,
  /**
   * For shoveTime after a bump made a kart faster, speed above its own cap (and above what it had
   * before the bump) bleeds off at shoveDecay (1/s): gone within about half a second.
   */
  shoveTime: 0.5,
  shoveDecay: 8,
  /** A kart spun on the ramp of a jump does not slow below this (m/s): enough to clear every gap in the game. */
  rampCarry: 18,
  /** Leaving the ground faster than this is a jump wherever it happens (lip, gap or the end of the floor). */
  jumpMinSpeed: 8,
} as const;

export const DRIFT = {
  minSpeed: 12,
  /** Steering needed to start a drift (it also picks the side). */
  minSteer: 0.3,
  /** The little hop at the start is visual only: the kart stays on the ground. */
  hopTime: 0.2,
  hopHeight: 0.35,
  /** Yaw rate while drifting = limit × (arcBase + arcSteer × s), s = −1 steering out … +1 steering in. */
  arcBase: 0.8,
  arcSteer: 0.5,
  grip: 3.5,
  /** Charge per second: chargeBase steering out or straight, rising to chargeMax at chargeFullSteer into the drift. */
  chargeBase: 0.45,
  chargeMax: 1,
  chargeFullSteer: 0.4,
  /** Charge needed for tiers 1..3. */
  tiers: [0.7, 1.5, 2.6],
  /** Boost seconds for tiers 1..3 (top speed × BOOST.drift). */
  boost: [0.7, 1.4, 2.3],
  /** A drift ends without a boost below this share of minSpeed, or on a wall hit squarer than this sine. */
  keepSpeed: 0.6,
  wallCancel: 0.5,
  /** A drift stops charging while the kart leans on the wall on its inner side, and for this long after. */
  wallPause: 0.1,
} as const;

export const BOOST = {
  /** Top-speed multipliers. The highest running multiplier wins; they never multiply. */
  pad: 1.28,
  turbo: 1.3,
  drift: 1.25,
  start: 1.25,
  slip: 1.15,
  trick: 1.2,
  warp: 1.6,
  /** Durations in seconds. */
  padTime: 1.2,
  turboTime: 1.8,
  startTime: 0.6,
  slipTime: 1.5,
  trickTime: 0.8,
  warpTime: 4,
  /**
   * Start boost: press accelerate (or Drift) in the last `startWindow` seconds before GO.
   * A press between `startEarly` and `startWindow` before GO jumps the start and stalls the kart.
   * Holding the pedal from even earlier is neither: a plain start.
   */
  startWindow: 0.35,
  startEarly: 1.0,
  stallTime: 0.8,
  /** Slipstream: seconds in the wake to earn it, wake length (from slipNear to slipRange) and half-width. */
  slipCharge: 1.5,
  slipNear: 2.5,
  slipRange: 12,
  slipWidth: 2.5,
  slipMinSpeed: 18,
  /** Trick: press Drift within this long after take-off from a launch span. */
  trickWindow: 0.25,
} as const;

export const CLASS_STATS: Record<WeightClass, { topSpeed: number; accel: number; turn: number; weight: number }> = {
  light: { topSpeed: 0.98, accel: 1.08, turn: 1.06, weight: 0.8 },
  medium: { topSpeed: 1, accel: 1, turn: 1, weight: 1 },
  heavy: { topSpeed: 1.02, accel: 0.92, turn: 0.95, weight: 1.3 },
};

export const RACE = {
  /** Seconds the remaining humans get after the first human finishes. */
  finishGrace: 40,
  /**
   * The race nobody is driving any more: once every computer driver has finished and no human
   * still racing has reached new ground for this long, it ends (everyone ranked by distance).
   * Long enough for the slowest first-timer, who still gains ground every half-minute.
   */
  abandonTime: 90,
  /** New ground is counted in steps of this many metres (a parked kart nudged along by the others gains none). */
  groundStep: 8,
  /**
   * A remote kart whose snapshots say "finished" for this long without its finish event having
   * arrived (lost in a reconnect) is counted as finished anyway.
   */
  finishHeal: 1,
  gridRowSpacing: 4.5,
  gridColumnOffset: 2.6,
  gridFirstRow: 5,
  /** Driving backwards for this long shows the wrong-way warning. */
  wrongWayTime: 1,
  /** How often a kart's last safe place is refreshed, and how far from an open edge it is kept. */
  safeInterval: 0.5,
  safeInset: 3,
  /**
   * No set-down with a launch span or a gap starting within this distance ahead: from a standing
   * start the kart needs the run-up to clear the jump. Checked every safeLookStep metres.
   */
  safeRunUp: 60,
  safeLookStep: 5,
  /**
   * A kart that falls off again without having reached fallGain metres of new ground since its
   * last fall is set down where the road has rails again, between fallOverMin and fallOverMax
   * metres further on (or, failing that, at the first fair place in that range). Nobody falls at
   * one spot for ever.
   */
  fallGain: 40,
  /** … and so is one whose set-down place would be within this distance of the last one. */
  fallSameSpot: 10,
  fallOverMin: 10,
  fallOverMax: 160,
  /** … never with the hole of a jump or an open edge closer behind than this … */
  fallOverClear: 20,
  /** … and never with a pillar, gate, drone or vent within this distance ahead (half of it behind). */
  fallOverHazard: 16,
} as const;
