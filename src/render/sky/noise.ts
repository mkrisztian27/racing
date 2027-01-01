/**
 * One small tileable noise texture shared by every animated sky layer (clouds, mist, aurora, the
 * moons' surfaces). Generated once on the CPU; the live shaders only ever sample it.
 *   R, G  two independent soft fields, 4 cells across   (aurora ribbons, cloud shapes)
 *   B     fine grain, 16 cells across                    (aurora rays, detail)
 *   A     3-octave cloud noise, 6 cells across           (clouds, mist, maria)
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three';
import { makeRandom } from './random';

export const NOISE_SIZE = 128;

/** Value noise on a lattice that repeats every `period` cells. */
function lattice(period: number, random: () => number): (x: number, y: number) => number {
  const values = new Float32Array(period * period);
  for (let i = 0; i < values.length; i++) values[i] = random();
  const at = (ix: number, iy: number): number => values[(((iy % period) + period) % period) * period + (((ix % period) + period) % period)]!;
  return (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let fx = x - ix;
    let fy = y - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * fx;
    const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * fx;
    return a + (b - a) * fy;
  };
}

/** Tileable fractal noise: `octaves` layers starting at `period` cells across the texture. */
function fractal(period: number, octaves: number, random: () => number): (u: number, v: number) => number {
  const layers: ((x: number, y: number) => number)[] = [];
  for (let o = 0; o < octaves; o++) layers.push(lattice(period << o, random));
  return (u, v) => {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      const p = period << o;
      sum += amp * layers[o]!(u * p, v * p);
      norm += amp;
      amp *= 0.5;
    }
    return sum / norm;
  };
}

/** The texel data, RGBA8, `NOISE_SIZE` square. The same for every seed: only the sky paintings vary. */
export function makeNoiseData(size = NOISE_SIZE): Uint8Array {
  const random = makeRandom(0x5eed1e55);
  const r = fractal(4, 2, random);
  const g = fractal(4, 2, random);
  const b = fractal(16, 1, random);
  const a = fractal(6, 3, random);
  const data = new Uint8Array(size * size * 4);
  // stretch each channel to the full 0..255 range so thresholds in the shaders mean the same thing
  const fields = [r, g, b, a];
  const raw = new Float32Array(size * size);
  for (let c = 0; c < 4; c++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = fields[c]!(x / size, y / size);
        raw[y * size + x] = v;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    const span = hi - lo || 1;
    for (let i = 0; i < raw.length; i++) data[i * 4 + c] = Math.round(((raw[i]! - lo) / span) * 255);
  }
  return data;
}

let shared: DataTexture | null = null;
let users = 0;

/** Takes a reference to the shared noise texture (created on first use). */
export function acquireNoise(): DataTexture {
  if (!shared) {
    shared = new DataTexture(makeNoiseData(), NOISE_SIZE, NOISE_SIZE, RGBAFormat, UnsignedByteType);
    shared.wrapS = shared.wrapT = RepeatWrapping;
    shared.magFilter = LinearFilter;
    shared.minFilter = LinearMipmapLinearFilter;
    shared.generateMipmaps = true;
    shared.needsUpdate = true;
  }
  users++;
  return shared;
}

/** Gives the reference back; the texture is freed when the last sky lets go. */
export function releaseNoise(): void {
  if (users > 0) users--;
  if (users === 0 && shared) {
    shared.dispose();
    shared = null;
  }
}

/** For tests: how many skies hold the shared texture. */
export function noiseUsers(): number {
  return users;
}
