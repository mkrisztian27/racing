/** Effect colours, as linear RGB so the shaders can hand them to the renderer's output transform. */
import { Color } from 'three';
import { ITEMS, SEAT_COLORS } from '@/core/catalog';
import type { EntityKind, SimEvent } from '@/core/sim';
import { Item, type HitKind, type ItemId } from '@/core/types';

export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export function rgb(hex: number | string): Rgb {
  const c = new Color(hex);
  return { r: c.r, g: c.g, b: c.b };
}

export const WHITE = rgb(0xffffff);
export const WARM_WHITE = rgb(0xfff1c9);
export const GOLD = rgb(0xffd23f);
export const ORANGE = rgb(0xff8a1f);
export const HOT = rgb(0xff4a2a);
export const CYAN = rgb(0x4dd2ff);
export const ICE = rgb(0xbdf3ff);
export const GREEN = rgb(0x7dff6b);
export const RED = rgb(0xff4d6d);
export const PURPLE = rgb(0xc77dff);
export const MAGENTA = rgb(0xff4fd8);
export const BLUE = rgb(0x5a8dff);
export const YELLOW = rgb(0xffe14d);
export const DUST = rgb(0xb9b4d6);
export const SMOKE = rgb(0x3a3650);
export const PALE_VIOLET = rgb(0xf1ddff);
export const VIOLET = rgb(0x8a4dff);
/** The seeker's wake: a deeper red than its body, so it stays red when it glows. */
export const DEEP_RED = rgb(0xff2440);
/** Item-box glass: the colours its pieces fly off in. */
export const BOX_COLORS: readonly Rgb[] = [rgb(0x4dd2ff), rgb(0xff4fd8), rgb(0xffd23f), rgb(0x7dff6b)];

/**
 * Drift charge tiers: none, blue, yellow, pink. The how-to-play card promises exactly these
 * three, so each is a hue nobody could call by another name.
 */
export const DRIFT_TIER: readonly Rgb[] = [DUST, rgb(0x2f9bff), rgb(0xffdd1f), rgb(0xff3dc8)];

type BoostKind = Extract<SimEvent, { type: 'boost' }>['kind'];

export const BOOST: Record<BoostKind, Rgb> = {
  pad: CYAN,
  drift: ORANGE,
  turbo: ORANGE,
  start: GOLD,
  slip: CYAN,
  trick: GREEN,
  warp: MAGENTA,
};

const ITEM_RGB = new Map<ItemId, Rgb>();
for (const info of Object.values(ITEMS)) ITEM_RGB.set(info.id, rgb(info.color));

export function itemColor(item: ItemId): Rgb {
  return ITEM_RGB.get(item) ?? WHITE;
}

export const ENTITY: Record<EntityKind, Rgb> = {
  bolt: itemColor(Item.Bolt),
  seeker: itemColor(Item.Seeker),
  mine: itemColor(Item.Mine),
  comet: itemColor(Item.Comet),
  pulse: itemColor(Item.Pulse),
};

export const HIT: Record<HitKind, Rgb> = {
  bolt: ENTITY.bolt,
  seeker: ENTITY.seeker,
  mine: ENTITY.mine,
  pulse: ENTITY.pulse,
  comet: ENTITY.comet,
  warp: MAGENTA,
  hazard: ORANGE,
};

/** Confetti uses the seat colours: the same eight the players already know from the lobby. */
export const CONFETTI: readonly Rgb[] = SEAT_COLORS.map((c) => rgb(c));
