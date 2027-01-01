import { describe, expect, it } from 'vitest';
import {
  EDGE_JUNCTION,
  EDGE_OPEN,
  EDGE_WALL,
  SURF_GAP,
  SURF_LAUNCH,
  SURF_ROUGH,
  SURF_TUNNEL,
  makeFrame,
  type FeatureRuntime,
  type RibbonRuntime,
} from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { ribbonProfile, trackStats, validateTrack } from '@/sim/track/validate';
import { KART } from '@/sim/tuning';
import { alien } from '@/tracks/alien';
import { input, makeWorld, placeKart, seconds, skipCountdown } from './helpers/bot';
import { noviceDriver, soloRun, trackOf } from './track-drive-kit';

const track = buildTrack(alien);
const stats = trackStats(track);
const main = track.main;
const F = makeFrame();

/** Distance along the main road of a tagged control point. */
const at = (tag: string): number => track.sOf({ tag });
const ofType = <T extends FeatureRuntime['type']>(type: T): Extract<FeatureRuntime, { type: T }>[] =>
  track.features.filter((f): f is Extract<FeatureRuntime, { type: T }> => f.type === type);
const heightAt = (s: number): number => track.frameAt(0, s, F).p.y;
/** Samples of a ribbon whose surface has the given flag. */
const flagged = (rb: RibbonRuntime, bit: number): number[] =>
  [...rb.surface.keys()].filter((i) => (rb.surface[i]! & bit) !== 0);

/** Set pieces in lap order: scenery and audio hook onto these names. */
const MAIN_TAGS = [
  'outpost',
  'startLine',
  'slalomIn',
  'slalomMid',
  'slalomOut',
  'turn1',
  'canyonIn',
  'canyon1',
  'canyon2',
  'canyonDrop',
  'canyon4',
  'canyon5',
  'canyonOut',
  'geyserIn',
  'geysers',
  'waterfall',
  'valleyCrest',
  'valley',
  'valleyOut',
  'caveOut',
  'tail',
  'bridgeIn',
  'bridgeMid',
  'bridgeOut',
  'climbIn',
  'hairpin1',
  'climb',
  'hairpin2',
  'finalTurn',
];
const CAVE_TAGS = ['caveMouth', 'caveMid', 'caveExit'];

describe('Glowmoss Canyon', () => {
  it('is the hard alien-planet finale', () => {
    expect(alien.id).toBe('alien');
    expect(alien.name).toBe('Glowmoss Canyon');
    expect(alien.theme).toBe('alien');
    expect(alien.difficulty).toBe(3);
    expect(alien.laps).toBe(3);
    expect(alien.blurb.startsWith('Placeholder')).toBe(false);
  });

  it('builds and passes the validator with nothing to report', () => {
    expect(track.ribbons).toHaveLength(2);
    expect(validateTrack(track)).toEqual([]);
  });

  it('has a lap of 900–1300 m with real height changes', () => {
    expect(stats.lapLength).toBeGreaterThanOrEqual(900);
    expect(stats.lapLength).toBeLessThanOrEqual(1300);
    const heights = ribbonProfile(track, 0).height;
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(30);
    expect(stats.steepestGrade).toBeLessThan(0.25);
  });

  it('names every set piece with a tag, in lap order', () => {
    let last = -1;
    for (const tag of MAIN_TAGS) {
      const place = track.tags.get(tag);
      expect(place, tag).toBeDefined();
      expect(place!.ribbon, tag).toBe(0);
      expect(place!.s, tag).toBeGreaterThan(last);
      last = place!.s;
    }
    last = -1;
    for (const tag of CAVE_TAGS) {
      const place = track.tags.get(tag);
      expect(place, tag).toBeDefined();
      expect(place!.ribbon, tag).toBe(1);
      expect(place!.s, tag).toBeGreaterThan(last);
      last = place!.s;
    }
  });

  it('has the features of the theme', () => {
    expect(ofType('pillar')).toHaveLength(5);
    expect(ofType('geyser')).toHaveLength(4);
    expect(ofType('sweeper')).toHaveLength(1);
    expect(ofType('gate')).toHaveLength(0);
    expect(ofType('boostPad').length).toBeGreaterThanOrEqual(4);
    expect(stats.itemRows).toBe(4);
    // the cave holds no items and no pads: its reward is the distance
    expect(track.features.every((f) => f.ribbon === 0)).toBe(true);
    expect(track.itemBoxes.every((b) => b.ribbon === 0)).toBe(true);
  });

  it('puts the grid on a straight, solid stretch of road behind the start line', () => {
    expect(track.startS).toBeCloseTo(at('startLine'), 3);
    expect(track.grid).toHaveLength(8);
    for (const slot of track.grid) {
      track.frameAt(0, slot.s, F);
      expect(Math.abs(slot.d) + KART.radius).toBeLessThan(F.halfWidth);
      expect(F.surface & SURF_GAP).toBe(0);
      expect(Math.abs(F.curvature)).toBeLessThan(1 / 40);
      expect(slot.s).toBeLessThan(track.startS);
      expect(slot.s).toBeGreaterThan(at('outpost'));
    }
  });

  it('gives the field 150 m before the first corner', () => {
    expect(stats.straightAfterStart).toBeGreaterThanOrEqual(150);
    const first = stats.cornerList.find((c) => c.s > track.startS)!;
    expect(first.s).toBeGreaterThan(at('turn1'));
    expect(first.kind).toBe('flatOut');
  });

  it('is as hard as the finale should be: narrow, with drift and brake corners', () => {
    expect(stats.corners.drift).toBeGreaterThanOrEqual(5);
    expect(stats.corners.brake).toBeGreaterThanOrEqual(2);
    expect(stats.corners.brake).toBeLessThanOrEqual(3);
    expect(stats.minRadius).toBeGreaterThan(12);
    expect(stats.narrowest).toBeGreaterThanOrEqual(5);
    expect(stats.narrowest).toBeLessThanOrEqual(6);
    expect(stats.widest).toBeGreaterThanOrEqual(9);
    expect(stats.widest).toBeLessThanOrEqual(10);
    expect(stats.largestBankDeg).toBeGreaterThanOrEqual(12);
    expect(stats.largestBankDeg).toBeLessThanOrEqual(20);
  });

  it('stands five stems in the wide slalom and leaves a lane past each', () => {
    const lane = 2 * KART.radius + 1.5;
    for (const stem of ofType('pillar')) {
      expect(stem.s).toBeGreaterThan(at('slalomIn'));
      expect(stem.s).toBeLessThan(at('slalomOut'));
      expect(stem.look).toBe('mushroomStem');
      const w = track.frameAt(0, stem.s, F).halfWidth;
      expect(w).toBeGreaterThanOrEqual(9);
      const left = stem.d - stem.radius + w;
      const right = w - (stem.d + stem.radius);
      expect(Math.max(left, right)).toBeGreaterThan(lane);
    }
    // neighbours stand on different sides of the line a kart would take past the one before
    const ds = ofType('pillar')
      .sort((a, b) => a.s - b.s)
      .map((p) => p.d);
    for (let i = 1; i < ds.length; i++) expect(Math.sign(ds[i]! - ds[i - 1]!)).toBe(i % 2 === 1 ? 1 : -1);
  });

  it('winds the crystal canyon downhill: narrow, banked, drift corners and one for the brake', () => {
    const from = at('canyonIn');
    const to = at('canyonOut');
    expect(heightAt(from) - heightAt(to)).toBeGreaterThan(20);
    const corners = stats.cornerList.filter((c) => c.s > from && c.s < to);
    expect(corners.filter((c) => c.kind === 'drift').length).toBeGreaterThanOrEqual(3);
    const brake = corners.filter((c) => c.kind === 'brake');
    expect(brake.length).toBeGreaterThanOrEqual(1);
    expect(brake.length).toBeLessThanOrEqual(2);
    expect(corners.map((c) => c.dir).join('')).toBe('RLRLR');
    const bank = ribbonProfile(track, 0).bank;
    for (const c of corners) {
      const i = Math.round(c.s / main.step);
      expect(main.halfWidth[i]).toBeLessThanOrEqual(6.5);
      // banked into the corner: positive bank drops the right edge
      expect(bank[i]! * (c.dir === 'R' ? 1 : -1)).toBeGreaterThan(8);
    }
  });

  it('spreads four geysers with staggered clocks over the wide vent plain', () => {
    const geysers = ofType('geyser');
    for (const g of geysers) {
      expect(g.s).toBeGreaterThan(at('geyserIn'));
      expect(g.s).toBeLessThan(at('waterfall'));
      const w = track.frameAt(0, g.s, F).halfWidth;
      expect(w).toBeGreaterThanOrEqual(8);
      expect(Math.abs(g.d) + g.radius).toBeLessThan(w);
      expect(g.warn).toBeGreaterThanOrEqual(1);
    }
    expect(new Set(geysers.map((g) => g.phase)).size).toBe(4);
  });

  describe('the cave shortcut', () => {
    const cave = track.ribbons[1]!;
    const info = stats.branches[0]!;

    it('is the only branch and joins the main road at both ends', () => {
      expect(stats.branches).toHaveLength(1);
      expect(info.id).toBe('cave');
      expect(info.linkedStart).toBe(true);
      expect(info.linkedEnd).toBe(true);
      expect(main.links).toHaveLength(2);
      for (const link of main.links) {
        expect(link.side).toBe('R');
        // the wall opens somewhere along the linked stretch, and only about as wide as the cave
        const open = [...main.edgeR.keys()].filter(
          (i) => main.edgeR[i] === EDGE_JUNCTION && i * main.step >= link.from && i * main.step <= link.to,
        );
        expect(open.length * main.step).toBeGreaterThanOrEqual(8);
        expect(open.length * main.step).toBeLessThanOrEqual(24);
      }
      // it leaves at the waterfall and comes back before the tail
      expect(Math.abs(cave.mainFrom - at('waterfall'))).toBeLessThan(15);
      expect(cave.mainTo).toBeGreaterThan(at('valleyOut'));
      expect(cave.mainTo).toBeLessThan(at('tail') - 15);
    });

    it('is a real trade: much shorter, but narrow, dark and rough at the mouth', () => {
      expect(info.saves).toBeGreaterThan(35);
      expect(info.saves).toBeLessThan(65);
      expect(info.narrowest).toBeLessThanOrEqual(4);
      expect(info.narrowest).toBeLessThan(stats.narrowest);
      const rough = flagged(cave, SURF_ROUGH);
      expect(rough.length * cave.step).toBeGreaterThanOrEqual(24);
      expect(rough[rough.length - 1]! * cave.step).toBeLessThan(cave.length / 2);
      const tunnel = flagged(cave, SURF_TUNNEL);
      expect(tunnel.length * cave.step).toBeGreaterThan(cave.length / 2);
      // daylight at both ends, where it shares the road with the main ribbon
      expect(cave.surface[0]! & SURF_TUNNEL).toBe(0);
      expect(cave.surface[cave.n - 1]! & SURF_TUNNEL).toBe(0);
    });

    it('is lined up with a boost pad that sits behind the last geyser', () => {
      const lastGeyser = ofType('geyser').sort((a, b) => b.s - a.s)[0]!;
      const pad = ofType('boostPad').find((p) => p.s > lastGeyser.s && p.s < at('waterfall'))!;
      expect(pad).toBeDefined();
      expect(Math.abs(pad.d - lastGeyser.d)).toBeLessThan(1);
      expect(pad.d).toBeGreaterThan(0);
    });
  });

  it('lets go of the karts on the crest of the long way round', () => {
    expect(track.frameAt(0, at('valleyCrest'), F).surface & SURF_LAUNCH).not.toBe(0);
    expect(flagged(main, SURF_LAUNCH).length * main.step).toBeLessThan(15);
    expect(heightAt(at('valleyCrest'))).toBeGreaterThan(heightAt(at('waterfall')) + 2);
  });

  it('sweeps the tail slowly across the whole road', () => {
    const tail = ofType('sweeper')[0]!;
    expect(tail.s).toBeCloseTo(at('tail'), 3);
    expect(tail.motion).toBe('pingpong');
    expect(tail.radius).toBeCloseTo(2.5, 5);
    expect(tail.period).toBeGreaterThanOrEqual(6);
    const w = track.frameAt(0, tail.s, F).halfWidth;
    expect(tail.from).toBeCloseTo(-(w - tail.radius), 1);
    expect(tail.to).toBeCloseTo(w - tail.radius, 1);
    // a kart fits past it on the far side
    expect(2 * w - 2 * tail.radius).toBeGreaterThan(4 * KART.radius);
  });

  it('opens both edges on the vine bridge and nowhere else', () => {
    const from = at('bridgeIn');
    const to = at('bridgeOut');
    expect(to - from).toBeGreaterThan(50);
    for (let i = 0; i < main.n; i++) {
      const s = i * main.step;
      const onBridge = s >= from && s <= to;
      if (onBridge) {
        expect(main.edgeL[i]).toBe(EDGE_OPEN);
        expect(main.edgeR[i]).toBe(EDGE_OPEN);
      } else {
        expect(main.edgeL[i]).toBe(EDGE_WALL);
        expect(main.edgeR[i] === EDGE_WALL || main.edgeR[i] === EDGE_JUNCTION).toBe(true);
      }
    }
    // gently curved: nothing on the deck counts as a corner
    expect(stats.cornerList.some((c) => c.s > from && c.s < to)).toBe(false);
    expect(heightAt(at('bridgeMid'))).toBeGreaterThan(heightAt(from) + 1);
  });

  it('climbs back to the outpost through two banked hairpins and a last corner', () => {
    const from = at('climbIn');
    expect(heightAt(at('outpost')) - heightAt(from)).toBeGreaterThan(30);
    const corners = stats.cornerList.filter((c) => c.s > from);
    expect(corners.map((c) => c.dir).join('')).toBe('RLR');
    expect(corners[0]!.turnDeg).toBeGreaterThan(160);
    expect(corners[1]!.turnDeg).toBeGreaterThan(160);
    expect(corners.every((c) => c.kind !== 'flatOut')).toBe(true);
  });

  it('describes its music and scenery', () => {
    expect(alien.music.mood).toBe('jungle');
    expect(alien.music.bpm).toBeGreaterThanOrEqual(100);
    expect(alien.music.bpm).toBeLessThanOrEqual(150);
    expect(Number.isInteger(alien.music.root)).toBe(true);
    expect(Number.isInteger(alien.music.seed)).toBe(true);
    expect(Number.isInteger(alien.scenery.seed)).toBe(true);
    const kinds = new Set(track.props.map((p) => p.kind));
    for (const kind of [
      'outpostGantry',
      'mushroomCanopy',
      'crystalArch',
      'waterfall',
      'colossus',
      'vineBridgeAnchor',
      'glowRiver',
    ])
      expect(kinds.has(kind), kind).toBe(true);
    for (const prop of track.props) {
      expect(Number.isFinite(prop.pos.x + prop.pos.y + prop.pos.z), prop.kind).toBe(true);
    }
  });
});

describe('Glowmoss Canyon: a first-time player among the stems', () => {
  it('is rescued at most once a lap on average, and never twice at one place', () => {
    // a beginner stopped dead-centre against a stem used to be rescued back to the same spot
    // twenty times and more in a row (main s 134 and 167)
    let falls = 0;
    let laps = 0;
    for (const seed of [1, 2, 3, 4]) {
      const run = soloRun('alien', { driver: noviceDriver(seed), limit: 300 });
      expect(run.tally.finished, `seed ${seed}`).toBe(true);
      falls += run.tally.falls;
      laps += run.tally.laps.length;
      const at = run.tally.fallAt.slice().sort((a, b) => a - b);
      for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!, `seed ${seed}: ${at.join(', ')}`).toBeGreaterThan(25);
    }
    expect(falls / laps).toBeLessThanOrEqual(1);
  });

  it('carries a kart round every stem it is driven straight into, pedal down, without a rescue', () => {
    const built = trackOf('alien');
    for (const stem of built.features) {
      if (stem.type !== 'pillar') continue;
      for (const off of [0, 0.4, -0.4]) {
        const world = makeWorld(built, { karts: 1 });
        skipCountdown(world);
        const k = placeKart(world, 0, { s: stem.s - 14, d: stem.d + off, speed: 12 });
        let falls = 0;
        let i = 0;
        for (; i < seconds(10) && k.at.s < stem.s + 10; i++) {
          world.setInput(0, input({ throttle: 1 }));
          world.step();
          for (const e of world.drainEvents()) if (e.type === 'fall') falls++;
        }
        expect(falls, `stem at ${stem.s.toFixed(0)}, offset ${off}`).toBe(0);
        expect(k.at.s, `stem at ${stem.s.toFixed(0)}, offset ${off}`).toBeGreaterThan(stem.s + 10);
        expect(i / 60, `stem at ${stem.s.toFixed(0)}, offset ${off}`).toBeLessThan(6);
      }
    }
  });
});

