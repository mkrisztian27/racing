/** Item events that happened on another device (see the ownership model in core/sim.ts). */
import type { EntityKind, KartState, NetEvent } from '@/core/sim';
import { makeTrackPos, type TrackPos } from '@/core/track';
import { Item, type HitKind } from '@/core/types';
import { ITEMS } from '../tuning-items';
import { DT } from '../tuning';
import type { World } from '../world';
import { createEntity, findEntity, removeEntity, ttlOf } from './entities';
import { touchInPassing } from './hits';
import { cometGoal, fastForward } from './motion';
import { itemsState } from './state';

const place = makeTrackPos();
const KINDS: readonly EntityKind[] = ['bolt', 'seeker', 'mine', 'pulse', 'comet'];
const HIT_KINDS: readonly HitKind[] = ['bolt', 'seeker', 'mine', 'pulse', 'comet', 'warp', 'hazard'];
const GONE_WHY: readonly string[] = ['hit', 'expired', 'blocked'];
const ITEM_IDS: readonly number[] = Object.values(Item);

// What an event says comes from another player's device and is not trusted: one that names a kart, a
// weapon or an item this race does not know is dropped (but still counts as handled).

function kartAt(world: World, kart: unknown): KartState | undefined {
  return typeof kart === 'number' && Number.isInteger(kart) ? world.karts[kart] : undefined;
}

function validAt(world: World, at: TrackPos | undefined): at is TrackPos {
  if (!at || typeof at !== 'object') return false;
  if (!Number.isInteger(at.ribbon) || !world.track.ribbons[at.ribbon]) return false;
  return Number.isFinite(at.s) && Number.isFinite(at.d) && Number.isFinite(at.h);
}

/**
 * Creates an entity another device spawned at race time `time` and catches it up to now, hitting
 * the karts of this device it met on the way. Nothing is created if it would already have
 * expired, or if its removal got here first.
 */
function spawnRemote(
  world: World,
  kind: EntityKind,
  id: number,
  owner: number,
  at: TrackPos,
  vs: number,
  vd: number,
  target: number,
  time: number,
): void {
  if (!Number.isInteger(id) || !kartAt(world, owner) || !Number.isFinite(time)) return;
  const goneAt = itemsState(world).gone.get(id);
  if (goneAt !== undefined && goneAt >= time) return;
  let late = Math.max(0, world.time - time);
  // All a pulse does to a kart is decided here, on the kart's own device, so a pulse that is
  // already over where it was fired still gets one sweep at full size instead of none at all.
  if (kind === 'pulse' && late < ITEMS.pulseLateMax) late = Math.min(late, ttlOf(kind) - DT);
  if (late >= ttlOf(kind)) return;
  const e = createEntity(world, kind, id, owner, at, vs, vd, target);
  if (!e) return;
  const survived = fastForward(world, e, late, (ago) => touchInPassing(world, e, ago));
  if (!survived) removeEntity(world, e, 'expired', false);
}

/** Handles a replicated event that belongs to the item module. Returns true if it did. */
export function applyItemEvent(world: World, ev: NetEvent): boolean {
  switch (ev.e) {
    case 'spawn': {
      if (!KINDS.includes(ev.kind)) return true;
      if (!validAt(world, ev.at) || !Number.isFinite(ev.vs) || !Number.isFinite(ev.vd)) return true;
      const target = kartAt(world, ev.target) ? ev.target : -1;
      // A comet is nothing without a kart to fall on; a pulse and a comet do not move by (vs, vd).
      if (ev.kind === 'comet' && target < 0) return true;
      const still = ev.kind === 'comet' || ev.kind === 'pulse';
      spawnRemote(
        world,
        ev.kind,
        ev.id,
        ev.owner,
        ev.at,
        still ? 0 : ev.vs,
        still ? 0 : ev.vd,
        target,
        ev.time,
      );
      return true;
    }
    // The two below are the host's own way to announce a pulse or a comet (core/sim.ts). This
    // module sends 'spawn' instead, which a guest is allowed to send too, but still honours them.
    case 'pulse': {
      const user = kartAt(world, ev.kart);
      // A pulse of a kart this device owns was created here when it was fired.
      if (!validAt(world, ev.at) || !user || world.owns(user)) return true;
      // Pulse ids never cross the wire (nothing refers to a pulse later), so a local one will do.
      spawnRemote(world, 'pulse', world.nextEntityId(ev.kart), ev.kart, ev.at, 0, 0, -1, ev.time);
      return true;
    }
    case 'comet': {
      const victim = kartAt(world, ev.target);
      if (!victim) return true;
      cometGoal(world.track, victim, ITEMS.cometTrack + ITEMS.cometLock, place);
      spawnRemote(world, 'comet', ev.id, ev.owner, place, 0, 0, ev.target, ev.time);
      return true;
    }
    case 'gone': {
      if (!Number.isInteger(ev.id) || !GONE_WHY.includes(ev.why)) return true;
      const e = findEntity(world, ev.id);
      if (e) removeEntity(world, e, ev.why, false);
      else itemsState(world).gone.set(ev.id, world.time);
      return true;
    }
    case 'hit': {
      const k = kartAt(world, ev.kart);
      if (!HIT_KINDS.includes(ev.by) || (ev.attacker !== -1 && !kartAt(world, ev.attacker))) return true;
      if (k && !world.owns(k)) world.emit({ type: 'hit', kart: ev.kart, by: ev.by, attacker: ev.attacker });
      return true;
    }
    case 'use': {
      const k = kartAt(world, ev.kart);
      if (!ITEM_IDS.includes(ev.item)) return true;
      if (k && !world.owns(k)) world.emit({ type: 'itemUsed', kart: ev.kart, item: ev.item });
      return true;
    }
    case 'shieldPop': {
      const k = kartAt(world, ev.kart);
      if (k && !world.owns(k)) world.emit({ type: 'shieldPop', kart: ev.kart });
      return true;
    }
    case 'box': {
      const k = kartAt(world, ev.kart);
      if (!k || world.owns(k) || !Number.isInteger(ev.box) || ev.box < 0 || ev.box >= world.boxTimers.length)
        return true;
      world.boxTimers[ev.box] = ITEMS.boxRespawn;
      world.emit({ type: 'boxTaken', kart: ev.kart, box: ev.box });
      return true;
    }
    default:
      return false;
  }
}
