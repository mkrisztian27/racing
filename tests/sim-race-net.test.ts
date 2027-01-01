import { describe, expect, it } from 'vitest';
import { copy } from '@/core/math';
import {
  KF_FINISHED,
  KF_GROUNDED,
  KF_RESPAWN,
  makeKartNetState,
  type NetEvent,
  type SimEvent,
} from '@/core/sim';
import { makeFrame } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { RACE, TOP_SPEED } from '@/sim/tuning';
import type { World } from '@/sim/world';
import { botInput, input, makeWorld, placeholderDefs, run, seconds, skipCountdown } from './helpers/bot';

const oval = buildTrack(placeholderDefs()[0]!);
const top = TOP_SPEED.race;
const at = { s: 0 };
const f = makeFrame();

/** Moves remote kart 1 along the centre line by snapshots, `metres` in `ticks`, stepping the world. */
function snapshots(world: World, metres: number, ticks: number, flags = KF_GROUNDED): SimEvent[] {
  const k = world.karts[1]!;
  const st = world.getNetState(1, makeKartNetState());
  const events: SimEvent[] = [];
  at.s = k.at.s;
  for (let i = 0; i < ticks; i++) {
    at.s += metres / ticks;
    oval.toWorld(0, at.s, 0, 0, st.pos);
    copy(st.fwd, oval.frameAt(0, at.s, f).t);
    st.vel.x = st.fwd.x * top;
    st.vel.y = st.fwd.y * top;
    st.vel.z = st.fwd.z * top;
    st.progress += metres / ticks;
    st.flags = flags;
    st.lap = Math.max(st.lap, k.lap);
    world.applyRemoteKart(1, st);
    events.push(...run(world, 1));
  }
  return events;
}

/** Two karts; kart 0 is this device's, kart 1 starts as this device's too and changes hands in the tests. */
function host(laps = 3): World {
  const world = skipCountdown(makeWorld(oval, { karts: 2, laps }));
  world.setInput(0, input());
  return world;
}

function driveOwned(world: World, ticks: number): void {
  const inp = input();
  run(world, ticks, () => world.setInput(1, botInput(world, 1, inp)));
}

describe('a kart that changes hands', () => {
  it('keeps the progress its snapshots reported when this device takes it over a second time', () => {
    for (const metres of [100, -40, 150]) {
      const world = host();
      const k = world.karts[1]!;
      driveOwned(world, 30);
      world.setControl(1, 'remote');
      snapshots(world, metres, seconds(3));
      const reported = k.progress;
      world.setControl(1, 'local');
      driveOwned(world, 1);
      expect(Math.abs(k.progress - reported), `${metres} m`).toBeLessThan(1);
    }
  });

  it('is rescued to where it last drove, not to its grid slot, when taken over in the middle of a rescue', () => {
    const world = host();
    const k = world.karts[1]!;
    world.setControl(1, 'remote');
    const grid = k.at.s;
    snapshots(world, 250, seconds(9));
    const before = k.progress;
    snapshots(world, 0, 2, KF_RESPAWN);
    world.setControl(1, 'local');
    const events = run(world, seconds(2));
    expect(events.some((e) => e.type === 'respawn')).toBe(true);
    expect(k.at.s).toBeGreaterThan(grid + 235);
    expect(k.at.s).toBeLessThan(grid + 255);
    expect(Math.abs(k.progress - before)).toBeLessThan(15);
  });

  it('times the lap it finishes under this device from the last lap its owner reported', () => {
    const world = host();
    const k = world.karts[1]!;
    world.setControl(1, 'remote');
    snapshots(world, 200, seconds(7));
    world.applyRemoteEvent({ e: 'lap', kart: 1, lap: 1, lapTime: 24.4 });
    expect(k.lap).toBe(2);
    expect(k.lapStartTime).toBeCloseTo(world.time, 5);
    expect(k.lastLapTime).toBe(24.4);
  });
});

describe('a finish whose event never arrived', () => {
  const lost = (): { world: World; seenAt: number } => {
    const world = host(1);
    world.setControl(1, 'remote');
    snapshots(world, 100, seconds(3));
    world.karts[1]!.lap = 2;
    const seenAt = world.time;
    snapshots(world, 5, seconds(RACE.finishHeal) - 3, KF_GROUNDED | KF_FINISHED);
    return { world, seenAt };
  };

  it('is taken from the snapshots once they have said "finished" for a while', () => {
    const { world, seenAt } = lost();
    const k = world.karts[1]!;
    expect(k.finished).toBe(false);
    const events = snapshots(world, 1, 10, KF_GROUNDED | KF_FINISHED);
    expect(k.finished).toBe(true);
    expect(k.finishTime).toBeCloseTo(seenAt, 1);
    expect(world.firstHumanFinish).toBeCloseTo(seenAt, 1);
    expect(events.filter((e) => e.type === 'finish')).toHaveLength(1);
    expect(world.results().find((r) => r.kart === 1)!.finished).toBe(true);
  });

  it('still takes the real time from the event if it turns up late, and only once', () => {
    const { world, seenAt } = lost();
    const k = world.karts[1]!;
    snapshots(world, 1, 10, KF_GROUNDED | KF_FINISHED);
    world.applyRemoteEvent({ e: 'finish', kart: 1, time: seenAt - 2.5 });
    expect(k.finishTime).toBe(seenAt - 2.5);
    expect(world.firstHumanFinish).toBe(seenAt - 2.5);
    world.applyRemoteEvent({ e: 'finish', kart: 1, time: 1 });
    expect(k.finishTime).toBe(seenAt - 2.5);
  });

  it('does not wait for snapshots when the event arrives in time', () => {
    const { world } = lost();
    const k = world.karts[1]!;
    world.applyRemoteEvent({ e: 'finish', kart: 1, time: 3.21 });
    snapshots(world, 1, 20, KF_GROUNDED | KF_FINISHED);
    expect(k.finishTime).toBe(3.21);
  });

  it('is finished at once by the device that takes the kart over with its last lap already counted', () => {
    const world = host(1);
    const k = world.karts[1]!;
    world.setControl(1, 'remote');
    snapshots(world, 100, seconds(3));
    k.lap = 2;
    world.setControl(1, 'local');
    run(world, 2);
    expect(k.finished).toBe(true);
    expect(world.drainNetEvents().filter((e) => e.e === 'finish')).toHaveLength(1);
  });
});

describe('lap and finish events from another device', () => {
  it('are ignored unless their numbers are usable, and never switch off the end-of-race grace', () => {
    const world = host(3);
    const k = world.karts[1]!;
    world.setControl(1, 'remote');
    const bad = [
      { e: 'finish', kart: 1 },
      { e: 'finish', kart: 1, time: Number.NaN },
      { e: 'finish', kart: 1, time: -4 },
      { e: 'finish', kart: 1, time: '12' },
      { e: 'lap', kart: 1 },
      { e: 'lap', kart: 1, lap: 1.5, lapTime: 20 },
      { e: 'lap', kart: 1, lap: 0, lapTime: 20 },
      { e: 'lap', kart: 1, lap: 99, lapTime: 20 },
      { e: 'lap', kart: 1, lap: 1, lapTime: -1 },
      { e: 'lap', kart: 1, lap: 1, lapTime: Number.POSITIVE_INFINITY },
    ] as unknown as NetEvent[];
    for (const ev of bad) world.applyRemoteEvent(ev);
    expect(k.finished).toBe(false);
    expect(k.lap).toBe(1);
    expect(k.bestLapTime).toBe(0);
    expect(world.firstHumanFinish).toBe(-1);

    world.applyRemoteEvent({ e: 'finish', kart: 1, time: 10 });
    expect(k.finished).toBe(true);
    expect(world.firstHumanFinish).toBe(10);
    run(world, seconds(RACE.finishGrace + 11));
    expect(world.isOver()).toBe(true);
  });
});
