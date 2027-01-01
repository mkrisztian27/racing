/**
 * Moves every entity and decides hits. Every device moves every entity, but a hit is decided only
 * by the device that owns the victim: each test below looks at owned karts only.
 */
import { addScaled, clone, distance, distanceSq, vec3 } from '@/core/math';
import type { EntityState, KartState } from '@/core/sim';
import { Item } from '@/core/types';
import { hitKart } from '../actions';
import { ITEMS } from '../tuning-items';
import { KART } from '../tuning';
import type { World } from '../world';
import { COMET_IMPACT_AGE, isLive, refreshPos, removeEntity, syncPrevPos } from './entities';
import { moveEntity } from './motion';
import { itemsState } from './state';

/** Entities as they were at the start of the tick, so removals do not disturb the loops. */
const snapshot: EntityState[] = [];
const was = vec3();

function isProjectile(e: EntityState): boolean {
  return e.kind === 'bolt' || e.kind === 'seeker';
}

/**
 * A bolt, seeker or mine against the karts this device owns. Returns true if it met one (and is
 * gone). `ago` looks into the past: the entity is where it was that many seconds ago, so the
 * karts are tested where they were then, going by their speed now.
 */
function touchKarts(world: World, e: EntityState, kind: 'bolt' | 'seeker' | 'mine', ago = 0): boolean {
  if (kind === 'mine' && e.age < ITEMS.mineArmTime) return false;
  const reach = e.radius + KART.radius;
  for (const k of world.karts) {
    if (!world.owns(k)) continue;
    // A mine catches its own dropper; a seeker never turns on its owner; a bolt can, after a bounce.
    if (k.id === e.owner && (kind === 'seeker' || (kind === 'bolt' && e.age < ITEMS.ownerGrace))) continue;
    // Flashing and respawning karts are ghosts: things pass through them.
    if (k.invulnT > 0 || k.respawnT > 0) continue;
    const at = ago > 0 ? addScaled(was, k.pos, k.vel, -ago) : k.pos;
    if (distanceSq(at, e.pos) > reach * reach) continue;
    const blocked = k.shieldT > 0 || k.warpT > 0;
    hitKart(world, k, kind, e.owner, e.id);
    removeEntity(world, e, blocked ? 'blocked' : 'hit', true);
    return true;
  }
  return false;
}

/**
 * For the catch-up of a bolt or seeker made from a late network event: did it meet one of this
 * device's karts `ago` seconds back? Without this it would be tested only where the catch-up
 * ends, beyond any kart it passed on the way, and no other device may decide that hit.
 */
export function touchInPassing(world: World, e: EntityState, ago: number): boolean {
  if (e.kind !== 'bolt' && e.kind !== 'seeker') return false;
  return touchKarts(world, e, e.kind, ago);
}

/** The ring of a Shock Pulse reaching karts (each once) and, on the user's device, clearing entities. */
function pulseSweep(world: World, e: EntityState): void {
  const st = itemsState(world);
  const ring = e.phase;
  let seen = st.pulseSeen.get(e.id) ?? 0;
  for (const k of world.karts) {
    const bit = 1 << k.id;
    if (k.id === e.owner || !world.owns(k) || (seen & bit) !== 0) continue;
    if (distance(k.pos, e.pos) > ring + KART.radius) continue;
    seen |= bit;
    if (hitKart(world, k, 'pulse', e.owner, e.id)) dropItem(k);
  }
  st.pulseSeen.set(e.id, seen);

  // Which entities the ring destroys is decided where the pulse was fired, so every device ends
  // up with the same set instead of each judging the edge of the ring for itself.
  const user = world.karts[e.owner];
  if (!user || !world.owns(user)) return;
  for (const other of snapshot) {
    if (other.kind === 'pulse' || other.kind === 'comet' || !isLive(world, other)) continue;
    if (distance(other.pos, e.pos) <= ring) removeEntity(world, other, 'blocked', true);
  }
}

/** A Shock Pulse also knocks the item out of a kart's hands. */
function dropItem(k: KartState): void {
  k.item = Item.None;
  k.itemCount = 0;
  k.rouletteT = 0;
}

function cometBlast(world: World, e: EntityState): void {
  world.emit({ type: 'cometImpact', pos: clone(e.pos) });
  for (const k of world.karts) {
    if (!world.owns(k)) continue;
    if (distance(k.pos, e.pos) <= ITEMS.cometRadius) hitKart(world, k, 'comet', e.owner, e.id);
  }
}

/**
 * A bolt or seeker that runs into an armed mine destroys both. Decided by the device that owns
 * the kart which fired the projectile.
 */
function blockProjectiles(world: World): void {
  for (const shot of snapshot) {
    if (!isProjectile(shot) || !isLive(world, shot)) continue;
    const owner = world.karts[shot.owner];
    if (!owner || !world.owns(owner)) continue;
    for (const mine of snapshot) {
      if (mine.kind !== 'mine' || mine.age < ITEMS.mineArmTime || !isLive(world, mine)) continue;
      const reach = shot.radius + mine.radius;
      if (distanceSq(shot.pos, mine.pos) > reach * reach) continue;
      removeEntity(world, mine, 'blocked', true);
      removeEntity(world, shot, 'blocked', true);
      break;
    }
  }
}

export function stepEntities(world: World, dt: number): void {
  if (world.entities.length === 0) return;
  snapshot.length = 0;
  for (const e of world.entities) snapshot.push(e);

  for (const e of snapshot) {
    if (!isLive(world, e)) continue;
    syncPrevPos(e);
    const before = e.age;
    const alive = moveEntity(world, e, dt);
    refreshPos(world.track, e);
    if (e.kind === 'comet' && before < COMET_IMPACT_AGE && e.age >= COMET_IMPACT_AGE) cometBlast(world, e);
    if (e.kind === 'pulse') pulseSweep(world, e);
    if (!alive || e.age >= e.ttl) {
      removeEntity(world, e, 'expired', false);
      continue;
    }
    if (e.kind === 'bolt' || e.kind === 'seeker' || e.kind === 'mine') touchKarts(world, e, e.kind);
  }
  blockProjectiles(world);
  snapshot.length = 0;
}

/** A kart in Warp Drive knocks over the karts it touches (those this device owns). */
export function warpContacts(world: World): void {
  const reach = ITEMS.warpRadius * ITEMS.warpRadius;
  for (const w of world.karts) {
    if (w.warpT <= 0) continue;
    for (const k of world.karts) {
      if (k === w || !world.owns(k)) continue;
      if (distanceSq(k.pos, w.pos) <= reach) hitKart(world, k, 'warp', w.id);
    }
  }
}
