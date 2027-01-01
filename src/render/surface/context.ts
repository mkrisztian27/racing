/**
 * What all the surface materials of one race share: the tier, the theme colours as uniforms, the
 * noise texture, and the two numbers that change while racing (time and the motion switch).
 */
import { Color, Vector3, type IUniform, type Texture } from 'three';
import type { Quality, ThemeId } from '@/core/types';
import type { ThemePalette } from '../core/palette';
import { createNoiseTexture } from './noise';
import { surfaceDefines, surfaceTier, wrapTime, type SurfaceTier } from './tiers';

/** Unlit glowing colours are drawn this much brighter than 1 so they clip to a saturated colour and feed the bloom. */
export const GLOW_GAIN = 1.7;

export interface SurfaceOptions {
  /** Switches off strobes, flicker and fast pulses; slow animation stays. */
  reducedMotion?: boolean;
  /** Sky colours to mirror in wet and polished roads (sRGB hex). Defaults to the palette's. */
  sky?: { top: number; horizon: number };
}

export interface SurfaceContext {
  readonly theme: ThemeId;
  readonly palette: ThemePalette;
  readonly quality: Quality;
  readonly tier: SurfaceTier;
  readonly defines: Record<string, number>;
  /** Wrapped race time in seconds: the one uniform every animated material reads. */
  readonly time: IUniform<number>;
  /** 1 normally, 0 with reduced motion. */
  readonly motion: IUniform<number>;
  readonly noise: IUniform<Texture>;
  readonly skyTop: IUniform<Color>;
  readonly skyHorizon: IUniform<Color>;
  /** Sun direction in VIEW space (x right, y the camera's up, z towards the viewer). */
  readonly sunView: IUniform<Vector3>;
  /** Palette colours as linear uniforms, created on first use and shared. */
  color(hex: number): IUniform<Color>;
  setTime(time: number): void;
  dispose(): void;
}

export function createSurfaceContext(theme: ThemeId, palette: ThemePalette, quality: Quality, options: SurfaceOptions = {}): SurfaceContext {
  const tier = surfaceTier(quality);
  const texture = createNoiseTexture(tier.noiseSize);
  const colors = new Map<number, IUniform<Color>>();
  const time: IUniform<number> = { value: 0 };
  // Lit from the camera's "above" like the rest of the scene, never from world +Y: the light is
  // given in view space so a road inside the ring is shaded exactly like a flat street.
  const [sx, sy, sz] = palette.sunDir;
  return {
    theme,
    palette,
    quality,
    tier,
    defines: surfaceDefines(theme, quality),
    time,
    motion: { value: options.reducedMotion ? 0 : 1 },
    noise: { value: texture },
    skyTop: { value: new Color(options.sky?.top ?? palette.skyTop) },
    skyHorizon: { value: new Color(options.sky?.horizon ?? palette.skyHorizon) },
    sunView: { value: new Vector3(sx, sy, sz).normalize() },
    color(hex) {
      let u = colors.get(hex);
      if (!u) {
        u = { value: new Color(hex) };
        colors.set(hex, u);
      }
      return u;
    },
    setTime(t) {
      time.value = wrapTime(t);
    },
    dispose() {
      texture.dispose();
      colors.clear();
    },
  };
}
