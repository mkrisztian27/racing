/**
 * The one texture the surface shaders share: a small tileable noise generated once.
 *
 *   R  smooth value noise (two octaves)           puddles, brushing, caustics, smears
 *   G  distance to the nearest cell edge          veins, cracks (0 on the edge)
 *   B  white noise, one value per texel           grain, per-cell random numbers
 *   A  distance to the nearest cell centre        blobs (0 in the centre)
 *
 * It is mip-mapped, so anything built from it fades out with distance instead of shimmering.
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RGBAFormat, RepeatWrapping, UnsignedByteType } from 'three';

/** Cells of the cellular channels across the texture. */
export const NOISE_CELLS = 8;

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function lattice(n: number, random: () => number): Float32Array {
  const a = new Float32Array(n * n);
  for (let i = 0; i < a.length; i++) a[i] = random();
  return a;
}

/** Tileable bilinear value noise with smooth interpolation; x and y in lattice units. */
function valueNoise(grid: Float32Array, n: number, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const at = (ix: number, iy: number): number => grid[(((iy % n) + n) % n) * n + (((ix % n) + n) % n)]!;
  const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * ux;
  const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * ux;
  return a + (b - a) * uy;
}

/** RGBA bytes of the noise texture, `size` texels on a side. Deterministic. */
export function generateNoisePixels(size: number): Uint8Array {
  const random = lcg(0x5eed1e);
  const coarse = lattice(8, random);
  const fineGrid = lattice(16, random);
  const cells = NOISE_CELLS;
  const px = new Float32Array(cells * cells);
  const py = new Float32Array(cells * cells);
  for (let i = 0; i < px.length; i++) {
    px[i] = 0.15 + 0.7 * random();
    py[i] = 0.15 + 0.7 * random();
  }
  const out = new Uint8Array(size * size * 4);
  const grain = lcg(0xc0ffee);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const smooth = 0.65 * valueNoise(coarse, 8, u * 8, v * 8) + 0.35 * valueNoise(fineGrid, 16, u * 16, v * 16);
      // cellular: nearest and second-nearest feature points, wrapping at the borders
      const cx = Math.floor(u * cells);
      const cy = Math.floor(v * cells);
      let f1 = 9;
      let f2 = 9;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const gx = cx + i;
          const gy = cy + j;
          const k = (((gy % cells) + cells) % cells) * cells + (((gx % cells) + cells) % cells);
          const dx = gx + px[k]! - u * cells;
          const dy = gy + py[k]! - v * cells;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < f1) {
            f2 = f1;
            f1 = dist;
          } else if (dist < f2) f2 = dist;
        }
      }
      const o = (y * size + x) * 4;
      out[o] = Math.round(255 * Math.min(1, Math.max(0, smooth)));
      out[o + 1] = Math.round(255 * Math.min(1, (f2 - f1) * 1.1));
      out[o + 2] = Math.floor(grain() * 256);
      out[o + 3] = Math.round(255 * Math.min(1, f1 * 1.1));
    }
  }
  return out;
}

export function createNoiseTexture(size: number): DataTexture {
  const texture = new DataTexture(generateNoisePixels(size), size, size, RGBAFormat, UnsignedByteType);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}
