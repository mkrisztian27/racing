/** Cup points and standings (design §6.4). Pure helpers: every function returns new objects. */
import { CUP_POINTS } from '@/core/catalog';
import type { CupState, Entrant } from '@/core/net';
import { CUP_TRACKS } from '@/tracks';

/** Points first, then the best single finish, then the seat (so the order is never ambiguous). */
export function sortStandings(entrants: readonly Entrant[]): Entrant[] {
  const finish = (e: Entrant): number => (e.bestRank > 0 ? e.bestRank : Number.MAX_SAFE_INTEGER);
  return [...entrants].sort((a, b) => b.points - a.points || finish(a) - finish(b) || a.seat - b.seat);
}

export function newCup(entrants: readonly Entrant[]): CupState {
  return {
    tracks: [...CUP_TRACKS],
    raceIndex: 0,
    entrants: sortStandings(entrants),
    draft: null,
    finished: false,
  };
}

export function isLastRace(cup: CupState): boolean {
  return cup.raceIndex >= cup.tracks.length - 1;
}

/**
 * Adds one race's points. Each entrant is scored once, by the first result that names them with a
 * whole-numbered place; anything else in the list (it may have crossed a network) is ignored.
 */
export function scoreRace(cup: CupState, results: unknown): CupState {
  const rankOf = new Map<string, number>();
  for (const result of Array.isArray(results) ? results : []) {
    if (!result || typeof result !== 'object') continue;
    const { entrant, rank } = result as { entrant?: unknown; rank?: unknown };
    if (typeof entrant !== 'string' || typeof rank !== 'number' || !Number.isInteger(rank) || rank < 1)
      continue;
    if (!rankOf.has(entrant)) rankOf.set(entrant, rank);
  }
  const entrants = cup.entrants.map((e) => {
    const rank = rankOf.get(e.id);
    if (rank === undefined) return e;
    return {
      ...e,
      points: e.points + (CUP_POINTS[rank - 1] ?? 0),
      bestRank: e.bestRank > 0 ? Math.min(e.bestRank, rank) : rank,
    };
  });
  return { ...cup, entrants: sortStandings(entrants) };
}
