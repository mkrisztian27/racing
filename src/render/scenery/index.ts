/** Scenery: everything around the road, built per theme. The renderer calls buildScenery(). */
import { buildAlienScenery } from './alien';
import { buildMegacityScenery } from './megacity';
import { buildOrbitalScenery } from './orbital';
import type { Scenery, SceneryContext } from './types';

export type { Scenery, SceneryContext } from './types';

export function buildScenery(ctx: SceneryContext): Scenery {
  switch (ctx.track.def.theme) {
    case 'megacity':
      return buildMegacityScenery(ctx);
    case 'orbital':
      return buildOrbitalScenery(ctx);
    case 'alien':
      return buildAlienScenery(ctx);
  }
}
