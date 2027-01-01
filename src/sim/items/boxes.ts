/** Item boxes and the roulette that follows a pickup. */
import { distanceSq, vec3, type Vec3 } from '@/core/math';
import type { KartState } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import { Item } from '@/core/types';
import { ITEMS } from '../tuning-items';
import type { World } from '../world';
import { rollItem } from './roll';

const boxPositions = new WeakMap<TrackRuntime, Vec3[]>();

function boxesOf(track: TrackRuntime): Vec3[] {
  let list = boxPositions.get(track);
  if (!list) {
    list = track.itemBoxes.map((b) => track.toWorld(b.ribbon, b.s, b.d, 0, vec3()));
    boxPositions.set(track, list);
  }
  return list;
}

export function stepBoxTimers(world: World, dt: number): void {
  const timers = world.boxTimers;
  for (let i = 0; i < timers.length; i++) {
    const t = timers[i]!;
    if (t > 0) timers[i] = Math.max(0, t - dt);
  }
}

/** An owned kart with an empty slot takes the first available box it is touching. */
export function tryPickup(world: World, k: KartState): void {
  if (k.item !== Item.None || k.rouletteT > 0 || k.finished || k.respawnT > 0) return;
  const boxes = boxesOf(world.track);
  const reach = ITEMS.boxRadius * k.mods.boxRadius;
  for (let i = 0; i < boxes.length; i++) {
    if (world.boxTimers[i]! > 0) continue;
    if (distanceSq(k.pos, boxes[i]!) > reach * reach) continue;
    world.boxTimers[i] = ITEMS.boxRespawn;
    k.rouletteT = ITEMS.rouletteTime;
    world.emit({ type: 'boxTaken', kart: k.id, box: i });
    world.emitNet({ e: 'box', kart: k.id, box: i });
    return;
  }
}

/** Puts an item in the slot of an owned kart and announces it. */
export function giveItem(world: World, k: KartState, item: Exclude<KartState['item'], 0>): void {
  k.item = item;
  k.itemCount = item === Item.TripleTurbo ? 3 : 1;
  k.rouletteT = 0;
  world.emit({ type: 'itemGot', kart: k.id, item });
}

/** Counts the roulette down; the item button stops it early once it has spun for the minimum time. */
export function stepRoulette(world: World, k: KartState, dt: number, pressed: boolean): void {
  k.rouletteT -= dt;
  const spun = ITEMS.rouletteTime - k.rouletteT;
  if (k.rouletteT > 0 && !(pressed && spun >= ITEMS.rouletteMinTime)) return;
  const item = rollItem(world, k);
  if (item !== Item.None) giveItem(world, k, item);
  else k.rouletteT = 0;
}
