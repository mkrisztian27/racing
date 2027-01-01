/**
 * Glowmoss Canyon: a glowing twilight jungle — giant mushrooms, crystals, vines, a colossal creature.
 * PLACEHOLDER: an empty group with the theme's sky. The real scenery (design §6.7, §10) replaces
 * the body; keep the exported name.
 */
import { Group } from 'three';
import type { Scenery, SceneryContext } from '../types';

export function buildAlienScenery(_ctx: SceneryContext): Scenery {
  return {
    group: new Group(),
    sky: { top: 0x061320, horizon: 0x1d4a4a, fog: 0x0a2226, fogDensity: 0.005 },
    update() {},
    dispose() {},
  };
}
