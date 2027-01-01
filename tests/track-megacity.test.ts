import { describe, expect, it } from 'vitest';
import { vec3 } from '@/core/math';
import {
  EDGE_JUNCTION,
  EDGE_OPEN,
  EDGE_WALL,
  SURF_GAP,
  SURF_LAUNCH,
  SURF_TUNNEL,
  makeFrame,
  makeTrackPos,
  type RibbonRuntime,
} from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { ribbonProfile, trackStats, validateTrack } from '@/sim/track/validate';
import { BOOST, KART, TOP_SPEED } from '@/sim/tuning';
import { TRACK_DEFS } from '@/tracks';
import { megacity } from '@/tracks/megacity';

const track = buildTrack(megacity);
const main = track.main;
const stats = trackStats(track);
const issues = validateTrack(track);
const DEG = Math.PI / 180;

/** Tags that scenery and audio hook onto; every one of them must stay in the definition. */
const MAIN_TAGS = [
  'finishStraight',
  'start',
  'boulevard',
  'sweep',
  'underpass',
  'underBridge',
  'underpassOut',
  'spiralIn',
  'spiralQuarter',
  'spiralMid',
  'spiralOut',
  'rooftop',
  'jumpPads',
  'ramp',
  'lip',
  'landing',
  'descent',
  'sBend',
  'intersection',
  'avenue',
  'alleyIn',
  'hairpin',
  'alleyOut',
  'chicane',
];
const ALLEY_TAGS = ['arcadeIn', 'arcadeMid', 'arcadeOut'];

const sOf = (tag: string, m = 0): number => track.sOf({ tag, m });

/** Distance driven from a to b along the main road, going forward. */
const ahead = (a: number, b: number): number => (((b - a) % main.length) + main.length) % main.length;

/** Main-road samples from the place tagged `from` forward to the place tagged `to`. */
function samplesBetween(from: string, to: string): number[] {
  const first = Math.ceil(sOf(from) / main.step);
  const count = Math.floor(ahead(sOf(from), sOf(to)) / main.step);
  return Array.from({ length: count }, (_, q) => (first + q) % main.n);
}

function flagged(rb: RibbonRuntime, bit: number): number[] {
  return Array.from({ length: rb.n }, (_, i) => i).filter((i) => (rb.surface[i]! & bit) !== 0);
}

describe('Neon Heights: the definition', () => {
  it('is the megacity track of the cup', () => {
    expect(TRACK_DEFS.megacity).toBe(megacity);
    expect(megacity.id).toBe('megacity');
    expect(megacity.theme).toBe('megacity');
    expect(megacity.name).toBe('Neon Heights');
    expect(megacity.difficulty).toBe(1);
    expect(megacity.laps).toBe(3);
  });

  it('builds and passes the validator', () => {
    expect(issues.filter((issue) => issue.level === 'error')).toEqual([]);
    // The easy opener has two drift corners on purpose (the validator's target is five). The
    // validator also measures the grade of the road through the hole of the rooftop jump, where the
    // far roof is 2.2 m lower over 6 m; nothing else may be flagged.
    expect(issues.map((issue) => issue.code)).toEqual(['drift-corners', 'grade']);
    const cliff = issues.find((issue) => issue.code === 'grade')!;
    expect(cliff.s).toBeGreaterThan(sOf('lip') - 2);
    expect(cliff.s).toBeLessThan(sOf('landing') + 2);
  });

  it('has a lap of 900 to 1300 m', () => {
    expect(stats.lapLength).toBeGreaterThan(900);
    expect(stats.lapLength).toBeLessThan(1300);
    expect(track.length).toBeCloseTo(stats.lapLength, 0);
  });

  it('keeps every tag that scenery and audio hook onto', () => {
    for (const tag of MAIN_TAGS) expect(track.tags.get(tag)?.ribbon, tag).toBe(0);
    for (const tag of ALLEY_TAGS) expect(track.tags.get(tag)?.ribbon, tag).toBe(1);
  });

  it('visits the set pieces in the order of the design', () => {
    const start = track.startS;
    const order = MAIN_TAGS.slice(2).map((tag) => ahead(start, sOf(tag)));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(ahead(start, sOf('finishStraight'))).toBeGreaterThan(order[order.length - 1]!);
  });

  it('asks for city music and marks its set pieces for the scenery', () => {
    expect(megacity.music.mood).toBe('city');
    expect(megacity.music.bpm).toBeGreaterThanOrEqual(100);
    expect(megacity.music.bpm).toBeLessThanOrEqual(150);
    expect(Number.isInteger(megacity.music.seed)).toBe(true);
    expect(Number.isInteger(megacity.scenery.seed)).toBe(true);
    const kinds = new Set(track.props.map((prop) => prop.kind));
    for (const kind of [
      'hologramGantry',
      'tunnelPortal',
      'spiralTower',
      'rooftopTower',
      'jumpArch',
      'trafficLights',
      'crossStreet',
      'arcadeSign',
      'hologramBillboard',
    ])
      expect(kinds.has(kind), kind).toBe(true);
    for (const prop of track.props)
      expect(Number.isFinite(prop.pos.x + prop.pos.y + prop.pos.z), prop.kind).toBe(true);
  });
});

describe('Neon Heights: difficulty', () => {
  it('is 9 m to each side all the way round', () => {
    expect(stats.narrowest).toBe(9);
    expect(stats.widest).toBe(9);
  });

  it('has gentle corners: nothing that needs the brake, two or three that want a drift', () => {
    expect(stats.corners.brake).toBe(0);
    expect(stats.corners.drift).toBeGreaterThanOrEqual(2);
    expect(stats.corners.drift).toBeLessThanOrEqual(3);
    expect(stats.corners.flatOut).toBeGreaterThanOrEqual(4);
    expect(stats.minRadius).toBeGreaterThan(16);
    // the drift corners are the chicane, right before the finishing straight
    const chicane = sOf('chicane');
    for (const corner of stats.cornerList.filter((c) => c.kind === 'drift')) {
      expect(ahead(chicane, corner.s)).toBeLessThan(90);
    }
  });

  it('keeps grades and banking mild', () => {
    // wherever there is road to drive on; the jump's hole is a cliff on purpose
    let steepest = 0;
    for (let i = 0; i < main.n; i++) {
      const j = (i + 1) % main.n;
      if ((main.surface[i]! | main.surface[j]!) & SURF_GAP) continue;
      steepest = Math.max(steepest, Math.abs(main.pos[j * 3 + 1]! - main.pos[i * 3 + 1]!) / main.step);
    }
    expect(steepest).toBeLessThan(0.25);
    expect(stats.largestBankDeg).toBeLessThanOrEqual(8);
  });

  it('gives the field a long straight: 150 m to the first corner, the grid on the road', () => {
    expect(stats.straightAfterStart).toBeGreaterThanOrEqual(150);
    expect(track.grid.length).toBe(8);
    const F = makeFrame();
    for (const slot of track.grid) {
      track.frameAt(0, slot.s, F);
      expect(Math.abs(slot.d) + KART.radius).toBeLessThan(F.halfWidth);
      expect(F.surface).toBe(0);
      expect(Math.abs(F.curvature)).toBeLessThan(1 / 100);
      expect(F.n.y).toBeGreaterThan(0.999);
    }
    // the finishing straight: the last corner ends well before the line
    const lastCorner = stats.cornerList[stats.cornerList.length - 1]!;
    expect(ahead(lastCorner.to, track.startS)).toBeGreaterThan(55);
  });

  it('is walled everywhere except on the take-off roof and over the jump', () => {
    const open = Array.from({ length: main.n }, (_, i) => i).filter(
      (i) => main.edgeL[i] === EDGE_OPEN || main.edgeR[i] === EDGE_OPEN,
    );
    expect(open.length * main.step).toBeGreaterThan(40);
    const from = sOf('rooftop');
    // the landing roof has a parapet: a kart that steered in the air comes down against it, not past it
    const span = ahead(from, sOf('landing')) + main.step;
    for (const i of open) {
      expect(main.edgeL[i]).toBe(EDGE_OPEN);
      expect(main.edgeR[i]).toBe(EDGE_OPEN);
      expect(ahead(from, i * main.step)).toBeLessThan(span);
    }
    for (let i = 0; i < main.n; i++) {
      if (open.includes(i)) continue;
      expect([EDGE_WALL, EDGE_JUNCTION]).toContain(main.edgeL[i]);
      expect([EDGE_WALL, EDGE_JUNCTION]).toContain(main.edgeR[i]);
    }
    const alley = track.ribbons[1]!;
    expect(Array.from(alley.edgeL).includes(EDGE_OPEN)).toBe(false);
    expect(Array.from(alley.edgeR).includes(EDGE_OPEN)).toBe(false);
  });
});

describe('Neon Heights: features', () => {
  const pads = track.features.filter((f) => f.type === 'boostPad');
  const buses = track.features.filter((f) => f.type === 'sweeper');

  it('has the expected features by type', () => {
    expect(pads.length).toBe(10);
    expect(buses.length).toBe(3);
    expect(track.features.length).toBe(13);
    expect(stats.itemRows).toBe(4);
    expect(track.itemBoxes.length).toBe(18);
    // everything is on the main road: the alley is bare
    expect(track.features.every((f) => f.ribbon === 0)).toBe(true);
    expect(track.itemBoxes.every((box) => box.ribbon === 0)).toBe(true);
  });

  it('spreads the item rows round the lap, one of them on the stretch the alley skips', () => {
    const rows = [...new Set(track.itemBoxes.map((box) => box.s))].sort((a, b) => a - b);
    for (let k = 0; k < rows.length; k++) {
      const next = rows[(k + 1) % rows.length]!;
      expect(ahead(rows[k]!, next)).toBeGreaterThan(120);
    }
    // one row sits on the hairpin, so taking the alley means going without
    const alley = track.ribbons[1]!;
    expect(rows.filter((s) => s > alley.mainFrom && s < alley.mainTo).length).toBe(1);
  });

  it('runs cross-traffic over one intersection, one bus at a time', () => {
    const centre = sOf('intersection');
    const F = makeFrame();
    for (const bus of buses) {
      if (bus.type !== 'sweeper') continue;
      expect(bus.motion).toBe('cross');
      expect(Math.abs(bus.s - centre)).toBeLessThanOrEqual(8);
      track.frameAt(0, bus.s, F);
      // it comes from beyond one wall and leaves beyond the other
      expect(Math.min(bus.from, bus.to)).toBeLessThan(-(F.halfWidth + bus.radius));
      expect(Math.max(bus.from, bus.to)).toBeGreaterThan(F.halfWidth + bus.radius);
      expect(Math.abs(F.curvature)).toBeLessThan(1 / 100);
    }
    const phases = buses.map((bus) => (bus.type === 'sweeper' ? bus.phase : 0)).sort((a, b) => a - b);
    const duty = buses[0]!.type === 'sweeper' ? buses[0]!.duty : 1;
    for (let k = 0; k < phases.length; k++) {
      const gap = k + 1 < phases.length ? phases[k + 1]! - phases[k]! : 1 + phases[0]! - phases[k]!;
      expect(gap).toBeGreaterThan(duty);
    }
  });
});

describe('Neon Heights: the underpass and the spiral ramp', () => {
  const tunnel = flagged(main, SURF_TUNNEL);

  it('roofs the underpass and lines it with boost pads', () => {
    const length = tunnel.length * main.step;
    expect(length).toBeGreaterThan(55);
    expect(length).toBeLessThan(110);
    const from = tunnel[0]! * main.step;
    const inTunnel = track.features.filter(
      (f) => f.type === 'boostPad' && ahead(from, f.s) < length - main.step,
    );
    expect(inTunnel.length).toBe(3);
    const F = makeFrame();
    for (const i of tunnel) expect(track.frameAt(0, i * main.step, F).p.y).toBeLessThan(-3);
  });

  it('dives into the underpass through a right-hand sweep', () => {
    const first = stats.cornerList.find((c) => ahead(track.startS, c.s) < 300)!;
    expect(first.dir).toBe('R');
    expect(first.kind).toBe('flatOut');
    expect(first.minRadius).toBeGreaterThan(30);
  });

  it('climbs about 270° to the left round the tower', () => {
    const spiral = samplesBetween('spiralIn', 'spiralOut');
    let turn = 0;
    for (const i of spiral) {
      expect(main.curvature[i]).toBeLessThan(0.002);
      turn += -main.curvature[i]! * main.step;
    }
    expect(turn / DEG).toBeGreaterThan(255);
    expect(turn / DEG).toBeLessThan(285);
    const F = makeFrame();
    const low = track.frameAt(0, sOf('spiralIn'), F).p.y;
    const high = track.frameAt(0, sOf('spiralOut'), F).p.y;
    expect(high - low).toBeGreaterThan(12);
    const profile = ribbonProfile(track, 0);
    for (const i of spiral) {
      expect(profile.grade[i]).toBeGreaterThan(0.03);
      expect(profile.grade[i]).toBeLessThan(0.14);
      // banked gently into the turn: the left edge is the lower one
      expect(profile.bank[i]).toBeLessThanOrEqual(0.01);
      expect(profile.bank[i]).toBeGreaterThan(-8);
    }
  });

  it('comes out over the underpass on a bridge with room to spare', () => {
    const F = makeFrame();
    const under = { ...track.frameAt(0, sOf('underBridge'), F).p };
    const over = { ...track.frameAt(0, sOf('rooftop'), F).p };
    expect(Math.hypot(over.x - under.x, over.z - under.z)).toBeLessThan(1);
    expect(over.y - under.y).toBeGreaterThan(10);
  });
});

describe('Neon Heights: the rooftop jump', () => {
  const gap = flagged(main, SURF_GAP);
  const launch = flagged(main, SURF_LAUNCH);
  /** The last sample with a floor before the gap and the first one after it. */
  const lipS = (gap[0]! - 1) * main.step;
  const farS = (gap[gap.length - 1]! + 1) * main.step;

  /**
   * Drives a point up the ramp at a steady `speed` and lets it go ballistic wherever the road falls
   * away under it (gravity 22 m/s² rising, 33 falling, design §18.3), as ground-sticking is off on
   * a launch span. Reports how high above the road it is when the floor starts again and how far
   * past the lip it touches down.
   */
  function fly(speed: number): { heightAtFarEdge: number; landsAfter: number } {
    const F = makeFrame();
    const tp = makeTrackPos();
    tp.s = sOf('ramp');
    track.frameAt(0, tp.s, F);
    const pos = vec3(F.p.x, F.p.y, F.p.z);
    const vel = vec3(F.t.x * speed, F.t.y * speed, F.t.z * speed);
    const dt = 1 / 240;
    let heightAtFarEdge = Number.NaN;
    for (let tick = 0; tick < 240 * 6; tick++) {
      vel.y -= (vel.y > 0 ? 22 : 33) * dt;
      pos.x += vel.x * dt;
      pos.y += vel.y * dt;
      pos.z += vel.z * dt;
      track.locate(0, tp.s, pos, tp);
      if (tp.s > lipS && tp.s < farS) {
        if (tp.h < -KART.fallDepth) break;
        continue;
      }
      if (tp.s >= farS && Number.isNaN(heightAtFarEdge)) {
        heightAtFarEdge = tp.h;
        if (tp.h < -KART.captureDepth) break;
      }
      if (tp.h > 0) continue;
      if (tp.s >= farS) return { heightAtFarEdge, landsAfter: tp.s - lipS };
      // still on the ramp: back onto the surface, moving along it at the same speed
      track.frameAt(0, tp.s, F);
      pos.x -= F.n.x * tp.h;
      pos.y -= F.n.y * tp.h;
      pos.z -= F.n.z * tp.h;
      const into = vel.x * F.n.x + vel.y * F.n.y + vel.z * F.n.z;
      vel.x -= F.n.x * into;
      vel.y -= F.n.y * into;
      vel.z -= F.n.z * into;
      const keep = speed / Math.hypot(vel.x, vel.y, vel.z);
      vel.x *= keep;
      vel.y *= keep;
      vel.z *= keep;
    }
    return { heightAtFarEdge, landsAfter: Number.POSITIVE_INFINITY };
  }

  it('is a short gap with a launch ramp leading up to it', () => {
    const length = farS - lipS;
    expect(length).toBeGreaterThanOrEqual(8);
    expect(length).toBeLessThanOrEqual(16);
    expect(launch.length * main.step).toBeGreaterThan(20);
    for (const i of gap) expect(main.surface[i]! & SURF_LAUNCH).not.toBe(0);
    // the ramp rises to the lip
    expect(track.frameAt(0, lipS - 6, makeFrame()).t.y).toBeGreaterThan(0.08);
    // the far side is lower than the lip
    const F = makeFrame();
    expect(track.frameAt(0, lipS, F).p.y - track.frameAt(0, farS, F).p.y).toBeGreaterThan(1);
  });

  it('puts boost pads right across the road before the ramp', () => {
    const padS = sOf('jumpPads');
    const row = track.features.filter((f) => f.type === 'boostPad' && Math.abs(f.s - padS) < 1);
    expect(row.length).toBe(3);
    let covered = 0;
    for (const pad of row) if (pad.type === 'boostPad') covered += pad.width;
    expect(covered).toBeGreaterThan(2 * 9 * 0.9);
    // close enough that the pad boost is still running at the lip
    const run = ahead(padS, lipS);
    expect(run).toBeGreaterThan(20);
    expect(run).toBeLessThan(TOP_SPEED.cruise * BOOST.pad * BOOST.padTime);
  });

  it('is cleared with room to spare at the pad speed of every speed class', () => {
    const bendS = sOf('sBend');
    for (const top of [TOP_SPEED.cruise, TOP_SPEED.race, TOP_SPEED.hyper]) {
      const flight = fly(top * BOOST.pad);
      expect(flight.heightAtFarEdge, `${top} m/s`).toBeGreaterThan(0.5);
      // down on the landing roof, well before the road starts to bend
      expect(flight.landsAfter, `${top} m/s`).toBeLessThan(ahead(lipS, bendS) - 5);
    }
    // even at warp speed on the fastest kart this estimate comes down where the bend begins, between
    // walls (the warp is an autopilot that follows the road; tests/track-drive.test.ts flies the
    // fastest boosted kart for real and lands it 39 m past the gap)
    expect(fly(TOP_SPEED.hyper * BOOST.warp).landsAfter).toBeLessThan(ahead(lipS, bendS) + 6);
  });

  it('brings any kart that touches the pads up to pad speed before the lip', () => {
    const run = ahead(sOf('jumpPads'), lipS);
    const fastest = TOP_SPEED.hyper * BOOST.pad;
    // from a standstill on the pad, at the boost's acceleration
    expect(run).toBeGreaterThan(fastest ** 2 / (2 * KART.boostAccel) + 5);
  });

  it('still catches the slowest kart at its plain top speed, and drops one that crawls off', () => {
    const plain = fly(TOP_SPEED.cruise);
    expect(plain.heightAtFarEdge).toBeGreaterThan(-KART.captureDepth / 2);
    expect(plain.landsAfter).toBeLessThan(20);
    const crawl = fly(12);
    expect(crawl.heightAtFarEdge).toBeLessThan(-KART.captureDepth);
    expect(crawl.landsAfter).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('Neon Heights: the arcade alley', () => {
  const alley = track.ribbons[1]!;
  const branch = stats.branches[0]!;

  it('is the only shortcut and joins the main road at both ends', () => {
    expect(track.ribbons.length).toBe(2);
    expect(stats.branches.length).toBe(1);
    expect(branch.id).toBe('arcade');
    expect(branch.linkedStart).toBe(true);
    expect(branch.linkedEnd).toBe(true);
    expect(main.links.length).toBe(2);
    // it leaves and rejoins on the inside of the hairpin: the right-hand side
    expect(main.links.every((link) => link.side === 'R' && link.other === 1)).toBe(true);
  });

  it('cuts the hairpin after the intersection', () => {
    expect(alley.mainFrom).toBeGreaterThan(sOf('intersection'));
    expect(alley.mainFrom).toBeLessThan(sOf('hairpin'));
    expect(alley.mainTo).toBeGreaterThan(sOf('hairpin'));
    expect(alley.mainTo).toBeLessThanOrEqual(sOf('chicane'));
  });

  it('trades a real saving for tight walls and a tighter turn', () => {
    expect(branch.narrowest).toBe(4);
    expect(Math.max(...alley.halfWidth)).toBe(4);
    expect(branch.saves).toBeGreaterThan(30);
    expect(branch.saves).toBeLessThan(60);
    // tighter than anything on the main road, but still a drift rather than a stop
    expect(branch.minRadius).toBeLessThan(21);
    expect(branch.minRadius).toBeGreaterThan(16);
    const hairpin = stats.cornerList.find((c) => c.from <= sOf('hairpin') && c.to >= sOf('hairpin'))!;
    expect(hairpin.kind).toBe('flatOut');
    expect(hairpin.turnDeg).toBeGreaterThan(150);
  });
});
