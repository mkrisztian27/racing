/** What each of the nine items does when its holder presses the button (design §6.2). */
import { clamp, dot } from '@/core/math';
import type { EntityKind, KartState } from '@/core/sim';
import { makeFrame, makeTrackPos, type TrackPos } from '@/core/track';
import { Item } from '@/core/types';
import { applyBoost } from '../actions';
import { ITEMS } from '../tuning-items';
import { BOOST } from '../tuning';
import type { World } from '../world';
import { cometActive, createEntity, normalizeS } from './entities';
import { cometGoal } from './motion';

const frame = makeFrame();
const at = makeTrackPos();

/** Creates an entity for an owned kart and tells the other devices. */
function launch(
  world: World,
  kind: Exclude<EntityKind, 'comet' | 'pulse'>,
  k: KartState,
  place: TrackPos,
  vs: number,
  vd: number,
  target: number,
): void {
  const id = world.nextEntityId(k.id);
  const e = createEntity(world, kind, id, k.id, place, vs, vd, target);
  if (!e) return;
  world.emitNet({ e: 'spawn', id, kind, owner: k.id, at: { ...e.at }, vs, vd, target, time: world.time });
}

/**
 * A place `ahead` metres in front of the kart (behind if negative) in track coordinates, kept on
 * the road, with the kart's heading as (along, across) in `heading`.
 */
function placeAhead(
  world: World,
  k: KartState,
  ahead: number,
  h: number,
  margin: number,
  heading: { along: number; across: number },
): TrackPos {
  const f = world.track.frameAt(k.at.ribbon, k.at.s, frame);
  let along = dot(k.fwd, f.t);
  let across = dot(k.fwd, f.r);
  const len = Math.hypot(along, across);
  if (len > 1e-3) {
    along /= len;
    across /= len;
  } else {
    along = 1;
    across = 0;
  }
  heading.along = along;
  heading.across = across;
  at.ribbon = k.at.ribbon;
  at.s = normalizeS(world.track, k.at.ribbon, k.at.s + along * ahead);
  const g = world.track.frameAt(at.ribbon, at.s, frame);
  at.d = clamp(
    k.at.d + across * ahead,
    -(g.halfWidth + g.shoulderL - margin),
    g.halfWidth + g.shoulderR - margin,
  );
  at.h = h;
  return at;
}

const heading = { along: 1, across: 0 };

/** The kart one place ahead, or -1 for the leader. */
function kartAhead(world: World, k: KartState): number {
  for (const other of world.karts) if (other.rank === k.rank - 1) return other.id;
  return -1;
}

/** Who a comet goes for: the leader, or second place when the leader calls it. -1 when racing alone. */
function cometTarget(world: World, k: KartState): number {
  const want = k.rank === 1 ? 2 : 1;
  for (const other of world.karts) if (other.rank === want && other.id !== k.id) return other.id;
  return -1;
}

/** True if the kart may use what it holds right now. */
export function canUse(world: World, k: KartState): boolean {
  if (k.item === Item.None || k.rouletteT > 0) return false;
  if (world.phase !== 'racing' || k.finished) return false;
  if (k.spinT > 0 || k.respawnT > 0) return false;
  // One comet at a time: the button does nothing until the sky is clear, and the item is kept.
  if (k.item === Item.Comet && (cometActive(world) || cometTarget(world, k) < 0)) return false;
  return true;
}

/** Uses the held item of an owned kart. Call only when canUse(). */
export function useItem(world: World, k: KartState): void {
  const item = k.item;
  world.emit({ type: 'itemUsed', kart: k.id, item });
  world.emitNet({ e: 'use', kart: k.id, item });

  switch (item) {
    case Item.Turbo:
    case Item.TripleTurbo:
      applyBoost(world, k, 'turbo', BOOST.turbo, BOOST.turboTime);
      break;
    case Item.Bolt: {
      // Looking back fires it backwards.
      const dir = k.input.lookBack ? -1 : 1;
      const place = placeAhead(world, k, ITEMS.spawnAhead * dir, ITEMS.hover, ITEMS.boltRadius, heading);
      launch(
        world,
        'bolt',
        k,
        place,
        ITEMS.boltSpeed * heading.along * dir,
        ITEMS.boltSpeed * heading.across * dir,
        -1,
      );
      break;
    }
    case Item.Seeker: {
      const place = placeAhead(world, k, ITEMS.spawnAhead, ITEMS.hover, ITEMS.seekerRadius, heading);
      launch(world, 'seeker', k, place, ITEMS.seekerSpeed, 0, kartAhead(world, k));
      break;
    }
    case Item.Mine: {
      const place = placeAhead(world, k, -ITEMS.mineDropBehind, 0, ITEMS.mineRadius, heading);
      launch(world, 'mine', k, place, 0, 0, -1);
      break;
    }
    case Item.Shield:
      k.shieldT = ITEMS.shieldTime;
      break;
    case Item.Pulse: {
      const id = world.nextEntityId(k.id);
      if (createEntity(world, 'pulse', id, k.id, k.at, 0, 0, -1)) {
        world.emitNet({ e: 'pulse', kart: k.id, at: { ...k.at }, time: world.time });
      }
      break;
    }
    case Item.Comet: {
      const target = cometTarget(world, k);
      const victim = world.karts[target];
      if (!victim) break;
      const id = world.nextEntityId(k.id);
      const place = cometGoal(world.track, victim, ITEMS.cometTrack + ITEMS.cometLock, at);
      if (createEntity(world, 'comet', id, k.id, place, 0, 0, target)) {
        world.emitNet({ e: 'comet', id, owner: k.id, target, time: world.time });
      }
      break;
    }
    case Item.Warp:
      // The driving code flies the kart while warpT runs; items only decide who it knocks over.
      k.warpT = BOOST.warpTime;
      break;
  }

  // The Recycler upgrade: a chance that the item is not used up.
  if (k.mods.recycle > 0 && world.rng.chance(k.mods.recycle)) return;
  k.itemCount -= 1;
  if (k.itemCount <= 0) {
    k.item = Item.None;
    k.itemCount = 0;
  }
}
