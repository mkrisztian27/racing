/**
 * Item boxes, the roulette, using items, the entities they create and their hits
 * (design §6.2, §8.4). PLACEHOLDER: only counts box timers down; keep the exported signatures.
 */
import type { NetEvent } from '@/core/sim';
import type { World } from './world';

export function stepItems(world: World, dt: number): void {
  const timers = world.boxTimers;
  for (let i = 0; i < timers.length; i++) {
    const t = timers[i]!;
    if (t > 0) timers[i] = Math.max(0, t - dt);
  }
}

/** Handles a replicated event that belongs to this module. Returns true if it did. */
export function applyItemEvent(_world: World, _ev: NetEvent): boolean {
  return false;
}
