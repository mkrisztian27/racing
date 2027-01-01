/**
 * Colours per theme. Everything the track mesh, the sky and the lights need to make the three
 * worlds read differently at a glance, even with no scenery around the road.
 * All values are sRGB hex; convert with `linear()` before writing vertex colours.
 */
import type { ThemeId } from '@/core/types';

export interface ThemePalette {
  road: number;
  /** Second road tone for the long bands that give a sense of speed. */
  roadAlt: number;
  shoulder: number;
  rough: number;
  /** Painted lines, chevrons, grid boxes. */
  line: number;
  /** Neon along the left / right wall tops. */
  glowL: number;
  glowR: number;
  /** Open-edge kerbs: a warning colour, you can fall here. */
  kerb: number;
  wall: number;
  /** Underside of the road, posts, gantries. */
  body: number;
  tunnel: number;
  glass: number;
  boost: number;
  hazard: number;
  skyTop: number;
  skyHorizon: number;
  skyBottom: number;
  fog: number;
  fogDensity: number;
  /** 0..1, how many stars. */
  stars: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sun: number;
  sunIntensity: number;
  sunDir: readonly [number, number, number];
}

export const PALETTES: Record<ThemeId, ThemePalette> = {
  megacity: {
    road: 0x252c5a,
    roadAlt: 0x303a74,
    shoulder: 0x3a2a63,
    rough: 0x4a3a2c,
    line: 0xe8f4ff,
    glowL: 0xff3fd2,
    glowR: 0x22e6ff,
    kerb: 0xffb020,
    wall: 0x5560c8,
    body: 0x2c3270,
    tunnel: 0x343a80,
    glass: 0x66e0ff,
    boost: 0xffd23f,
    hazard: 0xff4d6d,
    skyTop: 0x04051a,
    skyHorizon: 0xb8329a,
    skyBottom: 0x120a38,
    fog: 0x1a1245,
    fogDensity: 0.0032,
    stars: 0.35,
    hemiSky: 0x8fb4ff,
    hemiGround: 0x3a1455,
    hemiIntensity: 2.6,
    sun: 0xffc8f0,
    sunIntensity: 2.6,
    sunDir: [0.35, 0.8, 0.45],
  },
  orbital: {
    road: 0x27384f,
    roadAlt: 0x31465f,
    shoulder: 0x4a5668,
    rough: 0x5b5346,
    line: 0xffffff,
    glowL: 0x4dd2ff,
    glowR: 0xffa53d,
    kerb: 0xff5a3d,
    wall: 0xa9b8cc,
    body: 0x46566e,
    tunnel: 0x55667e,
    glass: 0x9ad8ff,
    boost: 0x7dff6b,
    hazard: 0xff4d4d,
    skyTop: 0x010208,
    skyHorizon: 0x123a6e,
    skyBottom: 0x02040c,
    fog: 0x050a18,
    fogDensity: 0.0012,
    stars: 1,
    hemiSky: 0xcfe6ff,
    hemiGround: 0x20304a,
    hemiIntensity: 2.2,
    sun: 0xffffff,
    sunIntensity: 3.2,
    sunDir: [-0.5, 0.6, 0.3],
  },
  alien: {
    road: 0x1f3a3a,
    roadAlt: 0x27494a,
    shoulder: 0x2f5a3a,
    rough: 0x5a4a2a,
    line: 0xf2ffd8,
    glowL: 0x8dff4a,
    glowR: 0xc77dff,
    kerb: 0xff7a3d,
    wall: 0x7a5cc0,
    body: 0x2c4a52,
    tunnel: 0x3a3068,
    glass: 0x7dffd0,
    boost: 0xff4fd8,
    hazard: 0xffe14d,
    skyTop: 0x0a0a2a,
    skyHorizon: 0x22b894,
    skyBottom: 0x0a2420,
    fog: 0x0f3a3a,
    fogDensity: 0.0042,
    stars: 0.6,
    hemiSky: 0x9fffe0,
    hemiGround: 0x2a1a4a,
    hemiIntensity: 2.6,
    sun: 0xd8c8ff,
    sunIntensity: 2.4,
    sunDir: [0.2, 0.7, -0.6],
  },
};

function channel(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** sRGB hex → linear RGB triple (what vertex colours must hold), optionally brightened. */
export function linear(hex: number, gain = 1): [number, number, number] {
  return [channel((hex >> 16) & 255) * gain, channel((hex >> 8) & 255) * gain, channel(hex & 255) * gain];
}

/** Luma at which a neon colour is held: a hair over the bloom threshold of the High tier (1.0). */
export const NEON_LUMA = 1.05;

/**
 * A neon colour for unlit, glowing geometry: brightened by `gain`, but no further than a luma
 * just over the bloom threshold. Without the limit a bright green glows a third harder than a
 * cyan of the same gain and smears a whole wall across the picture.
 */
export function neon(hex: number, gain = 1.7): [number, number, number] {
  const c = linear(hex);
  const g = Math.min(gain, NEON_LUMA / Math.max(luma(c), 1e-3));
  return [c[0] * g, c[1] * g, c[2] * g];
}

/** Relative luminance of a linear colour, with the weights the bloom's bright-pass uses. */
export function luma(c: readonly [number, number, number]): number {
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
