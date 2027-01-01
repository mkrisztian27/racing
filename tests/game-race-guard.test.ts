/** One exception in the simulation step or in an event consumer must not freeze the race. */
import { describe, expect, it } from 'vitest';
import type { IWorld } from '@/core/sim';
import { fakeAudio, fakeRenderer, rig, runUntil, screen, settle, useFakeClock } from '@/game/testing/rig';

useFakeClock();

const FLAGS = '?laps=1&cpu=3&autopilot=1&skipintro=1';

describe('a fault in the middle of a race', () => {
  it('in the effects, the sounds or the messages costs that one thing, not the frame', async () => {
    const r = fakeRenderer();
    const a = fakeAudio();
    let effects = 0;
    let sounds = 0;
    r.renderer.handleEvents = () => {
      effects++;
      throw new Error('bad effect');
    };
    a.audio.handleEvents = () => {
      sounds++;
      throw new Error('bad sound');
    };
    const made = rig(FLAGS, { renderer: r.renderer, audio: a.audio });
    const { app } = made;
    app.actions.openSolo();
    app.actions.startRace();
    await settle();
    let frames = 0;
    let huds = 0;
    let lastTime = -99;
    runUntil(
      app,
      () => {
        frames++;
        const hud = made.hud();
        if (hud && hud.time !== lastTime) {
          huds++;
          lastTime = hud.time;
        }
        return screen(app) === 'results';
      },
      60 * 600,
    );
    expect(screen(app)).toBe('results');
    expect(effects).toBeGreaterThan(3);
    expect(sounds).toBeGreaterThan(3);
    // The HUD kept up and the messages still came through.
    expect(huds).toBeGreaterThan(frames / 4);
    expect(made.messages.length).toBeGreaterThan(0);
    // Each fault is reported once, not once a frame.
    const problems = app.diagnostics();
    expect(problems.match(/race effects failed/g)).toHaveLength(1);
    expect(problems.match(/race sounds failed/g)).toHaveLength(1);
    expect(problems).toContain('bad effect');
  });

  it('in a message consumer leaves the camera, the HUD and the draw alone', async () => {
    const made = rig(FLAGS);
    const { app } = made;
    app.setUi({
      updateHud() {},
      message: () => {
        throw new Error('bad message');
      },
      setTrack() {},
      dispose() {},
    });
    app.actions.openSolo();
    app.actions.startRace();
    await settle();
    runUntil(app, () => screen(app) === 'results', 60 * 600);
    expect(screen(app)).toBe('results');
    expect(app.diagnostics().match(/race messages failed/g)).toHaveLength(1);
  });

  it('in the simulation step is reported once, and the race goes on when the step works again', async () => {
    const worlds: IWorld[] = [];
    const r = fakeRenderer();
    const load = r.renderer.loadRace;
    r.renderer.loadRace = (track, world, kart) => {
      worlds.push(world);
      return load(track, world, kart);
    };
    const made = rig(FLAGS, { renderer: r.renderer });
    const { app } = made;
    app.actions.openSolo();
    app.actions.startRace();
    await settle();
    runUntil(app, () => app.race()!.time > 1, 600);
    const world = worlds[0]!;
    const step = world.step.bind(world);
    let broken = 30;
    world.step = () => {
      if (broken > 0) {
        broken--;
        throw new Error('bad step');
      }
      step();
    };
    const renders = r.count('render');
    const before = world.tick;
    runUntil(app, () => false, 20);
    // Frozen for now, but every frame still draws and the HUD is still fed.
    expect(world.tick).toBe(before);
    expect(r.count('render')).toBe(renders + 20);
    expect(made.hud()).not.toBeNull();
    runUntil(app, () => false, 60);
    expect(world.tick).toBeGreaterThan(before + 30);
    expect(app.diagnostics().match(/simulation step failed/g)).toHaveLength(1);
    runUntil(app, () => screen(app) === 'results', 60 * 600);
    expect(screen(app)).toBe('results');
  });
});
