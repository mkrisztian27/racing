/** Pure helpers for what the screens print: times, places, points, draft turns. No DOM in here. */
import { CUP_POINTS } from '@/core/catalog';
import type { DraftState, Entrant } from '@/core/net';
import type { RaceResult } from '@/core/sim';

const MISSING = '–';

/** 83.456 → "1:23.456". A missing time (negative or not a number) gives a dash. */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return MISSING;
  // Work in whole milliseconds so that 59.9996 becomes 1:00.000 and never 0:60.000.
  const totalMs = Math.round(seconds * 1000);
  const minutes = Math.floor(totalMs / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${minutes}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

/** Gap behind the winner: "+1.500", or "+1:15.250" past a minute. Empty when there is none to show. */
export function formatGap(seconds: number, winnerSeconds: number): string {
  if (!Number.isFinite(seconds) || !Number.isFinite(winnerSeconds) || seconds < 0 || winnerSeconds < 0)
    return '';
  const gapMs = Math.round((seconds - winnerSeconds) * 1000);
  if (gapMs <= 0) return '';
  if (gapMs < 60000) return `+${(gapMs / 1000).toFixed(3)}`;
  return `+${formatTime(gapMs / 1000)}`;
}

export function ordinalSuffix(n: number): string {
  const lastTwo = Math.abs(n) % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return 'th';
  switch (lastTwo % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

/** 1 → "1st", 12 → "12th", 23 → "23rd". */
export function ordinal(n: number): string {
  return `${n}${ordinalSuffix(n)}`;
}

/** Cup points for a 1-based finishing place. */
export function pointsForRank(rank: number): number {
  return CUP_POINTS[rank - 1] ?? 0;
}

/**
 * Whole seconds until a deadline, rounded up (so "1" shows until the very end) and never negative.
 * `cap` guards against a clock that is far off: nobody should ever see "3041 s".
 */
export function secondsLeft(deadlineMs: number, nowMs: number, cap = Number.POSITIVE_INFINITY): number {
  const left = Math.ceil((deadlineMs - nowMs) / 1000);
  if (!Number.isFinite(left)) return 0;
  return Math.max(0, Math.min(cap, left));
}

/** Cup standings: most points first; ties go to the better single finish, then the lower seat. */
export function sortStandings(entrants: readonly Entrant[]): Entrant[] {
  const rankKey = (e: Entrant): number => (e.bestRank > 0 ? e.bestRank : Number.POSITIVE_INFINITY);
  return [...entrants].sort((a, b) => b.points - a.points || rankKey(a) - rankKey(b) || a.seat - b.seat);
}

/** Entrant id of whoever set the quickest lap, or null when nobody completed one. */
export function fastestLapEntrant(results: readonly RaceResult[]): string | null {
  let best: RaceResult | null = null;
  for (const r of results) {
    if (!(r.bestLap > 0)) continue;
    if (best === null || r.bestLap < best.bestLap) best = r;
  }
  return best ? best.entrant : null;
}

export interface DraftPhase {
  kind: 'mine' | 'waiting' | 'done';
  /** Entrant id of whoever is picking now. */
  picker: string | null;
  /** How many picks come before mine; 0 on my turn, -1 when I have picked or am not in the draft. */
  picksBeforeMe: number;
}

export function draftPhase(draft: DraftState, me: string | null): DraftPhase {
  const picker = draft.order[draft.turn] ?? null;
  if (picker === null) return { kind: 'done', picker: null, picksBeforeMe: -1 };
  const myIndex = me === null ? -1 : draft.order.indexOf(me);
  const picksBeforeMe = myIndex >= draft.turn ? myIndex - draft.turn : -1;
  return { kind: picker === me ? 'mine' : 'waiting', picker, picksBeforeMe };
}
