/** What every effect module shares. */
import type { Vec3 } from '@/core/math';
import type { Quality } from '@/core/types';
import type { Rgb } from './palette';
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
  /**
   * The tier has no glow pass (Low): the few things whose glow carries the look (drift sparks,
   * item boxes; the kart models add their own for nozzles and tail lamps) get one soft halo
   * sprite each, in the batch that is drawn anyway.
   */
  lowGlow: boolean;
}

export const BUDGETS: Record<Quality, FxBudget> = {
  low: { particles: 360, sprites: 120, rings: 16, density: 0.45, othersTrails: false, halo: 1, detail: 0, lowGlow: true },
  medium: { particles: 800, sprites: 180, rings: 24, density: 0.75, othersTrails: true, halo: 1, detail: 1, lowGlow: false },
  high: { particles: 1500, sprites: 240, rings: 32, density: 1, othersTrails: true, halo: 0.6, detail: 1, lowGlow: false },
};

/** Solid pieces thrown out of something that broke (item box, bubble, mine, comet). */
export interface ChunkThrower {
  throwChunks(
    at: Vec3,
    up: Vec3,
    count: number,
    color: Rgb,
    size: number,
    speed: number,
    flat?: number,
    inherit?: Vec3 | null,
  ): void;
}

export interface FxContext {
  readonly sprites: SpriteBatch;
  readonly rings: RingBatch;
  readonly overlay: ScreenOverlay;
  readonly budget: FxBudget;
  readonly reducedMotion: boolean;
  readonly chunks: ChunkThrower;
  /** How pale the ground of this world is: 0 dark neon city, 1 the white deck of the station. */
  light: number;
  /** Colour of the dust this world's ground gives off. */
  dust: Rgb;
  /** The camera's position this frame (for shapes that must face it). */
  readonly eye: Vec3;
}

/** Scales a particle count by the quality tier, never below one. */
export function amount(ctx: FxContext, n: number): number {
  return Math.max(1, Math.round(n * ctx.budget.density));
}
