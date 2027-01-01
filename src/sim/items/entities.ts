/** Creating, finding and removing the things items put into the world. */
import { clamp, clone, copy, vec3, wrap } from '@/core/math';
import type { EntityKind, EntityState } from '@/core/sim';
import type { TrackPos, TrackRuntime } from '@/core/track';
import { ITEMS } from '../tuning-items';
import type { World } from '../world';
import { itemsState } from './state';

/** Age at which a comet lands. */
export const COMET_IMPACT_AGE = ITEMS.cometTrack + ITEMS.cometLock;

const TTL: Record<EntityKind, number> = {
  bolt: ITEMS.boltTtl,
  seeker: ITEMS.seekerTtl,
  mine: ITEMS.mineTtl,
  comet: COMET_IMPACT_AGE + ITEMS.cometLinger,
  pulse: ITEMS.pulseTime,
};

const RADIUS: Record<EntityKind, number> = {
  bolt: ITEMS.boltRadius,
  seeker: ITEMS.seekerRadius,
  mine: ITEMS.mineRadius,
  comet: ITEMS.cometRadius,
  pulse: ITEMS.pulseRadius,
};

export type GoneWhy = 'hit' | 'expired' | 'blocked';

export function ttlOf(kind: EntityKind): number {
  return TTL[kind];
}

/** Brings s back onto the ribbon: wrapped on the closed main ribbon, clamped on a shortcut. */
export function normalizeS(track: TrackRuntime, ribbon: number, s: number): number {
  const rb = track.ribbons[ribbon];
  if (!rb) return 0;
  return rb.closed ? wrap(s, rb.length) : clamp(s, 0, rb.length);
}

export function findEntity(world: World, id: number): EntityState | undefined {
  for (const e of world.entities) if (e.id === id) return e;
  return undefined;
}

export function cometActive(world: World): boolean {
  for (const e of world.entities) if (e.kind === 'comet') return true;
  return false;
}

export function refreshPos(track: TrackRuntime, e: EntityState): void {
  track.toWorld(e.at.ribbon, e.at.s, e.at.d, e.at.h, e.pos);
}

/**
 * Adds an entity to the world and announces it. Returns null if one with this id already exists
 * (an event echoed back to the device that created it).
 */
export function createEntity(
  world: World,
  kind: EntityKind,
  id: number,
  owner: number,
  at: TrackPos,
  vs: number,
  vd: number,
  target: number,
): EntityState | null {
  if (findEntity(world, id)) return null;
  const st = itemsState(world);
  st.gone.delete(id);
  // Keep this kart's counter ahead of every id seen for it: if the kart changes hands (a guest
  // drops and the host takes over) the new owner must not hand out ids that are still flying.
  const counter = id % 4096;
  if ((world.entityCounters[owner] ?? 0) < counter) world.entityCounters[owner] = counter;

  const place = { ribbon: at.ribbon, s: normalizeS(world.track, at.ribbon, at.s), d: at.d, h: at.h };
  const pos = world.track.toWorld(place.ribbon, place.s, place.d, place.h, vec3());
  const e: EntityState = {
    id,
    kind,
    owner,
    at: place,
    vs,
    vd,
    age: 0,
    ttl: TTL[kind],
    bounces: 0,
    target,
    phase: 0,
    radius: RADIUS[kind],
    pos,
    prevPos: clone(pos),
  };
  world.entities.push(e);
  world.emit({ type: 'entitySpawn', id, kind, owner });
  if (kind === 'pulse') world.emit({ type: 'pulse', kart: owner, pos: clone(pos) });
  if ((kind === 'seeker' || kind === 'comet') && world.karts[target])
    world.emit({ type: 'targeted', kart: target, by: kind });
  return e;
}

/**
 * Takes an entity out of the world. `tell` replicates the removal: set it only on the device
 * that decided it (the victim's owner for a hit); expiry by age happens everywhere on its own.
 */
export function removeEntity(world: World, e: EntityState, why: GoneWhy, tell: boolean): void {
  const i = world.entities.indexOf(e);
  if (i < 0) return;
  world.entities.splice(i, 1);
  const st = itemsState(world);
  st.gone.set(e.id, world.time);
  st.pulseSeen.delete(e.id);
  world.emit({ type: 'entityGone', id: e.id, kind: e.kind, why, pos: clone(e.pos) });
  if (tell) world.emitNet({ e: 'gone', id: e.id, why });
}

/** True while the entity is still in the world (loops over a snapshot use this after removals). */
export function isLive(world: World, e: EntityState): boolean {
  return !itemsState(world).gone.has(e.id);
}

export function syncPrevPos(e: EntityState): void {
  copy(e.prevPos, e.pos);
}
