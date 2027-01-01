import { describe, expect, it } from 'vitest';
import type { EntityState, IWorld, KartSetup, RaceSetup, SimEvent } from '@/core/sim';
import { Item, PILOT_IDS } from '@/core/types';
import { buildHudFrame, makeHudFrame, ThreatTracker, type Threat } from '@/game/hud';
import { formatTime, messagesFor, ordinal } from '@/game/messages';
import { buildTrack } from '@/sim/track/build';
import { COUNTDOWN, TICK_RATE, TOP_SPEED } from '@/sim/tuning';
import { createWorld, type World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';

const track = buildTrack(makeOvalDef('megacity', 'Test Oval', 'megacity'));
const NAMES = ['Ada', 'Blip', 'Cy', 'Dot'];

function makeWorld(laps = 3): World {
  const karts: KartSetup[] = NAMES.map((name, i) => ({
    id: i,
    seat: 3 - i,
    name,
    pilot: PILOT_IDS[i]!,
    human: i < 2,
    entrant: i < 2 ? `p${i}` : `cpu:${i}`,
    upgrades: [],
  }));
  const setup: RaceSetup = { raceId: 1, trackId: 'megacity', laps, speed: 'hyper', cpu: 'normal', seed: 3, karts };
  const world = createWorld(setup, track);
  world.setControl(0, 'local');
  return world;
}

function run(world: World, seconds: number): void {
  for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) world.step();
}

const calm: Threat = { warning: 'none', level: 0 };
const ctx = (myKart: number, extra: Partial<{ intro: boolean; threat: Threat; hostSilent: boolean }> = {}) => ({
  myKart,
  intro: false,
  threat: calm,
  hostSilent: false,
  ...extra,
});

describe('buildHudFrame', () => {
  it('shows nothing of the countdown during the flyover, then 3-2-1, GO, and nothing', () => {
    const world = makeWorld();
    const hud = makeHudFrame();
    expect(buildHudFrame(hud, world, ctx(0, { intro: true })).countdown).toBeNull();
    expect(buildHudFrame(hud, world, ctx(0)).countdown).toBe(3);
    run(world, 1.5);
    expect(buildHudFrame(hud, world, ctx(0)).countdown).toBe(2);
    run(world, 1);
    expect(buildHudFrame(hud, world, ctx(0)).countdown).toBe(1);
    run(world, 0.5);
    expect(world.time).toBeCloseTo(0, 6);
    expect(buildHudFrame(hud, world, ctx(0)).countdown).toBe(0);
    expect(hud.time).toBe(0);
    run(world, 1.01);
    expect(buildHudFrame(hud, world, ctx(0)).countdown).toBeNull();
    expect(hud.time).toBeCloseTo(1.01, 1);
  });

  it('describes the local kart', () => {
    const world = makeWorld();
    run(world, COUNTDOWN + 2);
    const me = world.karts[1]!;
    me.item = Item.TripleTurbo;
    me.itemCount = 3;
    me.rouletteT = 0.4;
    me.boostT = 0.5;
    me.driftTier = 2;
    me.speed = -4;
    me.wrongWay = true;
    me.lap = 2;
    me.lastLapTime = 31.2;
    me.bestLapTime = 30.9;
    const hud = buildHudFrame(makeHudFrame(), world, ctx(1, { hostSilent: true, threat: { warning: 'seeker', level: 0.6 } }));
    expect(hud).toMatchObject({
      rank: me.rank,
      total: 4,
      lap: 2,
      laps: 3,
      lastLap: 31.2,
      bestLap: 30.9,
      item: Item.TripleTurbo,
      itemCount: 3,
      rolling: true,
      speed: 4,
      boosting: true,
      driftTier: 2,
      wrongWay: true,
      warning: 'seeker',
      warningLevel: 0.6,
      finalLap: false,
      finished: false,
      spectating: false,
      hostSilent: true,
    });
    expect(hud.topSpeed).toBeCloseTo(TOP_SPEED.hyper * me.mods.topSpeed, 6);
  });

  it('flags the final lap and freezes the clock at the finish', () => {
    const world = makeWorld();
    run(world, COUNTDOWN + 1);
    const me = world.karts[0]!;
    me.lap = 3;
    const hud = makeHudFrame();
    expect(buildHudFrame(hud, world, ctx(0)).finalLap).toBe(true);
    me.lap = 4;
    me.finished = true;
    me.finishTime = 95.5;
    buildHudFrame(hud, world, ctx(0, { threat: { warning: 'comet', level: 1 } }));
    expect(hud).toMatchObject({ finalLap: false, finished: true, time: 95.5, lap: 3, warning: 'none', wrongWay: false });
  });

  it('has no final lap in a one-lap race', () => {
    const world = makeWorld(1);
    run(world, COUNTDOWN + 1);
    expect(buildHudFrame(makeHudFrame(), world, ctx(0)).finalLap).toBe(false);
  });

  it('puts every kart on the minimap and in the standings, in race order', () => {
    const world = makeWorld();
    run(world, COUNTDOWN + 5);
    const hud = buildHudFrame(makeHudFrame(), world, ctx(0));
    expect(hud.dots).toHaveLength(4);
    hud.dots.forEach((dot, i) => {
      expect(dot.x).toBeGreaterThanOrEqual(0);
      expect(dot.x).toBeLessThanOrEqual(1);
      expect(dot.y).toBeGreaterThanOrEqual(0);
      expect(dot.y).toBeLessThanOrEqual(1);
      expect(dot.seat).toBe(3 - i);
      expect(dot.me).toBe(i === 0);
      expect(dot.human).toBe(i < 2);
    });
    const spread = new Set(hud.dots.map((d) => `${d.x.toFixed(3)},${d.y.toFixed(3)}`));
    expect(spread.size).toBeGreaterThan(1);
    expect(hud.standings.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
    expect(hud.standings.map((r) => r.name)).toEqual(world.ranking().map((id) => NAMES[id]));
    expect(hud.standings.filter((r) => r.me).map((r) => r.name)).toEqual(['Ada']);
    expect(hud.standings.every((r) => r.time === -1 && !r.finished)).toBe(true);
  });

  it('reuses its arrays from frame to frame', () => {
    const world = makeWorld();
    const hud = makeHudFrame();
    buildHudFrame(hud, world, ctx(0));
    const dot = hud.dots[0];
    const row = hud.standings[0];
    run(world, 1);
    buildHudFrame(hud, world, ctx(0));
    expect(hud.dots[0]).toBe(dot);
    expect(hud.standings[0]).toBe(row);
    expect(hud.dots).toHaveLength(4);
  });

  it('follows the leader for a spectator', () => {
    const world = makeWorld();
    run(world, COUNTDOWN + 3);
    const leader = world.karts[world.ranking()[0]!]!;
    leader.lap = 2;
    const hud = buildHudFrame(makeHudFrame(), world, ctx(-1));
    expect(hud).toMatchObject({ spectating: true, rank: 0, lap: 2, item: Item.None, speed: 0 });
    expect(hud.dots.some((d) => d.me)).toBe(false);
  });

  it('names the track, so the minimap outline always matches the dots', () => {
    const world = makeWorld();
    const hud = makeHudFrame();
    expect(hud.track).toBeNull();
    expect(buildHudFrame(hud, world, ctx(0)).track).toBe(track);
    expect(buildHudFrame(hud, world, ctx(-1)).track).toBe(track);
    // Every dot lies on (or right beside) the outline it will be drawn over.
    run(world, COUNTDOWN + 4);
    buildHudFrame(hud, world, ctx(0));
    const outline = hud.track!.minimap.outlines[0]!;
    for (const dot of hud.dots) {
      let nearest = Infinity;
      for (let i = 0; i + 1 < outline.length; i += 2)
        nearest = Math.min(nearest, Math.hypot(outline[i]! - dot.x, outline[i + 1]! - dot.y));
      expect(nearest).toBeLessThan(0.08);
    }
  });

  it('is calm on the grid: countdown up, clock at zero, nothing flagged, everyone placed', () => {
    const world = makeWorld(2);
    const me = world.karts[2]!;
    me.wrongWay = true; // a kart parked facing backwards must not shout during the countdown
    me.lap = 2;
    const hud = buildHudFrame(makeHudFrame(), world, ctx(2, { threat: { warning: 'seeker', level: 0.4 } }));
    expect(hud).toMatchObject({
      countdown: 3,
      time: 0,
      total: 4,
      laps: 2,
      wrongWay: false,
      finalLap: false,
      finished: false,
      spectating: false,
      rolling: false,
      item: Item.None,
      speed: 0,
    });
    expect(hud.rank).toBe(me.rank);
    expect(hud.rank).toBeGreaterThanOrEqual(1);
    expect(hud.rank).toBeLessThanOrEqual(4);
    expect(hud.dots).toHaveLength(4);
    expect(hud.dots.filter((d) => d.me)).toHaveLength(1);
    expect(hud.dots.find((d) => d.me)!.seat).toBe(me.setup.seat);
    expect([...hud.standings.map((r) => r.rank)].sort()).toEqual([1, 2, 3, 4]);
  });

  it('shows a finished kart its own result while the others race on', () => {
    const world = makeWorld(2);
    run(world, COUNTDOWN + 2);
    const me = world.karts[1]!;
    const other = world.karts[3]!;
    other.lap = 3;
    other.finished = true;
    other.finishTime = 61.25;
    me.lap = 3;
    me.finished = true;
    me.finishTime = 64.5;
    me.lastLapTime = 31;
    me.bestLapTime = 30.5;
    me.item = Item.Seeker;
    me.itemCount = 1;
    me.wrongWay = true;
    me.boostT = 0;
    run(world, 1 / TICK_RATE);
    const hud = buildHudFrame(makeHudFrame(), world, ctx(1, { threat: { warning: 'seeker', level: 0.9 } }));
    expect(hud).toMatchObject({
      finished: true,
      spectating: false,
      time: 64.5,
      lap: 2,
      laps: 2,
      lastLap: 31,
      bestLap: 30.5,
      finalLap: false,
      wrongWay: false,
      warning: 'none',
      warningLevel: 0,
      countdown: null,
    });
    expect(hud.rank).toBe(me.rank);
    // The strip: finishers first with their times, the rest still "racing".
    const done = hud.standings.filter((r) => r.finished);
    expect(done.map((r) => r.name)).toEqual(['Dot', 'Blip']);
    expect(done.map((r) => r.time)).toEqual([61.25, 64.5]);
    expect(done.map((r) => r.rank)).toEqual([1, 2]);
    expect(hud.standings.filter((r) => !r.finished).every((r) => r.time === -1)).toBe(true);
    expect(hud.standings.filter((r) => r.me).map((r) => r.name)).toEqual(['Blip']);
  });

  it('gives a spectator the leader\'s lap, clock and final lap, and no kart of their own', () => {
    const world = makeWorld(2);
    const hud = makeHudFrame();
    // On the grid.
    expect(buildHudFrame(hud, world, ctx(-1))).toMatchObject({ spectating: true, countdown: 3, time: 0, lap: 1, finalLap: false });
    run(world, COUNTDOWN + 3);
    const leader = world.karts[world.ranking()[0]!]!;
    leader.lap = 2;
    leader.lastLapTime = 29.5;
    leader.bestLapTime = 29.5;
    buildHudFrame(hud, world, ctx(-1, { threat: { warning: 'comet', level: 1 } }));
    expect(hud).toMatchObject({
      spectating: true,
      finished: false,
      rank: 0,
      total: 4,
      lap: 2,
      finalLap: true,
      lastLap: 29.5,
      item: Item.None,
      itemCount: 0,
      rolling: false,
      boosting: false,
      driftTier: 0,
      wrongWay: false,
    });
    expect(hud.time).toBeCloseTo(world.time, 6);
    expect(hud.dots).toHaveLength(4);
    expect(hud.dots.some((d) => d.me)).toBe(false);
    expect(hud.standings.some((r) => r.me)).toBe(false);
    expect(hud.standings.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
    // The leader crosses the line: no final lap any more, and the counter stays at the last lap.
    leader.lap = 3;
    leader.finished = true;
    leader.finishTime = 60;
    buildHudFrame(hud, world, ctx(-1));
    expect(hud).toMatchObject({ finalLap: false, lap: 2, finished: false, spectating: true });
  });

  it('copes with a kart number that is not in the race', () => {
    const world = makeWorld();
    const hud = buildHudFrame(makeHudFrame(), world, ctx(9));
    expect(hud).toMatchObject({ spectating: true, rank: 0 });
    expect(hud.dots.some((d) => d.me)).toBe(false);
  });
});

describe('ThreatTracker', () => {
  function entity(patch: Partial<EntityState>): EntityState {
    return {
      id: 1,
      kind: 'seeker',
      owner: 2,
      at: { ribbon: 0, s: 0, d: 0, h: 0 },
      vs: 0,
      vd: 0,
      age: 0,
      ttl: 4,
      bounces: 0,
      target: -1,
      phase: 0,
      radius: 1,
      pos: { x: 0, y: 0, z: 0 },
      prevPos: { x: 0, y: 0, z: 0 },
      ...patch,
    };
  }

  it('warns about a seeker that is after this kart, louder as it closes in', () => {
    const world = makeWorld();
    const me = world.karts[0]!;
    const tracker = new ThreatTracker();
    const out: Threat = { warning: 'none', level: 0 };
    expect(tracker.read(world, 0, out)).toEqual({ warning: 'none', level: 0 });
    const seeker = entity({ target: 0, pos: { x: me.pos.x, y: me.pos.y, z: me.pos.z + 60 } });
    world.entities.push(seeker, entity({ id: 2, target: 1 }), entity({ id: 3, kind: 'mine', target: 0 }));
    const far = tracker.read(world, 0, out).level;
    expect(out.warning).toBe('seeker');
    seeker.pos.z = me.pos.z + 10;
    expect(tracker.read(world, 0, out).level).toBeGreaterThan(far);
    expect(tracker.read(world, 1, { warning: 'none', level: 0 }).warning).toBe('seeker');
    expect(tracker.read(world, 3, { warning: 'none', level: 0 }).warning).toBe('none');
  });

  it('warns about a comet by how close it is to landing', () => {
    const world = makeWorld();
    world.entities.push(entity({ kind: 'comet', target: 0, age: 3, ttl: 4 }));
    expect(new ThreatTracker().read(world, 0, { warning: 'none', level: 0 })).toEqual({ warning: 'comet', level: 0.75 });
  });

  it('holds a warning from a "targeted" event until the hit or a timeout', () => {
    const world = makeWorld();
    const tracker = new ThreatTracker();
    const out: Threat = { warning: 'none', level: 0 };
    tracker.onEvents([{ type: 'targeted', kart: 1, by: 'comet' }], 0, world.time);
    expect(tracker.read(world, 0, out).warning).toBe('none');
    tracker.onEvents([{ type: 'targeted', kart: 0, by: 'comet' }], 0, world.time);
    expect(tracker.read(world, 0, out).warning).toBe('comet');
    tracker.onEvents([{ type: 'hit', kart: 0, by: 'comet', attacker: 2 }], 0, world.time);
    expect(tracker.read(world, 0, out).warning).toBe('none');
    tracker.onEvents([{ type: 'targeted', kart: 0, by: 'seeker' }], 0, world.time);
    run(world, 3);
    expect(tracker.read(world, 0, out).warning).toBe('none');
  });
});

describe('messages', () => {
  const world: IWorld = makeWorld();
  const lines = (events: SimEvent[], me = 0): string[] => messagesFor(events, world, me);

  it('formats times and places', () => {
    expect(formatTime(0)).toBe('0:00.00');
    expect(formatTime(83.456)).toBe('1:23.45');
    expect(formatTime(59.999)).toBe('0:59.99');
    expect(formatTime(600.01)).toBe('10:00.01');
    expect(formatTime(-1)).toBe('--:--.--');
    expect(formatTime(Number.NaN)).toBe('--:--.--');
    expect([1, 2, 3, 4, 8, 11, 12, 13, 21, 22].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '8th', '11th', '12th', '13th', '21st', '22nd']);
  });

  it('says who hit whom with what', () => {
    expect(lines([{ type: 'hit', kart: 0, by: 'seeker', attacker: 1 }])).toEqual(['Blip hit you with a Seeker!']);
    expect(lines([{ type: 'hit', kart: 2, by: 'bolt', attacker: 0 }])).toEqual(['You hit Cy with a Zap Bolt!']);
    expect(lines([{ type: 'hit', kart: 0, by: 'comet', attacker: -1 }])).toEqual(['You were hit by a Comet Strike!']);
    expect(lines([{ type: 'hit', kart: 0, by: 'mine', attacker: 0 }])).toEqual(['You were hit by a Grav Mine!']);
  });

  it('has nothing to say, and does not trip, when the weapon is not one of the game\'s', () => {
    for (const by of ['laser', 'toString', 'constructor', '__proto__']) {
      expect(lines([{ type: 'hit', kart: 0, by: by as never, attacker: 1 }])).toEqual([]);
    }
  });

  it('keeps quiet about other people, hazards and routine events', () => {
    expect(
      lines([
        { type: 'hit', kart: 2, by: 'seeker', attacker: 1 },
        { type: 'hit', kart: 0, by: 'hazard', attacker: -1 },
        { type: 'finalLap', kart: 1 },
        { type: 'lap', kart: 1, lap: 1, lapTime: 30, best: true },
        { type: 'boost', kart: 0, kind: 'drift', tier: 2 },
        { type: 'stall', kart: 2 },
        { type: 'countdown', n: 3 },
        { type: 'raceOver' },
      ]),
    ).toEqual([]);
  });

  it('announces laps, the final lap and finishes', () => {
    expect(
      lines([
        { type: 'lap', kart: 0, lap: 1, lapTime: 31.5, best: true },
        { type: 'lap', kart: 0, lap: 2, lapTime: 30.25, best: true },
        { type: 'finalLap', kart: 0 },
        { type: 'lap', kart: 0, lap: 3, lapTime: 33, best: false },
        { type: 'finish', kart: 0, time: 95, rank: 2 },
        { type: 'finish', kart: 1, time: 96, rank: 3 },
        { type: 'finish', kart: 3, time: 97, rank: 4 },
      ]),
    ).toEqual(['Lap 1: 0:31.50', 'Lap 2: 0:30.25 - your best!', 'Final lap!', 'You finished 2nd!', 'Blip finished 3rd']);
  });

  it('names no place while a kart from another device is close enough to have crossed first', () => {
    const close = makeWorld();
    const finish: SimEvent[] = [{ type: 'finish', kart: 0, time: 95, rank: 1 }];
    const [me, other] = [close.karts[0]!, close.karts[1]!];
    me.progress = 3000;
    other.speed = 30;
    other.control = 'remote';
    other.progress = 2992;
    expect(messagesFor(finish, close, 0)).toEqual(['Photo finish!']);
    // Clearly beaten, or finished already (then its time is known), or driven by this very device.
    other.progress = 2980;
    expect(messagesFor(finish, close, 0)).toEqual(['You finished 1st!']);
    other.progress = 2992;
    other.finished = true;
    expect(messagesFor(finish, close, 0)).toEqual(['You finished 1st!']);
    other.finished = false;
    other.control = 'ai';
    expect(messagesFor(finish, close, 0)).toEqual(['You finished 1st!']);
  });

  it('comments on the start', () => {
    expect(lines([{ type: 'stall', kart: 0 }, { type: 'boost', kart: 0, kind: 'start', tier: 0 }])).toEqual(['Too early!', 'Perfect start!']);
  });

  it('tells a spectator only about finishes', () => {
    expect(lines([{ type: 'hit', kart: 0, by: 'seeker', attacker: 1 }, { type: 'finish', kart: 0, time: 90, rank: 1 }], -1)).toEqual(['Ada finished 1st']);
  });
});
