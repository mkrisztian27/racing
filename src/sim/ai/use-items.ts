/**
 * When a computer driver presses the item button (design §6.3): a turbo on a straight, a bolt
 * when someone is ahead and in line, a mine when someone is close behind, a shield when targeted
 * or leading, and so on. Pure decisions from the world as it stands; the reaction delay and the
 * button press itself are handled by the driver.
 */
import { distanceSq, dot } from '@/core/math';
import type { KartState } from '@/core/sim';
import { makeFrame } from '@/core/track';
import { Item } from '@/core/types';
import { ITEM_AI } from '../tuning-ai';
import type { World } from '../world';
import { signedDistance } from './line';

export interface ItemView {
  /** 0..1 from the difficulty level. */
  skill: number;
  /** The road ahead is straight enough to spend a boost on. */
  straightAhead: boolean;
  /** Seconds the item has been held. */
  heldFor: number;
  /** No sharp corner in the next second or so (looser than straightAhead, traffic or not). */
  openAhead: boolean;
  /** A Turbo kept for a shortcut's rough ground: -1 hold it, 1 fire it here, 0 no such plan. */
  turbo: -1 | 0 | 1;
}

const frame = makeFrame();

/** Metres from k forward along the lap to o (negative = behind), the short way round. */
function gapTo(world: World, k: KartState, o: KartState): number {
  const track = world.track;
  return signedDistance(track.mainS(k.at.ribbon, k.at.s), track.mainS(o.at.ribbon, o.at.s), track.length);
}

function racing(o: KartState): boolean {
  return !o.finished && o.respawnT <= 0;
}

/** A seeker or comet is after this kart, or a bolt is coming up behind it. */
export function underThreat(world: World, k: KartState): boolean {
  const track = world.track;
  for (const e of world.entities) {
    if ((e.kind === 'seeker' || e.kind === 'comet') && e.target === k.id) return true;
    if (e.kind === 'bolt' && e.owner !== k.id && e.at.ribbon === k.at.ribbon) {
      const gap = signedDistance(
        track.mainS(e.at.ribbon, e.at.s),
        track.mainS(k.at.ribbon, k.at.s),
        track.length,
      );
      if (gap > 0 && gap < ITEM_AI.threatRange && e.vs > 0 && Math.abs(e.at.d - k.at.d) < 3) return true;
    }
  }
  return false;
}

function seekerOnTail(world: World, k: KartState): boolean {
  const track = world.track;
  for (const e of world.entities) {
    if (e.kind !== 'seeker' || e.target !== k.id) continue;
    const gap = signedDistance(
      track.mainS(e.at.ribbon, e.at.s),
      track.mainS(k.at.ribbon, k.at.s),
      track.length,
    );
    if (gap > 0 && gap < 22) return true;
  }
  return false;
}

function someoneAhead(world: World, k: KartState, range: number, align: number): boolean {
  for (const o of world.karts) {
    if (o === k || !racing(o) || o.invulnT > 0 || o.at.ribbon !== k.at.ribbon) continue;
    const gap = gapTo(world, k, o);
    if (gap > 3 && gap <= range && Math.abs(o.at.d - k.at.d) <= align) return true;
  }
  return false;
}

function someoneBehind(world: World, k: KartState, range: number): boolean {
  for (const o of world.karts) {
    if (o === k || !racing(o) || o.at.ribbon !== k.at.ribbon) continue;
    const gap = gapTo(world, k, o);
    if (gap < -1.5 && gap >= -range && Math.abs(o.at.d - k.at.d) < 3.2) return true;
  }
  return false;
}

function kartsWithin(world: World, k: KartState, radius: number): number {
  let n = 0;
  for (const o of world.karts) {
    if (o === k || !racing(o) || o.invulnT > 0) continue;
    if (distanceSq(o.pos, k.pos) <= radius * radius) n++;
  }
  return n;
}

function kartAtRank(world: World, rank: number): KartState | undefined {
  for (const o of world.karts) if (o.rank === rank) return o;
  return undefined;
}

/** True when this is a good moment to use the item the kart holds. */
export function shouldUseItem(world: World, k: KartState, view: ItemView): boolean {
  if (k.item === Item.None || k.rouletteT > 0 || world.phase !== 'racing') return false;
  if (k.spinT > 0 || k.respawnT > 0 || k.stallT > 0 || k.finished) return false;
  const overdue = view.heldFor > ITEM_AI.patience;
  // Held far too long (a pack that never leaves a clear moment): anything but a comet goes now.
  const stale = view.heldFor > ITEM_AI.patience * ITEM_AI.staleAfter;
  const leading = k.rank === 1;
  switch (k.item) {
    case Item.Turbo:
    case Item.TripleTurbo:
      if (!k.grounded || k.boostT > 0.15) return false;
      if (view.turbo !== 0) return view.turbo > 0;
      // Also worth it to get across rough ground, where a boost ignores the slowdown.
      if (view.straightAhead || (k.offroad && k.speed > 6) || stale) return true;
      return view.openAhead && view.heldFor > ITEM_AI.turboPatience;
    case Item.Bolt: {
      const t = world.track.frameAt(k.at.ribbon, k.at.s, frame).t;
      if (dot(k.fwd, t) < 0.94) return false;
      // Sloppier drivers fire with less care about lining up.
      const align = ITEM_AI.fireAlign * (2 - view.skill);
      if (someoneAhead(world, k, ITEM_AI.fireRange, align)) return true;
      return (overdue && view.openAhead) || stale;
    }
    case Item.Seeker: {
      // Leading, it has nobody to chase: let it go after a while to free the slot.
      if (leading) return overdue;
      const prey = kartAtRank(world, k.rank - 1);
      if (!prey || prey.finished) return overdue;
      return prey.progress - k.progress < ITEM_AI.seekerRange || overdue;
    }
    case Item.Mine:
      if (someoneBehind(world, k, ITEM_AI.mineRange)) return true;
      // A mine dropped in a seeker's path stops it.
      if (seekerOnTail(world, k)) return true;
      return overdue;
    case Item.Shield:
      if (k.shieldT > 0) return false;
      if (underThreat(world, k)) return true;
      return (leading && view.heldFor > 1) || overdue;
    case Item.Pulse: {
      const near = kartsWithin(world, k, ITEM_AI.pulseRange);
      if (near >= 2) return true;
      if (near === 1) return view.skill < 0.8 || view.heldFor > 4;
      return stale;
    }
    case Item.Comet: {
      // It lands on whoever leads: never call it on yourself.
      if (leading || world.time < ITEM_AI.cometEarliest) return false;
      for (const e of world.entities) if (e.kind === 'comet') return false;
      return true;
    }
    case Item.Warp:
      if (!k.grounded) return false;
      if (underThreat(world, k)) return true;
      return leading ? overdue : view.heldFor > 0.5;
    default:
      return false;
  }
}
