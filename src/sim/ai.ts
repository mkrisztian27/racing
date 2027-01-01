/**
 * Computer drivers (design §6.3). They drive the same kart through the same inputs as a person:
 * this module only fills an InputState. The work is in sim/ai/:
 *   line.ts       racing line, its curvature and the drift zones, baked once per track
 *   profile.ts    target speeds with a braking pass
 *   route.ts      distances along the road across shortcut junctions
 *   awareness.ts  hazards, traffic and the rubber band
 *   use-items.ts  when to press the item button
 *   driver.ts     the controller that puts it together
 * Each driver's memory lives in world.scratch[kart].ai; its randomness is forked from world.rng.
 */
import type { InputState } from '@/core/input';
import type { KartState } from '@/core/sim';
import { drive } from './ai/driver';
import { aiMemory } from './ai/memory';
import type { World } from './world';

/** Fills `out` with this tick's input for an 'ai' kart. */
export function aiInput(world: World, k: KartState, out: InputState): void {
  drive(world, k, aiMemory(world, k), out);
}
