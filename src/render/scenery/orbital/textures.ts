/** Small textures generated in code (no canvas, so they can also be built in Node tests). */
import { DataTexture, LinearFilter, RepeatWrapping, RGBAFormat, SRGBColorSpace, UnsignedByteType } from 'three';
import type { Rng } from '@/core/rng';

function texture(data: Uint8Array, w: number, h: number, srgb: boolean): DataTexture {
  const t = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  t.magFilter = LinearFilter;
  t.minFilter = LinearFilter;
  if (srgb) t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Smooth value noise that repeats every `period` units in x. */
function makeNoise(rng: Rng): (x: number, y: number, period: number) => number {
  const N = 64;
  const table = new Float32Array(N * N);
  for (let i = 0; i < table.length; i++) table[i] = rng.next();
  const cell = (ix: number, iy: number, period: number): number => table[(((iy % N) + N) % N) * N + ((((ix % period) + period) % period) % N)]!;
  return (x, y, period) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = cell(ix, iy, period);
    const b = cell(ix + 1, iy, period);
    const c = cell(ix, iy + 1, period);
    const d = cell(ix + 1, iy + 1, period);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
}

type Rgb = readonly [number, number, number];
const DEEP: Rgb = [18, 74, 176];
const OCEAN: Rgb = [28, 116, 214];
const SHALLOW: Rgb = [64, 186, 226];
const LAND: Rgb = [46, 160, 118];
const HILLS: Rgb = [112, 198, 112];
const DUNES: Rgb = [206, 186, 120];
const ICE: Rgb = [232, 244, 255];
const CLOUD: Rgb = [246, 250, 255];

/**
 * The planet's surface: flat-coloured oceans and continents in a few posterised tones. With
 * `clouds` the cloud bands are painted straight in (the cheap tier has no separate cloud shell).
 */
export function planetTexture(rng: Rng, clouds: boolean): DataTexture {
  const W = 256;
  const H = 128;
  const noise = makeNoise(rng);
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const v = y / H;
    const pole = Math.abs(v - 0.5) * 2;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const n = noise(u * 6, v * 5, 6) * 0.55 + noise(u * 12, v * 10 + 7, 12) * 0.3 + noise(u * 24, v * 20 + 3, 24) * 0.15;
      let c: Rgb = n < 0.4 ? DEEP : n < 0.48 ? OCEAN : n < 0.51 ? SHALLOW : n < 0.58 ? LAND : n < 0.64 ? HILLS : DUNES;
      if (pole + (n - 0.5) * 0.5 > 0.86) c = ICE;
      if (clouds && cloudAmount(noise, u, v) > 0.5) c = CLOUD;
      data.set([c[0], c[1], c[2], 255], (y * W + x) * 4);
    }
  }
  const t = texture(data, W, H, true);
  t.wrapS = RepeatWrapping;
  return t;
}

/** Streaky bands that follow the latitude lines, with a little swirl. */
function cloudAmount(noise: (x: number, y: number, period: number) => number, u: number, v: number): number {
  const swirl = noise(u * 4, v * 6 + 11, 4) - 0.5;
  const streak = noise(u * 8, v * 18 + swirl * 6 + 40, 8) * 0.65 + noise(u * 16, v * 36 + 90, 16) * 0.35;
  const band = 0.5 + 0.5 * Math.sin(v * 22 + swirl * 5);
  return streak * 0.75 + band * 0.25 - 0.08;
}

/** White cloud bands on a transparent background, for the shell that turns over the planet. */
export function cloudTexture(rng: Rng): DataTexture {
  const W = 256;
  const H = 128;
  const noise = makeNoise(rng);
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const a = cloudAmount(noise, x / W, y / H);
      data.set([CLOUD[0], CLOUD[1], CLOUD[2], a > 0.52 ? 235 : a > 0.49 ? 120 : 0], (y * W + x) * 4);
    }
  }
  const t = texture(data, W, H, true);
  t.wrapS = RepeatWrapping;
  return t;
}

/** A soft round glow for additive sprites: the sun, its streaks, engine flares. */
export function glowTexture(): DataTexture {
  const S = 64;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const r = Math.hypot(x - (S - 1) / 2, y - (S - 1) / 2) / (S / 2);
      const g = Math.max(0, 1 - r);
      const value = Math.round(255 * Math.min(1, g * g * 1.1 + (r < 0.16 ? 1 : 0)));
      data.set([value, value, value, 255], (y * S + x) * 4);
    }
  }
  return texture(data, S, S, false);
}

/** The atmosphere: a thin bright ring at 0.8 of the texture radius that fades outward into space. */
export const RIM_EDGE = 0.8;
export function rimTexture(): DataTexture {
  const S = 128;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const r = Math.hypot(x - (S - 1) / 2, y - (S - 1) / 2) / (S / 2) / RIM_EDGE;
      const g = r < 1 ? Math.exp((r - 1) * 34) : Math.exp((1 - r) * 22);
      data.set([Math.round(70 * g), Math.round(170 * g), Math.round(255 * g), 255], (y * S + x) * 4);
    }
  }
  return texture(data, S, S, false);
}

/** One bright pulse with a tail; scrolled along u it makes a row of lamps light up in turn. */
export function chaseTexture(): DataTexture {
  const W = 64;
  const data = new Uint8Array(W * 4);
  for (let x = 0; x < W; x++) {
    const t = x / W;
    // brightest at the end of the texture, so the tail trails behind the pulse as it moves up u
    const value = Math.round(255 * (0.16 + 0.84 * Math.exp(-(1 - t) * 7)));
    data.set([value, value, value, 255], x * 4);
  }
  const t = texture(data, W, 1, false);
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  return t;
}

/** Scan lines for force fields and holograms, scrolled along v. */
export function fieldTexture(): DataTexture {
  const W = 4;
  const H = 64;
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const line = y % 8 < 2 ? 0.55 : 0.2;
    const sweep = Math.exp(-((y - 40) * (y - 40)) / 30) * 0.45;
    const value = Math.round(255 * Math.min(1, line + sweep));
    for (let x = 0; x < W; x++) data.set([value, value, value, 255], (y * W + x) * 4);
  }
  const t = texture(data, W, H, false);
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  return t;
}
