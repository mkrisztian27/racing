/** How a solo race ends and what its results say (design §6.4). */
import { describe, expect, it } from 'vitest';
import { STORAGE_KEY } from '@/game/settings';
import { rig, runUntil, screen, settle, useFakeClock } from '@/game/testing/rig';

useFakeClock();

const RACE_FRAMES = 60 * 600;

describe('the end of a solo race', () => {
  for (const track of ['megacity', 'orbital', 'alien'] as const) {
    it(`ends when the player finishes and ranks everybody (${track})`, async () => {
      const { app, r } = rig(`?solo=${track}&laps=1&cpu=7&speed=hyper&autopilot=1&skipintro=1&seed=5`);
      await settle();
      expect(app.race()!.karts).toHaveLength(8);
      runUntil(app, () => screen(app) === 'results', RACE_FRAMES);
      const state = app.store.get();
      const { results, me, trackId } = state.results!;
      const race = app.race()!;
      expect(trackId).toBe(track);

      // Everybody once, in places 1..8.
      expect(results.map((x) => x.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      expect(new Set(results.map((x) => x.entrant)).size).toBe(8);
      expect(results.map((x) => x.kart).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);

      // The player's finish ended it, so theirs is the last (largest) time on the sheet.
      const mine = results.find((x) => x.entrant === me)!;
      expect(mine.finished).toBe(true);
      expect(race.time).toBeLessThan(mine.time + 0.2);
      const finishers = results.filter((x) => x.finished);
      const others = results.filter((x) => !x.finished);
      expect(results.slice(0, finishers.length)).toEqual(finishers);
      for (let n = 1; n < finishers.length; n++) {
        expect(finishers[n]!.time).toBeGreaterThanOrEqual(finishers[n - 1]!.time);
      }
      for (const x of finishers) {
        expect(x.time).toBeGreaterThan(20);
        expect(x.time).toBeLessThanOrEqual(mine.time);
        expect(x.bestLap).toBeGreaterThan(0);
        expect(x.bestLap).toBeLessThanOrEqual(x.time + 1e-6);
      }
      // Whoever was still driving is placed by how far they had got (the scene has moved a few ticks on).
      const progress = (kart: number): number => race.karts[kart]!.progress;
      for (const x of others) expect(x.time).toBe(-1);
      // ... and is given an estimated time instead of "did not finish": later than every real finish,
      // in the order on track, and not absurdly far off.
      const estimates = state.results!.estimates!;
      expect(Object.keys(estimates).map(Number).sort()).toEqual(others.map((x) => x.kart).sort());
      let previous = mine.time;
      for (const x of others) {
        expect(estimates[x.kart]).toBeGreaterThan(previous);
        expect(estimates[x.kart]).toBeLessThan(mine.time * 3);
        previous = estimates[x.kart]!;
      }
      for (let n = 1; n < others.length; n++) {
        expect(progress(others[n]!.kart)).toBeLessThan(progress(others[n - 1]!.kart) + 3);
      }

      // The finish camera takes over, the controls go away, and a computer driver has the player's kart.
      expect(r.calls.filter((c) => c.startsWith('camera:')).at(-1)).toBe('camera:finish');
      expect(race.karts.every((k) => k.control === 'ai')).toBe(true);
      const before = progress(race.myKart);
      runUntil(app, () => false, 120);
      expect(app.race()!.karts[race.myKart]!.progress).toBeGreaterThan(before + 5);
      // … and the results on screen do not change while it drives on.
      expect(app.store.get().results).toBe(state.results);
      expect(app.problems).toEqual([]);
    });
  }

  it('shows one set of results per race, also after a restart and after "race again"', async () => {
    const { app } = rig('?solo=megacity&laps=1&cpu=2&speed=hyper&autopilot=1&skipintro=1&seed=5');
    const seen: unknown[] = [];
    app.store.subscribe((s) => {
      if (s.results && seen.at(-1) !== s.results) seen.push(s.results);
    });
    await settle();
    runUntil(app, () => app.race()!.time > 5, 900);
    app.actions.restartRace();
    await settle();
    runUntil(app, () => screen(app) === 'results', RACE_FRAMES);
    expect(seen).toHaveLength(1);
    expect(app.store.get().results!.results).toHaveLength(3);

    // Restart from the results: the old results go away at once and the new race produces its own.
    app.actions.restartRace();
    expect(app.store.get()).toMatchObject({ screen: 'loading', results: null });
    await settle();
    runUntil(app, () => screen(app) === 'results', RACE_FRAMES);
    expect(seen).toHaveLength(2);
    expect(app.store.get().results!.results.map((x) => x.rank)).toEqual([1, 2, 3]);

    // "Race again" is advance + start in one tap.
    app.actions.advance();
    app.actions.startRace();
    await settle();
    expect(app.store.get()).toMatchObject({ screen: 'race', results: null });
    runUntil(app, () => screen(app) === 'results', RACE_FRAMES);
    expect(seen).toHaveLength(3);
    runUntil(app, () => false, 300);
    expect(seen).toHaveLength(3);
  });

  it('keeps a best time through a reload, and only a better one replaces it', async () => {
    const first = rig('?solo=megacity&cpu=0&skipintro=1&render=0');
    await settle();
    runUntil(first.app, () => screen(first.app) === 'results', 60 * 400, 50);
    const best = first.app.store.get().bests.megacity!;
    expect(first.app.store.get().results).toMatchObject({ newBestLap: true, newBestRace: true });

    // The same device later: the time is back, and an identical race is no new best.
    const saved = first.storage.data[STORAGE_KEY]!;
    const again = rig('?solo=megacity&cpu=0&skipintro=1&render=0', { storage: first.storage });
    expect(again.app.store.get().bests.megacity).toEqual(best);
    await settle();
    runUntil(again.app, () => screen(again.app) === 'results', 60 * 400, 50);
    expect(again.app.store.get().results).toMatchObject({ newBestLap: false, newBestRace: false });
    expect(first.storage.data[STORAGE_KEY]).toBe(saved);

    // A one-lap test race or a race the computer drove must not count.
    const shorter = rig('?solo=megacity&cpu=0&skipintro=1&render=0&laps=1', { storage: first.storage });
    await settle();
    runUntil(shorter.app, () => screen(shorter.app) === 'results', 60 * 400, 50);
    expect(shorter.app.store.get().bests.megacity).toEqual(best);
  });

  it('keeps best times apart by speed class, and shows the ones of the chosen speed', async () => {
    const fast = rig('?cpu=0&skipintro=1&render=0');
    const raceAt = async (speed: 'race' | 'hyper') => {
      const { app } = fast;
      app.actions.openSolo();
      app.actions.setRaceSettings({ speed });
      app.actions.startRace();
      await settle();
      runUntil(app, () => screen(app) === 'results', 60 * 400, 50);
      const { results, bests } = app.store.get();
      app.actions.goHome();
      return { results: results!, best: bests.megacity! };
    };
    const hyper = await raceAt('hyper');
    const normal = await raceAt('race');
    expect(normal.best.race).toBeGreaterThan(hyper.best.race);
    // The slower class has records of its own to set.
    expect(normal.results).toMatchObject({ newBestLap: true, newBestRace: true, bestTime: normal.best.race });

    // After a reload, too; and the cards follow the speed switch.
    const { app } = rig('', { storage: fast.storage });
    expect(app.store.get().bests.megacity).toEqual(normal.best);
    app.actions.openSolo();
    app.actions.setRaceSettings({ speed: 'hyper' });
    expect(app.store.get().bests.megacity).toEqual(hyper.best);
    app.actions.setRaceSettings({ speed: 'cruise' });
    expect(app.store.get().bests).toEqual({});
    app.actions.setRaceSettings({ speed: 'race' });
    expect(app.store.get().bests.megacity).toEqual(normal.best);
  });

  it('a cup race driven with upgrades sets no best time; the first race of the cup does', async () => {
    const { app } = rig('?cpu=0&skipintro=1&render=0');
    app.actions.openSolo();
    app.actions.setRaceSettings({ mode: 'cup' });
    app.actions.startRace();
    await settle();
    runUntil(app, () => screen(app) === 'results', 60 * 400, 50);
    const first = app.store.get();
    expect(first.results).toMatchObject({ newBestRace: true });
    expect(Object.keys(first.bests)).toHaveLength(1);

    app.actions.advance();
    runUntil(app, () => false, 20, 500);
    app.actions.advance();
    await settle();
    expect(app.race()!.karts[0]!.upgrades).toHaveLength(1);
    runUntil(app, () => screen(app) === 'results', 60 * 400, 50);
    const second = app.store.get();
    expect(second.results!.trackId).not.toBe(first.results!.trackId);
    expect(second.results).toMatchObject({ newBestLap: false, newBestRace: false });
    expect(second.results!.bestTime).toBeUndefined();
    expect(second.bests).toEqual(first.bests);
  });
});
