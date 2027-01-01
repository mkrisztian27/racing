/**
 * The moving part of the screen effects: the game sets targets (boosting, hit, warp …) and this
 * eases towards them, applies the reduced-motion rules, and keeps a clock that never grows large
 * enough to lose precision in a shader. Pure logic, unit-tested.
 */

export interface PostState {
  /** Boosting: edge blur, colour split, speed lines. */
  boost: number;
  /** Fraction of top speed: a little edge blur on its own. */
  speed: number;
  /** Took a hit: a brief loss of colour. */
  hit: number;
  /** A big impact nearby (the comet): the screen goes white for a moment. */
  flash: number;
  /** Warp Drive: radial stretch, colour split, tunnel vignette. */
  warp: number;
}

export const STATE_KEYS: readonly (keyof PostState)[] = ['boost', 'speed', 'hit', 'flash', 'warp'];

/** Per second: how fast each value rises towards a higher target … */
const ATTACK: PostState = { boost: 9, speed: 4, hit: 40, flash: 60, warp: 6 };
/** … and how fast it falls back. */
const RELEASE: PostState = { boost: 3.2, speed: 3, hit: 3.5, flash: 5, warp: 3 };

/** The clock wraps here; every animated term in the shaders has a period that divides it. */
export const TIME_WRAP = 1000;

/** What the composite shader is driven by, after reduced motion has had its say. */
export interface PostDrive {
  /** Length of the radial blur at the screen edge, in screen heights. */
  blur: number;
  /** Colour split at the screen edge, same unit. */
  aberration: number;
  /** Speed lines 0..1. */
  lines: number;
  /** Loss of colour 0..1. */
  desaturate: number;
  /** White-out 0..1. */
  flash: number;
  /** Radial stretch of the picture 0..1. */
  stretch: number;
  /** Tunnel vignette and tint of the warp 0..1. */
  tunnel: number;
  /** Extra glow while boosting 0..1 (a gentle change, kept under reduced motion). */
  glow: number;
}

export function zeroState(): PostState {
  return { boost: 0, speed: 0, hit: 0, flash: 0, warp: 0 };
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

export class PostAnimator {
  readonly target = zeroState();
  readonly value = zeroState();
  readonly drive: PostDrive = { blur: 0, aberration: 0, lines: 0, desaturate: 0, flash: 0, stretch: 0, tunnel: 0, glow: 0 };
  reducedMotion = false;
  /** Seconds, wrapped at TIME_WRAP. */
  time = 0;

  setTargets(state: Partial<PostState>): void {
    for (const key of STATE_KEYS) {
      const v = state[key];
      if (v !== undefined) this.target[key] = clamp01(v);
    }
  }

  /** A one-shot: jumps the value up at once; it then falls back to its target by itself. */
  pulse(key: 'hit' | 'flash', strength = 1): void {
    this.value[key] = Math.max(this.value[key], clamp01(strength));
  }

  /** Jumps every value to its target (used for still pictures and after a scene change). */
  snap(): void {
    for (const key of STATE_KEYS) this.value[key] = this.target[key];
    this.refresh();
  }

  update(dt: number): void {
    // a hidden tab or a hitch must not fast-forward or freeze the easing
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    this.time = (this.time + step) % TIME_WRAP;
    for (const key of STATE_KEYS) {
      const target = this.target[key];
      const value = this.value[key];
      const rate = target > value ? ATTACK[key] : RELEASE[key];
      // exponential approach, exact for any frame length
      this.value[key] = target + (value - target) * Math.exp(-rate * step);
      if (Math.abs(this.value[key] - target) < 1e-4) this.value[key] = target;
    }
    this.refresh();
  }

  /** True when nothing is moving any more and the drive will not change until a target does. */
  get settled(): boolean {
    for (const key of STATE_KEYS) if (this.value[key] !== this.target[key]) return false;
    return true;
  }

  private refresh(): void {
    const { boost, speed, hit, flash, warp } = this.value;
    const d = this.drive;
    // A boost adds no glow of its own: the flames behind the kart are already the brightest thing
    // in the middle of the picture, and more glow there buries the kart. The warp keeps a little.
    d.glow = warp * 0.4;
    if (this.reducedMotion) {
      // No blur pulses, no colour split, no flashes, no flicker. What is left changes slowly and
      // leaves the picture where it is: some colour drains on a hit, the warp darkens the edges.
      d.blur = 0;
      d.aberration = 0;
      d.lines = 0;
      d.flash = 0;
      d.stretch = 0;
      d.desaturate = hit * 0.3;
      d.tunnel = warp * 0.45;
      return;
    }
    d.blur = Math.min(0.07, speed * speed * 0.006 + boost * 0.022 + warp * 0.045);
    d.aberration = Math.min(0.02, boost * 0.004 + hit * 0.008 + warp * 0.014);
    d.lines = Math.min(1, boost + warp * 0.6);
    // Part of the colour only: the kart that was hit is the player's, and must stay itself.
    d.desaturate = hit * 0.45;
    d.flash = flash;
    d.stretch = warp;
    d.tunnel = warp * 0.7;
  }
}
