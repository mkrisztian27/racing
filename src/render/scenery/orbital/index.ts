/**
 * Halo Station: the ring station, its hull and hangars, the planet below, stars.
 * PLACEHOLDER: an empty group with the theme's sky. The real scenery (design §6.7, §10) replaces
 * the body; keep the exported name.
 */
import { Group } from 'three';
import type { Scenery, SceneryContext } from '../types';

export function buildOrbitalScenery(_ctx: SceneryContext): Scenery {
  return {
    group: new Group(),
    sky: { top: 0x000005, horizon: 0x061a3a, fog: 0x02040c, fogDensity: 0.0012 },
    update() {},
    dispose() {},
  };
}
