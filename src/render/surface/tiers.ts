/**
 * What each quality tier of the surface shaders costs. Pure data and small helpers (no Three.js),
 * so the choices are unit-tested.
 *
 * The tier is compiled into every shader with `#define SURF_TIER`, so the cheap path is a really
 * different program and not a branch: on Low the road is one texture fetch and a few smoothsteps.
 */
import type { Quality, ThemeId } from '@/core/types';

export type SurfaceLevel = 0 | 1 | 2;

export interface SurfaceTier {
  quality: Quality;
  /** Value of SURF_TIER in the shaders. */
  level: SurfaceLevel;
  /** Side of the shared noise texture in texels. */
  noiseSize: 64 | 128;
  /** Texture fetches per road pixel, per theme (megacity, orbital, alien): the budget the shaders are written to. */
  roadTaps: readonly [number, number, number];
  /** View-dependent shading on the road (fresnel sheen, sun streak). */
  roadReflections: boolean;
  /** Rain ripples, rivets, spores, drifting motes. */
  roadMicroDetail: boolean;
  /** Panel plates and light slits on walls and tunnel shells. */
  wallPanels: boolean;
  /** Fresnel and a moving highlight on glass. */
  glassFresnel: boolean;
  /** Scanlines and view-dependent colour on item boxes. */
  boxHologram: boolean;
  /** Triangles of one item box (shell plus glyph card). */
  boxTriangles: number;
  /** Second chevron layer and energy shimmer on boost pads. */
  padLayers: 1 | 2;
  /** Segments round a geyser column. */
  columnSegments: number;
}

export const SURFACE_TIERS: Record<Quality, SurfaceTier> = {
  low: {
    quality: 'low',
    level: 0,
    noiseSize: 64,
    roadTaps: [1, 1, 1],
    roadReflections: false,
    roadMicroDetail: false,
    wallPanels: false,
    glassFresnel: false,
    boxHologram: false,
    boxTriangles: 14,
    padLayers: 1,
    columnSegments: 8,
  },
  medium: {
    quality: 'medium',
    level: 1,
    noiseSize: 128,
    roadTaps: [5, 4, 5],
    roadReflections: true,
    roadMicroDetail: false,
    wallPanels: true,
    glassFresnel: true,
    boxHologram: true,
    boxTriangles: 14,
    padLayers: 2,
    columnSegments: 12,
  },
  high: {
    quality: 'high',
    level: 2,
    noiseSize: 128,
    roadTaps: [7, 5, 7],
    roadReflections: true,
    roadMicroDetail: true,
    wallPanels: true,
    glassFresnel: true,
    boxHologram: true,
    boxTriangles: 14,
    padLayers: 2,
    columnSegments: 16,
  },
};

export function surfaceTier(quality: Quality): SurfaceTier {
  return SURFACE_TIERS[quality] ?? SURFACE_TIERS.low;
}

const THEME_INDEX: Record<ThemeId, 0 | 1 | 2> = { megacity: 0, orbital: 1, alien: 2 };

export function themeIndex(theme: ThemeId): 0 | 1 | 2 {
  return THEME_INDEX[theme] ?? 0;
}

/** The `defines` every surface material is compiled with. */
export function surfaceDefines(theme: ThemeId, quality: Quality): Record<string, number> {
  const tier = surfaceTier(quality);
  return { SURF_TIER: tier.level, SURF_THEME: themeIndex(theme), NOISE_SIZE: tier.noiseSize };
}

/** Shader time wraps here. Every rate in the shaders is a multiple of 0.001 Hz, so the wrap is seamless. */
export const TIME_WRAP = 1000;

/** Race time (may be negative during the countdown) folded into [0, TIME_WRAP). */
export function wrapTime(time: number): number {
  if (!Number.isFinite(time)) return 0;
  const t = time % TIME_WRAP;
  return t < 0 ? t + TIME_WRAP : t;
}

/**
 * Finds every use of the time uniform in a shader and returns the rates it is multiplied by.
 * Throws when time is used in any other way: the wrap is only seamless for `uTime * <rate>` inside
 * a periodic function, with the rate a multiple of 0.001.
 */
export function timeRates(source: string): number[] {
  const code = source.replace(/\/\/[^\n]*/g, '');
  const uses = code.match(/\buTime\b/g)?.length ?? 0;
  const declared = code.match(/uniform\s+highp\s+float\s+uTime\s*;/g)?.length ?? 0;
  const rates: number[] = [];
  const pattern = /\buTime\s*\*\s*([0-9]+(?:\.[0-9]+)?)/g;
  for (let m = pattern.exec(code); m !== null; m = pattern.exec(code)) rates.push(Number(m[1]));
  if (uses !== declared + rates.length) throw new Error('uTime is used outside the form "uTime * <rate>"');
  return rates;
}

/** True when a rate keeps a periodic function seamless across the time wrap. */
export function rateIsSeamless(rate: number): boolean {
  const cycles = rate * TIME_WRAP;
  return Math.abs(cycles - Math.round(cycles)) < 1e-6;
}
