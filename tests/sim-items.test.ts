import { describe, expect, it } from 'vitest';
import { rotateAround } from '@/core/math';
import type { SimEvent } from '@/core/sim';
import { makeFrame } from '@/core/track';
import { Item } from '@/core/types';
import { createEntity } from '@/sim/items/entities';
import { give, place, recover, run, soloWorld, tap, type Pins } from '@/sim/items/testkit';
import { canUse, useItem } from '@/sim/items/use';
import { buildTrack } from '@/sim/track/build';
import { BOOST, DT, TICK_RATE } from '@/sim/tuning';
import { ITEMS } from '@/sim/tuning-items';
import type { World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';

// The oval's west straight is flat and straight between s = 50 and s = 115; the first turn (to
// the right) runs from about s = 160 to s = 300. Item boxes stand at s = 106.8 and s = 407.3.
const track = buildTrack(makeOvalDef('megacity', 'Test Oval', 'megacity'));

type Ev<T extends SimEvent['type']> = Extract<SimEvent, { type: T }>;
function of<T extends SimEvent['type']>(events: SimEvent[], type: T): Ev<T>[] {
  return events.filter((e): e is Ev<T> => e.type === type);
}
const seconds = (s: number): number => Math.round(s * TICK_RATE);

/** A world with karts standing on the straight at the given [s, d] places, ranks settled. */
function lineUp(places: [number, number][], upgrades = {}): { world: World; pins: Pins } {
  const world = soloWorld(track, places.length, upgrades);
  const pins: Pins = {};
  places.forEach((p, i) => (pins[i] = p));
  run(world, 1, pins);
  return { world, pins };
}

describe('the nine items', () => {
  it('Turbo Cell boosts and is used up; pressing is needed again for each use', () => {
    const { world, pins } = lineUp([[60, 0]]);
    give(world, 0, Item.Turbo);
    const events = tap(world, 0, pins);
    expect(of(events, 'itemUsed')).toEqual([{ type: 'itemUsed', kart: 0, item: Item.Turbo }]);
    expect(of(events, 'boost').map((e) => e.kind)).toEqual(['turbo']);
    expect(world.karts[0]!.boostMul).toBe(BOOST.turbo);
    expect(world.karts[0]!.item).toBe(Item.None);
    expect(world.drainNetEvents()).toContainEqual({ e: 'use', kart: 0, item: Item.Turbo });
  });

  it('Triple Turbo has three charges, one per press; holding the button uses only one', () => {
    const { world, pins } = lineUp([[60, 0]]);
    give(world, 0, Item.TripleTurbo, 3);
    world.setInput(0, { steer: 0, throttle: 0, brake: 0, drift: false, item: true, lookBack: false });
    expect(of(run(world, 30, pins), 'itemUsed')).toHaveLength(1);
    expect(world.karts[0]!.itemCount).toBe(2);
    world.setInput(0, { steer: 0, throttle: 0, brake: 0, drift: false, item: false, lookBack: false });
    run(world, 1, pins);
    tap(world, 0, pins);
    expect(world.karts[0]!.item).toBe(Item.TripleTurbo);
    expect(world.karts[0]!.itemCount).toBe(1);
    tap(world, 0, pins);
    expect(world.karts[0]!.item).toBe(Item.None);
    expect(of(tap(world, 0, pins), 'itemUsed')).toHaveLength(0);
  });

  it('the Recycler upgrade can keep the item', () => {
    const { world, pins } = lineUp([[60, 0]]);
    world.karts[0]!.mods.recycle = 1;
    give(world, 0, Item.Turbo);
    expect(of(tap(world, 0, pins), 'itemUsed')).toHaveLength(1);
    expect(world.karts[0]!.item).toBe(Item.Turbo);
  });

  it('Zap Bolt flies ahead and spins out the first kart it touches, not its owner', () => {
    const { world, pins } = lineUp([
      [60, 0],
      [100, 0],
      [112, 0],
    ]);
    give(world, 0, Item.Bolt);
    const fired = tap(world, 0, pins);
    expect(of(fired, 'entitySpawn')).toMatchObject([{ kind: 'bolt', owner: 0 }]);
    const bolt = world.entities[0]!;
    expect(bolt.vs).toBeCloseTo(ITEMS.boltSpeed, 3);
    expect(bolt.at.s).toBeGreaterThan(61);
    expect(bolt.id).toBe(1);

    const events = run(world, seconds(1), pins);
    expect(of(events, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'bolt', attacker: 0 }]);
    expect(of(events, 'entityGone')).toMatchObject([{ kind: 'bolt', why: 'hit' }]);
    expect(world.karts[1]!.spinT).toBeGreaterThan(0);
    expect(world.karts[0]!.spinT).toBe(0);
    expect(world.karts[2]!.spinT).toBe(0);
    expect(world.entities).toHaveLength(0);
  });

  it('Zap Bolt goes where the kart points, and backwards when looking back', () => {
    const { world, pins } = lineUp([[80, 0]]);
    const k = world.karts[0]!;
    give(world, 0, Item.Bolt);
    const frame = track.frameAt(0, 80, makeFrame());
    rotateAround(k.fwd, frame.t, frame.n, -Math.PI / 4); // 45 degrees to the right
    expect(canUse(world, k)).toBe(true);
    useItem(world, k);
    const angled = world.entities[0]!;
    expect(angled.vs).toBeCloseTo(ITEMS.boltSpeed * Math.SQRT1_2, 2);
    expect(angled.vd).toBeCloseTo(ITEMS.boltSpeed * Math.SQRT1_2, 2);

    give(world, 0, Item.Bolt);
    tap(world, 0, pins, true);
    const back = world.entities[1]!;
    expect(back.vs).toBeCloseTo(-ITEMS.boltSpeed, 2);
    expect(back.at.s).toBeLessThan(80);
  });

  it('Zap Bolt bounces off walls three times and dies on the fourth', () => {
    const world = soloWorld(track, 1);
    run(world, 1, { 0: [300, 0] });
    const v = ITEMS.boltSpeed * Math.SQRT1_2;
    const bolt = createEntity(world, 'bolt', 77, 0, { ribbon: 0, s: 60, d: 0, h: ITEMS.hover }, v, v, -1)!;
    let maxBounces = 0;
    let goneAt = -1;
    for (let i = 0; i < seconds(3) && goneAt < 0; i++) {
      const events = run(world, 1, { 0: [300, 0] });
      maxBounces = Math.max(maxBounces, bolt.bounces);
      expect(Math.abs(bolt.at.d)).toBeLessThanOrEqual(8 - ITEMS.boltRadius + 1e-6);
      if (of(events, 'entityGone').length > 0) goneAt = i * DT;
    }
    expect(maxBounces).toBe(ITEMS.boltBounces);
    // Wall to wall is 14 m at 38.9 m/s across: the fourth wall comes up after about 1.26 s.
    expect(goneAt).toBeGreaterThan(1.1);
    expect(goneAt).toBeLessThan(1.45);
  });

  it('Zap Bolt flies straight, so a bend sends it into the outside wall; it never outlives its ttl', () => {
    const world = soloWorld(track, 1);
    const pins: Pins = { 0: [100, 0] };
    run(world, 1, pins);
    const bolt = createEntity(
      world,
      'bolt',
      78,
      0,
      { ribbon: 0, s: 150, d: 0, h: ITEMS.hover },
      ITEMS.boltSpeed,
      0,
      -1,
    )!;
    let minD = 0;
    let lifetime = 0;
    for (let i = 0; i < seconds(ITEMS.boltTtl) + 10; i++) {
      run(world, 1, pins);
      if (world.entities.length === 0) break;
      lifetime = bolt.age;
      minD = Math.min(minD, bolt.at.d);
    }
    // The first turn is to the right, so the outside wall is on the left (negative d).
    expect(minD).toBeLessThan(-6);
    expect(bolt.bounces).toBeGreaterThan(0);
    expect(world.entities).toHaveLength(0);
    expect(lifetime).toBeLessThanOrEqual(ITEMS.boltTtl);
  });

  it('Seeker follows the road round a bend to the kart one place ahead', () => {
    const { world, pins } = lineUp([
      [100, -3],
      [290, 4],
      [330, 0],
    ]);
    expect(world.karts.map((k) => k.rank)).toEqual([3, 2, 1]);
    give(world, 0, Item.Seeker);
    const fired = tap(world, 0, pins);
    expect(of(fired, 'targeted')).toEqual([{ type: 'targeted', kart: 1, by: 'seeker' }]);
    expect(world.entities[0]).toMatchObject({ kind: 'seeker', target: 1, owner: 0 });
    const events = run(world, seconds(6), pins);
    expect(of(events, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'seeker', attacker: 0 }]);
    expect(world.karts[2]!.spinT).toBe(0);
    expect(world.entities).toHaveLength(0);
  });

  it('Seeker fired by the leader has no target and flies straight down its lane', () => {
    const { world, pins } = lineUp([
      [60, 0],
      [70, 5],
    ]);
    give(world, 1, Item.Seeker);
    const fired = tap(world, 1, pins);
    expect(of(fired, 'targeted')).toHaveLength(0);
    const seeker = world.entities[0]!;
    expect(seeker.target).toBe(-1);
    run(world, seconds(0.5), pins);
    expect(seeker.at.d).toBeCloseTo(5, 3);
    expect(seeker.at.s).toBeGreaterThan(70 + ITEMS.seekerSpeed * 0.45);
    run(world, seconds(ITEMS.seekerTtl), pins);
    expect(world.entities).toHaveLength(0);
  });

  it('Grav Mine is dropped behind, arms after a moment and spins out whoever touches it', () => {
    const { world, pins } = lineUp([
      [80, 2],
      [110, 0],
    ]);
    give(world, 0, Item.Mine);
    tap(world, 0, pins);
    const mine = world.entities[0]!;
    expect(mine.kind).toBe('mine');
    expect(mine.at.s).toBeCloseTo(80 - ITEMS.mineDropBehind, 3);
    expect(mine.at.d).toBeCloseTo(2, 3);

    pins[1] = [mine.at.s, mine.at.d];
    const unarmed = run(world, seconds(ITEMS.mineArmTime) - 4, pins);
    expect(of(unarmed, 'hit')).toHaveLength(0);
    const armed = run(world, 8, pins);
    expect(of(armed, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'mine', attacker: 0 }]);
    expect(world.entities).toHaveLength(0);
  });

  it('Grav Mine catches the kart that dropped it, and is gone after its lifetime', () => {
    const { world, pins } = lineUp([[80, 0]]);
    give(world, 0, Item.Mine);
    tap(world, 0, pins);
    give(world, 0, Item.Mine);
    pins[0] = [100, 0];
    tap(world, 0, pins);
    expect(world.entities).toHaveLength(2);
    run(world, seconds(1), pins);
    pins[0] = [77, 0];
    expect(of(run(world, 2, pins), 'hit')).toEqual([{ type: 'hit', kart: 0, by: 'mine', attacker: 0 }]);
    expect(world.entities).toHaveLength(1);

    pins[0] = [60, 0];
    const rest = run(world, seconds(ITEMS.mineTtl), pins);
    expect(of(rest, 'entityGone')).toMatchObject([{ kind: 'mine', why: 'expired' }]);
    expect(world.entities).toHaveLength(0);
  });

  it('Bubble Shield absorbs exactly one hit, and runs out on its own', () => {
    const { world, pins } = lineUp([
      [60, 0],
      [90, 0],
    ]);
    give(world, 1, Item.Shield);
    tap(world, 1, pins);
    expect(world.karts[1]!.shieldT).toBeGreaterThan(ITEMS.shieldTime - 0.1);

    give(world, 0, Item.Bolt);
    tap(world, 0, pins);
    const first = run(world, seconds(1), pins);
    expect(of(first, 'shieldPop')).toEqual([{ type: 'shieldPop', kart: 1 }]);
    expect(of(first, 'hit')).toHaveLength(0);
    expect(of(first, 'entityGone')).toMatchObject([{ kind: 'bolt', why: 'blocked' }]);
    expect(world.karts[1]!.shieldT).toBe(0);
    expect(world.karts[1]!.spinT).toBe(0);

    recover(world, 1);
    give(world, 0, Item.Bolt);
    tap(world, 0, pins);
    const second = run(world, seconds(1), pins);
    expect(of(second, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'bolt', attacker: 0 }]);
    expect(of(second, 'shieldPop')).toHaveLength(0);

    give(world, 0, Item.Shield);
    tap(world, 0, pins);
    const idle = run(world, seconds(ITEMS.shieldTime) + 2, pins);
    expect(world.karts[0]!.shieldT).toBe(0);
    expect(of(idle, 'shieldPop')).toHaveLength(0);
  });

  it('Shock Pulse spins out the karts in range, takes their items and clears entities', () => {
    const { world, pins } = lineUp([
      [80, 0],
      [95, 3],
      [106, 0],
    ]);
    give(world, 1, Item.Bolt);
    give(world, 2, Item.Bolt);
    const near = createEntity(world, 'mine', 4096 + 50, 1, { ribbon: 0, s: 70, d: -4, h: 0 }, 0, 0, -1)!;
    const far = createEntity(world, 'mine', 4096 + 51, 1, { ribbon: 0, s: 120, d: -4, h: 0 }, 0, 0, -1)!;
    give(world, 0, Item.Pulse);
    const events = [...tap(world, 0, pins), ...run(world, seconds(ITEMS.pulseTime) + 3, pins)];

    expect(of(events, 'pulse')).toMatchObject([{ kart: 0 }]);
    expect(of(events, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'pulse', attacker: 0 }]);
    expect(world.karts[1]!.item).toBe(Item.None);
    expect(world.karts[2]!.item).toBe(Item.Bolt);
    expect(world.karts[0]!.spinT).toBe(0);
    expect(world.entities).toEqual([far]);
    expect(of(events, 'entityGone').map((e) => [e.id, e.kind, e.why])).toEqual([
      [near.id, 'mine', 'blocked'],
      [expect.any(Number), 'pulse', 'expired'],
    ]);
  });

  it('Comet Strike lands where the leader will be; stopping during the lock escapes it', () => {
    const lead = (ITEMS.cometTrack + ITEMS.cometLock) * 20;
    for (const dodge of [false, true]) {
      const { world, pins } = lineUp([
        [60, 0],
        [70, 0],
        [280, 2],
      ]);
      // From the end of the first turn, so the run ends before the sweeper on the east straight.
      const leaderS = (t: number): number => 280 + 20 * t;
      give(world, 0, Item.Comet);
      give(world, 1, Item.Comet);
      place(world, 2, leaderS(0), 2, 20);
      const fired = tap(world, 0, pins);
      delete pins[2];
      expect(of(fired, 'targeted')).toEqual([{ type: 'targeted', kart: 2, by: 'comet' }]);
      const comet = world.entities[0]!;
      expect(comet).toMatchObject({ kind: 'comet', target: 2, phase: 0 });

      // One at a time: the second holder's button does nothing and the item stays.
      expect(of(tap(world, 1, pins), 'itemUsed')).toHaveLength(0);
      expect(world.karts[1]!.item).toBe(Item.Comet);

      const events: SimEvent[] = [];
      let lockedAt = -1;
      let checkedLead = false;
      const firedAt = world.time - 4 * DT;
      const total = ITEMS.cometTrack + ITEMS.cometLock + ITEMS.cometLinger + 0.1;
      while (world.time - firedAt < total) {
        const t = world.time - firedAt;
        const stopped = dodge && lockedAt >= 0;
        if (!stopped) place(world, 2, leaderS(t), 2, 20);
        else place(world, 2, world.karts[2]!.at.s, 2, 0);
        events.push(...run(world, 1, pins));
        if (!checkedLead && t >= 1) {
          // While tracking, the marker sits ahead of the leader by its speed times the time left.
          checkedLead = true;
          const ahead = comet.at.s - world.karts[2]!.at.s;
          expect(ahead).toBeGreaterThan(20 * (ITEMS.cometTrack + ITEMS.cometLock - 1) - 4);
          expect(ahead).toBeLessThan(lead);
        }
        if (lockedAt < 0 && comet.phase === 1) lockedAt = t;
      }
      expect(lockedAt).toBeGreaterThan(ITEMS.cometTrack - 0.1);
      expect(lockedAt).toBeLessThan(ITEMS.cometTrack + 0.1);
      expect(of(events, 'cometImpact')).toHaveLength(1);
      const hits = of(events, 'hit');
      if (dodge) expect(hits).toHaveLength(0);
      else expect(hits).toEqual([{ type: 'hit', kart: 2, by: 'comet', attacker: 0 }]);
      expect(world.entities).toHaveLength(0);
      expect(of(events, 'entityGone')).toMatchObject([{ kind: 'comet', why: 'expired' }]);
    }
  });

  it('Comet Strike called by the leader goes for second place', () => {
    const { world, pins } = lineUp([
      [110, 0],
      [70, 0],
      [60, 0],
    ]);
    give(world, 0, Item.Comet);
    expect(of(tap(world, 0, pins), 'targeted')).toEqual([{ type: 'targeted', kart: 1, by: 'comet' }]);
    const events = run(world, seconds(4), pins);
    expect(of(events, 'hit').map((e) => e.kart)).toContain(1);
    expect(of(events, 'hit').map((e) => e.kart)).not.toContain(0);
  });

  it('Warp Drive knocks over karts it touches and shrugs off what hits it', () => {
    const { world, pins } = lineUp([
      [80, 0],
      [82, 0.5],
      [100, 0],
    ]);
    give(world, 0, Item.Warp);
    const events = tap(world, 0, pins);
    expect(world.karts[0]!.warpT).toBeGreaterThan(BOOST.warpTime - 0.5);
    expect(of(events, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'warp', attacker: 0 }]);
    expect(world.karts[2]!.spinT).toBe(0);

    createEntity(
      world,
      'bolt',
      2 * 4096 + 9,
      2,
      { ribbon: 0, s: 95, d: 0, h: ITEMS.hover },
      -ITEMS.boltSpeed,
      0,
      -1,
    );
    world.karts[0]!.warpT = BOOST.warpTime;
    const after = run(world, seconds(0.5), pins);
    expect(of(after, 'entityGone')).toMatchObject([{ kind: 'bolt', why: 'blocked' }]);
    expect(world.karts[0]!.spinT).toBe(0);
  });

  it('a Seeker is blocked by a mine in its way', () => {
    const { world, pins } = lineUp([
      [60, 0],
      [110, 0],
    ]);
    const mine = createEntity(world, 'mine', 4096 + 7, 1, { ribbon: 0, s: 85, d: 0, h: 0 }, 0, 0, -1)!;
    mine.age = 1;
    give(world, 0, Item.Seeker);
    tap(world, 0, pins);
    const events = run(world, seconds(1.5), pins);
    expect(of(events, 'hit')).toHaveLength(0);
    expect(
      of(events, 'entityGone')
        .map((e) => [e.kind, e.why])
        .sort(),
    ).toEqual([
      ['mine', 'blocked'],
      ['seeker', 'blocked'],
    ]);
  });

  it('items cannot be used while spinning, and nothing is used with an empty slot', () => {
    const { world, pins } = lineUp([[60, 0]]);
    expect(of(tap(world, 0, pins), 'itemUsed')).toHaveLength(0);
    give(world, 0, Item.Turbo);
    world.karts[0]!.spinT = 1;
    run(world, 1, pins);
    world.karts[0]!.spinT = 1;
    expect(of(tap(world, 0, pins), 'itemUsed')).toHaveLength(0);
    expect(world.karts[0]!.item).toBe(Item.Turbo);
  });
});
