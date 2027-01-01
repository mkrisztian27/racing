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
import type { TrackRuntime } from '@/core/track';
import type { SpeedClass } from '@/core/types';
import { drive } from './ai/driver';
import { gateGroups } from './ai/gates';
import { onRunUp } from './ai/jumps';
import { bakedTrack } from './ai/line';
import { aiMemory } from './ai/memory';
import { speedProfiles } from './ai/profile';
import { shortcuts } from './ai/shortcut';
import { TOP_SPEED } from './tuning';
import type { World } from './world';

/**
 * Race set-up: works out everything the drivers know about a track before the race starts (the
 * racing line, the speed profiles of this speed class, what each shortcut saves, the doors, the
 * run-ups to the jumps). All of it is cached on the track, so a second race costs nothing. Left
 * to first use, the whole of it (20-65 ms) landed in the tick of GO, or in the tick a driver
 * took over a kart mid-race.
 */
export function prepareDrivers(track: TrackRuntime, speed: SpeedClass): void {
  const vmax = TOP_SPEED[speed];
  bakedTrack(track);
  speedProfiles(track, vmax);
  shortcuts(track, vmax);
  gateGroups(track);
  onRunUp(track, 0, 0);
}

/** Fills `out` with this tick's input for an 'ai' kart. */
export function aiInput(world: World, k: KartState, out: InputState): void {
  drive(world, k, aiMemory(world, k), out);
}
