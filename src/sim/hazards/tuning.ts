/** Numbers for the track features (design §6.7). Starting values: tune by feel. Metres, seconds. */
export const HAZARD = {
  /** Gap left between a kart and a solid feature after pushing it out. */
  skin: 0.01,
  /** A move longer than this in one tick is a teleport (rescue, correction), not driving: no sweep. */
  maxStep: 4,
  /** Pads and geysers act only on karts this close to the road surface at the feature. */
  surfaceReach: 1.5,

  /** Pillars are tall: a kart has to be this far above the road to clear one. */
  pillarHeight: 6,
  pillarBounce: 0.3,
  /** Share of speed lost in a square hit on a pillar, on top of the bounce; glancing hits lose less. */
  pillarScrub: 0.3,

  gateHalfThickness: 0.5,
  /** A kart higher than this above the road flies over a gate. */
  gateHeight: 3,
  /** The barrier reaches this far beyond the road edge and shoulder on its side. */
  gateOverhang: 2,
  gateBounce: 0.25,
  /** Share of sideways speed kept after running into a gate. */
  gateLateralKeep: 0.5,

  /**
   * A kart pressed against a pillar or a closed gate is carried along its surface at this speed
   * (m/s), round the pillar or toward the open half of the gate: solid things deflect, they never
   * hold a kart on the spot.
   */
  slideSpeed: 5,
  /** The nose decides which way round a pillar only when it points this far (sine) off the square hit. */
  slideNose: 0.15,
  /** Contacts slower than this do not bounce: a kart leaning on something stays in touch and slides. */
  restSpeed: 1.5,

  /** A sweeper can be jumped only by a kart higher than its own height plus this. */
  sweeperClearance: 0.5,

  /** Impacts slower than this are silent (no wallHit event), so leaning on a barrier does not chatter. */
  minHitSpeed: 1.5,
  /** Impact speed reported as wallHit strength 1. */
  hitRefSpeed: 30,
} as const;

/** wallHit strength (0..1) for an impact speed in m/s. */
export function hitStrength(impactSpeed: number): number {
  const s = impactSpeed / HAZARD.hitRefSpeed;
  return s < 0 ? 0 : s > 1 ? 1 : s;
}
