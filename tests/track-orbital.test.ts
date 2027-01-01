import { describe, expect, it } from 'vitest';
import { gateBlockedSide } from '@/core/hazards';
import {
  EDGE_OPEN,
  SURF_GAP,
  SURF_GLASS,
  SURF_LAUNCH,
  SURF_LOWGRAV,
  SURF_TUNNEL,
  makeFrame,
  type GateRuntime,
  type RibbonRuntime,
} from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { KART } from '@/sim/tuning';
import { trackStats, validateTrack } from '@/sim/track/validate';
import { orbital } from '@/tracks/orbital';
import { input, makeWorld, placeKart, seconds, skipCountdown } from './helpers/bot';
import { botDriver, soloRun } from './track-drive-kit';

const track = buildTrack(orbital);
const main = track.main;
const stats = trackStats(track);
const issues = validateTrack(track);

/** The set pieces in lap order; scenery and audio hook onto these names. */
const MAIN_TAGS = [
  'hangar',
  'startLine',
  'airlock',
  'turn1',
  'glassIn',
  'glassS1',
  'glassS2',
  'glassOut',
  'turn2',
  'ringApproach',
  'ringIn',
  'ringRise',
  'ringTop',
  'ringFall',
  'ringOut',
  'jumpRun',
  'jumpRamp',
  'jumpLip',
  'jumpLand',
  'hull',
  'hullMid',
  'cargo',
  'tubeIn',
  'droneLeg1',
  'hairpin',
  'droneLeg2',
  'tubeOut',
];
const TUBE_TAGS = ['tubeMouth', 'tubeDoor', 'tubeExit'];

const sOf = (tag: string): number => track.tags.get(tag)!.s;
const sampleAt = (rb: RibbonRuntime, s: number): number => Math.round(s / rb.step) % rb.n;

/** Metres of a ribbon between two distances whose samples pass `test`. */
function metresWhere(rb: RibbonRuntime, from: number, to: number, test: (i: number) => boolean): number {
  let count = 0;
  for (let i = Math.ceil(from / rb.step); i <= Math.floor(to / rb.step); i++) if (test(i % rb.n)) count++;
  return count * rb.step;
}
const has =
  (rb: RibbonRuntime, bit: number) =>
  (i: number): boolean =>
    (rb.surface[i]! & bit) !== 0;

describe('Halo Station', () => {
  it('is the medium orbital track', () => {
    expect(orbital.id).toBe('orbital');
    expect(orbital.theme).toBe('orbital');
    expect(orbital.name).toBe('Halo Station');
    expect(orbital.difficulty).toBe(2);
    expect(orbital.music.mood).toBe('space');
    expect(orbital.music.bpm).toBeGreaterThanOrEqual(100);
    expect(Number.isInteger(orbital.scenery.seed)).toBe(true);
  });

  it('passes the validator with nothing to report (the hole of the hull jump is not measured as road)', () => {
    expect(issues).toEqual([]);
  });

  it('has a lap of 900 to 1300 m', () => {
    expect(track.length).toBeGreaterThan(900);
    expect(track.length).toBeLessThan(1300);
    expect(stats.lapLength).toBeCloseTo(track.length, 0);
  });

  it('matches the intended difficulty: drift corners, no brake corners, 7 to 8 m half-width', () => {
    expect(stats.corners.brake).toBe(0);
    expect(stats.corners.drift).toBeGreaterThanOrEqual(7);
    expect(stats.corners.drift).toBeLessThanOrEqual(10);
    expect(stats.corners.flatOut).toBeGreaterThanOrEqual(1);
    expect(stats.minRadius).toBeGreaterThanOrEqual(16.5);
    expect(stats.narrowest).toBe(7);
    expect(stats.widest).toBe(8);
    // the steepest stretch is the cliff inside the hole of the jump; the ramp itself is 21 %
    expect(stats.steepestGrade).toBeLessThan(0.3);
    expect(stats.largestBankDeg).toBeLessThanOrEqual(15);
    expect(stats.itemRows).toBe(4);
  });

  it('starts on a straight with the first corner at least 150 m away', () => {
    expect(stats.straightAfterStart).toBeGreaterThanOrEqual(150);
    expect(track.startS).toBeCloseTo(sOf('startLine'), 3);
    expect(sOf('airlock')).toBeGreaterThan(track.startS + 80);
    expect(sOf('airlock')).toBeLessThan(sOf('turn1'));
  });

  it('puts all eight grid places on the road, on the deck, behind the line', () => {
    const F = makeFrame();
    expect(track.grid.length).toBe(8);
    for (const slot of track.grid) {
      track.frameAt(0, slot.s, F);
      expect(Math.abs(slot.d) + KART.radius).toBeLessThan(F.halfWidth);
      expect(F.surface & SURF_GAP).toBe(0);
      expect(F.n.y).toBeGreaterThan(0.999);
      expect(Math.abs(F.curvature)).toBeLessThan(1 / 60);
      expect(slot.s).toBeLessThan(track.startS);
      expect(slot.s).toBeGreaterThan(0);
    }
  });

  it('has every named set-piece tag, in lap order', () => {
    const places = MAIN_TAGS.map((tag) => {
      const place = track.tags.get(tag);
      expect(place, tag).toBeDefined();
      expect(place!.ribbon, tag).toBe(0);
      return place!.s;
    });
    expect([...places].sort((a, b) => a - b)).toEqual(places);
    for (const tag of TUBE_TAGS) expect(track.tags.get(tag)?.ribbon, tag).toBe(1);
  });

  it('has the expected features', () => {
    const count = (type: string): number => track.features.filter((f) => f.type === type).length;
    expect(count('gate')).toBe(3);
    expect(count('sweeper')).toBe(3);
    expect(count('boostPad')).toBe(7);
    expect(count('pillar')).toBe(0);
    expect(count('geyser')).toBe(0);
    expect(track.itemBoxes.length).toBe(17);
    for (const f of track.features) {
      if (f.type !== 'sweeper') continue;
      expect(f.motion).toBe('pingpong');
      expect(f.period).toBeGreaterThanOrEqual(6);
      expect(f.ribbon).toBe(0);
    }
    const airlock = track.features.find((f) => f.type === 'gate' && f.ribbon === 0)!;
    expect(airlock.s).toBeCloseTo(sOf('airlock'), 3);
  });

  it('lists set-piece props for the scenery, the ring among them', () => {
    const kinds = track.props.map((p) => p.kind);
    for (const kind of [
      'hangar-bay',
      'airlock-frame',
      'planet',
      'habitat-ring',
      'hull-breach',
      'cargo-crane',
    ])
      expect(kinds, kind).toContain(kind);
    const ring = track.props.find((p) => p.kind === 'habitat-ring')!;
    expect(ring.params.radius).toBe(60);
    expect(ring.pos.y).toBe(60);
  });
});

describe('Halo Station: the ring', () => {
  const ring = track.props.find((p) => p.kind === 'habitat-ring')!;
  const from = sOf('ringIn');
  const to = sOf('ringOut');

  it('runs a long way round the inside of a 60 m ring, up pointing at the axis', () => {
    expect(to - from).toBeGreaterThan(350);
    for (let i = Math.ceil(from / main.step); i <= Math.floor(to / main.step); i++) {
      const o = i * 3;
      // the axis runs along X through the ring prop
      const ay = ring.pos.y - main.pos[o + 1]!;
      const az = ring.pos.z - main.pos[o + 2]!;
      const radius = Math.hypot(ay, az);
      expect(Math.abs(radius - 60)).toBeLessThan(0.75);
      const inward = (main.up[o + 1]! * ay + main.up[o + 2]! * az) / radius;
      expect(inward).toBeGreaterThan(0.995);
    }
  });

  it('turns the frame through a full turn: sideways on the wall, upside down at the top', () => {
    const upAt = (tag: string): [number, number, number] => {
      const o = sampleAt(main, sOf(tag)) * 3;
      return [main.up[o]!, main.up[o + 1]!, main.up[o + 2]!];
    };
    expect(upAt('ringIn')[1]).toBeGreaterThan(0.99);
    expect(upAt('ringRise')[2]).toBeLessThan(-0.99);
    expect(upAt('ringTop')[1]).toBeLessThan(-0.99);
    expect(upAt('ringFall')[2]).toBeGreaterThan(0.99);
    expect(upAt('ringOut')[1]).toBeGreaterThan(0.99);
  });

  it('never flips a frame anywhere on the lap', () => {
    for (const rb of track.ribbons) {
      const last = rb.closed ? rb.n : rb.n - 1;
      for (let i = 0; i < last; i++) {
        const a = i * 3;
        const b = ((i + 1) % rb.n) * 3;
        const dot = rb.up[a]! * rb.up[b]! + rb.up[a + 1]! * rb.up[b + 1]! + rb.up[a + 2]! * rb.up[b + 2]!;
        expect(dot).toBeGreaterThan(0.98);
      }
    }
  });

  it('comes out beside where it went in, level with the deck', () => {
    const F = makeFrame();
    const a = { ...track.frameAt(0, from, F).p };
    const b = { ...track.frameAt(0, to, F).p };
    expect(Math.abs(a.y)).toBeLessThan(0.1);
    expect(Math.abs(b.y)).toBeLessThan(0.1);
    expect(Math.abs(a.z - b.z)).toBeLessThan(0.5);
    expect(b.x - a.x).toBeGreaterThan(2 * 8 + 6);
  });

  it('opens out into a loop on the minimap', () => {
    expect(orbital.minimap?.kind).toBe('plane');
    for (const outline of track.minimap.outlines)
      for (const v of outline) expect(v >= 0 && v <= 1).toBe(true);
    const at = (tag: string): [number, number] => track.minimap.project(0, sOf(tag), 0, [0, 0]);
    const [inX, inY] = at('ringIn');
    const [topX, topY] = at('ringTop');
    const [riseX, riseY] = at('ringRise');
    const [fallX, fallY] = at('ringFall');
    expect(Math.hypot(topX - inX, topY - inY)).toBeGreaterThan(0.1);
    // the climb and the descent land on opposite sides of the loop
    expect(Math.hypot(riseX - fallX, riseY - fallY)).toBeGreaterThan(0.2);
  });
});

describe('Halo Station: surfaces and edges', () => {
  it('has a glass tube through the S-curves', () => {
    expect(metresWhere(main, 0, main.length - main.step, has(main, SURF_GLASS))).toBeGreaterThan(100);
    expect(has(main, SURF_GLASS)(sampleAt(main, sOf('glassS1')))).toBe(true);
    expect(has(main, SURF_GLASS)(sampleAt(main, sOf('glassS2')))).toBe(true);
  });

  it('has a low-gravity jump: a launch lip, then a gap, all inside the low-gravity stretch', () => {
    const gap = metresWhere(main, 0, main.length - main.step, has(main, SURF_GAP));
    expect(gap).toBeGreaterThanOrEqual(8);
    expect(gap).toBeLessThanOrEqual(14);
    for (let i = 0; i < main.n; i++) {
      if (!has(main, SURF_GAP)(i)) continue;
      expect(has(main, SURF_LAUNCH)(i)).toBe(true);
      expect(has(main, SURF_LOWGRAV)(i)).toBe(true);
      expect(main.gravity[i]).toBeCloseTo(KART.lowGravity, 5);
      expect(i * main.step).toBeGreaterThan(sOf('jumpLip'));
      expect(i * main.step).toBeLessThan(sOf('jumpLand'));
    }
    // the lip itself is launch but still has a floor
    const lip = sampleAt(main, sOf('jumpLip') - 3);
    expect(has(main, SURF_LAUNCH)(lip)).toBe(true);
    expect(has(main, SURF_GAP)(lip)).toBe(false);
    // the road lands lower than it took off
    const F = makeFrame();
    const lipY = track.frameAt(0, sOf('jumpLip'), F).p.y;
    const landY = track.frameAt(0, sOf('jumpLand'), F).p.y;
    expect(lipY - landY).toBeGreaterThan(0.6);
  });

  /**
   * Flies a point from the last sample of floor before the gap, along the road's direction there, and
   * reports how far above the road it is where the floor starts again. Gravity is the heavier of the
   * tuned value and the 33 m/s² the design gives for falling, scaled by the low-gravity factor.
   */
  function heightAtLanding(speed: number): number {
    let lip = 0;
    while (!has(main, SURF_GAP)((lip + 1) % main.n)) lip++;
    let land = lip + 1;
    while (has(main, SURF_GAP)(land)) land++;
    const g = Math.max(KART.gravity, 33) * main.gravity[lip + 1]!;
    const o = lip * 3;
    const run = Math.hypot(main.pos[land * 3]! - main.pos[o]!, main.pos[land * 3 + 2]! - main.pos[o + 2]!);
    const flat = Math.hypot(main.tan[o]!, main.tan[o + 2]!);
    const t = run / (speed * flat);
    const y = main.pos[o + 1]! + speed * main.tan[o + 1]! * t - (g * t * t) / 2;
    return y - main.pos[land * 3 + 1]!;
  }

  // A rough ballistic check from the flat shelf after the lip; tests/track-drive.test.ts drives the
  // jump for real (karts leave the ground at the lip itself, so they fly further than this says).
  it('carries a kart at speed across the gap, but not one that crawls', () => {
    expect(heightAtLanding(30)).toBeGreaterThan(0);
    expect(heightAtLanding(8)).toBeLessThan(-KART.captureDepth);
  });

  it('is open to space on the inside of the hull sweep, railed on its outside, and walled everywhere else', () => {
    let open = 0;
    for (let i = 0; i < main.n; i++) {
      const s = i * main.step;
      const onHull = s > sOf('hull') && s < sOf('cargo');
      // the sweep turns right: its outside is the left edge
      expect(main.edgeL[i] === EDGE_OPEN).toBe(false);
      if (main.edgeR[i] === EDGE_OPEN) {
        expect(onHull).toBe(true);
        expect(main.curvature[i]!).toBeGreaterThanOrEqual(0);
        open++;
      }
    }
    expect(open * main.step).toBeGreaterThan(40);
    expect(has(main, SURF_GAP)(sampleAt(main, sOf('hullMid')))).toBe(false);
  });
});

describe('Halo Station: the maintenance tube', () => {
  const tube = track.ribbons[1]!;
  const branch = stats.branches[0]!;

  it('is the only shortcut and joins the main road at both ends', () => {
    expect(track.ribbons.length).toBe(2);
    expect(stats.branches.length).toBe(1);
    expect(tube.id).toBe('tube');
    expect(branch.linkedStart).toBe(true);
    expect(branch.linkedEnd).toBe(true);
    expect(main.links.length).toBe(2);
  });

  it('is a real trade: much shorter, but narrow, roofed and without item boxes', () => {
    expect(branch.saves).toBeGreaterThan(40);
    expect(branch.saves).toBeLessThan(90);
    expect(branch.narrowest).toBe(4);
    expect(metresWhere(tube, 0, tube.length, has(tube, SURF_TUNNEL))).toBeGreaterThan(50);
    expect(track.itemBoxes.every((box) => box.ribbon === 0)).toBe(true);
    // the main road keeps a box row and two drones that the tube skips
    const skipped = (s: number): boolean => s > tube.mainFrom && s < tube.mainTo;
    expect(track.itemBoxes.some((box) => skipped(box.s))).toBe(true);
    expect(track.features.filter((f) => f.type === 'sweeper' && skipped(f.s)).length).toBe(2);
  });

  it('has a door part-way that is shut for part of each cycle and passable for the rest', () => {
    const gates = track.features.filter((f): f is GateRuntime => f.type === 'gate' && f.ribbon === 1);
    expect(gates.length).toBe(2);
    const door = track.tags.get('tubeDoor')!.s;
    for (const gate of gates) {
      expect(Math.abs(gate.s - door)).toBeLessThan(3);
      expect(gate.s).toBeGreaterThan(tube.length * 0.3);
      expect(gate.s).toBeLessThan(tube.length * 0.7);
    }
    const period = gates[0]!.period;
    expect(gates[1]!.period).toBe(period);
    let shut = 0;
    let leftOpen = 0;
    let rightOpen = 0;
    const steps = 700;
    for (let k = 0; k < steps; k++) {
      const sides = gates.map((gate) => gateBlockedSide(gate, ((k + 0.5) / steps) * period));
      if (sides.includes(-1) && sides.includes(1)) shut++;
      else if (sides[0] === 1) leftOpen++;
      else rightOpen++;
    }
    // both leaves stand on one spot: a kart let in by one can never be shut in by the other
    expect(gates[0]!.s).toBe(gates[1]!.s);
    expect(shut / steps).toBeGreaterThan(0.4);
    expect(shut / steps).toBeLessThan(0.75);
    // each open window lasts at least a second
    expect((leftOpen / steps) * period).toBeGreaterThanOrEqual(1);
    expect((rightOpen / steps) * period).toBeGreaterThanOrEqual(1);
  });
});

describe('Halo Station: nothing on it holds a kart for good', () => {
  it('lets a driver who follows the centre line and never steers round anything finish three laps with at most one rescue', () => {
    // this driver used to stop against the airlock within 0.3 m of the centre line, blocked by both
    // doors in turn, and was rescued to the same spot for the rest of the race
    const run = soloRun('orbital', { driver: botDriver(), limit: 300 });
    expect(run.tally.finished).toBe(true);
    expect(run.tally.falls).toBeLessThanOrEqual(1);
    expect(run.tally.laps).toHaveLength(3);
  });

  it('lets a slow kart through the tube door at every phase of its cycle without a rescue', () => {
    const gate = track.features.find((f): f is GateRuntime => f.type === 'gate' && f.ribbon === 1)!;
    const door = gate.s;
    for (let delay = 0; delay < gate.period; delay += 0.5) {
      for (const d of [-2.5, 0, 2.5]) {
        const world = makeWorld(track, { karts: 1 });
        skipCountdown(world);
        for (let i = 0; i < seconds(delay); i++) world.step();
        world.drainEvents();
        const k = placeKart(world, 0, { ribbon: 1, s: door - 14, d, speed: 6 });
        let falls = 0;
        let i = 0;
        for (; i < seconds(gate.period + 6) && !(k.at.ribbon === 1 && k.at.s > door + 8) && k.at.ribbon === 1; i++) {
          // a first-timer: pedal half down, never more than 7 m/s, no steering
          world.setInput(0, input({ throttle: k.speed < 7 ? 1 : 0 }));
          world.step();
          for (const e of world.drainEvents()) if (e.type === 'fall') falls++;
        }
        expect(falls, `delay ${delay} d ${d}`).toBe(0);
        expect(k.at.s, `delay ${delay} d ${d}`).toBeGreaterThan(door + 8);
        expect(i / 60, `delay ${delay} d ${d}`).toBeLessThan(gate.period + 4);
      }
    }
  });
});

