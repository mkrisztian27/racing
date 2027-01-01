/**
 * The wire format (design §9.2).
 *
 * Reliable channel: JSON GuestMsg / HostMsg. Fast channel: binary kart snapshots.
 * Nothing from another device is trusted: every message is checked here before the sessions see
 * it, and anything malformed comes back as null and is dropped. Parsing never throws.
 */
import { cleanName } from '@/core/catalog';
import type { GuestMsg, HostMsg, LobbyState, RaceResume, RejectReason, RoomPhase } from '@/core/net';
import type { EntityKind, NetEvent, RaceResult, RaceSetup } from '@/core/sim';
import {
  CPU_LEVELS,
  Item,
  MAX_KARTS,
  PILOT_IDS,
  SPEED_CLASSES,
  TRACK_IDS,
  type HitKind,
  type PilotId,
} from '@/core/types';
import { NET } from './tuning';

// =================================================================================================
// Small checks
// =================================================================================================

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isInt = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isPilot = (v: unknown): v is PilotId =>
  typeof v === 'string' && (PILOT_IDS as readonly string[]).includes(v);
const oneOf = (v: unknown, list: readonly string[]): boolean => typeof v === 'string' && list.includes(v);

const MAX_ID_CHARS = 40;
const REJECT_REASONS: readonly RejectReason[] = ['full', 'version', 'kicked', 'closed'];
const ROOM_PHASES: readonly RoomPhase[] = ['lobby', 'loading', 'racing', 'results', 'draft', 'podium'];

/** Rejoin tokens: 16..64 characters of [A-Za-z0-9_-]. */
export function isToken(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(v);
}

function parseJson(data: unknown, maxChars: number): Json | null {
  if (typeof data !== 'string' || data.length > maxChars) return null;
  try {
    const value: unknown = JSON.parse(data);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

// =================================================================================================
// Gameplay events
// =================================================================================================

const ENTITY_KINDS: readonly EntityKind[] = ['bolt', 'seeker', 'mine', 'comet', 'pulse'];
const HIT_KINDS: readonly HitKind[] = ['bolt', 'seeker', 'mine', 'pulse', 'comet', 'warp', 'hazard'];
const GONE_WHYS: readonly string[] = ['hit', 'expired', 'blocked'];
const ITEM_MAX = Math.max(...Object.values(Item));

/** What a field of an event must be: a kart, a kart or -1, a count, a number, a track position, or one of a few words. */
type Field = 'kart' | 'kartOrNone' | 'count' | 'item' | 'num' | 'pos' | readonly string[];

/** Every event there is, with every field it has. Anything else is dropped. */
const EVENT_FIELDS: Record<NetEvent['e'], Record<string, Field>> = {
  spawn: {
    id: 'count',
    kind: ENTITY_KINDS,
    owner: 'kart',
    at: 'pos',
    vs: 'num',
    vd: 'num',
    target: 'kartOrNone',
    time: 'num',
  },
  gone: { id: 'count', why: GONE_WHYS },
  hit: { kart: 'kart', by: HIT_KINDS, attacker: 'kartOrNone', entity: 'count' },
  use: { kart: 'kart', item: 'item' },
  box: { kart: 'kart', box: 'count' },
  shieldPop: { kart: 'kart' },
  lap: { kart: 'kart', lap: 'count', lapTime: 'num' },
  finish: { kart: 'kart', time: 'num' },
  pulse: { kart: 'kart', at: 'pos', time: 'num' },
  comet: { id: 'count', owner: 'kart', target: 'kart', time: 'num' },
};

const isPlain = (v: unknown): v is number => isNum(v) && Math.abs(v) <= 1e7;

function cleanField(kind: Field, v: unknown): unknown {
  if (typeof kind !== 'string') return typeof v === 'string' && kind.includes(v) ? v : undefined;
  switch (kind) {
    case 'kart':
      return isInt(v, 0, MAX_KARTS - 1) ? v : undefined;
    case 'kartOrNone':
      return isInt(v, -1, MAX_KARTS - 1) ? v : undefined;
    case 'count':
      return isInt(v, -1, 65535) ? v : undefined;
    case 'item':
      return isInt(v, 0, ITEM_MAX) ? v : undefined;
    case 'num':
      return isPlain(v) ? v : undefined;
    case 'pos':
      if (!isObject(v) || !isInt(v.ribbon, 0, 255) || !isPlain(v.s) || !isPlain(v.d) || !isPlain(v.h))
        return undefined;
      return { ribbon: v.ribbon, s: v.s, d: v.d, h: v.h };
  }
}

/**
 * Copies an event, keeping exactly the fields that kind of event has and only when each is of the
 * right type and in range: whole kart numbers, counts, finite numbers, a track position, one of
 * the known words. An event of an unknown kind, or with a field missing or of the wrong type, is
 * dropped whole — a text where a kart number belongs would otherwise be used to look things up.
 */
export function cleanEvent(raw: unknown): NetEvent | null {
  if (!isObject(raw) || typeof raw.e !== 'string' || !Object.prototype.hasOwnProperty.call(EVENT_FIELDS, raw.e))
    return null;
  const fields = EVENT_FIELDS[raw.e as NetEvent['e']];
  const out: Json = { e: raw.e };
  for (const key of Object.keys(fields)) {
    const v = cleanField(fields[key]!, Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : undefined);
    if (v === undefined) return null;
    out[key] = v;
  }
  return out as unknown as NetEvent;
}

/**
 * Who may send an event: the kart it is about (its owner decides what happens to it), 'host' for
 * host decisions, or 'any' for the end of an entity (the device whose kart it hit reports that).
 */
export function eventOwner(ev: NetEvent): number | 'host' | 'any' {
  const e = ev as unknown as Json;
  switch (ev.e) {
    case 'spawn':
      return ev.owner;
    case 'gone':
      return 'any';
    case 'pulse':
    case 'comet':
      return 'host';
    default:
      return isInt(e.kart, 0, MAX_KARTS - 1) ? e.kart : 'host';
  }
}

// =================================================================================================
// Room, setup and results (host → guest)
// =================================================================================================

function checkRoom(v: unknown): v is LobbyState {
  if (!isObject(v) || !isStr(v.roomCode, 16) || !oneOf(v.phase, ROOM_PHASES)) return false;
  if (!Array.isArray(v.players) || v.players.length > 16) return false;
  for (const p of v.players as unknown[]) {
    if (!isObject(p) || !isStr(p.id, MAX_ID_CHARS) || !isInt(p.seat, 0, MAX_KARTS - 1) || !isPilot(p.pilot))
      return false;
    if (typeof p.host !== 'boolean' || typeof p.connected !== 'boolean') return false;
    p.name = cleanName(p.name);
  }
  const s = v.settings;
  if (!isObject(s) || !oneOf(s.mode, ['single', 'cup']) || !oneOf(s.track, TRACK_IDS)) return false;
  if (!oneOf(s.speed, SPEED_CLASSES) || !oneOf(s.cpu, CPU_LEVELS) || typeof s.fillCpu !== 'boolean')
    return false;
  if (!Array.isArray(v.succession) || !v.succession.every((id) => isStr(id, MAX_ID_CHARS))) return false;
  if (!isNum(v.generation)) return false;
  // Later additions: kept when well-formed, dropped (not fatal) when not.
  if (v.proofs !== undefined && !checkProofs(v.proofs)) delete v.proofs;
  if (v.banned !== undefined && !(Array.isArray(v.banned) && v.banned.length <= 64 && v.banned.every(isProofText)))
    delete v.banned;
  if (v.races !== undefined && !isInt(v.races, 0, 1e9)) delete v.races;
  return v.cup === null || checkCup(v.cup);
}

const isProofText = (v: unknown): boolean => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);

function checkProofs(v: unknown): boolean {
  if (!isObject(v)) return false;
  const ids = Object.keys(v);
  return ids.length <= 64 && ids.every((id) => id !== '__proto__' && id.length <= MAX_ID_CHARS && isProofText(v[id]));
}

function checkCup(v: unknown): boolean {
  if (!isObject(v) || !Array.isArray(v.tracks) || !v.tracks.every((t) => oneOf(t, TRACK_IDS))) return false;
  if (!isInt(v.raceIndex, 0, 64) || typeof v.finished !== 'boolean') return false;
  if (!Array.isArray(v.entrants) || v.entrants.length > MAX_KARTS) return false;
  for (const e of v.entrants as unknown[]) {
    if (!isObject(e) || !isStr(e.id, MAX_ID_CHARS) || !isInt(e.seat, 0, MAX_KARTS - 1) || !isPilot(e.pilot))
      return false;
    if (typeof e.human !== 'boolean' || !isNum(e.points) || !isNum(e.bestRank) || !isStrings(e.upgrades, 32))
      return false;
    e.name = cleanName(e.name);
  }
  const d = v.draft;
  if (d === null) return true;
  if (!isObject(d) || !Array.isArray(d.cards) || d.cards.length > 32 || !isStrings(d.order, 16)) return false;
  if (!isInt(d.turn, 0, 64) || !isNum(d.deadline)) return false;
  return (d.cards as unknown[]).every(
    (c) => isObject(c) && isStr(c.upgrade, 32) && (c.takenBy === null || isStr(c.takenBy, MAX_ID_CHARS)),
  );
}

function isStrings(v: unknown, max: number): boolean {
  return Array.isArray(v) && v.length <= max && v.every((s) => isStr(s, MAX_ID_CHARS));
}

function checkSetup(v: unknown): v is RaceSetup {
  if (!isObject(v) || !isInt(v.raceId, 0, 1e9) || !oneOf(v.trackId, TRACK_IDS) || !isInt(v.laps, 1, 99))
    return false;
  if (!oneOf(v.speed, SPEED_CLASSES) || !oneOf(v.cpu, CPU_LEVELS) || !isNum(v.seed)) return false;
  if (!Array.isArray(v.karts) || v.karts.length < 1 || v.karts.length > MAX_KARTS) return false;
  const seen = new Set<number>();
  for (const k of v.karts as unknown[]) {
    if (!isObject(k) || !isInt(k.id, 0, v.karts.length - 1) || seen.has(k.id)) return false;
    seen.add(k.id);
    if (!isInt(k.seat, 0, MAX_KARTS - 1) || !isPilot(k.pilot) || typeof k.human !== 'boolean') return false;
    if (!isStr(k.entrant, MAX_ID_CHARS) || !isStrings(k.upgrades, 32)) return false;
    k.name = cleanName(k.name);
  }
  return true;
}

function checkResults(v: unknown): v is RaceResult[] {
  if (!Array.isArray(v) || v.length > MAX_KARTS) return false;
  for (const r of v as unknown[]) {
    if (
      !isObject(r) ||
      !isInt(r.kart, 0, MAX_KARTS - 1) ||
      !isStr(r.entrant, MAX_ID_CHARS) ||
      !isPilot(r.pilot)
    )
      return false;
    if (!isInt(r.seat, 0, MAX_KARTS - 1) || typeof r.human !== 'boolean' || !isInt(r.rank, 1, MAX_KARTS))
      return false;
    if (!isNum(r.time) || !isNum(r.bestLap) || typeof r.finished !== 'boolean') return false;
    r.name = cleanName(r.name);
  }
  return true;
}

function checkResume(v: unknown): v is RaceResume {
  if (!isObject(v) || !checkSetup(v.setup) || !isInt(v.kart, -1, MAX_KARTS - 1) || !isNum(v.goAt)) return false;
  if (v.driven !== undefined && typeof v.driven !== 'boolean') delete v.driven;
  return true;
}

// =================================================================================================
// Reliable messages
// =================================================================================================

/** A message from a guest, checked. Names come back cleaned. */
export function parseGuestMsg(data: unknown): GuestMsg | null {
  const m = parseJson(data, NET.maxGuestMsgChars);
  if (!m) return null;
  switch (m.t) {
    case 'hello': {
      if (!isNum(m.v) || !isPilot(m.pilot) || !isToken(m.token) || typeof m.name !== 'string') return null;
      const hello: GuestMsg = { t: 'hello', v: m.v, name: cleanName(m.name), pilot: m.pilot, token: m.token };
      if (typeof m.seat === 'string' && m.seat.length > 0 && m.seat.length <= MAX_ID_CHARS)
        hello.seat = m.seat;
      return hello;
    }
    case 'setMe': {
      const out: GuestMsg = { t: 'setMe' };
      if (m.name !== undefined) {
        if (typeof m.name !== 'string') return null;
        out.name = cleanName(m.name);
      }
      if (m.pilot !== undefined) {
        if (!isPilot(m.pilot)) return null;
        out.pilot = m.pilot;
      }
      return out;
    }
    case 'sync':
      return isNum(m.c) ? { t: 'sync', c: m.c } : null;
    case 'loaded':
      return isInt(m.raceId, 0, 1e9) ? { t: 'loaded', raceId: m.raceId } : null;
    case 'ev': {
      const ev = cleanEvent(m.ev);
      return ev && isInt(m.raceId, 0, 1e9) ? { t: 'ev', raceId: m.raceId, ev } : null;
    }
    case 'pick':
      return isInt(m.card, 0, 63) ? { t: 'pick', card: m.card } : null;
    case 'bye':
      return { t: 'bye' };
    default:
      return null;
  }
}

/** A message from the host, checked. Names inside come back cleaned. */
export function parseHostMsg(data: unknown): HostMsg | null {
  const m = parseJson(data, NET.maxHostMsgChars);
  if (!m) return null;
  switch (m.t) {
    case 'welcome':
      if (!isStr(m.you, MAX_ID_CHARS) || !checkRoom(m.room) || !isNum(m.hostTime)) return null;
      if (m.race !== null && !checkResume(m.race)) return null;
      return { t: 'welcome', you: m.you, room: m.room, hostTime: m.hostTime, race: m.race };
    case 'reject':
      return oneOf(m.reason, REJECT_REASONS) ? { t: 'reject', reason: m.reason as RejectReason } : null;
    case 'room':
      return checkRoom(m.room) ? { t: 'room', room: m.room } : null;
    case 'syncAck':
      return isNum(m.c) && isNum(m.h) ? { t: 'syncAck', c: m.c, h: m.h } : null;
    case 'raceInit':
      return checkSetup(m.setup) && isInt(m.kart, -1, MAX_KARTS - 1)
        ? { t: 'raceInit', setup: m.setup, kart: m.kart }
        : null;
    case 'raceGo':
      return isInt(m.raceId, 0, 1e9) && isNum(m.goAt)
        ? { t: 'raceGo', raceId: m.raceId, goAt: m.goAt }
        : null;
    case 'ev': {
      const ev = cleanEvent(m.ev);
      return ev && isInt(m.raceId, 0, 1e9) ? { t: 'ev', raceId: m.raceId, ev } : null;
    }
    case 'raceEnd':
      if (!isInt(m.raceId, 0, 1e9) || !checkResults(m.results) || !checkRoom(m.room)) return null;
      return { t: 'raceEnd', raceId: m.raceId, results: m.results, room: m.room };
    case 'kick':
      return { t: 'kick' };
    case 'bye':
      return { t: 'bye' };
    default:
      return null;
  }
}

// =================================================================================================
// Fast channel: kart snapshots (binary) — see session/snapshot.ts
// =================================================================================================

export {
  SNAPSHOT_HEADER_BYTES,
  SNAPSHOT_KART_BYTES,
  SNAPSHOT_VERSION,
  decodeSnapshots,
  encodeSnapshots,
  type KartSnapshot,
  type SnapshotPacket,
} from './session/snapshot';
