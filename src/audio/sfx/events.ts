/** Which effect each simulation event makes, and for whom. */
import { clamp01 } from '@/core/math';
import type { IWorld, SimEvent } from '@/core/sim';
import { Item, type ItemId } from '@/core/types';
import type { SfxPlayer } from './player';
import type { SfxName } from './recipes';

export const ITEM_SOUNDS: Record<ItemId, SfxName | null> = {
  [Item.None]: null,
  [Item.Turbo]: 'turbo',
  [Item.TripleTurbo]: 'tripleTurbo',
  [Item.Bolt]: 'bolt',
  [Item.Seeker]: 'seeker',
  [Item.Mine]: 'mine',
  [Item.Shield]: 'shield',
  [Item.Pulse]: 'pulse',
  [Item.Comet]: 'comet',
  [Item.Warp]: 'warp',
};

/** How strong each kind of boost sounds. Turbo and warp boosts are voiced by their item sound. */
const BOOST_STRENGTH: Record<Extract<SimEvent, { type: 'boost' }>['kind'], number> = {
  pad: 0.7,
  drift: 0.3,
  start: 0.9,
  slip: 0.4,
  trick: 0.5,
  turbo: -1,
  warp: -1,
};

/** Things the engine does beyond playing an effect. */
export interface EventHooks {
  go(): void;
  finalLap(): void;
  finished(rank: number): void;
  targeted(by: 'seeker' | 'comet'): void;
  shieldRaised(): void;
}

/** Strengths arrive as 0..1 or as a speed in m/s depending on the emitter: accept both. */
function strength(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return clamp01(value > 1 ? value / 20 : value);
}

export function playEvent(sfx: SfxPlayer, ev: SimEvent, world: IWorld, local: number, hooks: EventHooks, quietLap: boolean): void {
  switch (ev.type) {
    case 'countdown':
      if (ev.n === 0) {
        sfx.play('go');
        hooks.go();
      } else {
        sfx.play('countBeep');
      }
      break;
    case 'boost': {
      const power = BOOST_STRENGTH[ev.kind];
      if (power < 0) break;
      sfx.playAtKart('boost', world, local, ev.kart, clamp01(power + (ev.kind === 'drift' ? 0.2 * ev.tier : 0)));
      break;
    }
    case 'driftStart':
      if (ev.kart === local) sfx.play('driftStart');
      break;
    case 'driftTier':
      if (ev.kart === local) sfx.play('driftTier', 1, 0, ev.tier);
      break;
    case 'jump':
      if (ev.kart === local) sfx.play('jump');
      break;
    case 'land':
      sfx.playAtKart('land', world, local, ev.kart, clamp01(ev.airTime / 1.2));
      break;
    case 'wallHit':
      sfx.playAtKart('wallHit', world, local, ev.kart, strength(ev.strength));
      break;
    case 'bump':
      // A bump that involves the local kart is heard at full volume whoever "owns" the event.
      sfx.playAtKart('bump', world, local, ev.other === local ? local : ev.kart, strength(ev.strength));
      break;
    case 'stall':
      if (ev.kart === local) sfx.play('stall');
      break;
    case 'boxTaken':
      sfx.playAtKart('boxTaken', world, local, ev.kart);
      break;
    case 'itemGot':
      if (ev.kart === local) sfx.play('itemGot');
      break;
    case 'itemUsed': {
      const name = ITEM_SOUNDS[ev.item];
      if (name) sfx.playAtKart(name, world, local, ev.kart);
      if (ev.item === Item.Shield && ev.kart === local) hooks.shieldRaised();
      break;
    }
    case 'entityGone':
      if (ev.why === 'hit') sfx.playAtPoint('explode', world, local, ev.pos);
      else if (ev.why === 'blocked') sfx.playAtPoint('clink', world, local, ev.pos);
      break;
    case 'hit':
      sfx.playAtKart('hit', world, local, ev.kart, ev.by === 'hazard' ? 1 : 0);
      break;
    case 'shieldPop':
      sfx.playAtKart('shieldPop', world, local, ev.kart);
      break;
    case 'targeted':
      if (ev.kart === local) {
        sfx.play('targetBeep', 1, 0, ev.by === 'comet' ? 1 : 0);
        hooks.targeted(ev.by);
      }
      break;
    case 'pulse':
      sfx.playAtPoint('pulseBurst', world, local, ev.pos);
      break;
    case 'cometImpact':
      sfx.playAtPoint('cometImpact', world, local, ev.pos);
      break;
    case 'geyser':
      if (world.karts[ev.kart]) sfx.playAtKart('geyser', world, local, ev.kart);
      else sfx.play('geyser', 0.4);
      break;
    case 'fall':
      sfx.playAtKart('fall', world, local, ev.kart);
      break;
    case 'respawn':
      sfx.playAtKart('respawn', world, local, ev.kart);
      break;
    case 'lap':
      // The final-lap and finish stingers replace the plain lap one.
      if (ev.kart === local && !quietLap) sfx.play('lap');
      break;
    case 'finalLap':
      if (ev.kart === local) {
        sfx.play('finalLap');
        hooks.finalLap();
      }
      break;
    case 'finish':
      if (ev.kart === local) {
        sfx.play('finish', 1, 0, ev.rank);
        hooks.finished(ev.rank);
      } else {
        sfx.play('otherFinish');
      }
      break;
    case 'rankChange':
      // Not on the grid, where the order shuffles before anyone has moved.
      if (ev.kart === local && world.time > 1 && world.phase === 'racing') sfx.play(ev.to < ev.from ? 'rankUp' : 'rankDown');
      break;
    case 'driftEnd':
    case 'entitySpawn':
    case 'raceOver':
      break;
  }
}

/** True when this batch makes the plain lap stinger redundant for the local kart. */
export function hasBiggerStinger(events: readonly SimEvent[], local: number): boolean {
  for (const ev of events) {
    if ((ev.type === 'finalLap' || ev.type === 'finish') && ev.kart === local) return true;
  }
  return false;
}
