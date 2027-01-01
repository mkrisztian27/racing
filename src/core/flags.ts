/**
 * URL parameters. `r` is the room code in a share link; the rest are test and development hooks
 * (design §7.4). Everything is optional and validated; unknown values fall back to defaults.
 */
import { CPU_LEVELS, SPEED_CLASSES, TRACK_IDS, type CpuLevel, type Quality, type SpeedClass, type TrackId } from './types';

export interface Flags {
  /** Room code from a share link (?r=CODE), upper-cased, or null. */
  room: string | null;
  /** ?solo=megacity — skip the menus straight into a solo race on that track. */
  solo: TrackId | null;
  /** ?laps=1 */
  laps: number | null;
  /** ?cpu=3 — number of computer drivers (0..7). */
  cpuCount: number | null;
  /** ?level=hard */
  level: CpuLevel | null;
  /** ?speed=hyper */
  speed: SpeedClass | null;
  /** ?autopilot=1 — the local kart is driven by a computer driver. */
  autopilot: boolean;
  /** ?seed=123 */
  seed: number | null;
  /** ?quality=low */
  quality: Quality | null;
  /** ?skipintro=1 — no flyover; countdown starts immediately. */
  skipIntro: boolean;
  /** ?transport=local — same-browser loopback instead of the network. */
  transport: 'peer' | 'local';
  /** ?mute=1 */
  mute: boolean;
  /** ?debug=1 — on-screen debug readout. */
  debug: boolean;
  /** ?host=1 — with transport=local: create a room immediately (used by browser tests). */
  autoHost: boolean;
  /** ?render=0 — run the game without drawing frames (fast browser tests on a machine with no GPU). */
  noRender: boolean;
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

function intIn(value: string | null, lo: number, hi: number): number | null {
  if (value === null || !/^-?\d+$/.test(value)) return null;
  const n = Number.parseInt(value, 10);
  return n >= lo && n <= hi ? n : null;
}

function truthy(value: string | null): boolean {
  return value === '1' || value === 'true';
}

export function parseFlags(search: string): Flags {
  const q = new URLSearchParams(search);
  // Chat apps and people add to a link: a full stop, a bracket, a character that cannot be seen.
  const rawRoom = (q.get('r') ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase();
  return {
    room: /^[A-Z0-9]{4,8}$/.test(rawRoom) ? rawRoom : null,
    solo: oneOf(q.get('solo'), TRACK_IDS),
    laps: intIn(q.get('laps'), 1, 9),
    cpuCount: intIn(q.get('cpu'), 0, 7),
    level: oneOf(q.get('level'), CPU_LEVELS),
    speed: oneOf(q.get('speed'), SPEED_CLASSES),
    autopilot: truthy(q.get('autopilot')),
    seed: intIn(q.get('seed'), 0, 0x7fffffff),
    quality: oneOf(q.get('quality'), ['low', 'medium', 'high'] as const),
    skipIntro: truthy(q.get('skipintro')),
    transport: q.get('transport') === 'local' ? 'local' : 'peer',
    mute: truthy(q.get('mute')),
    debug: truthy(q.get('debug')),
    autoHost: truthy(q.get('host')),
    noRender: q.get('render') === '0',
  };
}
