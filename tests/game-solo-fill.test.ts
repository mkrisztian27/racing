/** Solo always fills the grid with computer drivers, whatever was chosen in a lobby before. */
import { describe, expect, it } from 'vitest';
import { netRig } from '@/game/testing/netrig';
import { screen, settle, useFakeClock } from '@/game/testing/rig';

useFakeClock();

describe('solo after a lobby with "CPUs: None"', () => {
  it('still races a full grid, and the lobby choice is remembered for the next room', async () => {
    const net = netRig();
    const { host } = await net.host('?skipintro=1&laps=1');
    const app = host.app;
    app.actions.setRaceSettings({ fillCpu: false });
    expect(app.store.get().room!.settings.fillCpu).toBe(false);
    app.actions.leaveRoom();
    await net.run(200);
    expect(screen(app)).toBe('home');

    app.actions.openSolo();
    expect(app.store.get().room!.settings.fillCpu).toBe(true);
    app.actions.setRaceSettings({ cpu: 'hard' });
    expect(app.store.get().room!.settings).toMatchObject({ cpu: 'hard', fillCpu: true });
    // Nothing in solo can switch the computer drivers off.
    app.actions.setRaceSettings({ fillCpu: false });
    expect(app.store.get().room!.settings.fillCpu).toBe(true);
    app.actions.startRace();
    await settle();
    await net.run(200);
    expect(app.race()!.karts).toHaveLength(8);

    // Back to setup and again: still a full grid.
    app.actions.quitRace();
    expect(screen(app)).toBe('setup');
    expect(app.store.get().room!.settings.fillCpu).toBe(true);
    app.actions.startRace();
    await settle();
    await net.run(200);
    expect(app.race()!.karts).toHaveLength(8);
    app.actions.restartRace();
    await settle();
    await net.run(200);
    expect(app.race()!.karts).toHaveLength(8);

    // A new room opens with what the host chose last time in a room.
    app.actions.goHome();
    app.actions.createRoom();
    await net.runUntil(() => screen(app) === 'lobby', 5000);
    expect(app.store.get().room!.settings).toMatchObject({ cpu: 'hard', fillCpu: false });
  });
});
