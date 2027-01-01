/** What the hazards remember about each kart between ticks. Lives in world.scratch (per world). */
import { vec3, type Vec3 } from '@/core/math';
import type { KartState } from '@/core/sim';
import type { World } from '../world';

export interface HazardMemory {
  /** False until the kart has been seen on the previous tick (first tick, after a rescue, after a hand-over). */
  valid: boolean;
  /** Where the kart was when the hazards last finished with it. */
  prev: Vec3;
  /** Per feature index: true while the kart is still on a pad that already boosted it. */
  onPad: boolean[];
  /** Per feature index: the eruption (cycle number) that last threw the kart. */
  thrownBy: number[];
}

const KEY = 'hazards';

export function memoryFor(world: World, k: KartState): HazardMemory {
  const slot = world.scratch[k.id]!;
  let mem = slot[KEY] as HazardMemory | undefined;
  if (!mem) {
    mem = { valid: false, prev: vec3(), onPad: [], thrownBy: [] };
    slot[KEY] = mem;
  }
  return mem;
}

/** Forgets a kart that was not handled this tick, so nothing is swept from a stale position. */
export function forget(mem: HazardMemory): void {
  if (!mem.valid) return;
  mem.valid = false;
  mem.onPad.length = 0;
}
