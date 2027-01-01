import { describe, expect, it } from 'vitest';
import { dot } from '@/core/math';
import type { SimEvent } from '@/core/sim';
import { makeFrame, type GateRuntime, type PillarRuntime } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { KART, TOP_SPEED } from '@/sim/tuning';
import type { World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';
import { botInput, input, makeWorld, placeKart, run, seconds, skipCountdown } from './helpers/bot';

// The simple test oval these cases were written on: one gate and one pillar on its straights.
const oval = makeOvalDef('megacity', 'Test oval', 'megacity', { straight: 180, radius: 48, halfWidth: 9 });

const top = TOP_SPEED.race;
const track = buildTrack(oval);
const gate = track.features.find((x): x is GateRuntime => x.type === 'gate')!;
const pillar = track.features.find((x): x is PillarRuntime => x.type === 'pillar')!;
const f = makeFrame();

function falls(events: SimEvent[]): number {
  return events.filter((e) => e.type === 'fall').length;
}

/**
 * Drives kart 0 straight into the obstacle, then holds accelerate + `steer` until the kart has
 * moved 1.5 m to that side, then follows the road on that side until it is `past` (metres along
 * the road) or time runs out.
 */
function drive(world: World, steer: number, past: number, limit: number): { events: SimEvent[]; t: number } {
  const k = world.karts[0]!;
  const events: SimEvent[] = [];
  const inp = input();
  let hitD: number | null = null;
  let clear = false;
  let i = 0;
  for (; i < seconds(limit) && k.at.s < past; i++) {
    if (hitD === null) world.setInput(0, input({ throttle: 1 }));
    else if (!clear) world.setInput(0, input({ throttle: 1, steer }));
    else world.setInput(0, botInput(world, 0, inp, { lane: hitD + steer * 3 }));
    events.push(...run(world, 1));
    if (hitD === null && k.speed < 5) hitD = k.at.d;
    if (hitD !== null && (k.at.d - hitD) * steer > 1.5) clear = true;
  }
  expect(hitD).not.toBeNull();
  return { events, t: i / 60 };
}

describe('a kart resting against something solid', () => {
  it('steers off a gate it ran into and drives on, without the rescue', () => {
    // (the gate blocks the left half for the first half of its cycle)
    for (const [d, steer] of [
      [-0.25, 1],
      [-1.5, 1],
      [-4, 1],
      [-4, -1],
    ] as const) {
      const world = skipCountdown(makeWorld(track));
      placeKart(world, 0, { s: gate.s - 12, d, speed: top });
      const { events, t } = drive(world, steer, gate.s + 15, 20);
      expect(world.karts[0]!.at.s, `d ${d}`).toBeGreaterThan(gate.s + 15);
      expect(falls(events), `d ${d}`).toBe(0);
      expect(t, `d ${d}`).toBeLessThan(12);
    }
  });

  it('steers round a pillar it ran into and drives on, without the rescue', () => {
    for (const off of [-0.8, -0.3, 0.3, 0.8]) {
      const world = skipCountdown(makeWorld(track));
      placeKart(world, 0, { s: pillar.s - 12, d: pillar.d + off, speed: top });
      const { events, t } = drive(world, off < 0 ? -1 : 1, pillar.s + 15, 20);
      expect(world.karts[0]!.at.s, `offset ${off}`).toBeGreaterThan(pillar.s + 15);
      expect(falls(events), `offset ${off}`).toBe(0);
      expect(t, `offset ${off}`).toBeLessThan(8);
    }
  });

  it('turns the way the driver steers while it is pinned, and is moving forward again within a moment of the bounce', () => {
    const world = skipCountdown(makeWorld(track));
    const k = placeKart(world, 0, { s: gate.s - 12, d: -2, speed: top });
    let backwards = 0;
    let hit = false;
    for (let i = 0; i < seconds(1.5); i++) {
      world.setInput(0, input({ throttle: 1, steer: hit ? 1 : 0 }));
      run(world, 1);
      if (k.speed < 5) hit = true;
      if (k.speed < -0.5) backwards++;
    }
    expect(hit).toBe(true);
    track.frameAt(k.at.ribbon, k.at.s, f);
    expect(backwards).toBeLessThan(seconds(0.35));
    expect(dot(k.fwd, f.r)).toBeGreaterThan(0.3);
    expect(k.speed).toBeGreaterThanOrEqual(0);
  });

  it('is never blocked in both phases of a gate: pedal down and nothing else, it is through within one cycle', () => {
    // 0 and ±0.25 m are where a kart used to be blocked by both halves in turn and rescued for ever
    for (const d of [-6, -3, -1.2, -0.25, -0.1, 0, 0.1, 0.25, 1.2, 3, 6]) {
      for (const wait of [0, gate.period * 0.25, gate.period * 0.5, gate.period * 0.75]) {
        const world = skipCountdown(makeWorld(track));
        run(world, seconds(wait));
        const k = placeKart(world, 0, { s: gate.s - 10, d, speed: 0 });
        const events: SimEvent[] = [];
        let i = 0;
        for (; i < seconds(gate.period + 3) && k.at.s < gate.s + 6; i++) {
          world.setInput(0, input({ throttle: 1 }));
          events.push(...run(world, 1));
        }
        expect(k.at.s, `d ${d} wait ${wait}`).toBeGreaterThan(gate.s + 6);
        expect(falls(events), `d ${d} wait ${wait}`).toBe(0);
        expect(i / 60, `d ${d} wait ${wait}`).toBeLessThan(gate.period);
      }
    }
  });

  it('slides round a pillar it is pressed against dead centre, pedal down and nothing else', () => {
    for (const off of [0, 0.02, -0.02, 0.6, -0.6]) {
      const world = skipCountdown(makeWorld(track));
      const k = placeKart(world, 0, { s: pillar.s - 10, d: pillar.d + off, speed: 0 });
      const events: SimEvent[] = [];
      let i = 0;
      for (; i < seconds(8) && k.at.s < pillar.s + 8; i++) {
        world.setInput(0, input({ throttle: 1 }));
        events.push(...run(world, 1));
      }
      expect(k.at.s, `offset ${off}`).toBeGreaterThan(pillar.s + 8);
      expect(falls(events), `offset ${off}`).toBe(0);
      expect(i / 60, `offset ${off}`).toBeLessThan(5);
    }
  });

  /** Holds kart 0 on one spot (as if wedged) with the pedal down until it has been rescued `times` times. */
  function wedge(world: World, times: number, limit: number): { events: SimEvent[]; downAt: number[] } {
    const k = world.karts[0]!;
    const events: SimEvent[] = [];
    const downAt: number[] = [];
    const hold = { s: k.at.s, d: k.at.d };
    for (let i = 0; i < seconds(limit) && downAt.length < times; i++) {
      world.setInput(0, input({ throttle: 1 }));
      const carried = k.respawnT > 0;
      const step = run(world, 1);
      events.push(...step);
      if (carried && k.respawnT <= 0) {
        downAt.push(k.at.s);
        hold.s = k.at.s;
        hold.d = k.at.d;
      } else if (k.respawnT <= 0 && downAt.length === 0) {
        placeKart(world, 0, { s: hold.s, d: hold.d, speed: 0 });
      }
    }
    return { events, downAt };
  }

  it('is set down a run-up back when the rescue does come, not on the spot where it was stuck', () => {
    const world = skipCountdown(makeWorld(track));
    const k = placeKart(world, 0, { s: gate.s - 40, d: 3, speed: 0 });
    const { events, downAt } = wedge(world, 1, 8);
    expect(falls(events)).toBe(1);
    expect(downAt[0]).toBeLessThan(gate.s - 40 - 4);
    expect(downAt[0]).toBeGreaterThanOrEqual(gate.s - 40 - KART.stuckRunUp - 0.5);
    expect(k.grounded).toBe(true);
  });

  it('is never set down pointing straight at a pillar', () => {
    const world = skipCountdown(makeWorld(track));
    const k = placeKart(world, 0, { s: pillar.s - 6, d: pillar.d, speed: 0 });
    k.lastSafe.ribbon = 0;
    k.lastSafe.s = pillar.s - 6;
    k.lastSafe.d = pillar.d;
    const { downAt } = wedge(world, 1, 8);
    expect(downAt).toHaveLength(1);
    expect(Math.abs(k.at.d - pillar.d)).toBeGreaterThan(pillar.radius + KART.radius + 1);
    track.frameAt(0, k.at.s, f);
    expect(Math.abs(k.at.d)).toBeLessThan(f.halfWidth - KART.radius);
  });

  it('is carried past the obstacle when it is stuck at the same place twice within ten seconds', () => {
    const world = skipCountdown(makeWorld(track));
    const k = placeKart(world, 0, { s: pillar.s - 4, d: pillar.d, speed: 0 });
    const events: SimEvent[] = [];
    const downAt: number[] = [];
    // wedged in front of the stem whatever the rescue does, until it has been rescued twice
    for (let i = 0; i < seconds(20) && downAt.length < 2; i++) {
      world.setInput(0, input({ throttle: 1 }));
      const carried = k.respawnT > 0;
      events.push(...run(world, 1));
      if (carried && k.respawnT <= 0) downAt.push(k.at.s);
      else if (k.respawnT <= 0) placeKart(world, 0, { s: pillar.s - 4, d: pillar.d, speed: 0 });
    }
    expect(falls(events)).toBe(2);
    expect(downAt[0]).toBeLessThan(pillar.s);
    expect(downAt[1]).toBeGreaterThan(pillar.s + pillar.radius + KART.radius);
    expect(downAt[1]).toBeLessThan(pillar.s + 40);
  });
});
