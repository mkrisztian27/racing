/**
 * Scenery: everything around the road (skyline, station hull, jungle …) per theme.
 * PLACEHOLDER: an empty group. The real builders live in scenery/<theme>/ and are registered here.
 */
import { Group, type Camera } from 'three';
import type { TrackRuntime } from '@/core/track';
import type { Quality } from '@/core/types';

export interface SceneryContext {
  track: TrackRuntime;
  quality: Quality;
}

export interface Scenery {
  readonly group: Group;
  /** Sky colours and fog for this theme, applied by the renderer. */
  readonly sky: { top: number; horizon: number; fog: number; fogDensity: number };
  /** Ambient animation (traffic, drones, swaying plants). `time` is race time in seconds. */
  update(time: number, dt: number, camera: Camera): void;
  dispose(): void;
}

export function buildScenery(_ctx: SceneryContext): Scenery {
  return {
    group: new Group(),
    sky: { top: 0x070a1a, horizon: 0x1a1140, fog: 0x0a0d24, fogDensity: 0.004 },
    update() {},
    dispose() {},
  };
}
