/**
 * Quality tiers and dynamic resolution. Pure logic (no DOM, no Three.js) so it is unit-tested.
 *
 * The drawing buffer is  CSS size × min(devicePixelRatio, 2) × scale,  with scale in [0.5, 1].
 *
 * Auto starts every device on Medium and measures while a race is on screen:
 *   - too slow: the resolution scale gives first, in steps sized to the shortfall; half a second
 *     apart; if half resolution is still too slow for a second and a half the tier drops to Low.
 *     A device that cannot hold Medium stutters for about four seconds in all, once per page
 *     session.
 *   - clear headroom on a desktop (full resolution, no slow frames and little work per frame for
 *     ten seconds): one step up to High. If High then proves too slow the tier goes straight back
 *     to Medium and stays there for the rest of the session.
 *   - held at 30 frames a second by the browser (a phone's low power mode, a laptop's energy
 *     saver): the scale goes down, nothing gets faster, and so the resolution comes back and the
 *     tier stays. From then on 30 a second counts as full speed.
 * What a device settled on is kept from race to race: nothing is measured on the home screen,
 * and a new race starts on the tier and scale the last one ended on.
 *
 * A tier chosen by hand is never changed; only Low lets its resolution follow the frame time.
 */
import type { Quality } from '@/core/types';

export interface TierSettings {
  /** Scale at the start of a race. */
  startScale: number;
  /** Whether the resolution scale follows the frame time when the tier was chosen explicitly. */
  dynamic: boolean;
}

export const TIERS: Record<Quality, TierSettings> = {
  low: { startScale: 0.75, dynamic: true },
  medium: { startScale: 1, dynamic: false },
  high: { startScale: 1, dynamic: false },
};

export const MAX_PIXEL_RATIO = 2;
export const MIN_SCALE = 0.5;

/**
 * Auto starts at Medium everywhere: a phone from 2020 on carries a half-float buffer and a
 * quarter-resolution glow, and the frame time decides from there.
 */
export function initialQuality(choice: 'auto' | Quality, _touch = false): Quality {
  return choice === 'auto' ? 'medium' : choice;
}

/** Frames slower than this on average are "too slow" (about 48 fps) … */
const SLOW_MS = 21;
/** … and faster than this leave room to raise the resolution (about 58 fps). */
const FAST_MS = 17.2;
/** The frame time the scale steers towards when it has to give. */
const TARGET_MS = 16.7;
/**
 * A single frame this long is a hitch (a shader compiling, a buffer resized), not the frame rate …
 * The game's loop hands over at most exactly this much, however long the stall was.
 */
const HITCH_MS = 250;
/** … unless this many come in a row: then the device really is that slow. */
const HITCH_RUN = 3;
/** Longer than this is a pause or a tab switch, whatever came before. */
const PAUSE_MS = 1000;
/** A browser that saves power draws every other frame: 33.3 ms on average, give or take the timer. */
const CAP_MIN_MS = 31;
const CAP_MAX_MS = 36;
/** Under such a cap, frames slower than this are "too slow". */
const CAP_SLOW_MS = 40;
/** Lowering the resolution "bought nothing" when frames still take this share of the time they took before. */
const NO_GAIN = 0.85;
/** … which only says something when the scale came down at least this far. */
const NO_GAIN_SCALE = 0.75;
/** Seconds of frames averaged for one decision. */
export const DECIDE_EVERY = 0.5;
/** Slow decisions in a row before anything changes, so one bad half second changes nothing. */
const SLOW_STREAK = 2;
/** Seconds of being too slow at the minimum scale before Auto drops a tier. */
export const DROP_AFTER = 1.5;
/** Low after such a drop starts here and climbs while there is room: climbing is invisible, stuttering is not. */
export const DROPPED_SCALE = 0.6;
/** Seconds of clear headroom before Auto tries High. */
export const RAISE_AFTER = 10;
/** Headroom: the longest frame of a window stays under this (no dropped frame at 60 Hz) … */
const HEADROOM_WORST_MS = 25;
/** … and, where the caller measures it, a frame's work on the main thread under this. */
const HEADROOM_BUSY_MS = 7;
/** Seconds ignored after a race loads or the tier changes: the first frames compile and allocate. */
const GRACE = 0.75;

export class QualityGovernor {
  quality: Quality;
  scale: number;
  /** True while the tier is the game's to choose. */
  auto: boolean;
  private touch: boolean;
  /** Measuring only happens while a race is on screen. */
  private measuring = false;
  private grace = 0;
  private windowTime = 0;
  private windowFrames = 0;
  private windowWorst = 0;
  private windowBusy = 0;
  private busyFrames = 0;
  private slowStreak = 0;
  private slowAtFloor = 0;
  /** Where the present slow spell began: the best half second before anything was lowered, and its scale. */
  private slowFromMs = Infinity;
  private slowFromScale = 1;
  /** The best half second at the minimum scale. */
  private floorMs = Infinity;
  /** The browser holds the page at 30 frames a second, whatever is drawn. */
  private capped = false;
  private headroom = 0;
  private hitches = 0;
  /** High was tried by Auto and given up (or must not be tried): never again this session. */
  private highSettled = false;

  constructor(choice: 'auto' | Quality, touch: boolean) {
    this.auto = choice === 'auto';
    this.touch = touch;
    this.quality = initialQuality(choice, touch);
    this.scale = TIERS[this.quality].startScale;
  }

  get settings(): TierSettings {
    return TIERS[this.quality];
  }

  get dynamic(): boolean {
    return this.auto || this.settings.dynamic;
  }

  /** The scale to draw at: the measured one where it is allowed to move, otherwise the tier's own. */
  get renderScale(): number {
    return this.dynamic ? this.scale : this.settings.startScale;
  }

  /** The player picked something in Settings. A search that Auto had finished starts again, except that a failed High is not retried. */
  setChoice(choice: 'auto' | Quality, touch: boolean): void {
    this.auto = choice === 'auto';
    this.touch = touch;
    this.quality = initialQuality(choice, touch);
    this.scale = TIERS[this.quality].startScale;
    this.resetWindow();
    this.slowStreak = 0;
    this.slowAtFloor = 0;
    this.capped = false;
    this.headroom = 0;
  }

  /**
   * A race is on screen (true) or the home screen is (false). The tier and scale reached in one
   * race are where the next one starts; the first frames of a race are not measured.
   */
  setMeasuring(on: boolean): void {
    this.measuring = on;
    this.grace = on ? GRACE : 0;
    this.resetWindow();
    this.slowStreak = 0;
    this.headroom = 0;
  }

  /**
   * Feeds one frame: `dt` is the real time since the last frame in seconds, `busyMs` (optional)
   * the main-thread milliseconds the frame's drawing took. Returns true when the scale or the
   * tier changed and the renderer must resize its buffers.
   */
  frame(dt: number, busyMs?: number): boolean {
    if (!this.measuring || !this.dynamic) return false;
    if (!(dt > 0) || dt * 1000 > PAUSE_MS) return false; // a pause or a tab switch is not a slow frame
    if (dt * 1000 >= HITCH_MS) {
      if (++this.hitches < HITCH_RUN) return false;
    } else {
      this.hitches = 0;
    }
    if (this.grace > 0) {
      this.grace -= dt;
      return false;
    }
    this.windowTime += dt;
    this.windowFrames++;
    if (dt * 1000 > this.windowWorst) this.windowWorst = dt * 1000;
    if (busyMs !== undefined && busyMs >= 0) {
      this.windowBusy += busyMs;
      this.busyFrames++;
    }
    if (this.windowTime < DECIDE_EVERY) return false;

    const avgMs = (this.windowTime / this.windowFrames) * 1000;
    const worstMs = this.windowWorst;
    const busy = this.busyFrames > 0 ? this.windowBusy / this.busyFrames : 0;
    const span = this.windowTime;
    this.resetWindow();

    const scaleBefore = this.scale;
    const tierBefore = this.quality;
    if (avgMs > (this.capped ? CAP_SLOW_MS : SLOW_MS)) {
      this.headroom = 0;
      this.slowStreak++;
      if (this.slowStreak === 1) {
        this.slowFromMs = avgMs;
        this.slowFromScale = this.scale;
      } else if (this.scale === this.slowFromScale) {
        this.slowFromMs = Math.min(this.slowFromMs, avgMs);
      }
      if (this.slowStreak >= SLOW_STREAK) this.slower(avgMs, span);
    } else {
      this.slowStreak = 0;
      this.slowAtFloor = 0;
      if (avgMs < (this.capped ? CAP_MAX_MS : FAST_MS)) {
        if (this.scale < 1) this.scale = Math.min(1, this.scale + 0.05);
        const clear = this.scale >= 1 && worstMs < HEADROOM_WORST_MS && busy < HEADROOM_BUSY_MS;
        this.headroom = clear ? this.headroom + span : 0;
        if (this.canRaise() && this.headroom >= RAISE_AFTER) {
          this.quality = 'high';
          this.scale = 1;
          this.headroom = 0;
          // one try only: from here on High either holds or is given up for good
          this.highSettled = true;
        }
      } else {
        this.headroom = 0;
      }
    }
    if (this.quality !== tierBefore) {
      this.grace = GRACE;
      this.slowStreak = 0;
      this.slowAtFloor = 0;
    }
    return this.scale !== scaleBefore || this.quality !== tierBefore;
  }

  private canRaise(): boolean {
    return this.auto && !this.touch && !this.highSettled && this.quality === 'medium';
  }

  private slower(avgMs: number, span: number): void {
    if (this.auto && this.quality === 'high') {
      // Auto only ever reaches High by its own step up: it did not hold, so go back and stay.
      this.quality = 'medium';
      this.scale = 1;
      return;
    }
    if (this.scale <= MIN_SCALE + 1e-6) {
      this.floorMs = Math.min(this.floorMs, avgMs);
      this.slowAtFloor += span;
      if (this.slowAtFloor >= DROP_AFTER && this.heldByBrowser()) {
        this.capped = true;
        this.scale = this.settings.startScale;
        this.slowStreak = 0;
        this.slowAtFloor = 0;
        return;
      }
      if (this.auto && this.quality === 'medium' && this.slowAtFloor >= DROP_AFTER) {
        this.quality = 'low';
        this.scale = DROPPED_SCALE;
        this.highSettled = true;
      }
      return;
    }
    // Pixels are most of a frame's cost and go with the square of the scale: aim straight at the
    // budget instead of creeping towards it, but never by more than 40 % in one step.
    const wanted = Math.sqrt((this.capped ? 2 * TARGET_MS : TARGET_MS) / avgMs);
    this.scale = Math.max(MIN_SCALE, this.scale * Math.min(0.93, Math.max(0.6, wanted)));
    if (this.scale <= MIN_SCALE + 1e-6) {
      this.slowAtFloor = 0;
      this.floorMs = Infinity;
    }
  }

  /**
   * True when a far smaller picture still takes the same 33 ms: then it is not the GPU that is
   * slow. A GPU that is gets much faster with a quarter of the pixels, and a device held up by
   * something else entirely (20 frames a second at any size) is better off on Low.
   */
  private heldByBrowser(): boolean {
    if (this.capped || this.floorMs < CAP_MIN_MS || this.floorMs > CAP_MAX_MS) return false;
    return this.scale <= this.slowFromScale * NO_GAIN_SCALE && this.floorMs > this.slowFromMs * NO_GAIN;
  }

  private resetWindow(): void {
    this.windowTime = 0;
    this.windowFrames = 0;
    this.windowWorst = 0;
    this.windowBusy = 0;
    this.busyFrames = 0;
  }
}

/** Device pixels per CSS pixel to render at. */
export function pixelRatioFor(devicePixelRatio: number, scale: number): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(dpr, MAX_PIXEL_RATIO) * Math.min(1, Math.max(MIN_SCALE, scale));
}
