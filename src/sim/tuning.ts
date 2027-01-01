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
  /** Acceleration = accel * (1 - (v / vmax)^2). */
  accel: 16,
  boostAccel: 40,
  brake: 30,
  coast: 6,
  reverseMax: 8,
  reverseAccel: 10,
  /** Turn rate (rad/s) at standstill and at top speed; interpolated by speed. */
  turnLow: 2.6,
  turnHigh: 1.45,
  /** How fast the applied steering follows the input (per second). */
  steerResponse: 12,
  /**
   * How fast the direction of travel swings round to where the kart points (per second).
   * Grip ROTATES the velocity; it never shortens it — sliding must not cost speed.
   */
  grip: 8,
  /** Top speed multiplier off the road. */
  offroadSpeed: 0.55,
  offroadAccel: 0.6,
  gravity: 28,
  lowGravity: 0.4,
  /** A grounded kart stays glued to the surface below this height unless on a launch span. */
  stickHeight: 0.35,
  /** A kart at most this far under the surface is put back on it; deeper than that it keeps falling. */
  captureDepth: 0.8,
  airControl: 0.35,
  /** Fraction of speed along the wall kept after scraping it. */
  wallKeep: 0.86,
  wallBounce: 0.3,
  /** Falling below the surface by this much, or this long in the air, triggers a rescue. */
  fallDepth: 14,
  maxAirTime: 4,
  respawnTime: 1.3,
  respawnInvuln: 2,
  /** Push strength when karts overlap (1/s) and how much speed a bump transfers. */
  bumpStiffness: 14,
  bumpTransfer: 0.35,
} as const;

export const DRIFT = {
  minSpeed: 12,
  hopTime: 0.18,
  hopHeight: 0.35,
  /** Turn rate range while drifting (rad/s): steering away from / into the drift. */
  turnMin: 0.9,
  turnMax: 2.3,
  grip: 2.2,
  /** Angle the kart body points inside the corner relative to its motion. */
  slipAngle: 0.35,
  /** Charge (seconds) needed for tiers 1..3. */
  tiers: [0.6, 1.4, 2.4],
  /** Extra charge rate while steering into the drift. */
  steerBonus: 0.5,
  /** Boost seconds for tiers 1..3. */
  boost: [0.7, 1.3, 2.0],
} as const;

export const BOOST = {
  /** Top-speed multipliers. */
  pad: 1.28,
  turbo: 1.3,
  drift: 1.22,
  start: 1.25,
  slip: 1.15,
  trick: 1.2,
  warp: 1.6,
  /** Durations in seconds. */
  padTime: 1.2,
  turboTime: 1.8,
  startTime: 1.5,
  slipTime: 1.5,
  trickTime: 0.8,
  warpTime: 4,
  /** Start boost: press within this window before GO. Earlier than `startEarly` before GO stalls. */
  startWindow: 0.35,
  startEarly: 1.0,
  stallTime: 0.8,
  /** Slipstream: seconds in the wake to earn it, wake length and half-width. */
  slipCharge: 1.5,
  slipRange: 12,
  slipWidth: 2.5,
  slipMinSpeed: 18,
  /** Trick: press Drift within this long after take-off. */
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
  gridRowSpacing: 4.5,
  gridColumnOffset: 2.6,
  gridFirstRow: 5,
  /** Driving backwards for this long shows the wrong-way warning. */
  wrongWayTime: 1,
} as const;
