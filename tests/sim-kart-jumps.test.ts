import { describe, expect, it } from 'vitest';
import type { SimEvent } from '@/core/sim';
import { makeFrame, SURF_GAP, SURF_LAUNCH, type TrackDef } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { RACE, TOP_SPEED } from '@/sim/tuning';
import { circuitDef, input, makeWorld, placeKart, run, seconds, skipCountdown } from './helpers/bot';

const top = TOP_SPEED.race;
const f = makeFrame();

/** A straight with a 24 m ramp rising 2.5 m (a launch span up to just past the lip), then a 14 m gap. */
function gapDef(): TrackDef {
  const base = circuitDef({ radius: 30 });
  const points = base.main.points.slice();
  points.splice(
    points.findIndex((p) => p.tag === 'mid'),
    1,
    { p: [0, 0, -10], tag: 'rampIn' },
    { p: [0, 0.8, -22] },
    { p: [0, 2.5, -34], tag: 'lip' },
    { p: [0, 0.5, -48], tag: 'landing' },
    { p: [0, 0, -70], tag: 'mid' },
  );
  return {
    ...base,
    main: {
      points,
      surfaces: [
        { from: { tag: 'rampIn' }, to: { tag: 'lip', m: 0.5 }, kind: 'launch' },
        { from: { tag: 'lip', m: 0.5 }, to: { tag: 'landing', m: -0.5 }, kind: 'gap' },
      ],
    },
  };
}

const track = buildTrack(gapDef());
function firstWith(bit: number): number {
  for (let s = 0; s < track.length; s += 0.25) if (track.frameAt(0, s, f).surface & bit) return s;
  return -1;
}
const launchS = firstWith(SURF_LAUNCH);
const gapS = firstWith(SURF_GAP);

function ofType<T extends SimEvent['type']>(events: SimEvent[], type: T): Extract<SimEvent, { type: T }>[] {
  return events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
}

describe('a ramp that ends in a gap', () => {
  it('is a jump at any speed: the jump event, and a trick boost for Drift tapped on take-off', () => {
    expect(launchS).toBeGreaterThan(0);
    expect(gapS).toBeGreaterThan(launchS);
    for (const speed of [top, top * 1.25]) {
      for (const delay of [1, 3]) {
        const world = skipCountdown(makeWorld(track));
        const k = placeKart(world, 0, { s: launchS - 10, speed });
        const events: SimEvent[] = [];
        let airborne = 0;
        for (let i = 0; i < seconds(3); i++) {
          world.setInput(0, input({ throttle: 1, drift: airborne === delay }));
          events.push(...run(world, 1));
          if (!k.grounded) airborne++;
        }
        const label = `${speed.toFixed(0)} m/s, Drift ${delay} ticks after take-off`;
        expect(ofType(events, 'jump'), label).toHaveLength(1);
        expect(ofType(events, 'fall'), label).toHaveLength(0);
        expect(ofType(events, 'land'), label).toHaveLength(1);
        expect(k.at.s, label).toBeGreaterThan(gapS + 14);
        expect(
          ofType(events, 'boost').map((e) => e.kind),
          label,
        ).toEqual(['trick']);
      }
    }
  });
});

describe('the rescue before a jump', () => {
  it('sets the kart down with a run-up, so one fall into the gap is not followed by another', () => {
    const world = skipCountdown(makeWorld(track));
    // arrives far too slowly, as after a spin or a bump on the ramp
    const k = placeKart(world, 0, { s: launchS - 8, speed: 12 });
    const events: SimEvent[] = [];
    let setDown = -1;
    for (let i = 0; i < seconds(40) && k.at.s < gapS + 60; i++) {
      world.setInput(0, input({ throttle: i < 2 ? 0 : 1 }));
      const tick = run(world, 1);
      if (setDown < 0 && ofType(tick, 'respawn').length > 0) setDown = k.at.s;
      events.push(...tick);
    }
    expect(ofType(events, 'fall')).toHaveLength(1);
    expect(setDown).toBeGreaterThan(0);
    expect(setDown).toBeLessThanOrEqual(launchS - RACE.safeRunUp + RACE.safeLookStep);
    expect(k.at.s).toBeGreaterThan(gapS + 60);
  });

  it('never remembers a place on the run-up to a jump as safe', () => {
    const world = skipCountdown(makeWorld(track));
    const k = placeKart(world, 0, { s: launchS - 100, speed: top });
    world.setInput(0, input({ throttle: 1 }));
    for (let i = 0; i < seconds(6); i++) {
      run(world, 1);
      const ahead = launchS - k.lastSafe.s;
      expect(ahead <= 0 || ahead >= RACE.safeRunUp - RACE.safeLookStep || k.lastSafe.s > gapS).toBe(true);
    }
    // and picks the road up again after the landing
    expect(k.lastSafe.s).toBeGreaterThan(gapS + 20);
  });
});

describe('leaving the ground where the floor ends', () => {
  const base = circuitDef({ radius: 30 });
  const open = buildTrack({
    ...base,
    main: {
      points: base.main.points,
      edges: [{ from: { tag: 'start', m: 10 }, to: { tag: 'start', m: 120 }, side: 'LR', edge: 'open' }],
    },
  });
  const startS = open.tags.get('start')!.s;

  function driveOff(speed: number, trick: boolean): { events: SimEvent[]; armed: boolean } {
    const world = skipCountdown(makeWorld(open));
    const k = placeKart(world, 0, { s: startS + 40, d: 5, angle: 0.5, speed });
    const events: SimEvent[] = [];
    let armed = false;
    let airTicks = 0;
    for (let i = 0; i < seconds(2) && k.respawnT <= 0; i++) {
      if (!k.grounded) airTicks++;
      world.setInput(0, input({ throttle: speed > 10 ? 1 : 0, drift: trick && airTicks >= 3 && airTicks < 8 }));
      events.push(...run(world, 1));
      armed ||= k.trickArmed;
    }
    return { events, armed };
  }

  it('is a jump when it happens at speed: the event, and the trick window, as off a lip', () => {
    const fast = driveOff(22, true);
    expect(ofType(fast.events, 'jump')).toHaveLength(1);
    expect(fast.armed).toBe(true);
  });

  it('is only a fall at a crawl', () => {
    const slow = driveOff(3, true);
    expect(ofType(slow.events, 'jump')).toHaveLength(0);
    expect(slow.armed).toBe(false);
  });
});
