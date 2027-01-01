/**
 * Neon Heights: a night city — towers, billboards, streams of flying traffic.
 * PLACEHOLDER: an empty group with the theme's sky. The real scenery (design §6.7, §10) replaces
 * the body; keep the exported name.
 */
import { Group } from 'three';
import type { Scenery, SceneryContext } from '../types';

export function buildMegacityScenery(_ctx: SceneryContext): Scenery {
  return {
    group: new Group(),
    sky: { top: 0x05060f, horizon: 0x2a1458, fog: 0x0b0a22, fogDensity: 0.0035 },
    update() {},
    dispose() {},
  };
}
