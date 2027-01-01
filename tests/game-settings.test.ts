import { describe, expect, it } from 'vitest';
import { RANDOM_NAMES } from '@/core/catalog';
import { PILOT_IDS } from '@/core/types';
import {
  bestsBySpeed,
  defaultSettings,
  loadSave,
  recordBests,
  sanitizeBests,
  sanitizeSettings,
  SAVE_VERSION,
  STORAGE_KEY,
  storeSave,
  type StorageLike,
} from '@/game/settings';

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (key in data ? data[key]! : null),
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

const brokenStorage: StorageLike = {
  getItem() {
    throw new Error('SecurityError');
  },
  setItem() {
    throw new Error('QuotaExceededError');
  },
};

describe('settings', () => {
  it('gives a new player a random name and pilot from the lists', () => {
    const a = defaultSettings(() => 0);
    const b = defaultSettings(() => 0.999999);
    expect(a.name).toBe(RANDOM_NAMES[0]);
    expect(b.name).toBe(RANDOM_NAMES[RANDOM_NAMES.length - 1]);
    expect(PILOT_IDS).toContain(a.pilot);
    expect(PILOT_IDS).toContain(b.pilot);
    expect(defaultSettings(() => 1).name).toBe(RANDOM_NAMES[RANDOM_NAMES.length - 1]);
  });

  it('keeps valid fields and replaces invalid ones', () => {
    const fallback = defaultSettings(() => 0);
    const clean = sanitizeSettings(
      {
        name: '  <b>Zed</b>  ',
        pilot: 'rook',
        autoAccel: 'sometimes',
        steerAssist: 'yes',
        touchScheme: 'tilt',
        musicVolume: 7,
        sfxVolume: Number.NaN,
        quality: 'ultra',
        reducedMotion: true,
        seenHowTo: 1,
        extra: 'ignored',
      },
      fallback,
    );
    expect(clean).toEqual({
      ...fallback,
      name: 'bZed/b',
      pilot: 'rook',
      touchScheme: 'tilt',
      musicVolume: 1,
      reducedMotion: true,
    });
    expect(Object.keys(clean)).not.toContain('extra');
  });

  it('falls back entirely for things that are not objects', () => {
    const fallback = defaultSettings(() => 0.5);
    for (const raw of [null, undefined, 3, 'x', [1, 2]]) expect(sanitizeSettings(raw, fallback)).toEqual(fallback);
  });

  it('never lets a name become empty or too long', () => {
    const fallback = defaultSettings(() => 0);
    expect(sanitizeSettings({ name: '   ' }, fallback).name).toBe(fallback.name);
    expect(sanitizeSettings({ name: 'x'.repeat(50) }, fallback).name).toHaveLength(14);
  });
});

describe('best times', () => {
  it('keeps only known tracks with sane times', () => {
    expect(
      sanitizeBests({
        megacity: { lap: 31.5, race: 99.2 },
        orbital: { lap: -1, race: 50 },
        alien: { lap: '30', race: 90 },
        atlantis: { lap: 1, race: 2 },
      }),
    ).toEqual({ megacity: { lap: 31.5, race: 99.2 } });
    expect(sanitizeBests('nope')).toEqual({});
  });

  it('records a first time, then only improvements', () => {
    let u = recordBests({}, 'megacity', { finished: true, time: 100, bestLap: 32 });
    expect(u).toEqual({ bests: { megacity: { lap: 32, race: 100 } }, newBestLap: true, newBestRace: true });
    u = recordBests(u.bests, 'megacity', { finished: true, time: 101, bestLap: 31 });
    expect(u).toEqual({ bests: { megacity: { lap: 31, race: 100 } }, newBestLap: true, newBestRace: false });
    const same = recordBests(u.bests, 'megacity', { finished: true, time: 120, bestLap: 40 });
    expect(same.bests).toBe(u.bests);
    expect(same.newBestLap || same.newBestRace).toBe(false);
  });

  it('ignores a race that was not finished', () => {
    const u = recordBests({}, 'alien', { finished: false, time: -1, bestLap: 30 });
    expect(u).toEqual({ bests: {}, newBestLap: false, newBestRace: false });
  });
});

describe('save file', () => {
  it('round-trips through one versioned key', () => {
    const storage = memoryStorage();
    const settings = { ...defaultSettings(() => 0), name: 'Ada', musicVolume: 0.25 };
    expect(storeSave(storage, { settings, bests: { orbital: { lap: 40, race: 130 } } })).toBe(true);
    expect(Object.keys(storage.data)).toEqual([STORAGE_KEY]);
    expect(STORAGE_KEY).toContain(String(SAVE_VERSION));
    const loaded = loadSave(storage, () => 0.9);
    expect(loaded.settings).toEqual(settings);
    expect(loaded.bests).toEqual({ orbital: { lap: 40, race: 130 } });
  });

  it('keeps one table of best times per speed class, and finds a place for the times of an old save', () => {
    const settings = defaultSettings(() => 0);
    const old = { megacity: { lap: 30, race: 95 } };
    // An old save has one table and does not say at which speed: the one used last on the device.
    expect(bestsBySpeed({ settings, bests: old })).toEqual({ race: old });
    expect(bestsBySpeed({ settings, bests: old, race: { speed: 'hyper' } })).toEqual({ hyper: old });

    const storage = memoryStorage();
    const times = { race: { alien: { lap: 50, race: 155 } }, hyper: old };
    storeSave(storage, { settings, bests: old, times, race: { speed: 'cruise' } });
    expect(bestsBySpeed(loadSave(storage))).toEqual(times);

    storage.data[STORAGE_KEY] = JSON.stringify({
      v: SAVE_VERSION,
      settings,
      bests: old,
      times: { race: { megacity: { lap: -1, race: 9 }, moon: { lap: 1, race: 2 } }, warp: old, hyper: 'fast' },
    });
    expect(bestsBySpeed(loadSave(storage))).toEqual({ race: {} });
    storage.data[STORAGE_KEY] = JSON.stringify({ v: SAVE_VERSION, settings, bests: old, times: 'none' });
    expect(bestsBySpeed(loadSave(storage))).toEqual({ race: old });
  });

  it('starts fresh from damaged text, another version, or no storage at all', () => {
    const fresh = defaultSettings(() => 0);
    expect(loadSave(memoryStorage({ [STORAGE_KEY]: '{not json' }), () => 0).settings).toEqual(fresh);
    expect(loadSave(memoryStorage({ [STORAGE_KEY]: '[]' }), () => 0).settings).toEqual(fresh);
    const other = JSON.stringify({ v: SAVE_VERSION + 1, settings: { name: 'Old' } });
    expect(loadSave(memoryStorage({ [STORAGE_KEY]: other }), () => 0).settings).toEqual(fresh);
    expect(loadSave(null, () => 0)).toEqual({ settings: fresh, bests: {}, race: {} });
  });

  it('survives storage that throws', () => {
    expect(loadSave(brokenStorage, () => 0).settings).toEqual(defaultSettings(() => 0));
    expect(storeSave(brokenStorage, { settings: defaultSettings(() => 0), bests: {} })).toBe(false);
    expect(storeSave(null, { settings: defaultSettings(() => 0), bests: {} })).toBe(false);
  });

  it('remembers the race that was set up, field by field, and drops what it does not know', () => {
    const storage = memoryStorage();
    const settings = defaultSettings(() => 0);
    storeSave(storage, { settings, bests: {}, race: { mode: 'cup', track: 'alien', speed: 'hyper', cpu: 'hard', fillCpu: false } });
    expect(loadSave(storage, () => 0).race).toEqual({ mode: 'cup', track: 'alien', speed: 'hyper', cpu: 'hard', fillCpu: false });
    storage.data[STORAGE_KEY] = JSON.stringify({ v: SAVE_VERSION, settings, bests: {}, race: { mode: 'marathon', track: 'moon', speed: 'hyper', cpu: 7, fillCpu: 'yes' } });
    expect(loadSave(storage, () => 0).race).toEqual({ speed: 'hyper' });
    // A save from before race settings were kept.
    storage.data[STORAGE_KEY] = JSON.stringify({ v: SAVE_VERSION, settings, bests: {} });
    expect(loadSave(storage, () => 0).race).toEqual({});
  });
});
