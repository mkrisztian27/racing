/**
 * AppActions promises "all calls are safe in any state; irrelevant ones do nothing" (core/app.ts).
 * Here every action is called in every state the app can be in, and then a long random walk of
 * actions and frames is taken. Nothing may throw, record a problem or leave a state no screen can draw.
 */
import { describe, expect, it } from 'vitest';
import type { AppActions, AppState, Overlay, Screen } from '@/core/app';
import { TransportError, type LobbyState, type NetSession, type NetStatus } from '@/core/net';
import { Rng } from '@/core/rng';
import type { App, NetFactories } from '@/game/app';
import { DEFAULT_RACE_SETTINGS } from '@/game/room';
import { fakeRenderer, rig, runUntil, screen, settle, useFakeClock } from '@/game/testing/rig';
import { createSoloSession, createTransport } from '@/net';

useFakeClock();

const SCREENS: readonly Screen[] = [
  'home',
  'join',
  'setup',
  'lobby',
  'loading',
  'race',
  'results',
  'draft',
  'podium',
];
const OVERLAYS: readonly Overlay[] = ['none', 'settings', 'howto', 'pause'];
const SOLO = '?laps=1&cpu=1&speed=hyper&autopilot=1&skipintro=1&render=0&seed=5';
const RACE_FRAMES = 60 * 600;

// ---- the calls ---------------------------------------------------------------------------------------

type Call = [name: string, run: (a: AppActions) => unknown];

const CALLS: Call[] = [
  ['goHome', (a) => a.goHome()],
  ['openSolo', (a) => a.openSolo()],
  ['createRoom', (a) => a.createRoom()],
  ['joinRoom(code)', (a) => a.joinRoom('abq7k')],
  ['joinRoom(nonsense)', (a) => a.joinRoom('<script>')],
  ['leaveRoom', (a) => a.leaveRoom()],
  [
    'setRaceSettings(cup)',
    (a) => a.setRaceSettings({ mode: 'cup', track: 'alien', speed: 'hyper', cpu: 'hard' }),
  ],
  ['setRaceSettings(single)', (a) => a.setRaceSettings({ mode: 'single' })],
  [
    'setRaceSettings(nonsense)',
    (a) => a.setRaceSettings({ track: 'moon', mode: 7, fillCpu: 'yes' } as never),
  ],
  ['startRace', (a) => a.startRace()],
  ['startRace twice', (a) => (a.startRace(), a.startRace())],
  ['advance', (a) => a.advance()],
  ['advance twice', (a) => (a.advance(), a.advance())],
  ['advance + startRace', (a) => (a.advance(), a.startRace())],
  ['kick(other)', (a) => a.kick('p1')],
  ['kick(me)', (a) => a.kick('p0')],
  ['pickUpgrade(0)', (a) => a.pickUpgrade(0)],
  ['pickUpgrade(1)', (a) => a.pickUpgrade(1)],
  [
    'pickUpgrade(nonsense)',
    (a) => (a.pickUpgrade(-1), a.pickUpgrade(Number.NaN), a.pickUpgrade(1e9), a.pickUpgrade('2' as never)),
  ],
  ['setProfile', (a) => a.setProfile({ name: 'Zed', pilot: 'rook' })],
  ['setProfile(nonsense)', (a) => a.setProfile({ name: '', pilot: 'nobody' as never })],
  ['setSettings', (a) => a.setSettings({ musicVolume: 0.25, quality: 'low', seenHowTo: true })],
  ['setSettings(nonsense)', (a) => a.setSettings({ sfxVolume: Number.NaN, touchScheme: 'feet' } as never)],
  ['setOverlay(none)', (a) => a.setOverlay('none')],
  ['setOverlay(settings)', (a) => a.setOverlay('settings')],
  ['setOverlay(howto)', (a) => a.setOverlay('howto')],
  ['setOverlay(pause)', (a) => a.setOverlay('pause')],
  ['setOverlay(nonsense)', (a) => a.setOverlay('credits' as never)],
  ['pause', (a) => a.pause()],
  ['resume', (a) => a.resume()],
  ['pause + resume', (a) => (a.pause(), a.resume())],
  ['restartRace', (a) => a.restartRace()],
  ['restartRace twice', (a) => (a.restartRace(), a.restartRace())],
  ['quitRace', (a) => a.quitRace()],
  ['share', (a) => a.share()],
  ['copyDiagnostics', (a) => a.copyDiagnostics()],
  ['dismissToast', (a) => a.dismissToast()],
  ['hostNow', (a) => a.hostNow?.()],
  ['diagnostics', (a) => a.diagnostics?.()],
];

// ---- the states --------------------------------------------------------------------------------------

function lobbyState(): LobbyState {
  return {
    roomCode: 'ABQ7K',
    phase: 'lobby',
    players: ['Host', 'Guest'].map((name, seat) => ({
      id: `p${seat}`,
      seat,
      name,
      pilot: 'pix',
      host: seat === 0,
      connected: true,
    })),
    settings: { ...DEFAULT_RACE_SETTINGS },
    cup: null,
    succession: ['p1'],
    generation: 0,
  };
}

/** A room session that accepts every call and does nothing: the app's own handling is under test. */
function quietSession(role: 'host' | 'guest'): NetSession {
  const status: NetStatus = { state: 'online', error: null, hostSilent: false, rttMs: 30 };
  return {
    role,
    myPlayerId: role === 'host' ? 'p0' : 'p1',
    room: lobbyState(),
    status,
    handlers: {},
    hostNow: () => performance.now(),
    setProfile() {},
    pickUpgrade() {},
    leave() {},
    setSettings() {},
    startRace() {},
    advance() {},
    kick() {},
    attachWorld() {},
    raceLoaded() {},
    beforeStep() {},
    afterStep() {},
    update() {},
  };
}

function net(over: Partial<NetFactories> = {}): NetFactories {
  return {
    createSoloSession,
    createTransport,
    createHostSession: () => Promise.resolve(quietSession('host')),
    createGuestSession: () => Promise.resolve(quietSession('guest')),
    ...over,
  };
}

const EXTRA = { net: net(), copyText: () => Promise.resolve() };

/** For apps built by slowSolo(): lets the scenes that are still loading finish. */
const finishLoading = new WeakMap<App, () => void>();

function solo(query = SOLO): App {
  const { app } = rig(query, EXTRA);
  app.actions.openSolo();
  return app;
}

/** Solo setup on a renderer that takes its time: a race stays on the loading screen until released. */
function slowSolo(): App {
  const waiting: (() => void)[] = [];
  const r = fakeRenderer();
  r.renderer.loadRace = () => new Promise<void>((done) => waiting.push(done));
  const { app } = rig(SOLO, { ...EXTRA, renderer: r.renderer });
  finishLoading.set(app, () => waiting.splice(0).forEach((done) => done()));
  app.actions.openSolo();
  return app;
}

async function soloRace(cup: boolean): Promise<App> {
  const app = solo();
  if (cup) app.actions.setRaceSettings({ mode: 'cup' });
  app.actions.startRace();
  await settle();
  return app;
}

async function toResults(app: App): Promise<App> {
  runUntil(app, () => screen(app) === 'results', RACE_FRAMES);
  return app;
}

async function toDraft(app: App): Promise<App> {
  await toResults(app);
  app.actions.advance();
  return app;
}

const draftDone = (app: App): boolean => {
  const draft = app.store.get().room?.cup?.draft;
  return !draft || draft.turn >= draft.order.length;
};

async function toPodium(): Promise<App> {
  const app = await soloRace(true);
  for (let race = 0; race < 3; race++) {
    await toResults(app);
    app.actions.advance();
    if (screen(app) !== 'draft') break;
    runUntil(app, () => draftDone(app), 60 * 20);
    app.actions.advance();
    await settle();
  }
  return app;
}

const STATES: [name: string, screen: Screen, build: () => Promise<App> | App][] = [
  ['home', 'home', () => rig('', EXTRA).app],
  [
    'home with the settings open',
    'home',
    () => {
      const { app } = rig('', EXTRA);
      app.actions.setOverlay('settings');
      return app;
    },
  ],
  ['the join card', 'join', () => rig('?r=ABQ7K', EXTRA).app],
  [
    'opening a room',
    'loading',
    () => {
      const { app } = rig('', { ...EXTRA, net: net({ createHostSession: () => new Promise(() => {}) }) });
      app.actions.createRoom();
      return app;
    },
  ],
  [
    'joining a room',
    'join',
    () => {
      const { app } = rig('?r=ABQ7K', {
        ...EXTRA,
        net: net({ createGuestSession: () => new Promise(() => {}) }),
      });
      app.actions.joinRoom('ABQ7K');
      return app;
    },
  ],
  [
    'a room that could not be opened',
    'home',
    async () => {
      const fail = (): Promise<NetSession> => Promise.reject(new TransportError('signaling', 'no'));
      const { app } = rig('', { ...EXTRA, net: net({ createHostSession: fail }) });
      app.actions.createRoom();
      await settle();
      return app;
    },
  ],
  [
    'the lobby as host',
    'lobby',
    async () => {
      const { app } = rig('', EXTRA);
      app.actions.createRoom();
      await settle();
      return app;
    },
  ],
  [
    'the lobby as guest',
    'lobby',
    async () => {
      const { app } = rig('?r=ABQ7K', EXTRA);
      app.actions.joinRoom('ABQ7K');
      await settle();
      return app;
    },
  ],
  ['solo setup', 'setup', () => solo()],
  [
    'solo setup with the how-to card',
    'setup',
    () => {
      const app = solo();
      app.actions.setOverlay('howto');
      return app;
    },
  ],
  [
    'a solo race loading',
    'loading',
    () => {
      const app = slowSolo();
      app.actions.startRace();
      return app;
    },
  ],
  ['the countdown', 'race', () => soloRace(false)],
  [
    'a solo race',
    'race',
    async () => {
      const app = await soloRace(false);
      runUntil(app, () => app.race()!.time > 2, 600);
      return app;
    },
  ],
  [
    'a paused solo race',
    'race',
    async () => {
      const app = await soloRace(false);
      runUntil(app, () => app.race()!.time > 2, 600);
      app.actions.pause();
      return app;
    },
  ],
  [
    'a solo race with settings open',
    'race',
    async () => {
      const app = await soloRace(false);
      runUntil(app, () => app.race()!.time > 2, 600);
      app.actions.setOverlay('settings');
      return app;
    },
  ],
  ['the results of a single race', 'results', async () => toResults(await soloRace(false))],
  [
    'a cup race',
    'race',
    async () => {
      const app = await soloRace(true);
      runUntil(app, () => app.race()!.time > 2, 600);
      return app;
    },
  ],
  ['the results of a cup race', 'results', async () => toResults(await soloRace(true))],
  ['the draft, my pick', 'draft', async () => toDraft(await soloRace(true))],
  [
    'the draft, everyone has picked',
    'draft',
    async () => {
      const app = await toDraft(await soloRace(true));
      runUntil(app, () => draftDone(app), 60 * 20);
      return app;
    },
  ],
  [
    'the second cup race loading',
    'loading',
    async () => {
      const app = slowSolo();
      app.actions.setRaceSettings({ mode: 'cup' });
      app.actions.startRace();
      finishLoading.get(app)!();
      await settle();
      await toDraft(app);
      runUntil(app, () => draftDone(app), 60 * 20);
      app.actions.advance();
      return app;
    },
  ],
  [
    'the results of the last cup race',
    'results',
    async () => {
      const app = await soloRace(true);
      for (let race = 0; race < 2; race++) {
        await toDraft(app);
        runUntil(app, () => draftDone(app), 60 * 20);
        app.actions.advance();
        await settle();
      }
      return toResults(app);
    },
  ],
  ['the podium', 'podium', () => toPodium()],
];

// ---- what must always hold -----------------------------------------------------------------------------

function checkSane(app: App, where: string): void {
  const s: AppState = app.store.get();
  expect(SCREENS, where).toContain(s.screen);
  expect(OVERLAYS, where).toContain(s.overlay);
  expect(app.problems, where).toEqual([]);
  if (s.mode === null) {
    // Without a session there is only the home screen, the join card and the spinner of a room being opened.
    expect(['home', 'join', 'loading'], where).toContain(s.screen);
    expect(s.room, where).toBeNull();
    expect(app.race(), where).toBeNull();
    expect(s.canControl, where).toBe(false);
  } else {
    expect(s.room, where).not.toBeNull();
    expect(['home', 'join'], where).not.toContain(s.screen);
  }
  if (s.mode === 'solo')
    expect(['setup', 'loading', 'race', 'results', 'draft', 'podium'], where).toContain(s.screen);
  if (s.screen === 'loading' && s.mode !== null) expect(s.loadingText ?? app.race(), where).not.toBeNull();
  if (s.screen === 'race') expect(app.race(), where).not.toBeNull();
  if (s.screen === 'results') expect(s.results, where).not.toBeNull();
  if (s.screen === 'draft') expect(s.room?.cup?.draft, where).toBeTruthy();
  if (s.screen === 'podium') expect(s.room?.cup ?? s.results?.cup, where).toBeTruthy();
  if (s.overlay === 'pause') expect(s.screen, where).toBe('race');
  if (s.screen === 'setup' || s.screen === 'lobby') expect(app.race(), where).toBeNull();
  const race = app.race();
  if (race && s.mode === 'solo') expect(race.paused, where).toBe(s.screen === 'race' && s.overlay !== 'none');
}

describe('every action in every state', () => {
  for (const [name, expected, build] of STATES) {
    it(`is safe in: ${name}`, async () => {
      // The state is what the name says (built once here, then once per action below).
      expect(screen(await build())).toBe(expected);
      for (const [label, call] of CALLS) {
        const app = await build();
        const where = `${label} in "${name}"`;
        let returned: unknown;
        expect(() => (returned = call(app.actions)), where).not.toThrow();
        checkSane(app, where);
        await returned;
        await settle();
        checkSane(app, `${where}, settled`);
        // A scene that finishes loading after the action must fit whatever the action left behind.
        finishLoading.get(app)?.();
        await settle();
        checkSane(app, `${where}, loaded`);
        expect(() => runUntil(app, () => false, 30), `${where}, frames`).not.toThrow();
        checkSane(app, `${where}, 30 frames later`);
        app.dispose();
      }
    });
  }
});

describe('a long random walk through the actions', () => {
  for (const seed of [1, 2, 3]) {
    it(`never breaks (seed ${seed})`, async () => {
      const rng = new Rng(seed);
      const { app, r } = rig('?laps=1&cpu=2&speed=hyper&autopilot=1&skipintro=1&seed=3', EXTRA);
      const visited = new Set<string>();
      for (let step = 0; step < 1500; step++) {
        const [label, call] = rng.pick(CALLS);
        const where = `step ${step}: ${label} on ${screen(app)}`;
        let returned: unknown;
        expect(() => (returned = call(app.actions)), where).not.toThrow();
        checkSane(app, where);
        await returned;
        if (rng.next() < 0.7) await settle();
        // Mostly a few frames, now and then long enough to finish a race or run a draft timer out.
        const frames = rng.next() < 0.08 ? 60 * 80 : Math.floor(rng.next() * 40);
        expect(() => runUntil(app, () => false, frames), `${where}, frames`).not.toThrow();
        checkSane(app, `${where}, after ${frames} frames`);
        visited.add(screen(app));
      }
      // The walk really went places.
      for (const s of ['home', 'setup', 'race', 'lobby']) expect(visited).toContain(s);
      // One scene at a time: every race that was loaded was also let go (the last may still be up).
      expect(app.race() === null || screen(app) !== 'home').toBe(true);
      app.actions.goHome();
      expect(app.race()).toBeNull();
      // … and the menu backdrop is back after the last race scene.
      const last = (prefix: string): number => r.calls.map((c) => c.startsWith(prefix)).lastIndexOf(true);
      expect(last('menu:')).toBeGreaterThan(last('load:'));
    });
  }
});
