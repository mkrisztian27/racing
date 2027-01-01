/**
 * Track features that act on karts: boost pads, pillars, sweepers, gates and geysers
 * (design §6.7, §8.4). Where the moving ones are comes from core/hazards.ts (pure functions of
 * race time), so every device works them out alike and nothing here is replicated: each device
 * applies the features to the karts it owns, and the results travel with those karts' own state
 * and hit events.
 */
import { copy, distanceSq, isFiniteVec } from '@/core/math';
import type { KartState, NetEvent } from '@/core/sim';
import type {
  BoostPadRuntime,
  GateRuntime,
  GeyserRuntime,
  PillarRuntime,
  SweeperRuntime,
} from '@/core/track';
import { sitesFor, toLocal, type Local, type Site } from './hazards/geometry';
import { forget, memoryFor, type HazardMemory } from './hazards/memory';
import { collideGate, collidePillar } from './hazards/solid';
import { touchGeyser, touchPad, touchSweeper } from './hazards/triggers';
import { HAZARD } from './hazards/tuning';
import type { World } from './world';

const prev: Local = { x: 0, y: 0, z: 0 };
const cur: Local = { x: 0, y: 0, z: 0 };

/** Applies every feature to the karts this device owns. */
export function stepHazards(world: World, _dt: number): void {
  const sites = sitesFor(world.track);
  if (sites.length === 0) return;
  for (const k of world.karts) {
    const mem = memoryFor(world, k);
    // Karts simulated elsewhere are their owner's business; a kart being carried back is not on the road.
    if (!world.owns(k) || k.respawnT > 0 || !isFiniteVec(k.pos) || !isFiniteVec(k.vel)) {
      forget(mem);
      continue;
    }
    const hasPrev = mem.valid && distanceSq(mem.prev, k.pos) <= HAZARD.maxStep * HAZARD.maxStep;
    for (const site of sites) {
      if (distanceSq(site.p, k.pos) > site.reachSq) {
        if (site.feature.type === 'boostPad') mem.onPad[site.index] = false;
        continue;
      }
      applySite(world, k, site, mem, hasPrev);
    }
    copy(mem.prev, k.pos);
    mem.valid = true;
  }
}

function applySite(world: World, k: KartState, site: Site, mem: HazardMemory, hasPrev: boolean): void {
  // Read the position afresh for every feature: an earlier one may have moved the kart.
  toLocal(site, k.pos, cur);
  switch (site.feature.type) {
    case 'boostPad':
      touchPad(world, k, site as Site<BoostPadRuntime>, cur, mem);
      break;
    case 'pillar':
      collidePillar(
        world,
        k,
        site as Site<PillarRuntime>,
        hasPrev ? toLocal(site, mem.prev, prev) : cur,
        cur,
      );
      break;
    case 'sweeper':
      touchSweeper(world, k, site as Site<SweeperRuntime>, cur);
      break;
    case 'gate':
      collideGate(world, k, site as Site<GateRuntime>, hasPrev ? toLocal(site, mem.prev, prev) : cur, cur);
      break;
    case 'geyser':
      touchGeyser(world, k, site as Site<GeyserRuntime>, cur, mem);
      break;
  }
}

/**
 * Handles a replicated event that belongs to this module. Returns true if it did.
 * There are none: features are worked out from race time on every device.
 */
export function applyHazardEvent(_world: World, _ev: NetEvent): boolean {
  return false;
}
