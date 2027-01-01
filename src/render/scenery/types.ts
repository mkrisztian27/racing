/** What a theme's scenery builder receives and returns. */
import type { Camera, Group } from 'three';
import type { TrackRuntime } from '@/core/track';
import type { Quality } from '@/core/types';

export interface SceneryContext {
  track: TrackRuntime;
  quality: Quality;
  /** The player's choice in Settings; left out, the system's own setting decides. */
  reducedMotion?: boolean;
}

export interface Scenery {
  readonly group: Group;
  /** Sky colours and fog for this theme, applied by the renderer. */
  readonly sky: { top: number; horizon: number; fog: number; fogDensity: number };
  /** Ambient animation (traffic, drones, swaying plants). `time` is race time in seconds. */
  update(time: number, dt: number, camera: Camera): void;
  dispose(): void;
}
