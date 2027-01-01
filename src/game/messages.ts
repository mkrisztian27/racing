/** Turns simulation events into the short lines of the race message feed (design §5.3). */
import { ITEMS } from '@/core/catalog';
import type { IWorld, SimEvent } from '@/core/sim';
import { Item, type HitKind, type ItemId } from '@/core/types';

/** 83.456 → "1:23.45". Negative or non-finite times read as "--:--.--". */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--.--';
  const hundredths = Math.floor(seconds * 100 + 1e-6);
  const minutes = Math.floor(hundredths / 6000);
  const rest = hundredths - minutes * 6000;
  const secs = Math.floor(rest / 100);
  const frac = rest - secs * 100;
  return `${minutes}:${String(secs).padStart(2, '0')}.${String(frac).padStart(2, '0')}`;
}

/** 1 → "1st", 2 → "2nd", 11 → "11th". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  const unit = n % 10;
  return `${n}${unit === 1 ? 'st' : unit === 2 ? 'nd' : unit === 3 ? 'rd' : 'th'}`;
}

const HIT_ITEM: Record<HitKind, ItemId> = {
  bolt: Item.Bolt,
  seeker: Item.Seeker,
  mine: Item.Mine,
  pulse: Item.Pulse,
  comet: Item.Comet,
  warp: Item.Warp,
  hazard: Item.None,
};

function nameOf(world: IWorld, kart: number): string | null {
  return world.karts[kart]?.setup.name ?? null;
}

function hitMessage(world: IWorld, me: number, ev: Extract<SimEvent, { type: 'hit' }>): string | null {
  // A weapon this game does not know (a message from elsewhere) is not worth a line, nor a crash.
  const item = Object.prototype.hasOwnProperty.call(HIT_ITEM, ev.by) ? HIT_ITEM[ev.by] : undefined;
  const weapon = item === undefined ? '' : (ITEMS[item]?.name ?? '');
  if (weapon === '') return null; // track hazards need no commentary
  const attacker = ev.attacker === ev.kart ? null : nameOf(world, ev.attacker);
  if (ev.kart === me) {
    return attacker ? `${attacker} hit you with a ${weapon}!` : `You were hit by a ${weapon}!`;
  }
  const victim = nameOf(world, ev.kart);
  return ev.attacker === me && victim ? `You hit ${victim} with a ${weapon}!` : null;
}

/** A kart driven on another device is shown up to this much late, in seconds. */
const NEWS_DELAY = 0.4;

/** True when a kart driven elsewhere may have crossed the line first: this device has just not heard yet. */
function tooCloseToCall(world: IWorld, me: number): boolean {
  const mine = world.karts[me];
  if (!mine) return false;
  return world.karts.some(
    (k) =>
      k.control === 'remote' && !k.finished && mine.progress - k.progress < Math.max(0, k.speed) * NEWS_DELAY,
  );
}

/**
 * Feed lines for this frame's events, as seen by the driver of kart `me` (-1 for a spectator,
 * who only hears about finishes).
 */
export function messagesFor(events: readonly SimEvent[], world: IWorld, me: number): string[] {
  const out: string[] = [];
  for (const ev of events) {
    switch (ev.type) {
      case 'hit': {
        const text = hitMessage(world, me, ev);
        if (text) out.push(text);
        break;
      }
      case 'finalLap':
        if (ev.kart === me) out.push('Final lap!');
        break;
      case 'lap':
        // The last lap ends with the finish message instead.
        if (ev.kart === me && ev.lap < world.setup.laps) {
          out.push(`Lap ${ev.lap}: ${formatTime(ev.lapTime)}${ev.best && ev.lap > 1 ? ' - your best!' : ''}`);
        }
        break;
      case 'finish': {
        const name = nameOf(world, ev.kart);
        if (ev.kart === me)
          out.push(tooCloseToCall(world, me) ? 'Photo finish!' : `You finished ${ordinal(ev.rank)}!`);
        else if (name && world.karts[ev.kart]!.setup.human) out.push(`${name} finished ${ordinal(ev.rank)}`);
        break;
      }
      case 'stall':
        if (ev.kart === me) out.push('Too early!');
        break;
      case 'boost':
        if (ev.kart === me && ev.kind === 'start') out.push('Perfect start!');
        break;
      case 'shieldPop':
        if (ev.kart === me) out.push('Your shield took the hit!');
        break;
      default:
        break;
    }
  }
  return out;
}
