/**
 * Time the game did not see. A hidden page gets no frames (solo) and a device can stall for seconds:
 * a solo race must wait for its player instead of fast-forwarding, and must never try to work off
 * thousands of simulation steps when the page comes back.
 */
import { describe, expect, it, vi } from 'vitest';
import type { App } from '@/game/app';
import { fakeRenderer, rig, runUntil, screen, settle, useFakeClock } from '@/game/testing/rig';
import { MAX_STEPS_PER_FRAME } from '@/game/stepper';
import { COUNTDOWN, DT } from '@/sim/tuning';

useFakeClock();

const TEN_MINUTES = 10 * 60 * 1000;
const SOLO = '?solo=megacity&laps=1&cpu=2&autopilot=1&skipintro=1';

/** The page goes away for `ms`: the app is told, and no frame runs (a solo game asks for none). */
function away(app: App, ms: number): void {
  app.setHidden(true);
  expect(app.backgroundTickMs()).toBe(0);
  vi.advanceTimersByTime(ms);
  app.setHidden(false);
}

/** Steps the simulation ran in the busiest of the next `frames` frames. */
function busiestFrame(app: App, frames: number): number {
  let most = 0;
  for (let n = 0; n < frames; n++) {
    const before = app.race()!.time;
    vi.advanceTimersByTime(1000 / 60);
    app.frame(1 / 60, false);
    most = Math.max(most, Math.round((app.race()!.time - before) / DT));
  }
  return most;
}

describe('a solo race and a hidden page', () => {
  it('pauses mid-race and picks up exactly where it stopped, however long the page was away', async () => {
    const { app, r } = rig(SOLO);
    await settle();
    runUntil(app, () => app.race()!.time > 3, 900);
    const before = app.race()!;

    away(app, TEN_MINUTES);
    expect(app.store.get().overlay).toBe('pause');
    expect(app.race()!.paused).toBe(true);
    // Back, with the pause menu up: nothing moves until the player says so.
    const renders = r.count('render');
    expect(busiestFrame(app, 30)).toBe(0);
    expect(app.race()!.time).toBe(before.time);
    expect(r.count('render')).toBe(renders + 30);

    app.actions.resume();
    expect(busiestFrame(app, 60)).toBeLessThanOrEqual(MAX_STEPS_PER_FRAME);
    expect(app.race()!.time).toBeGreaterThan(before.time + 0.9);
    expect(app.race()!.time).toBeLessThan(before.time + 1.2);
    expect(app.problems).toEqual([]);
  });

  it('does not run the race without the player when the page was hidden while it loaded', async () => {
    const r = fakeRenderer();
    let loaded: () => void = () => {};
    r.renderer.loadRace = () => new Promise<void>((done) => (loaded = done));
    const { app } = rig(SOLO, { renderer: r.renderer });
    expect(screen(app)).toBe('loading');
    runUntil(app, () => false, 5);

    app.setHidden(true);
    vi.advanceTimersByTime(2000);
    loaded(); // the scene finishes loading behind the player's back
    await settle();
    expect(screen(app)).toBe('race');
    vi.advanceTimersByTime(TEN_MINUTES);
    app.setHidden(false);

    // The countdown starts when the player is looking: the first frame back is an ordinary frame.
    expect(busiestFrame(app, 1)).toBeLessThanOrEqual(MAX_STEPS_PER_FRAME);
    expect(app.race()!.time).toBeLessThan(-COUNTDOWN + 0.2);
    expect(busiestFrame(app, 120)).toBeLessThanOrEqual(MAX_STEPS_PER_FRAME);
    expect(app.race()!.phase).toBe('countdown');
  });

  it('waits out a stall of several seconds instead of skipping ahead', async () => {
    const { app } = rig(SOLO);
    await settle();
    runUntil(app, () => app.race()!.time > 2, 900);
    const before = app.race()!.time;
    vi.advanceTimersByTime(5000); // no frames, and nobody said the page was hidden
    expect(busiestFrame(app, 30)).toBeLessThanOrEqual(MAX_STEPS_PER_FRAME);
    expect(app.race()!.time).toBeLessThan(before + 0.6);
  });

  it('does not skip ahead after a short spell away during the loading screen either', async () => {
    const r = fakeRenderer();
    let loaded: () => void = () => {};
    r.renderer.loadRace = () => new Promise<void>((done) => (loaded = done));
    const { app } = rig(SOLO, { renderer: r.renderer });
    runUntil(app, () => false, 5);
    loaded();
    await settle();
    expect(screen(app)).toBe('race');
    // GO is scheduled; the player looks away for less than the countdown takes.
    app.setHidden(true);
    expect(app.store.get().overlay).toBe('pause');
    vi.advanceTimersByTime(2500);
    app.setHidden(false);
    app.actions.resume();
    expect(busiestFrame(app, 30)).toBeLessThanOrEqual(MAX_STEPS_PER_FRAME);
    expect(app.race()!.time).toBeLessThan(-COUNTDOWN + 0.6);
  });

  it('keeps race time on a machine that draws one frame a second', async () => {
    const { app } = rig(SOLO);
    await settle();
    runUntil(app, () => app.race()!.time > 1, 900);
    const before = app.race()!.time;
    // Slow frames are not gaps: the world is brought up to date between the frames that get drawn.
    for (let n = 0; n < 40; n++) {
      vi.advanceTimersByTime(500);
      app.frame(0.25, false);
    }
    expect(app.race()!.time).toBeGreaterThan(before + 19);
    expect(app.race()!.time).toBeLessThan(before + 20.1);
  });

  it('never freezes, even when every frame is a gap', async () => {
    const { app } = rig(SOLO);
    await settle();
    runUntil(app, () => app.race()!.time > 1, 900);
    const before = app.race()!.time;
    for (let n = 0; n < 10; n++) {
      vi.advanceTimersByTime(4000);
      app.frame(0.25, false);
    }
    expect(app.race()!.time).toBeGreaterThan(before + 10 * MAX_STEPS_PER_FRAME * DT - 0.02);
    expect(app.race()!.time).toBeLessThan(before + 1);
  });

  it('still catches up after an ordinary slow frame', async () => {
    const { app } = rig(SOLO);
    await settle();
    runUntil(app, () => app.race()!.time > 2, 900);
    const before = app.race()!.time;
    // A 700 ms hitch is not a gap: the clock keeps its promise and the world is brought up to date.
    vi.advanceTimersByTime(700);
    app.frame(0.25, false);
    expect(app.race()!.time).toBeGreaterThan(before + 0.65);
  });

  it('does not fast-forward the scene behind the results either', async () => {
    const { app } = rig(SOLO + '&speed=hyper&seed=5');
    await settle();
    runUntil(app, () => screen(app) === 'results', 60 * 600);
    runUntil(app, () => false, 10);
    const before = app.race()!.time;
    vi.advanceTimersByTime(TEN_MINUTES);
    expect(busiestFrame(app, 60)).toBeLessThanOrEqual(MAX_STEPS_PER_FRAME);
    expect(app.race()!.time).toBeLessThan(before + 1.2);
    expect(screen(app)).toBe('results');
  });

  it('does not pause or stop the clock of a multiplayer race', async () => {
    const { app } = rig(SOLO);
    await settle();
    // (Solo is the only mode that pauses: a hidden page on any other screen changes nothing.)
    app.actions.quitRace();
    app.setHidden(true);
    expect(app.store.get()).toMatchObject({ screen: 'setup', overlay: 'none' });
  });
});

describe('a solo cup draft and a hidden page', () => {
  it('keeps the pick, and the seconds that were left, for the player who comes back', async () => {
    const { app } = rig('?laps=1&cpu=2&autopilot=1&skipintro=1&render=0&seed=7');
    app.actions.openSolo();
    app.actions.setRaceSettings({ mode: 'cup' });
    app.actions.startRace();
    await settle();
    runUntil(app, () => screen(app) === 'results', 60 * 300);
    app.actions.advance();
    const draft = () => app.store.get().room!.cup!.draft!;
    const mine = () => app.store.get().room!.cup!.entrants.find((e) => e.human)!;
    const left = (): number => draft().deadline - app.actions.hostNow!();
    runUntil(app, () => left() < 6000, 600);
    const turn = draft().turn;
    expect(draft().order[turn]).toBe(mine().id);

    away(app, TEN_MINUTES);
    runUntil(app, () => false, 40);
    expect(draft().turn).toBe(turn);
    expect(mine().upgrades).toEqual([]);
    expect(left()).toBeGreaterThan(4500);
    expect(left()).toBeLessThan(6100);

    // Somebody who is there and does not pick still has a card taken for them.
    runUntil(app, () => draft().turn > turn, 60 * 9);
    expect(mine().upgrades).toHaveLength(1);
  });
});
