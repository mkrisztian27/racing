/**
 * What the screen-effects chain does on each quality tier, how big its buffers are, and the colour
 * grade of each world. Pure data and arithmetic (no Three.js, no DOM), so it is unit-tested.
 */
import type { Quality, ThemeId } from '@/core/types';

export type PostTheme = ThemeId | 'menu';

export interface TierPlan {
  /** False: the scene is drawn straight to the screen and no off-screen buffer exists. */
  chain: boolean;
  /** The bright pass writes a buffer this many times smaller than the screen on each axis. */
  bloomDivisor: number;
  /** Bloom levels, the bright pass included; each level halves the one before. */
  bloomLevels: number;
  /** Anamorphic streaks: two extra passes on a small, wide buffer. */
  streaks: boolean;
  /** Multisampling of the scene buffer. */
  samples: number;
  /** Scene fetches of the radial blur / colour split loop in the composite (0: the loop is compiled out). */
  blurTaps: number;
  /** Fetches of one bloom upsample: 8 is the full tent, 4 the diagonal box. */
  upsampleTaps: 4 | 8;
  /** A faint colour split at the screen edges even when nothing is happening. */
  idleAberration: boolean;
  /** Cartoon speed lines at the screen edges while boosting. */
  speedLines: boolean;
  /** Without a chain: one blended quad over the finished picture (vignette, boost tint, flash). No buffer, no texture fetch. */
  overlay: boolean;
}

export const TIER_PLANS: Record<Quality, TierPlan> = {
  low: { chain: false, bloomDivisor: 4, bloomLevels: 0, streaks: false, samples: 0, blurTaps: 0, upsampleTaps: 4, idleAberration: false, speedLines: false, overlay: true },
  medium: { chain: true, bloomDivisor: 4, bloomLevels: 3, streaks: false, samples: 0, blurTaps: 4, upsampleTaps: 4, idleAberration: false, speedLines: true, overlay: false },
  high: { chain: true, bloomDivisor: 2, bloomLevels: 5, streaks: true, samples: 4, blurTaps: 8, upsampleTaps: 8, idleAberration: true, speedLines: true, overlay: false },
};

/**
 * The optional glow for Low: the scene goes through one buffer, a quarter-resolution bright pass,
 * one more level, and a composite with no blur loop at all (two fetches per pixel).
 */
export const LOW_GLOW_PLAN: TierPlan = {
  chain: true,
  bloomDivisor: 4,
  bloomLevels: 2,
  streaks: false,
  samples: 0,
  blurTaps: 0,
  upsampleTaps: 4,
  idleAberration: false,
  speedLines: false,
  overlay: false,
};

export interface PlanOptions {
  /** Low only: use LOW_GLOW_PLAN instead of drawing straight to the screen. */
  lowGlow?: boolean;
  /** Low only, without lowGlow: set false to skip the overlay quad as well (zero passes). */
  lowOverlay?: boolean;
  /** Overrides the multisampling of the scene buffer: one number for every tier, or per tier (for example { medium: 2 } on a desktop). */
  samples?: number | Partial<Record<Quality, number>>;
  /** False leaves the speed lines to whoever else draws them (the effects module has its own overlay). */
  speedLines?: boolean;
}

export function planFor(quality: Quality, options: PlanOptions = {}): TierPlan {
  let plan = TIER_PLANS[quality];
  if (quality === 'low') {
    if (options.lowGlow) plan = LOW_GLOW_PLAN;
    else if (options.lowOverlay === false) plan = { ...plan, overlay: false };
  }
  if (options.speedLines === false && plan.speedLines) plan = { ...plan, speedLines: false };
  const samples = typeof options.samples === 'number' ? options.samples : options.samples?.[quality];
  if (plan.chain && samples !== undefined) plan = { ...plan, samples: Math.max(0, Math.floor(samples)) };
  return plan;
}

export interface Size {
  width: number;
  height: number;
}

export interface ChainLayout {
  /** Drawing buffer, in device pixels. */
  screen: Size;
  /** Bloom buffers, largest first. Empty without a chain. */
  bloom: Size[];
  /** The two streak buffers share this size; null when the tier has no streaks. */
  streak: Size | null;
  /** Full-screen passes per frame (everything except drawing the scene itself). */
  passes: number;
  /** Cost of those passes in units of one pass over the whole screen. */
  screenAreas: number;
}

/** Below this the blur would be sampling single texels; stop adding levels. */
const MIN_LEVEL = 4;

/** Device pixels of the drawing buffer, rounded the way WebGLRenderer.setSize rounds them. */
export function bufferSize(width: number, height: number, pixelRatio: number): Size {
  const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  return { width: Math.max(1, Math.floor(width * ratio)), height: Math.max(1, Math.floor(height * ratio)) };
}

export function layoutChain(plan: TierPlan, width: number, height: number, pixelRatio: number): ChainLayout {
  const screen = bufferSize(width, height, pixelRatio);
  if (!plan.chain) return { screen, bloom: [], streak: null, passes: plan.overlay ? 1 : 0, screenAreas: plan.overlay ? 1 : 0 };
  const bloom: Size[] = [];
  let w = Math.max(1, Math.round(screen.width / plan.bloomDivisor));
  let h = Math.max(1, Math.round(screen.height / plan.bloomDivisor));
  for (let i = 0; i < plan.bloomLevels; i++) {
    bloom.push({ width: w, height: h });
    if (Math.min(w, h) < MIN_LEVEL * 2) break;
    w = Math.max(1, Math.round(w / 2));
    h = Math.max(1, Math.round(h / 2));
  }
  // Streaks are blurred sideways only: a quarter of the bloom's width is plenty, but the height
  // must stay high or the lines turn into fat bars.
  const first = bloom[0]!;
  const streak = plan.streaks && bloom.length >= 2 ? { width: Math.max(1, Math.round(first.width / 4)), height: Math.max(1, Math.round(first.height / 2)) } : null;
  // bright pass + (levels - 1) down + (levels - 1) up + two streak passes + composite
  const passes = 1 + 2 * (bloom.length - 1) + (streak ? 2 : 0) + 1;
  const area = (s: Size): number => (s.width * s.height) / (screen.width * screen.height);
  let screenAreas = 1 + area(first);
  for (let i = 1; i < bloom.length; i++) screenAreas += area(bloom[i]!) + area(bloom[i - 1]!);
  if (streak) screenAreas += 2 * area(streak);
  return { screen, bloom, streak, passes, screenAreas };
}

// ---- colour grades --------------------------------------------------------------------------------

type RGB = readonly [number, number, number];

export interface Grade {
  /** Multiplies the dark end of the picture … */
  shadows: RGB;
  /** … and this the bright end (split toning). */
  highlights: RGB;
  /** 0: none; 1: a full S-curve. */
  contrast: number;
  saturation: number;
  /** Lifts or lowers the middle of the range (1: unchanged). */
  gamma: number;
  bloom: number;
  bloomTint: RGB;
  /** How far the bloom's own colours are pushed away from grey (1: unchanged). */
  bloomSaturation: number;
  /** 0..1: how much each smaller bloom level contributes (wider halos towards 1). */
  bloomSpread: number;
  streak: number;
  streakTint: RGB;
  vignette: number;
  /** The picture's corners fade towards this colour rather than to black. */
  vignetteTint: RGB;
}

export const GRADES: Record<PostTheme, Grade> = {
  // Night city: teal in the dark, magenta in the light, deep contrast, long cool streaks.
  megacity: {
    shadows: [0.8, 1.02, 1.16],
    highlights: [1.1, 0.95, 1.08],
    contrast: 0.42,
    saturation: 1.14,
    gamma: 0.97,
    bloom: 1.45,
    bloomTint: [1.0, 0.94, 1.06],
    bloomSaturation: 1.3,
    bloomSpread: 0.72,
    streak: 0.85,
    streakTint: [0.6, 0.78, 1.3],
    vignette: 0.5,
    vignetteTint: [0.03, 0.05, 0.16],
  },
  // Station: cool and clean, hard contrast, the warmth kept for the sun side.
  orbital: {
    shadows: [0.88, 0.98, 1.14],
    highlights: [1.09, 1.02, 0.92],
    contrast: 0.5,
    saturation: 1.02,
    gamma: 1.0,
    bloom: 0.9,
    bloomTint: [1.0, 1.0, 1.0],
    bloomSaturation: 1.15,
    bloomSpread: 0.5,
    streak: 0.4,
    streakTint: [0.85, 0.95, 1.2],
    vignette: 0.42,
    vignetteTint: [0.0, 0.01, 0.04],
  },
  // Jungle: emerald in the dark, violet in the light, soft and a little hazy.
  alien: {
    shadows: [0.82, 1.12, 0.98],
    highlights: [1.08, 0.96, 1.14],
    contrast: 0.22,
    saturation: 1.18,
    gamma: 1.05,
    bloom: 1.45,
    bloomTint: [0.96, 1.04, 1.02],
    bloomSaturation: 1.35,
    bloomSpread: 0.76,
    streak: 0.25,
    streakTint: [0.7, 1.2, 0.95],
    vignette: 0.46,
    vignetteTint: [0.02, 0.1, 0.09],
  },
  // Menu: close to neutral with a little warmth.
  menu: {
    shadows: [0.98, 0.99, 1.04],
    highlights: [1.05, 1.0, 0.95],
    contrast: 0.2,
    saturation: 1.05,
    gamma: 1.0,
    bloom: 0.9,
    bloomTint: [1.0, 1.0, 1.0],
    bloomSaturation: 1.2,
    bloomSpread: 0.65,
    streak: 0.35,
    streakTint: [1.0, 0.9, 0.8],
    vignette: 0.36,
    vignetteTint: [0.02, 0.02, 0.05],
  },
};
