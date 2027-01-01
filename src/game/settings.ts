/**
 * What the device remembers: settings and best times, under one versioned localStorage key.
 * Everything read back is validated field by field, and every storage call may fail (private
 * browsing, storage switched off, quota) without breaking the game.
 */
import type { BestTimes, BestTimesBySpeed, Settings, TouchScheme } from '@/core/app';
import { cleanName, RANDOM_NAMES } from '@/core/catalog';
import type { RaceSettings } from '@/core/net';
import { CPU_LEVELS, PILOT_IDS, SPEED_CLASSES, TRACK_IDS, type PilotId, type Quality, type TrackId } from '@/core/types';

/** The version is part of the key: a future format starts clean instead of misreading this one. */
export const SAVE_VERSION = 1;
export const STORAGE_KEY = `nebula-dash.save.v${SAVE_VERSION}`;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface SaveData {
  settings: Settings;
  /**
   * Best times as they were kept before there was one table per speed class. Still written (the
   * table on show), so that a page loaded before the update finds times it can read.
   */
  bests: BestTimes;
  /** Best times per speed class. Absent in a save from before; see bestsBySpeed(). */
  times?: BestTimesBySpeed;
  /** The race set up last on this device (track, speed, computer drivers, single race or cup). */
  race?: Partial<RaceSettings>;
}

const AUTO_ACCEL = ['auto', 'on', 'off'] as const;
const TOUCH_SCHEMES: readonly TouchScheme[] = ['pad', 'buttons', 'tilt'];
const QUALITIES: readonly ('auto' | Quality)[] = ['auto', 'low', 'medium', 'high'];

function pick<T>(list: readonly T[], random: () => number): T {
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))]!;
}

export function defaultSettings(random: () => number = Math.random, reducedMotion = false): Settings {
  return {
    name: pick(RANDOM_NAMES, random),
    pilot: pick(PILOT_IDS, random),
    autoAccel: 'auto',
    steerAssist: false,
    touchScheme: 'pad',
    musicVolume: 0.7,
    sfxVolume: 0.9,
    quality: 'auto',
    reducedMotion,
    seenHowTo: false,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function oneOf<T>(value: unknown, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly unknown[]).includes(value) ? (value as T) : fallback;
}

function volume(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** Every field of `raw` that is valid, and `fallback`'s value for every field that is not. */
export function sanitizeSettings(raw: unknown, fallback: Settings): Settings {
  const r = isRecord(raw) ? raw : {};
  return {
    name: cleanName(r.name) || fallback.name,
    pilot: oneOf<PilotId>(r.pilot, PILOT_IDS, fallback.pilot),
    autoAccel: oneOf(r.autoAccel, AUTO_ACCEL, fallback.autoAccel),
    steerAssist: flag(r.steerAssist, fallback.steerAssist),
    touchScheme: oneOf(r.touchScheme, TOUCH_SCHEMES, fallback.touchScheme),
    musicVolume: volume(r.musicVolume, fallback.musicVolume),
    sfxVolume: volume(r.sfxVolume, fallback.sfxVolume),
    quality: oneOf(r.quality, QUALITIES, fallback.quality),
    reducedMotion: flag(r.reducedMotion, fallback.reducedMotion),
    seenHowTo: flag(r.seenHowTo, fallback.seenHowTo),
  };
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 36000;
}

export function sanitizeBests(raw: unknown): BestTimes {
  const bests: BestTimes = {};
  if (!isRecord(raw)) return bests;
  for (const id of TRACK_IDS) {
    const entry = raw[id];
    if (isRecord(entry) && isTime(entry.lap) && isTime(entry.race)) bests[id] = { lap: entry.lap, race: entry.race };
  }
  return bests;
}

/** The tables that are there, each cleaned like sanitizeBests. */
function sanitizeTimes(raw: Record<string, unknown>): BestTimesBySpeed {
  const times: BestTimesBySpeed = {};
  for (const speed of SPEED_CLASSES) if (isRecord(raw[speed])) times[speed] = sanitizeBests(raw[speed]);
  return times;
}

/**
 * The best times of a save, per speed class. An old save does not say at which speed its times were
 * driven: they are taken for times of the class used last on the device, or else of the normal one.
 */
export function bestsBySpeed(save: SaveData): BestTimesBySpeed {
  return save.times ?? { [save.race?.speed ?? 'race']: save.bests };
}

/** The valid fields of a remembered race setup; anything else is left to the defaults. */
export function sanitizeRaceSettings(raw: unknown): Partial<RaceSettings> {
  const race: Partial<RaceSettings> = {};
  if (!isRecord(raw)) return race;
  if (raw.mode === 'single' || raw.mode === 'cup') race.mode = raw.mode;
  if ((TRACK_IDS as readonly unknown[]).includes(raw.track)) race.track = raw.track as TrackId;
  if ((SPEED_CLASSES as readonly unknown[]).includes(raw.speed)) race.speed = raw.speed as RaceSettings['speed'];
  if ((CPU_LEVELS as readonly unknown[]).includes(raw.cpu)) race.cpu = raw.cpu as RaceSettings['cpu'];
  if (typeof raw.fillCpu === 'boolean') race.fillCpu = raw.fillCpu;
  return race;
}

/** Reads the save. Anything missing, damaged or from another version falls back to fresh defaults. */
export function loadSave(storage: StorageLike | null, random: () => number = Math.random, reducedMotion = false): SaveData {
  const defaults = defaultSettings(random, reducedMotion);
  let parsed: unknown = null;
  try {
    const text = storage?.getItem(STORAGE_KEY) ?? null;
    if (text !== null) parsed = JSON.parse(text);
  } catch {
    parsed = null; // storage refused, or the text is not JSON
  }
  if (!isRecord(parsed) || parsed.v !== SAVE_VERSION) return { settings: defaults, bests: {}, race: {} };
  return {
    settings: sanitizeSettings(parsed.settings, defaults),
    bests: sanitizeBests(parsed.bests),
    ...(isRecord(parsed.times) ? { times: sanitizeTimes(parsed.times) } : {}),
    race: sanitizeRaceSettings(parsed.race),
  };
}

/** Writes the save. Returns false when the device would not keep it. */
export function storeSave(storage: StorageLike | null, data: SaveData): boolean {
  if (!storage) return false;
  try {
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        v: SAVE_VERSION,
        settings: data.settings,
        bests: data.bests,
        ...(data.times ? { times: data.times } : {}),
        race: data.race ?? {},
      }),
    );
    return true;
  } catch {
    return false;
  }
}

export interface BestsUpdate {
  bests: BestTimes;
  newBestLap: boolean;
  newBestRace: boolean;
}

/** Folds one finished race into the best times of its speed class. A first time on a track counts as a new best. */
export function recordBests(bests: BestTimes, trackId: TrackId, race: { finished: boolean; time: number; bestLap: number }): BestsUpdate {
  if (!race.finished || !isTime(race.time) || !isTime(race.bestLap)) return { bests, newBestLap: false, newBestRace: false };
  const old = bests[trackId];
  const newBestLap = !old || race.bestLap < old.lap;
  const newBestRace = !old || race.time < old.race;
  if (!newBestLap && !newBestRace) return { bests, newBestLap, newBestRace };
  const entry = { lap: newBestLap ? race.bestLap : old!.lap, race: newBestRace ? race.time : old!.race };
  return { bests: { ...bests, [trackId]: entry }, newBestLap, newBestRace };
}
