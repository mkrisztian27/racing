/**
 * The surface kit: every material of the track for one race, owned in one place. One update per
 * frame, one dispose. Its fields have the names of TrackMaterials (track/materials.ts), so the
 * track renderer can take a kit where it took those.
 */
import type { IUniform, ShaderMaterial } from 'three';
import type { Quality, ThemeId } from '@/core/types';
import type { ThemePalette } from '../core/palette';
import { createSurfaceContext, type SurfaceContext, type SurfaceOptions } from './context';
import { createPadMaterial } from './pads';
import { createRoadMaterials } from './road';
import { createStructureMaterials } from './structure';
import type { SurfaceTier } from './tiers';

export interface SurfaceKit {
  readonly ctx: SurfaceContext;
  readonly tier: SurfaceTier;
  readonly road: ShaderMaterial;
  readonly roadBranch: ShaderMaterial;
  /** Walls, tunnel shells, the slab under the road, pillars, gantries. */
  readonly body: ShaderMaterial;
  /** Wall-top strips, kerbs, tunnel lights, hoops. */
  readonly neon: ShaderMaterial;
  readonly glass: ShaderMaterial;
  /** Paint on the road. */
  readonly decal: ShaderMaterial;
  readonly pads: ShaderMaterial;
  /** The wrapped time uniform shared by every material. Set it through update(). */
  readonly time: IUniform<number>;
  /** Once per frame, with race time in seconds (negative during the countdown is fine). */
  update(time: number, dt: number): void;
  /** Live switch: strobes, flicker and fast pulses off. */
  setReducedMotion(on: boolean): void;
  /** Sky colours mirrored by the road (sRGB hex), for when the scenery brings its own sky. */
  setSky(top: number, horizon: number): void;
  dispose(): void;
}

export function createSurfaceKit(theme: ThemeId, palette: ThemePalette, quality: Quality, options: SurfaceOptions = {}): SurfaceKit {
  const ctx = createSurfaceContext(theme, palette, quality, options);
  const { road, roadBranch } = createRoadMaterials(ctx);
  const { body, neon, glass, decal } = createStructureMaterials(ctx);
  const pads = createPadMaterial(ctx);
  const all = [road, roadBranch, body, neon, glass, decal, pads];
  let disposed = false;
  return {
    ctx,
    tier: ctx.tier,
    road,
    roadBranch,
    body,
    neon,
    glass,
    decal,
    pads,
    time: ctx.time,
    update(time) {
      ctx.setTime(time);
    },
    setReducedMotion(on) {
      ctx.motion.value = on ? 0 : 1;
    },
    setSky(top, horizon) {
      ctx.skyTop.value.set(top);
      ctx.skyHorizon.value.set(horizon);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const m of all) m.dispose();
      ctx.dispose();
    },
  };
}
