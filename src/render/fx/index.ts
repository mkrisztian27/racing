/**
 * Effects: item entities (bolts, seekers, mines, comet, pulse), particles (sparks, boost flames,
 * dust, hits), speed lines and screen flashes. PLACEHOLDER: nothing. The real effects (design §10)
 * replace the body; keep the factory.
 */
import type { Camera, Scene } from 'three';
import type { IWorld, SimEvent } from '@/core/sim';
import type { Quality } from '@/core/types';

export interface Effects {
  /** One-shot effects for simulation events. */
  handleEvents(events: readonly SimEvent[], world: IWorld, localKart: number): void;
  /** Per-frame update: entity visuals follow world.entities; particles advance by dt. */
  update(world: IWorld, localKart: number, alpha: number, dt: number, camera: Camera): void;
  dispose(): void;
}

export function createEffects(_scene: Scene, _quality: Quality, _reducedMotion: boolean): Effects {
  return {
    handleEvents() {},
    update() {},
    dispose() {},
  };
}
