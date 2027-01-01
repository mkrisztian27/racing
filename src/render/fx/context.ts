/** What every effect module shares. */
import type { Quality } from '@/core/types';
import type { ScreenOverlay } from './overlay';
import type { RingBatch } from './rings';
import type { SpriteBatch } from './sprites';

export interface FxBudget {
  /** Pool sizes. */
  particles: number;
  sprites: number;
  rings: number;
  /** Multiplier on how many particles a burst or a continuous emitter makes. */
  density: number;
  /** Continuous effects (trails, flames) on karts other than the local one. */
  othersTrails: boolean;
  /**
   * Strength of the soft additive halos drawn behind glowing things. There is no bloom on Low and
   * Medium, so the halo IS the glow; on High the bloom pass does most of it.
   */
  halo: number;
  /** Geometry detail of the item bodies. */
  detail: 0 | 1;
}

export const BUDGETS: Record<Quality, FxBudget> = {
  low: { particles: 360, sprites: 120, rings: 16, density: 0.45, othersTrails: false, halo: 1, detail: 0 },
  medium: { particles: 800, sprites: 180, rings: 24, density: 0.75, othersTrails: true, halo: 1, detail: 1 },
  high: { particles: 1500, sprites: 240, rings: 32, density: 1, othersTrails: true, halo: 0.6, detail: 1 },
};

export interface FxContext {
  readonly sprites: SpriteBatch;
  readonly rings: RingBatch;
  readonly overlay: ScreenOverlay;
  readonly budget: FxBudget;
  readonly reducedMotion: boolean;
}

/** Scales a particle count by the quality tier, never below one. */
export function amount(ctx: FxContext, n: number): number {
  return Math.max(1, Math.round(n * ctx.budget.density));
}
