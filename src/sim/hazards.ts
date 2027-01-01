/**
 * Track features that act on karts: boost pads, pillars, sweepers, gates and geysers
 * (design §6.7, §8.4). Where the moving ones are comes from core/hazards.ts (pure functions of
 * race time). PLACEHOLDER: does nothing yet; keep the exported signatures.
 */
import type { NetEvent } from '@/core/sim';
import type { World } from './world';

/** Applies every feature to the karts this device owns. */
export function stepHazards(_world: World, _dt: number): void {}

/** Handles a replicated event that belongs to this module. Returns true if it did. */
export function applyHazardEvent(_world: World, _ev: NetEvent): boolean {
  return false;
}
