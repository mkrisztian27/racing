/**
 * Steering help in the game: where the local kart's input is handed to the world (src/game/race.ts)
 * and how the player's setting reaches that place (src/game/shell.ts).
 */
import { describe, expect, it } from 'vitest';
import type { InputState } from '@/core/input';
import type { NetSession } from '@/core/net';
import { makeTrackPos } from '@/core/track';
import { RaceRunner } from '@/game/race';
import { defaultSettings } from '@/game/settings';
import { fakeAudio, fakeInput, fakeRenderer, rig, runUntil, settle, useFakeClock } from '@/game/testing/rig';
import { KART } from '@/sim/tuning';
import { input, makeWorld, placeKart } from './helpers/bot';
import { trackOf } from './track-drive-kit';

useFakeClock();

/** A race runner on a real world with stand-in devices; `seen` is every object handed to world.setInput(). */
function runner() {
  const track = trackOf('megacity');
  const world = makeWorld(track, { karts: 1 });
  const seen: InputState[] = [];
  const handOver = world.setInput.bind(world);
  world.setInput = (kart, state) => {
    seen.push(state);
    expect(kart).toBe(0);
    handOver(kart, state);
  };
  let now = 0;
  const session = {
    role: 'solo',
    status: { hostSilent: false },
    hostNow: () => now,
    attachWorld() {},
    beforeStep() {},
    afterStep() {},
  } as unknown as NetSession;
  const device = fakeInput();
  const read: InputState[] = [];
  const fill = device.input.read;
  device.input.read = (out, dt) => {
    read.push(out);
    return fill(out, dt);
  };
  const race = new RaceRunner(world, track, world.setup, 0, {
    session,
    renderer: fakeRenderer().renderer,
    audio: fakeAudio().audio,
    input: device.input,
    ui: () => null,
    skipIntro: true,
  });
  race.loaded = true;
  race.goAt = 3000;
  const frames = (n: number): void => {
    for (let i = 0; i < n; i++) {
      now += 1000 / 60;
      race.frame(1 / 60, false);
    }
  };
  return { world, race, seen, read, held: device.held, frames };
}

describe('the race runner', () => {
  it("with the help off hands the world the player's own input object, untouched", () => {
    const { world, race, seen, read, held, frames } = runner();
    expect(race.steerHelp).toBe(false);
    held.steer = 1;
    frames(200);
    expect(world.phase).toBe('racing');
    // Heading for the right-hand wall at speed: exactly where the help would step in.
    placeKart(world, 0, { s: 320, d: 6, angle: 0.4, speed: 24 });
    seen.length = 0;
    frames(20);
    expect(seen.length).toBeGreaterThanOrEqual(19);
    const own = read[0]!;
    for (const state of seen) {
      expect(state).toBe(own);
      expect(state).toEqual(input({ steer: 1, throttle: 1 }));
    }
    expect(world.karts[0]!.input).toEqual(input({ steer: 1, throttle: 1 }));
  });

  it("with the help on hands over a corrected copy and leaves the player's input as it was", () => {
    const { world, race, seen, read, held, frames } = runner();
    held.steer = 1;
    frames(200);
    race.steerHelp = true;
    placeKart(world, 0, { s: 320, d: 6, angle: 0.4, speed: 24 });
    seen.length = 0;
    frames(1);
    const own = read[0]!;
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toBe(own);
    expect(seen[0]!.steer).toBeLessThan(0);
    expect(seen[0]!.throttle).toBe(1);
    expect(own).toEqual(input({ steer: 1, throttle: 1 }));
    expect(world.karts[0]!.input.steer).toBeLessThan(0);
    // Switched off again in the middle of a race (Settings from the pause menu): back to the very object.
    race.steerHelp = false;
    seen.length = 0;
    frames(3);
    for (const state of seen) expect(state).toBe(own);
  });
});

describe('the setting', () => {
  /** Holds full right lock from the grid for a few seconds and reports how close to the wall the kart got. */
  async function fullRight(help: boolean, flipMidRace = false): Promise<number> {
    const { app, i } = rig('?solo=megacity&laps=1&cpu=0&skipintro=1');
    if (help && !flipMidRace) app.actions.setSettings({ steerAssist: true });
    await settle();
    i.held.steer = 1;
    const track = trackOf('megacity');
    const at = makeTrackPos();
    runUntil(app, () => app.race()!.time >= 0, 400);
    if (flipMidRace) app.actions.setSettings({ steerAssist: help });
    let furthest = 0;
    runUntil(
      app,
      () => {
        const me = app.race()!.karts[app.race()!.myKart]!;
        track.locateGlobal({ x: me.x, y: me.y, z: me.z }, at);
        furthest = Math.max(furthest, at.d);
        return app.race()!.time >= 6;
      },
      600,
    );
    expect(app.problems).toEqual([]);
    return furthest;
  }
  const wall = 9 - KART.radius;

  it('is off unless the player switches it on: full lock grinds along the wall', async () => {
    expect(defaultSettings(() => 0).steerAssist).toBe(false);
    expect(await fullRight(false)).toBeGreaterThan(wall - 0.05);
  });
  it('reaches the race when it is on before the race starts', async () => {
    expect(await fullRight(true)).toBeLessThan(wall - 0.15);
  });
  it('reaches a race that is already running', async () => {
    expect(await fullRight(true, true)).toBeLessThan(wall - 0.15);
  });
});
