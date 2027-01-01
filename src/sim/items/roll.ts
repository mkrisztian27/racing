/** What comes out of an item box (design §6.6). */
import { clamp } from '@/core/math';
import type { KartState } from '@/core/sim';
import { Item, ROLLABLE_ITEMS, type ItemId } from '@/core/types';
import { ITEMS, ITEM_ODDS } from '../tuning-items';
import type { World } from '../world';
import { cometActive } from './entities';

/**
 * Row of ITEM_ODDS (0-based) for a race position. With fewer than 8 karts the position is
 * stretched over the 8 rows, so last place always rolls from the last row. `shift` moves the
 * kart that many places further back.
 */
export function oddsRow(rank: number, karts: number, shift: number): number {
  const last = ITEM_ODDS.length - 1;
  const rel = karts > 1 ? (clamp(rank, 1, karts) - 1) / (karts - 1) : 0;
  return clamp(Math.round(rel * last) + Math.round(shift), 0, last);
}

export function rollItem(world: World, k: KartState): ItemId {
  const row = ITEM_ODDS[oddsRow(k.rank, world.karts.length, k.mods.itemRankShift)]!;
  // Each kart rolls from its own stream, so two devices with the same seed do not hand their
  // own karts the same items in the same order.
  const item = ROLLABLE_ITEMS[world.kartRng[k.id]!.weighted(row)] ?? Item.Turbo;
  // Never a comet in the opening seconds, and only one in the sky at a time.
  if (item === Item.Comet && (world.time < ITEMS.cometEarliest || cometActive(world))) return Item.Turbo;
  return item;
}
