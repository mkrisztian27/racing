import { describe, expect, it } from 'vitest';
import { CUP_POINTS } from '@/core/catalog';
import type { CupState } from '@/core/net';
import type { IWorld } from '@/core/sim';
import { Item } from '@/core/types';
import type { App } from '@/game/app';
import { DRAFT } from '@/game/tuning';
import { fakeRenderer, rig, runUntil, screen, settle, useFakeClock } from '@/game/testing/rig';
import { buildTrack } from '@/sim/track/build';
import { createWorld } from '@/sim/world';
import { CUP_TRACKS, getTrackDef } from '@/tracks';

useFakeClock();

const ME = 'p0';
const FLAGS = '?laps=1&cpu=3&autopilot=1&skipintro=1&render=0';

/** A rig whose stand-in renderer keeps every world it is asked to draw, in race order. */
function cupRig(query: string) {
  const worlds: IWorld[] = [];
  const r = fakeRenderer();
  const load = r.renderer.loadRace;
  r.renderer.loadRace = (track, world, kart) => {
    worlds.push(world);
    return load(track, world, kart);
  };
  const made = rig(query, { renderer: r.renderer });
  const screens: string[] = [screen(made.app)];
  made.app.store.subscribe((s) => {
    if (screens.at(-1) !== s.screen) screens.push(s.screen);
  });
  return { ...made, worlds, screens };
}

const cupOf = (app: App): CupState => app.store.get().room!.cup!;
const draftDone = (app: App): boolean => {
  const draft = cupOf(app).draft;
  return !draft || draft.turn >= draft.order.length;
};
const RACE_FRAMES = 60 * 600;

async function startCup(app: App): Promise<void> {
  app.actions.openSolo();
  app.actions.setRaceSettings({ mode: 'cup' });
  app.actions.startRace();
  await settle();
}

describe('the Nebula Cup, solo', () => {
  it('runs three races with points, drafts and a podium, then returns to setup', async () => {
    const { app, worlds, screens } = cupRig(`${FLAGS}&seed=7`);
    await startCup(app);

    const points = new Map<string, number>();
    let standings: string[] = [];
    for (let index = 0; index < CUP_TRACKS.length; index++) {
      expect(screen(app)).toBe('race');
      expect(app.store.get().room).toMatchObject({
        phase: 'racing',
        cup: { raceIndex: index, finished: false },
      });
      const world = worlds[index]!;
      expect(world.setup.trackId).toBe(CUP_TRACKS[index]);
      if (index > 0) {
        // Later races start in reverse standings order: the leader is last on the grid.
        expect(world.setup.karts.map((k) => k.entrant)).toEqual([...standings].reverse());
      }
      // What each racer drafted is on their kart.
      for (const kart of world.setup.karts) {
        expect(kart.upgrades).toEqual(cupOf(app).entrants.find((e) => e.id === kart.entrant)!.upgrades);
        expect(kart.upgrades).toHaveLength(index);
      }

      runUntil(app, () => screen(app) === 'results', RACE_FRAMES);
      const results = app.store.get().results!;
      expect(results.trackId).toBe(CUP_TRACKS[index]);
      expect(results.results.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
      for (const r of results.results)
        points.set(r.entrant, (points.get(r.entrant) ?? 0) + CUP_POINTS[r.rank - 1]!);
      expect(results.cup).not.toBeNull();
      expect(results.cup!.raceIndex).toBe(index);
      for (const e of results.cup!.entrants) expect(e.points).toBe(points.get(e.id));
      standings = results.cup!.entrants.map((e) => e.id);
      expect(
        [...standings].sort((a, b) => points.get(b)! - points.get(a)!).map((id) => points.get(id)),
      ).toEqual(standings.map((id) => points.get(id)));

      // Nothing moves on by itself: the results wait for the player.
      runUntil(app, () => false, 120);
      expect(screen(app)).toBe('results');
      app.actions.advance();
      if (index === CUP_TRACKS.length - 1) break;

      expect(screen(app)).toBe('draft');
      const draft = cupOf(app).draft!;
      expect(draft.cards).toHaveLength(4 + DRAFT.extraCards);
      expect(draft.order).toEqual([...standings].reverse());
      // Computer drivers ahead of the player picked at once; the board waits for the player.
      const myTurn = draft.order.indexOf(ME);
      expect(draft.turn).toBe(myTurn);
      expect(draft.cards.filter((c) => c.takenBy !== null)).toHaveLength(myTurn);
      expect(draft.deadline - app.actions.hostNow!()).toBeCloseTo(DRAFT.pickSeconds * 1000, -2);
      app.actions.advance(); // not before everyone has picked
      expect(screen(app)).toBe('draft');

      if (index === 0) {
        const taken = draft.cards.findIndex((c) => c.takenBy !== null);
        if (taken >= 0) {
          app.actions.pickUpgrade(taken); // somebody else's card: no
          expect(cupOf(app).draft!.turn).toBe(myTurn);
        }
        app.actions.pickUpgrade(99);
        expect(cupOf(app).draft!.turn).toBe(myTurn);
        const free = draft.cards.findIndex((c) => c.takenBy === null);
        app.actions.pickUpgrade(free);
        expect(cupOf(app).draft!.cards[free]!.takenBy).toBe(ME);
        // The computer drivers after the player pick in the same breath.
        expect(draftDone(app)).toBe(true);
        app.actions.pickUpgrade(draft.cards.length - 1); // a second card: no
      } else {
        // Hands off: the timer takes a card for the player, and the board still waits to be closed.
        const frames = runUntil(app, () => draftDone(app), 60 * 20);
        expect(frames / 60).toBeGreaterThan(DRAFT.pickSeconds - 1);
        expect(frames / 60).toBeLessThan(DRAFT.pickSeconds + 1);
      }
      expect(screen(app)).toBe('draft');
      for (const e of cupOf(app).entrants) expect(e.upgrades).toHaveLength(index + 1);
      const owners = cupOf(app)
        .draft!.cards.map((c) => c.takenBy)
        .filter((id) => id !== null);
      expect(new Set(owners).size).toBe(4);

      app.actions.advance();
      expect(screen(app)).toBe('loading');
      await settle();
    }

    expect(screen(app)).toBe('podium');
    expect(app.store.get().room).toMatchObject({ phase: 'podium', cup: { finished: true } });
    expect(app.race()).toBeNull();
    app.actions.advance();
    expect(app.store.get()).toMatchObject({ screen: 'setup', mode: 'solo', overlay: 'none' });
    expect(app.store.get().room).toMatchObject({ phase: 'lobby', cup: null, settings: { mode: 'cup' } });

    expect(screens).toEqual([
      'home', 'setup', 'loading', 'race', 'results', 'draft', 'loading', 'race', 'results',
      'draft', 'loading', 'race', 'results', 'podium', 'setup',
    ]); // prettier-ignore
    expect(worlds).toHaveLength(3);
    expect(app.problems).toEqual([]);

    // … and a second cup starts clean.
    app.actions.startRace();
    await settle();
    expect(cupOf(app)).toMatchObject({ raceIndex: 0 });
    expect(cupOf(app).entrants.every((e) => e.points === 0 && e.upgrades.length === 0)).toBe(true);
  });

  it('puts drafted upgrades to work in the next race', async () => {
    // Which cards are dealt, and which are left when the player's turn comes, depends on how the
    // first race went. Look for a cup in which Launch Control is still on the board for the player.
    let found: ReturnType<typeof cupRig> | null = null;
    for (let seed = 1; seed <= 24 && !found; seed++) {
      const made = cupRig(`${FLAGS}&seed=${seed}`);
      await startCup(made.app);
      runUntil(made.app, () => made.app.race()!.time > 0.2, 600);
      // No upgrades yet, so nobody starts with a shield. (A sharp computer driver can earn the start
      // boost by itself, so boosts are not checked here.)
      expect(made.worlds[0]!.karts.some((k) => k.item === Item.Shield)).toBe(false);
      runUntil(made.app, () => screen(made.app) === 'results', RACE_FRAMES);
      made.app.actions.advance();
      const launch = cupOf(made.app).draft!.cards.findIndex(
        (c) => c.upgrade === 'launchControl' && c.takenBy === null,
      );
      if (launch < 0) continue;
      made.app.actions.pickUpgrade(launch);
      found = made;
    }
    expect(found, 'a cup that leaves Launch Control for the player').not.toBeNull();
    const { app, worlds } = found!;
    expect(draftDone(app)).toBe(true);
    app.actions.advance();
    await settle();

    const second = worlds[1]!;
    const mine = second.karts.find((k) => k.setup.entrant === ME)!;
    expect(mine.setup.upgrades).toEqual(['launchControl']);
    expect(mine.mods.startBoost).toBe(true);
    const shielded = second.karts.filter((k) => k.setup.upgrades.includes('spareShield'));

    runUntil(app, () => app.race()!.time > 0.2, 600);
    // Launch Control: a boost off the line for its owner, however it pressed. Spare Shield: one in the slot.
    expect(mine.boostT).toBeGreaterThan(0);
    for (const k of shielded) expect(k.item).toBe(Item.Shield);
    runUntil(app, () => app.race()!.time > 2.5, 600);

    // The same race without the upgrades: the player's kart is measurably slower away.
    const setup = second.setup;
    const plain = createWorld(
      { ...setup, karts: setup.karts.map((k) => ({ ...k, upgrades: [] })) },
      buildTrack(getTrackDef(setup.trackId)),
    );
    plain.karts.forEach((k) => plain.setControl(k.id, 'ai'));
    // A sharp computer driver can earn the start boost by itself: then the two are about level.
    let earnedItAnyway = false;
    while (plain.tick < second.tick) {
      plain.step();
      if (plain.time > 0 && plain.time < 0.3 && plain.karts[mine.id]!.boostT > 0) earnedItAnyway = true;
    }
    expect(plain.time).toBeCloseTo(second.time, 6);
    expect(mine.progress).toBeGreaterThan(plain.karts[mine.id]!.progress + (earnedItAnyway ? -1 : 2));
  });

  it('restarts the current cup race without losing the standings or the upgrades', async () => {
    const { app, worlds } = cupRig(`${FLAGS}&seed=5&speed=hyper`);
    await startCup(app);
    runUntil(app, () => screen(app) === 'results', RACE_FRAMES);
    // From the results of a scored cup race there is no restart.
    const scored = app.store.get();
    app.actions.restartRace();
    expect(app.store.get()).toBe(scored);

    app.actions.advance();
    runUntil(app, () => draftDone(app), 60 * 20);
    app.actions.advance();
    await settle();
    expect(screen(app)).toBe('race');
    const before = cupOf(app);
    const grid = worlds[1]!.setup.karts.map((k) => [k.entrant, k.upgrades]);
    runUntil(app, () => app.race()!.time > 3, 900);

    app.actions.setOverlay('pause');
    app.actions.restartRace();
    expect(app.store.get()).toMatchObject({ screen: 'loading', overlay: 'none' });
    await settle();
    expect(screen(app)).toBe('race');
    expect(app.race()!.time).toBeLessThan(0);
    const after = cupOf(app);
    expect(after.raceIndex).toBe(1);
    expect(after.entrants.map((e) => [e.id, e.points, e.upgrades])).toEqual(
      before.entrants.map((e) => [e.id, e.points, e.upgrades]),
    );
    expect(worlds[2]!.setup.trackId).toBe(CUP_TRACKS[1]);
    expect(worlds[2]!.setup.karts.map((k) => [k.entrant, k.upgrades])).toEqual(grid);

    // The restarted race counts once, and the cup carries on to its last race.
    runUntil(app, () => screen(app) === 'results', RACE_FRAMES);
    const total = (cup: CupState): number => cup.entrants.reduce((sum, e) => sum + e.points, 0);
    const perRace = CUP_POINTS.slice(0, 4).reduce((sum, p) => sum + p, 0);
    expect(total(app.store.get().results!.cup!)).toBe(2 * perRace);
    app.actions.advance();
    expect(screen(app)).toBe('draft');
    expect(cupOf(app).raceIndex).toBe(2);
  });

  it('restarts the first cup race as the first cup race', async () => {
    const { app, worlds } = cupRig(`${FLAGS}&seed=5`);
    await startCup(app);
    runUntil(app, () => app.race()!.time > 1, 600);
    app.actions.restartRace();
    await settle();
    expect(screen(app)).toBe('race');
    expect(cupOf(app)).toMatchObject({ raceIndex: 0, finished: false });
    expect(worlds[1]!.setup.trackId).toBe(CUP_TRACKS[0]);
    expect(worlds[1]!.setup.karts.map((k) => k.entrant)).toEqual(
      worlds[0]!.setup.karts.map((k) => k.entrant),
    );
  });

  it('quits a cup from a race, the draft and the podium without leaving anything behind', async () => {
    const { app } = cupRig(`${FLAGS}&seed=5&speed=hyper`);
    await startCup(app);
    runUntil(app, () => app.race()!.time > 1, 600);
    app.actions.quitRace();
    expect(app.store.get()).toMatchObject({ screen: 'setup', mode: 'solo', results: null });
    expect(app.store.get().room).toMatchObject({ phase: 'lobby', cup: null, settings: { mode: 'cup' } });
    expect(app.race()).toBeNull();

    app.actions.startRace();
    await settle();
    runUntil(app, () => screen(app) === 'results', RACE_FRAMES);
    app.actions.advance();
    expect(screen(app)).toBe('draft');
    app.actions.goHome();
    expect(app.store.get()).toMatchObject({ screen: 'home', mode: null, room: null, results: null });
    // A draft timer of the room that was left must not fire into the new one.
    app.actions.openSolo();
    runUntil(app, () => false, 60 * 10);
    expect(app.store.get()).toMatchObject({ screen: 'setup' });
    expect(app.store.get().room!.cup).toBeNull();
    expect(app.problems).toEqual([]);
  });
});
