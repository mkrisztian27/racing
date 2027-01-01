/**
 * Item boxes, the roulette, using items, the entities they create and their hits
 * (design §6.2, §8.4, §18.4). The work is split over ./items/*:
 *   boxes.ts    pickups and the roulette        roll.ts     the odds table
 *   use.ts      what each item does             entities.ts creating and removing entities
 *   motion.ts   how entities move               hits.ts     who gets hit (victim's device decides)
 *   events.ts   events from other devices
 *
 * This module owns rouletteT, shieldT, item and itemCount of the karts this device owns.
 */
import type { NetEvent } from '@/core/sim';
import { Item } from '@/core/types';
import { giveItem, stepBoxTimers, stepRoulette, tryPickup } from './items/boxes';
import { applyItemEvent as applyEvent } from './items/events';
import { stepEntities, warpContacts } from './items/hits';
import { itemsState } from './items/state';
import { canUse, useItem } from './items/use';
import type { World } from './world';

export function stepItems(world: World, dt: number): void {
  const st = itemsState(world);
  stepBoxTimers(world, dt);

  // The Spare Shield upgrade: a shield in the slot at GO, unless something is already there.
  if (world.phase === 'racing' && !st.startShieldsGiven) {
    st.startShieldsGiven = true;
    for (const k of world.karts) {
      if (world.owns(k) && k.mods.startShield && k.item === Item.None && k.rouletteT <= 0)
        giveItem(world, k, Item.Shield);
    }
  }

  for (const k of world.karts) {
    if (!world.owns(k)) {
      st.prevItem[k.id] = false;
      continue;
    }
    const pressed = k.input.item && !st.prevItem[k.id];
    st.prevItem[k.id] = k.input.item;

    if (k.shieldT > 0) k.shieldT = Math.max(0, k.shieldT - dt);
    // A press either stops the roulette or uses the item, never both.
    if (k.rouletteT > 0) stepRoulette(world, k, dt, pressed);
    else if (pressed && canUse(world, k)) useItem(world, k);
    tryPickup(world, k);
  }

  stepEntities(world, dt);
  warpContacts(world);
}

/** Handles a replicated event that belongs to this module. Returns true if it did. */
export function applyItemEvent(world: World, ev: NetEvent): boolean {
  return applyEvent(world, ev);
}
