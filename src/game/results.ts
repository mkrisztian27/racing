/**
 * What the results sheet says about karts that were still racing when the race ended (design §6.4:
 * a race ends when the last person crosses the line, or 40 s after the first one did). Their order
 * is the order on track; their time is an estimate from the distance left and their pace so far.
 */
import type { LobbyState } from '@/core/net';
import type { IWorld, RaceResult } from '@/core/sim';

/** Slower than this on average (m/s) and no honest finishing time can be named. */
const MIN_PACE = 1;
/** An estimate further than this past the end of the race (s) is not worth printing. */
const MAX_AHEAD = 600;

/**
 * Estimated finishing times, by kart id, for the karts in `results` that had not finished. A kart
 * is left out (and reads "Did not finish") when its player had dropped out of the room. One that
 * was hardly moving gets 0: still racing, but no time to name. Estimates never undercut the last
 * real finish, and follow the finishing order.
 */
export function estimateFinishes(
  world: IWorld,
  results: readonly RaceResult[],
  room: LobbyState | null,
): Record<number, number> {
  const out: Record<number, number> = {};
  const total = world.setup.laps * world.track.length;
  let floor = Math.max(0, world.time);
  for (const r of results) if (r.finished && r.time > floor) floor = r.time;
  const clock = floor;
  for (const r of [...results].sort((a, b) => a.rank - b.rank)) {
    if (r.finished) continue;
    const kart = world.karts[r.kart];
    if (!kart) continue;
    if (r.human && room && !room.players.some((p) => p.id === r.entrant && p.connected)) continue;
    const pace = clock > 0 ? kart.progress / clock : 0;
    const time = pace >= MIN_PACE ? clock + Math.max(0, total - kart.progress) / pace : Infinity;
    if (!Number.isFinite(time) || time > clock + MAX_AHEAD) {
      out[r.kart] = 0;
      continue;
    }
    floor = Math.max(time, floor + 0.001);
    out[r.kart] = floor;
  }
  return out;
}
