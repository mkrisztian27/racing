/** Item and hit numbers (design §6.2, §6.6). Starting values: tune against the automated races. */

export const HIT = {
  spinTime: 1.1,
  hazardSpinTime: 0.8,
  /** Speed multiplier reached during a spin-out. */
  spinSpeed: 0.35,
  invulnTime: 2,
} as const;

export const ITEMS = {
  boxRadius: 1.8,
  boxRespawn: 2.5,
  rouletteTime: 2,
  rouletteMinTime: 0.7,
  shieldTime: 8,
  boltSpeed: 55,
  boltTtl: 6,
  boltBounces: 3,
  boltRadius: 1.0,
  seekerSpeed: 48,
  seekerTtl: 12,
  seekerRadius: 1.1,
  /** Within this distance the seeker steers straight at its target. */
  seekerHomeRange: 25,
  mineTtl: 40,
  mineRadius: 1.3,
  mineArmTime: 0.4,
  mineDropBehind: 3,
  pulseRadius: 20,
  pulseTime: 0.45,
  /** A pulse whose event is later than this is dropped; up to here it still sweeps where it arrives. */
  pulseLateMax: 2,
  /**
   * The marker chases the point the leader will reach at impact for `cometTrack` s, then locks for
   * `cometLock` s. Lock and radius go together: in the lock a hard brake takes a kart 15 m off its
   * predicted place and a Turbo Cell 6 m (cruise class) to 8.4 m (hyper), so either gets it out
   * of the blast, while a kart that just carries on lands within 0.6 m of the middle.
   */
  cometTrack: 2.5,
  cometLock: 1,
  cometRadius: 5.5,
  cometEarliest: 30,
  /** How fast the comet marker closes on the predicted point while tracking (per second). */
  cometChase: 8,
  /** Seconds the blast stays in the world after impact (effects only; the hit is decided at impact). */
  cometLinger: 0.4,
  /** Bolts and seekers fly this high above the surface. */
  hover: 0.6,
  /** Bolts and seekers appear this far ahead of the kart that fires them. */
  spawnAhead: 2,
  /** A bolt cannot hit the kart that fired it for this long. */
  ownerGrace: 0.4,
  /** A warping kart knocks over karts whose centres are within this distance. */
  warpRadius: 2.6,
} as const;

/**
 * Item odds by race position, percent. Rows = position 1..8; columns in ROLLABLE_ITEMS order:
 * Turbo, Triple, Bolt, Seeker, Mine, Shield, Pulse, Comet, Warp. With fewer than 8 karts the row
 * is picked by relative position.
 */
export const ITEM_ODDS: readonly (readonly number[])[] = [
  [10, 0, 20, 0, 40, 30, 0, 0, 0],
  [20, 0, 25, 15, 20, 15, 5, 0, 0],
  [25, 5, 20, 20, 10, 10, 10, 0, 0],
  [25, 10, 15, 25, 5, 5, 10, 5, 0],
  [20, 15, 10, 25, 5, 5, 10, 10, 0],
  [15, 25, 5, 20, 0, 5, 10, 12, 8],
  [10, 30, 5, 15, 0, 0, 10, 15, 15],
  [5, 35, 0, 10, 0, 0, 5, 15, 30],
];
