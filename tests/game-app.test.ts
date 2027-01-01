import { describe, expect, it } from 'vitest';
import { DEFAULT_RACE_SETTINGS } from '@/game/room';
import { STORAGE_KEY } from '@/game/settings';
import { rig, runUntil, screen, settle, useFakeClock } from '@/game/testing/rig';
import { COUNTDOWN } from '@/sim/tuning';

useFakeClock();

// ---- solo ----------------------------------------------------------------------------------------

describe('solo flow', () => {
  it('goes home → setup → race → results → setup through the actions', async () => {
    const { app, r, a, i, storage, messages, hud, wake } = rig('?laps=1&cpu=2&skipintro=1');
    expect(screen(app)).toBe('home');
    expect(r.calls).toContain('menu:Turbo Otter');
    expect(a.calls).toContain('music:menu');

    app.actions.openSolo();
    let state = app.store.get();
    expect(state).toMatchObject({ screen: 'setup', mode: 'solo', canControl: true, myPlayerId: 'p0', shareUrl: null });
    expect(state.room?.players.map((p) => p.name)).toEqual(['Turbo Otter']);
    expect(state.room?.settings).toEqual(DEFAULT_RACE_SETTINGS);

    app.actions.setRaceSettings({ speed: 'hyper' });
    expect(app.store.get().room?.settings.speed).toBe('hyper');

    app.actions.startRace();
    // (the screen itself names the track)
    expect(app.store.get()).toMatchObject({ screen: 'loading', loadingText: null });
    // People start in the first rows: the solo player has the first slot.
    expect(r.calls).toContain('load:megacity:0');
    expect(a.calls).toContain('music:city');
    await settle();
    expect(screen(app)).toBe('race');
    expect(i.calls.at(-1)).toBe('controls:true');
    expect(wake.at(-1)).toBe(true);
    expect(app.race()).toMatchObject({ phase: 'countdown', myKart: 0, laps: 1, paused: false });

    // Countdown: the kart is held; after GO the held throttle moves it.
    runUntil(app, () => app.race()!.time >= 0, 400);
    expect(app.race()!.time).toBeLessThan(0.1);
    const start = app.race()!.karts[2]!.progress;
    runUntil(app, () => app.race()!.time >= 2, 400);
    expect(app.race()!.karts[2]!.progress).toBeGreaterThan(start + 5);
    expect(hud()).toMatchObject({ total: 3, laps: 1, spectating: false, finished: false });
    expect(hud()!.dots).toHaveLength(3);
    expect(a.world()).not.toBeNull();
    expect(r.calls).toContain('camera:chase');
    expect(r.count('render')).toBeGreaterThan(100);

    runUntil(app, () => screen(app) === 'results', 60 * 90);
    state = app.store.get();
    expect(state.screen).toBe('results');
    const results = state.results!;
    expect(results.trackId).toBe('megacity');
    expect(results.me).toBe('p0');
    expect(results.results.map((x) => x.rank)).toEqual([1, 2, 3]);
    const mine = results.results.find((x) => x.entrant === 'p0')!;
    expect(mine.finished).toBe(true);
    expect(mine.time).toBeGreaterThan(5);
    expect(messages.some((m) => /^You finished \d(st|nd|rd|th)!$/.test(m))).toBe(true);
    expect(r.calls).toContain('camera:finish');
    expect(i.calls.at(-1)).toBe('controls:false');
    // A one-lap test race is not the track's real distance: no best time.
    expect(results.newBestRace).toBe(false);
    expect(JSON.parse(storage.data[STORAGE_KEY]!).bests).toEqual({});

    // The finished scene stays alive behind the results, silently.
    const t = app.race()!.time;
    runUntil(app, () => false, 30);
    expect(app.race()!.time).toBeGreaterThan(t);
    expect(a.world()).toBeNull();

    app.actions.advance();
    expect(app.store.get()).toMatchObject({ screen: 'setup', mode: 'solo' });
    expect(app.race()).toBeNull();
    expect(r.calls.at(-1)).toBe('menu:Turbo Otter');
    expect(a.calls.at(-1)).toBe('music:menu');
    expect(wake.at(-1)).toBe(false);
    expect(app.store.get().room?.settings.speed).toBe('hyper');
    expect(app.problems).toEqual([]);
  });

  it('starts at once from ?solo= and lets the autopilot drive to the results', async () => {
    const { app, r, storage } = rig('?solo=megacity&laps=1&cpu=3&autopilot=1&skipintro=1&render=0&mute=1&seed=5');
    expect(screen(app)).toBe('loading');
    expect(r.count('menu')).toBe(0);
    await settle();
    expect(screen(app)).toBe('race');
    expect(app.race()!.karts).toHaveLength(4);
    runUntil(app, () => screen(app) === 'results', 60 * 90);
    const results = app.store.get().results!;
    expect(results.results.map((x) => x.rank)).toEqual([1, 2, 3, 4]);
    expect(results.results.find((x) => x.entrant === 'p0')!.finished).toBe(true);
    expect(r.count('render')).toBe(0);
    expect(JSON.parse(storage.data[STORAGE_KEY]!).bests).toEqual({});
  });

  it('records a best time for a full-distance race the player drove', async () => {
    const { app, storage } = rig('?solo=megacity&cpu=0&skipintro=1&render=0');
    await settle();
    runUntil(app, () => screen(app) === 'results', 60 * 200, 50);
    const state = app.store.get();
    expect(state.results).toMatchObject({ newBestLap: true, newBestRace: true });
    expect(state.bests.megacity!.race).toBeGreaterThan(state.bests.megacity!.lap);
    expect(JSON.parse(storage.data[STORAGE_KEY]!).bests.megacity).toEqual(state.bests.megacity);
  });

  it('shows the flyover before the countdown unless told to skip it', async () => {
    const { app, r, hud } = rig('?solo=megacity&laps=1&cpu=1');
    await settle();
    runUntil(app, () => false, 10);
    expect(r.calls).toContain('camera:intro');
    expect(r.calls).not.toContain('camera:chase');
    expect(hud()!.countdown).toBeNull();
    expect(app.race()!.time).toBe(-COUNTDOWN);
    runUntil(app, () => app.race()!.time > -COUNTDOWN, 600);
    runUntil(app, () => false, 2);
    expect(r.calls).toContain('camera:chase');
    expect(hud()!.countdown).toBe(3);
  });

  it('looks back while the button is held', async () => {
    const { app, r, i } = rig('?solo=megacity&laps=1&cpu=1&skipintro=1');
    await settle();
    runUntil(app, () => app.race()!.time > 0.5, 400);
    i.held.lookBack = true;
    runUntil(app, () => false, 2);
    expect(r.calls.filter((c) => c.startsWith('camera')).at(-1)).toBe('camera:lookBack');
    i.held.lookBack = false;
    runUntil(app, () => false, 2);
    expect(r.calls.filter((c) => c.startsWith('camera')).at(-1)).toBe('camera:chase');
  });

  it('pauses, resumes without a jump, and pauses by itself when the page is hidden', async () => {
    const { app, i } = rig('?solo=megacity&laps=1&cpu=1&skipintro=1');
    await settle();
    runUntil(app, () => app.race()!.time > 1, 400);

    app.actions.pause();
    expect(app.store.get().overlay).toBe('pause');
    expect(i.calls.at(-1)).toBe('controls:false');
    const frozen = app.race()!.time;
    runUntil(app, () => false, 120);
    expect(app.race()).toMatchObject({ time: frozen, paused: true });

    app.actions.resume();
    expect(app.store.get().overlay).toBe('none');
    runUntil(app, () => false, 1);
    expect(app.race()!.time - frozen).toBeLessThan(0.05);
    runUntil(app, () => false, 60);
    expect(app.race()!.time - frozen).toBeGreaterThan(0.9);

    app.setHidden(true);
    expect(app.store.get().overlay).toBe('pause');
    expect(app.backgroundTickMs()).toBe(0);
    // Settings opened from the pause menu keep the race stopped.
    app.actions.setOverlay('settings');
    const t = app.race()!.time;
    runUntil(app, () => false, 30);
    expect(app.race()!.time).toBe(t);
  });

  it('restarts and quits a solo race', async () => {
    const { app, r } = rig('?solo=megacity&laps=1&cpu=1&skipintro=1');
    await settle();
    runUntil(app, () => app.race()!.time > 2, 600);
    // The room ignores settings while a race is running, so a restart keeps the ones it began with.
    app.actions.setRaceSettings({ cpu: 'hard' });

    app.actions.restartRace();
    expect(screen(app)).toBe('loading');
    await settle();
    expect(screen(app)).toBe('race');
    expect(app.race()!.time).toBe(-COUNTDOWN);
    expect(app.store.get().room?.settings).toMatchObject({ track: 'megacity', cpu: 'normal' });
    expect(r.count('load')).toBe(2);

    app.actions.quitRace();
    expect(app.store.get()).toMatchObject({ screen: 'setup', mode: 'solo', overlay: 'none' });
    expect(app.race()).toBeNull();
    app.actions.goHome();
    expect(app.store.get()).toMatchObject({ screen: 'home', mode: null, room: null, canControl: false });
  });

  it('gives the HUD the track for its minimap, and takes it back when the race is torn down', async () => {
    const { app, hudTracks } = rig('?laps=1&cpu=1&skipintro=1');
    expect(hudTracks).toEqual([]);
    app.actions.openSolo();
    app.actions.setRaceSettings({ track: 'orbital' });
    app.actions.startRace();
    // Before the first HUD frame, so the minimap is never drawn without its outline.
    expect(hudTracks).toEqual(['orbital']);
    await settle();
    runUntil(app, () => app.race()!.time > 0.2, 600);
    app.actions.restartRace();
    await settle();
    expect(hudTracks).toEqual(['orbital', null, 'orbital']);
    app.actions.quitRace();
    app.actions.setRaceSettings({ track: 'alien' });
    app.actions.startRace();
    await settle();
    app.actions.goHome();
    expect(hudTracks).toEqual(['orbital', null, 'orbital', null, 'alien', null]);
  });

  it('closes a card left open over the menu when the race starts', async () => {
    const { app } = rig('?laps=1&cpu=1&skipintro=1');
    app.actions.openSolo();
    // The how-to card offers itself on a first visit to the setup screen.
    app.actions.setOverlay('howto');
    app.actions.startRace();
    await settle();
    expect(app.store.get()).toMatchObject({ screen: 'race', overlay: 'none' });
    // Nothing is holding the clock: the race counts down and goes.
    expect(app.race()!.paused).toBe(false);
    runUntil(app, () => app.race()!.time > 0.5, 600);
    expect(app.race()!.time).toBeGreaterThan(0.5);
  });

  it('ignores actions that make no sense right now', () => {
    const { app } = rig();
    const before = app.store.get();
    app.actions.startRace();
    app.actions.advance();
    app.actions.pause();
    app.actions.resume();
    app.actions.restartRace();
    app.actions.quitRace();
    app.actions.kick('x');
    app.actions.pickUpgrade(0);
    app.actions.setRaceSettings({ speed: 'hyper' });
    app.actions.setOverlay('pause');
    expect(app.store.get()).toBe(before);
    app.actions.setOverlay('howto');
    expect(app.store.get().overlay).toBe('howto');
  });
});

// ---- settings ------------------------------------------------------------------------------------

describe('settings and profile', () => {
  it('remembers a first visit and pushes options to the modules', () => {
    const { app, r, a, i, storage } = rig();
    expect(JSON.parse(storage.data[STORAGE_KEY]!).settings.name).toBe('Turbo Otter');
    expect(a.calls).toContain('volumes:0.7:0.9');
    expect(i.calls).toContain('options:{"autoAccel":false,"touchScheme":"pad","steerAssist":false}');
    expect(r.calls).toContain('options:{"quality":"auto","reducedMotion":false}');

    app.actions.setSettings({ musicVolume: 0.2, quality: 'low', autoAccel: 'on', musicVolumeX: 1 } as never);
    expect(a.calls.at(-1)).toBe('volumes:0.2:0.9');
    expect(r.calls.at(-1)).toBe('options:{"quality":"low","reducedMotion":false}');
    expect(i.calls.at(-1)).toContain('"autoAccel":true');
    expect(JSON.parse(storage.data[STORAGE_KEY]!).settings).toMatchObject({ musicVolume: 0.2, quality: 'low' });

    const before = app.store.get();
    app.actions.setSettings({ quality: 'ultra' as never, sfxVolume: Number.NaN });
    expect(app.store.get()).toBe(before);
  });

  it('builds the backdrop anew, and calm, when Reduced motion is switched on in the menu', () => {
    const { app, r } = rig();
    r.calls.length = 0;
    app.actions.setSettings({ reducedMotion: true });
    const told = r.calls.findIndex((c) => c.startsWith('options:') && c.includes('"reducedMotion":true'));
    const built = r.calls.findIndex((c) => c.startsWith('menu:'));
    expect(told).toBeGreaterThanOrEqual(0);
    expect(built).toBeGreaterThan(told); // (built from the options: they must be there first)
    // Another setting leaves the backdrop alone.
    r.calls.length = 0;
    app.actions.setSettings({ musicVolume: 0.1 });
    expect(r.count('menu:')).toBe(0);
  });

  it('keeps ?mute=1 and ?quality= above the saved settings', () => {
    const { app, r, a } = rig('?mute=1&quality=high');
    app.actions.setSettings({ musicVolume: 1, quality: 'low' });
    expect(a.calls.filter((c) => c.startsWith('volumes'))).toEqual(['volumes:0:0', 'volumes:0:0']);
    expect(r.calls.at(-1)).toBe('options:{"quality":"high","reducedMotion":false}');
  });

  it('cleans a new name, saves it and tells the room', () => {
    const { app, storage } = rig();
    app.actions.openSolo();
    app.actions.setProfile({ name: '  <i>Zed</i> the Magnificent ', pilot: 'rook' });
    const settings = app.store.get().settings;
    expect(settings).toMatchObject({ name: 'iZed/i the Mag', pilot: 'rook' });
    expect(app.store.get().room?.players[0]).toMatchObject({ name: settings.name, pilot: 'rook' });
    expect(JSON.parse(storage.data[STORAGE_KEY]!).settings.pilot).toBe('rook');
    app.actions.setProfile({ name: '   ' });
    expect(app.store.get().settings.name).toBe(settings.name);
  });

  it('runs without any storage', () => {
    const { app } = rig('', { storage: null });
    app.actions.setSettings({ sfxVolume: 0.1 });
    expect(app.store.get().settings.sfxVolume).toBe(0.1);
  });
});

describe('the race set up on this device', () => {
  it('is still there after a reload: track, speed, computer drivers, single race or cup', () => {
    const first = rig('');
    first.app.actions.openSolo();
    first.app.actions.setRaceSettings({ track: 'alien', speed: 'hyper' });
    first.app.actions.setRaceSettings({ cpu: 'hard', mode: 'cup' });
    first.app.actions.goHome();

    const again = rig('', { storage: first.storage });
    again.app.actions.openSolo();
    expect(again.app.store.get().room!.settings).toMatchObject({ track: 'alien', speed: 'hyper', cpu: 'hard', mode: 'cup' });
  });

  it('is not overwritten by what a test address forces', async () => {
    const first = rig('');
    first.app.actions.openSolo();
    first.app.actions.setRaceSettings({ track: 'orbital', speed: 'cruise' });
    const forced = rig('?solo=megacity&speed=hyper&level=easy&laps=1&skipintro=1', { storage: first.storage });
    await settle();
    expect(forced.app.store.get().room!.settings).toMatchObject({ track: 'megacity', speed: 'hyper', cpu: 'easy' });
    forced.app.actions.quitRace();
    const again = rig('', { storage: first.storage });
    again.app.actions.openSolo();
    expect(again.app.store.get().room!.settings).toMatchObject({ track: 'orbital', speed: 'cruise', cpu: 'normal' });
  });
});
