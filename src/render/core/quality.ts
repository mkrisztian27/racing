/**
 * Quality tiers and dynamic resolution. Pure logic (no DOM, no Three.js) so it is unit-tested.
 *
 * The drawing buffer is  CSS size × min(devicePixelRatio, 2) × scale,  with scale in [0.5, 1].
 * On Low and in Auto the scale follows the measured frame time; Auto also steps the tier down
 * when even half resolution cannot hold the frame rate.
 */
import type { Quality } from '@/core/types';

export interface TierSettings {
  bloom: boolean;
  /** Scale at the start of a race. */
  startScale: number;
  /** Whether the resolution scale follows the frame time when the tier was chosen explicitly. */
  dynamic: boolean;
  /** Fraction of stars drawn. */
  stars: number;
}

export const TIERS: Record<Quality, TierSettings> = {
  low: { bloom: false, startScale: 0.75, dynamic: true, stars: 0.4 },
  medium: { bloom: false, startScale: 1, dynamic: false, stars: 0.7 },
  high: { bloom: true, startScale: 1, dynamic: false, stars: 1 },
};

export const MAX_PIXEL_RATIO = 2;
export const MIN_SCALE = 0.5;

/** Auto starts at Medium on desktops and Low on touch devices; frame time decides from there. */
export function initialQuality(choice: 'auto' | Quality, touch: boolean): Quality {
  if (choice !== 'auto') return choice;
  return touch ? 'low' : 'medium';
}

const ORDER: readonly Quality[] = ['low', 'medium', 'high'];

/** Frames slower than this are "too slow" (about 48 fps) … */
const SLOW_MS = 21;
/** … and faster than this leave room to raise the resolution (about 58 fps). */
const FAST_MS = 17.2;
/** Seconds between decisions, so one hitch never changes anything. */
const DECIDE_EVERY = 1;
/** Seconds of being too slow at the minimum scale before Auto drops a tier. */
const DROP_AFTER = 4;

export class QualityGovernor {
  quality: Quality;
  scale: number;
  private auto: boolean;
  private avgMs = 16.7;
  private sinceDecision = 0;
  private slowAtFloor = 0;

  constructor(choice: 'auto' | Quality, touch: boolean) {
    this.auto = choice === 'auto';
    this.quality = initialQuality(choice, touch);
    this.scale = TIERS[this.quality].startScale;
  }

  get settings(): TierSettings {
    return TIERS[this.quality];
  }

  get dynamic(): boolean {
    return this.auto || this.settings.dynamic;
  }

  setChoice(choice: 'auto' | Quality, touch: boolean): void {
    this.auto = choice === 'auto';
    this.quality = initialQuality(choice, touch);
    this.scale = TIERS[this.quality].startScale;
    this.slowAtFloor = 0;
    this.sinceDecision = 0;
  }

  /**
   * Feeds one frame's duration (real seconds). Returns true when the scale or the tier changed
   * and the renderer must resize its buffers.
   */
  frame(dt: number): boolean {
    if (!(dt > 0) || dt > 0.5) return false; // a pause or a tab switch is not a slow frame
    this.avgMs += (dt * 1000 - this.avgMs) * 0.08;
    this.sinceDecision += dt;
    if (!this.dynamic || this.sinceDecision < DECIDE_EVERY) return false;
    this.sinceDecision = 0;
    const before = this.scale;
    const tierBefore = this.quality;
    if (this.avgMs > SLOW_MS) {
      // the further over budget, the bigger the step
      this.scale = Math.max(MIN_SCALE, this.scale - (this.avgMs > 30 ? 0.15 : 0.07));
      if (this.scale <= MIN_SCALE + 1e-6) {
        this.slowAtFloor += DECIDE_EVERY;
        if (this.auto && this.slowAtFloor >= DROP_AFTER) {
          const i = ORDER.indexOf(this.quality);
          if (i > 0) {
            this.quality = ORDER[i - 1]!;
            this.scale = TIERS[this.quality].startScale;
          }
          this.slowAtFloor = 0;
        }
      }
    } else {
      this.slowAtFloor = 0;
      if (this.avgMs < FAST_MS) this.scale = Math.min(1, this.scale + 0.05);
    }
    return this.scale !== before || this.quality !== tierBefore;
  }
}

/** Device pixels per CSS pixel to render at. */
export function pixelRatioFor(devicePixelRatio: number, scale: number): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(dpr, MAX_PIXEL_RATIO) * Math.min(1, Math.max(MIN_SCALE, scale));
}
