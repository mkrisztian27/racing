import { describe, expect, it } from 'vitest';
import type { KartState } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import { Item, type CpuLevel, type ItemId } from '@/core/types';
import { aiInput } from '@/sim/ai';
import { gateGroups, openSide, planGate, type GatePlan } from '@/sim/ai/gates';
import { bakedTrack } from '@/sim/ai/line';
import { aiMemory } from '@/sim/ai/memory';
import { shortcuts } from '@/sim/ai/shortcut';
import { raceSetup, runRace } from '@/sim/ai/testkit';
import { place } from '@/sim/items/testkit';
import { buildTrack } from '@/sim/track/build';
import { TOP_SPEED } from '@/sim/tuning';
import { AI } from '@/sim/tuning-ai';
import { createWorld, type World } from '@/sim/world';
import { TRACK_DEFS } from '@/tracks';

const megacity = buildTrack(TRACK_DEFS.megacity);
const orbital = buildTrack(TRACK_DEFS.orbital);
const alien = buildTrack(TRACK_DEFS.alien);

/** One driver a little way before the junction of the track's shortcut, at racing speed. */
function approach(
  track: TrackRuntime,
  cpu: CpuLevel,
  options: { seed?: number; time?: number; item?: ItemId; karts?: number } = {},
): { world: World; k: KartState } {
  const world = createWorld(
    raceSetup(track, { cpu, seed: options.seed ?? 3, karts: options.karts ?? 1 }),
    track,
  );
  world.phase = 'racing';
  world.time = options.time ?? 40;
  const k = world.karts[0]!;
  const entry = bakedTrack(track).ribbons[1]!.entryS;
  place(world, 0, entry - (AI.shortcutDecideAt - 5), 0, 27);
  k.progress = 2000;
  if (options.item !== undefined) {
    k.item = options.item;
    k.itemCount = 1;
  }
  return { world, k };
}

function chosen(track: TrackRuntime, cpu: CpuLevel, options: Parameters<typeof approach>[2] = {}): number {
  const { world, k } = approach(track, cpu, options);
  aiInput(world, k, k.input);
  return aiMemory(world, k).branch;
}

describe('what each shortcut is worth', () => {
  it('the arcade alley saves time as it is', () => {
    const [alley] = shortcuts(megacity, TOP_SPEED.race);
    expect(alley!.gain).toBeGreaterThan(AI.shortcutMinGain);
    expect(alley!.roughFrom).toBeLessThan(0);
    expect(alley!.gates).toBe(-1);
  });

  it('the cave only pays with a boost over its rough ground', () => {
    const [cave] = shortcuts(alien, TOP_SPEED.race);
    expect(cave!.roughFrom).toBeGreaterThan(0);
    expect(cave!.gain).toBeLessThan(AI.shortcutMinGain);
    expect(cave!.gainBoosted).toBeGreaterThan(AI.shortcutMinGain + 0.5);
  });

  it('the maintenance tube saves the most and has doors', () => {
    const [tube] = shortcuts(orbital, TOP_SPEED.race);
    // (with the rough trench through its roofed part the drivers' estimate is 1.2 s plain and
    // 2.7 s on a boost; it was 2.7 s either way before the trench)
    expect(tube!.gain).toBeGreaterThan(1);
    expect(tube!.gainBoosted).toBeGreaterThan(2);
    expect(tube!.roughFrom).toBeGreaterThan(0);
    expect(tube!.gates).toBeGreaterThanOrEqual(0);
    expect(gateGroups(orbital)[tube!.gates]!.gates).toHaveLength(2);
  });
});

describe('route choice by level', () => {
  const seeds = Array.from({ length: 20 }, (_, i) => i + 1);

  it('Easy never leaves the main road', () => {
    for (const track of [megacity, orbital, alien]) {
      for (const seed of seeds) expect(chosen(track, 'easy', { seed, item: Item.Turbo })).toBe(0);
    }
  });

  it('Hard takes the alley every time, Normal about half the time', () => {
    expect(seeds.filter((seed) => chosen(megacity, 'hard', { seed }) === 1)).toHaveLength(seeds.length);
    const normal = seeds.filter((seed) => chosen(megacity, 'normal', { seed }) === 1).length;
    expect(normal).toBeGreaterThan(4);
    expect(normal).toBeLessThan(16);
  });

  it('the cave is taken with a Turbo in hand, which is then kept for the rough ground', () => {
    for (const seed of seeds) expect(chosen(alien, 'hard', { seed })).toBe(0);
    for (const item of [Item.Turbo, Item.TripleTurbo]) {
      const { world, k } = approach(alien, 'hard', { item });
      aiInput(world, k, k.input);
      const mem = aiMemory(world, k);
      expect(mem.branch).toBe(1);
      expect(mem.turboFor).toBe(1);
    }
    // Something that is no help on rough ground does not change the choice.
    expect(chosen(alien, 'hard', { item: Item.Shield })).toBe(0);
  });

  it('the tube is taken only when its doors will be open on arrival', () => {
    const tube = shortcuts(orbital, TOP_SPEED.race)[0]!;
    const group = gateGroups(orbital)[tube.gates]!;
    const plan: GatePlan = { time: 0, side: 0, delay: 0, eta: 0 };
    let taken = 0;
    let samples = 0;
    for (let time = 40; time < 40 + group.period; time += 0.1) {
      samples++;
      const { world, k } = approach(orbital, 'hard', { time });
      aiInput(world, k, k.input);
      if (aiMemory(world, k).branch !== 1) continue;
      taken++;
      // Where the driver expects to be at the doors, one half really is open for its whole pass.
      const entry = bakedTrack(orbital).ribbons[1]!.entryS;
      planGate(group, entry - k.at.s + group.s, 0, 27, TOP_SPEED.race * k.mods.topSpeed, time, 0, plan);
      expect(plan.side).not.toBe(0);
      expect(openSide(group, plan.time - 0.1, plan.time + 0.3)).toBe(plan.side);
      expect(plan.delay).toBeLessThan(tube.gain - AI.shortcutMinGain);
    }
    // Shut about 60% of the time: sometimes it is on, more often it is not worth waiting for.
    expect(taken).toBeGreaterThan(samples * 0.1);
    expect(taken).toBeLessThan(samples * 0.9);
  });

  it('the tube is left alone with another kart close ahead', () => {
    const tube = shortcuts(orbital, TOP_SPEED.race)[0]!;
    const group = gateGroups(orbital)[tube.gates]!;
    for (let time = 40; time < 40 + group.period; time += 0.25) {
      const { world, k } = approach(orbital, 'hard', { time, karts: 2 });
      place(world, 1, k.at.s + 12, 2, 27);
      aiInput(world, k, k.input);
      expect(aiMemory(world, k).branch).toBe(0);
    }
  });
});

describe('shortcuts in a race', () => {
  it('a lone Hard driver never touches the tube door and never stops for it', () => {
    // (How often: since the tube has its rough trench it pays only on a boost, and the drivers
    // count the rough run-up to its door, so a lone driver takes it rarely (not once in these
    // four races; two or three times in eight races of a full field, see sim-ai-airlock.test.ts).
    // Whenever it is taken, it is taken cleanly.)
    for (const seed of [1, 2, 3, 4]) {
      const r = runRace(orbital, { cpu: 'hard', seed, karts: 1 });
      expect(r.finished).toBe(1);
      expect(r.falls).toBe(0);
      expect(r.hazardPlaces.filter((p) => p.ribbon === 1)).toEqual([]);
      expect(r.longestStop).toBeLessThan(1);
    }
  }, 60_000);
});
