import { describe, expect, it } from 'vitest';
import { gateBlockedSide, geyserPhase, sweeperD } from '@/core/hazards';
import { copy, scale } from '@/core/math';
import type { EntityState, KartSetup, KartState, RaceSetup } from '@/core/sim';
import {
  makeFrame,
  type FeatureDef,
  type GateRuntime,
  type GeyserRuntime,
  type PillarRuntime,
  type SweeperRuntime,
  type TrackRuntime,
} from '@/core/track';
import { PILOT_IDS, type CpuLevel } from '@/core/types';
import { aiInput } from '@/sim/ai';
import { planAround, rubberBand, type Plan } from '@/sim/ai/awareness';
import { yawLimit } from '@/sim/ai/profile';
import { bakedTrack, sampleAt } from '@/sim/ai/line';
import { aiMemory } from '@/sim/ai/memory';
import { buildTrack } from '@/sim/track/build';
import { COUNTDOWN, DT, KART, TICK_RATE, TOP_SPEED } from '@/sim/tuning';
import { CPU_RUBBER_BAND, RUBBER_BAND } from '@/sim/tuning-ai';
import { createWorld, type World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';

const frame = makeFrame();
/** Where the hazards of these tests stand: the middle of the long first straight. */
const AT = { tag: 'boxes1', m: 0 };

function trackWith(features: FeatureDef[]): TrackRuntime {
  const def = makeOvalDef('megacity', 'Long', 'megacity', { straight: 300, radius: 45, bank: 0, rise: 0 });
  return buildTrack({
    ...def,
    main: { points: def.main.points },
    features: [{ type: 'itemRow', at: 0.5 }, ...features],
  });
}

function makeWorld(track: TrackRuntime, karts = 1, cpu: CpuLevel = 'hard', humans = 0): World {
  const list: KartSetup[] = [];
  for (let i = 0; i < karts; i++) {
    list.push({
      id: i,
      seat: i,
      name: `K${i}`,
      pilot: PILOT_IDS[i]!,
      human: i < humans,
      entrant: i < humans ? `p${i}` : `cpu:${i}`,
      upgrades: [],
    });
  }
  const setup: RaceSetup = {
    raceId: 1,
    trackId: 'megacity',
    laps: 9,
    speed: 'race',
    cpu,
    seed: 5,
    karts: list,
  };
  return createWorld(setup, track);
}

function place(world: World, k: KartState, s: number, d: number, speed: number): void {
  const f = world.track.frameAt(0, s, frame);
  world.track.toWorld(0, s, d, 0, k.pos);
  copy(k.prevPos, k.pos);
  copy(k.fwd, f.t);
  copy(k.up, f.n);
  scale(k.vel, f.t, speed);
  k.at.ribbon = 0;
  k.at.s = s;
  k.at.d = d;
  k.at.h = 0;
  k.speed = speed;
  k.grounded = true;
}

/**
 * A stand-in for the driving model of design §18.3 on a straight road: the stick sets the yaw
 * rate of the heading, the direction of travel swings round to the heading at the grip rate.
 * It lets these tests check what the driver does about hazards without depending on anything
 * else in the kart physics. `heading` and `travel` are angles from the track direction.
 */
class StraightRoadKart {
  heading = 0;
  travel = 0;
  steer = 0;

  constructor(
    private readonly world: World,
    private readonly k: KartState,
  ) {}

  step(): void {
    const { world, k } = this;
    aiInput(world, k, k.input);
    const top = TOP_SPEED.race * k.mods.topSpeed;
    let v = k.speed;
    if (k.input.brake > 0) v = Math.max(0, v - KART.brake * k.input.brake * DT);
    else if (k.input.throttle > 0) v += Math.min(20, 0.8 * (top - v)) * k.input.throttle * DT;
    else v = Math.max(0, v - KART.coast * DT);
    this.steer += (k.input.steer - this.steer) * (1 - Math.exp(-12 * DT));
    this.heading += yawLimit(v, top) * k.mods.turn * this.steer * DT;
    this.travel += (this.heading - this.travel) * (1 - Math.exp(-10 * DT));
    const f = world.track.frameAt(0, k.at.s, frame);
    const hw = f.halfWidth - KART.radius;
    const d = Math.max(-hw, Math.min(hw, k.at.d + v * Math.sin(this.travel) * DT));
    place(world, k, k.at.s + v * Math.cos(this.travel) * DT, d, v);
    k.fwd.x = f.t.x * Math.cos(this.heading) + f.r.x * Math.sin(this.heading);
    k.fwd.y = f.t.y * Math.cos(this.heading) + f.r.y * Math.sin(this.heading);
    k.fwd.z = f.t.z * Math.cos(this.heading) + f.r.z * Math.sin(this.heading);
    world.tick++;
    world.time += DT;
  }
}

/**
 * Drives one computer kart past the hazard many times, each time starting at a different moment
 * of the hazard's cycle, and reports the starts on which `touches` was ever true.
 */
function runsThatTouch(
  track: TrackRuntime,
  hazardS: number,
  touches: (world: World, k: KartState) => boolean,
  starts = 24,
  cycle = 6,
): number[] {
  const bad: number[] = [];
  const lineD = sampleAt(bakedTrack(track).ribbons[0]!.d, bakedTrack(track).ribbons[0]!, hazardS - 110);
  for (let n = 0; n < starts; n++) {
    const world = makeWorld(track);
    const k = world.karts[0]!;
    const wait = COUNTDOWN * TICK_RATE + 30 + Math.round((n / starts) * cycle * TICK_RATE);
    for (let i = 0; i < wait; i++) world.step();
    place(world, k, hazardS - 110, lineD, 27);
    const model = new StraightRoadKart(world, k);
    let touched = false;
    for (let i = 0; i < 12 * TICK_RATE && k.at.s < hazardS + 10; i++) {
      model.step();
      if (touches(world, k)) touched = true;
    }
    expect(k.at.s).toBeGreaterThan(hazardS);
    if (touched) bad.push(n);
  }
  return bad;
}

describe('hazard timing', () => {
  it('never drives into the closed half of a gate', () => {
    const track = trackWith([{ type: 'gate', at: AT, period: 6 }]);
    const gate = track.features.find((f): f is GateRuntime => f.type === 'gate')!;
    const bad = runsThatTouch(track, gate.s, (world, k) => {
      // The barrier is 1 m thick; the kart touches it if its body crosses that slab on the blocked side.
      if (Math.abs(k.at.s - gate.s) > 0.5 + KART.radius) return false;
      const side = gateBlockedSide(gate, world.time);
      return side < 0 ? k.at.d < KART.radius : k.at.d > -KART.radius;
    });
    expect(bad).toEqual([]);
  });

  it('never drives over an erupting geyser standing on the racing line', () => {
    const probe = trackWith([]);
    const s = probe.features.length === 0 ? 200 : 200;
    const onLine = sampleAt(bakedTrack(probe).ribbons[0]!.d, bakedTrack(probe).ribbons[0]!, s);
    const track = trackWith([{ type: 'geyser', at: AT, d: onLine, radius: 3, period: 4 }]);
    const geyser = track.features.find((f): f is GeyserRuntime => f.type === 'geyser')!;
    const bad = runsThatTouch(
      track,
      geyser.s,
      (world, k) =>
        geyserPhase(geyser, world.time) === 2 &&
        Math.hypot(k.at.s - geyser.s, k.at.d - geyser.d) < geyser.radius + 0.3,
      24,
      4,
    );
    expect(bad).toEqual([]);
  });

  it('goes round a pillar that stands on the racing line', () => {
    const probe = trackWith([]);
    const onLine = sampleAt(bakedTrack(probe).ribbons[0]!.d, bakedTrack(probe).ribbons[0]!, 200);
    const track = trackWith([{ type: 'pillar', at: AT, d: onLine, radius: 1.8 }]);
    const pillar = track.features.find((f): f is PillarRuntime => f.type === 'pillar')!;
    const bad = runsThatTouch(
      track,
      pillar.s,
      (_w, k) => Math.hypot(k.at.s - pillar.s, k.at.d - pillar.d) < pillar.radius + KART.radius,
      3,
    );
    expect(bad).toEqual([]);
  });

  it('times a sweeper that glides across the whole road', () => {
    const track = trackWith([{ type: 'sweeper', at: AT, radius: 1.6, period: 6 }]);
    const sweeper = track.features.find((f): f is SweeperRuntime => f.type === 'sweeper')!;
    const bad = runsThatTouch(
      track,
      sweeper.s,
      (world, k) =>
        Math.hypot(k.at.s - sweeper.s, k.at.d - sweeperD(sweeper, world.time)) < sweeper.radius + KART.radius,
    );
    // It moves faster sideways than a kart can: an unlucky arrival may still clip it now and then.
    expect(bad.length).toBeLessThanOrEqual(2);
  });

  it('passes a stopped kart without touching it', () => {
    const track = trackWith([]);
    const world = makeWorld(track, 2);
    for (let i = 0; i < COUNTDOWN * TICK_RATE + 30; i++) world.step();
    const [k, parked] = [world.karts[0]!, world.karts[1]!];
    const rb = bakedTrack(track).ribbons[0]!;
    world.setControl(parked.id, 'remote');
    place(world, parked, 200, sampleAt(rb.d, rb, 200), 0);
    place(world, k, 90, sampleAt(rb.d, rb, 90), 27);
    const model = new StraightRoadKart(world, k);
    let closest = Infinity;
    for (let i = 0; i < 10 * TICK_RATE && k.at.s < 215; i++) {
      model.step();
      closest = Math.min(closest, Math.hypot(k.at.s - parked.at.s, k.at.d - parked.at.d));
    }
    expect(k.at.s).toBeGreaterThan(210);
    expect(closest).toBeGreaterThan(2 * KART.radius);
  });
});

describe('planning round obstacles', () => {
  const plan: Plan = {
    shift: 0,
    rate: 0,
    speedCap: Infinity,
    busy: false,
    squeeze: 0,
    waiting: false,
    aimDist: Infinity,
    aimLine: 0,
  };

  function setUp(
    features: FeatureDef[],
    time: number,
  ): { world: World; k: KartState; lineAt: (s: number) => number } {
    const track = trackWith(features);
    const world = makeWorld(track);
    world.phase = 'racing';
    world.time = time;
    const rb = bakedTrack(track).ribbons[0]!;
    const k = world.karts[0]!;
    place(world, k, 150, sampleAt(rb.d, rb, 150), 25);
    return { world, k, lineAt: (s) => sampleAt(rb.d, rb, s) };
  }

  it('leaves the line alone when nothing is in the way', () => {
    const { world, k } = setUp([], 12);
    planAround(world, k, aiMemory(world, k), bakedTrack(world.track), 25, 0, plan);
    expect(plan).toMatchObject({ shift: 0, speedCap: Infinity, busy: false });
  });

  it('aims for the half of a gate that will be open on arrival', () => {
    // Period 6: left half blocked for the first 3 s of each cycle, right half for the rest.
    // The kart is 50 m out at 25 m/s, so it arrives 2 s from now.
    for (const [arrival, openSide] of [
      [13.5, 1],
      [16.5, -1],
    ] as const) {
      const { world, k, lineAt } = setUp([{ type: 'gate', at: AT, period: 6 }], arrival - 2);
      planAround(world, k, aiMemory(world, k), bakedTrack(world.track), 25, 0, plan);
      const aim = lineAt(200) + plan.shift;
      expect(aim * openSide).toBeGreaterThanOrEqual(KART.radius + 0.5);
      // (No slowing down for it either.)
      expect(plan.speedCap).toBeGreaterThanOrEqual(25);
    }
  });

  it('from a near standstill crosses to the open half instead of waiting for its own', () => {
    // 20 m short at walking pace, in the half that has just shut for 3 s while the other is
    // open. There is time to get across, so it does not dawdle until its own half opens.
    const track = trackWith([{ type: 'gate', at: AT, period: 6 }]);
    const world = makeWorld(track);
    const gate = track.features.find((f): f is GateRuntime => f.type === 'gate')!;
    for (let i = 0; i < COUNTDOWN * TICK_RATE + 30; i++) world.step();
    const before = gateBlockedSide(gate, world.time);
    while (gateBlockedSide(gate, world.time) === before) world.step();
    const k = world.karts[0]!;
    const shut = gateBlockedSide(gate, world.time);
    place(world, k, gate.s - 20, shut * 4.5, 1.7);
    let touched = false;
    for (let tick = 0; tick < 2.4 * TICK_RATE; tick++) {
      world.step();
      const side = gateBlockedSide(gate, world.time);
      if (Math.abs(k.at.s - gate.s) < 1.6 && side * k.at.d > -KART.radius) touched = true;
    }
    expect(touched).toBe(false);
    expect(k.at.s - gate.s).toBeGreaterThan(2);
    expect(gateBlockedSide(gate, world.time)).toBe(shut);
  });

  it('holds back when the gate would swap just as it arrives', () => {
    // Arrival 2 s from now, swap at t = 15: start at 13.
    const { world, k } = setUp([{ type: 'gate', at: AT, period: 6 }], 13);
    planAround(world, k, aiMemory(world, k), bakedTrack(world.track), 25, 0, plan);
    expect(plan.speedCap).toBeLessThan(25);
    expect(plan.speedCap).toBeGreaterThan(4);
  });

  it('ignores a geyser that will be quiet on arrival and avoids one that will be erupting', () => {
    const probe = setUp([], 0);
    const d = probe.lineAt(200);
    // Period 10: erupts during the last 0.5 s of each cycle, i.e. t in [9.5, 10).
    const quiet = setUp([{ type: 'geyser', at: AT, d, radius: 3, period: 10 }], 2);
    planAround(
      quiet.world,
      quiet.k,
      aiMemory(quiet.world, quiet.k),
      bakedTrack(quiet.world.track),
      25,
      0,
      plan,
    );
    expect(plan.busy).toBe(false);
    const loud = setUp([{ type: 'geyser', at: AT, d, radius: 3, period: 10 }], 7.7);
    planAround(loud.world, loud.k, aiMemory(loud.world, loud.k), bakedTrack(loud.world.track), 25, 0, plan);
    expect(plan.busy).toBe(true);
    expect(Math.abs(plan.shift)).toBeGreaterThanOrEqual(3 + KART.radius);
  });

  it('steers round a mine lying on the line', () => {
    const { world, k, lineAt } = setUp([], 12);
    const d = lineAt(190);
    const pos = world.track.toWorld(0, 190, d, 0, { x: 0, y: 0, z: 0 });
    const mine: EntityState = {
      id: 4097,
      kind: 'mine',
      owner: 1,
      at: { ribbon: 0, s: 190, d, h: 0 },
      vs: 0,
      vd: 0,
      age: 2,
      ttl: 40,
      bounces: 0,
      target: -1,
      phase: 0,
      radius: 1.3,
      pos,
      prevPos: { ...pos },
    };
    world.entities.push(mine);
    planAround(world, k, aiMemory(world, k), bakedTrack(world.track), 25, 0, plan);
    expect(plan.busy).toBe(true);
    expect(Math.abs(plan.shift)).toBeGreaterThan(1.3 + KART.radius);
  });
});

describe('rubber band', () => {
  const track = trackWith([]);

  it('is off without humans and for the first seconds', () => {
    const solo = makeWorld(track, 4, 'normal', 0);
    solo.time = 60;
    solo.karts[1]!.progress = 500;
    expect(rubberBand(solo, solo.karts[1]!)).toBe(0);
    const world = makeWorld(track, 4, 'normal', 1);
    world.karts[1]!.progress = 500;
    world.time = RUBBER_BAND.delay - 1;
    expect(rubberBand(world, world.karts[1]!)).toBe(0);
    world.time = RUBBER_BAND.delay + 1;
    expect(rubberBand(world, world.karts[1]!)).not.toBe(0);
  });

  it('slows drivers ahead of the humans and speeds up those behind, never by more than the limit', () => {
    const world = makeWorld(track, 4, 'normal', 1);
    world.time = 60;
    const [human, cpu] = [world.karts[0]!, world.karts[1]!];
    human.progress = 1000;
    for (const gap of [-400, -120, -60, -10, 0, 10, 60, 120, 400]) {
      cpu.progress = human.progress + gap;
      const band = rubberBand(world, cpu);
      expect(Math.abs(band)).toBeLessThanOrEqual(CPU_RUBBER_BAND + 1e-9);
      if (Math.abs(gap) <= RUBBER_BAND.near) expect(band).toBe(0);
      else expect(Math.sign(band)).toBe(-Math.sign(gap));
    }
    cpu.progress = human.progress + 400;
    expect(rubberBand(world, cpu)).toBeCloseTo(-CPU_RUBBER_BAND, 6);
  });
});
