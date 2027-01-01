/**
 * Computer drivers. PLACEHOLDER: full throttle, holding a lane. The real driver (design §6.3)
 * replaces the body; keep the exported signature. Per-kart memory can live in world.scratch[k.id].
 */
import type { InputState } from '@/core/input';
import { clamp } from '@/core/math';
import type { KartState } from '@/core/sim';
import type { World } from './world';

/** Fills `out` with this tick's input for an 'ai' kart. */
export function aiInput(world: World, k: KartState, out: InputState): void {
  const lane = ((k.id % 4) - 1.5) * 2.2;
  out.steer = clamp((lane - k.at.d) * 0.4, -1, 1);
  out.throttle = world.phase === 'countdown' ? 0 : 0.9 + (k.id % 3) * 0.05;
  out.brake = 0;
  out.drift = false;
  out.item = false;
  out.lookBack = false;
}
