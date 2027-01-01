/** Network timing numbers (design §9). */

export const NET = {
  snapshotHz: 20,
  interpDelayMs: 100,
  maxExtrapolateMs: 1000,
  snapDistance: 5,
  syncEveryMs: 2000,
  hostSilentMs: 2000,
  hostGoneMs: 8000,
  /** Delay between "everyone loaded" and GO, ms (covers flyover + countdown). */
  goDelayMs: 6500,
  loadTimeoutMs: 10000,
} as const;
