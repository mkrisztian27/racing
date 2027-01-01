/** The clock that ends a race for those still driving (design §6.4), as the HUD is told about it. */
import { describe, expect, it } from 'vitest';
import type { KartSetup, RaceSetup } from '@/core/sim';
import { PILOT_IDS } from '@/core/types';
import { buildHudFrame, EndClock, makeHudFrame, type Threat } from '@/game/hud';
import { buildTrack } from '@/sim/track/build';
import { RACE, TICK_RATE } from '@/sim/tuning';
import { createWorld, type World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';

const track = buildTrack(makeOvalDef('megacity', 'Test Oval', 'megacity'));
const calm: Threat = { warning: 'none', level: 0 };

/** Karts 0 and 1 are people (0 parked: 'local' with no input; 1 driven by the computer), the rest computer drivers. */
function makeWorld(people: number, total: number): World {
  const karts: KartSetup[] = Array.from({ length: total }, (_, i) => ({
    id: i,
    seat: i,
    name: `K${i}`,
    pilot: PILOT_IDS[i]!,
    human: i < people,
    entrant: i < people ? `p${i}` : `cpu:${i}`,
    upgrades: [],
  }));
  const setup: RaceSetup = { raceId: 1, trackId: 'megacity', laps: 1, speed: 'hyper', cpu: 'hard', seed: 3, karts };
  const world = createWorld(setup, track);
  world.setControl(0, 'local');
  return world;
}

function runUntil(world: World, clock: EndClock, done: () => boolean, maxSeconds: number): void {
  for (let i = 0; i < maxSeconds * TICK_RATE && !done(); i++) {
    world.step();
    if (i % 4 === 0) clock.read(world);
  }
}

describe('EndClock', () => {
  it('counts down from the moment the first person finishes, to the tick the race ends', () => {
    const world = makeWorld(2, 3);
    const clock = new EndClock();
    const hud = makeHudFrame();
    expect(clock.read(world)).toBeNull();
    runUntil(world, clock, () => world.karts[1]!.finished, 300);
    expect(world.karts[1]!.finished).toBe(true);
    expect(world.phase).toBe('racing');
    const left = clock.read(world)!;
    expect(left).toBeGreaterThan(RACE.finishGrace - 0.1);
    expect(left).toBeLessThanOrEqual(RACE.finishGrace);
    // The parked player is told; the one who has finished is not.
    expect(buildHudFrame(hud, world, { myKart: 0, intro: false, threat: calm, hostSilent: false, endsIn: left }).endsIn).toBe(left);
    expect(buildHudFrame(hud, world, { myKart: 1, intro: false, threat: calm, hostSilent: false, endsIn: left }).endsIn).toBeNull();
    expect(buildHudFrame(hud, world, { myKart: 0, intro: false, threat: calm, hostSilent: false }).endsIn).toBeNull();

    const t0 = world.time;
    runUntil(world, clock, () => world.time >= t0 + 13, 20);
    expect(clock.read(world)!).toBeCloseTo(left - (world.time - t0), 6);
    // ... and it reaches zero exactly when the simulation calls the race over.
    let last = clock.read(world)!;
    while (world.phase === 'racing') {
      last = clock.read(world)!;
      world.step();
    }
    expect(last).toBeGreaterThan(0);
    expect(last).toBeLessThan(2 / TICK_RATE + 1e-6);
    expect(clock.read(world)).toBeNull();
  });

  it('says nothing while only computer drivers have finished', () => {
    const world = makeWorld(1, 3);
    const clock = new EndClock();
    runUntil(world, clock, () => world.karts[1]!.finished && world.karts[2]!.finished, 300);
    expect(world.karts[2]!.finished).toBe(true);
    // Well before the abandoned-race rule can apply.
    if (world.time < RACE.abandonTime - 25) expect(clock.read(world)).toBeNull();
  });

  it('warns for the last 20 s before a race nobody is driving is called off', () => {
    const world = makeWorld(1, 2);
    const clock = new EndClock();
    runUntil(world, clock, () => world.time >= RACE.abandonTime - 25, 400);
    expect(world.karts[1]!.finished).toBe(true);
    expect(world.phase).toBe('racing');
    expect(clock.read(world)).toBeNull();
    runUntil(world, clock, () => world.time >= RACE.abandonTime - 15, 400);
    expect(clock.read(world)!).toBeCloseTo(15, 1);
    let last = clock.read(world)!;
    while (world.phase === 'racing' && world.time < RACE.abandonTime + 5) {
      last = clock.read(world)!;
      world.step();
    }
    expect(world.phase).toBe('over');
    expect(last).toBeLessThan(0.1);
  });
});
