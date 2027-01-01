/**
 * Steering help (src/sim/assist.ts) on the three real tracks: stand-in players with the help off
 * and on. The numbers each test prints are the ones quoted in the hand-over notes.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error Node's typings are not installed (see vite.config.ts); the tests do run in Node.
import { readFileSync } from 'node:fs';
import type { Vec3Tuple } from '@/core/math';
import { EDGE_OPEN, EDGE_WALL, SURF_GAP, SURF_LAUNCH, makeFrame } from '@/core/track';
import type { TrackId } from '@/core/types';
import { helpSteer } from '@/sim/assist';
import type { World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';
import { bare, input, makeWorld, placeKart, seconds, skipCountdown } from './helpers/bot';
import { driveStretch, edgeSeeker, lapsRun, pedalOnly, thumbDriver, withHelp } from './sim-assist-kit';
import {
  botDriver,
  noviceDriver,
  routeDriver,
  sensibleDriver,
  soloRun,
  timeRoute,
  TRACK_IDS,
  trackOf,
  type Driver,
} from './track-drive-kit';

const frame = makeFrame();
const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const fmt = (x: number): string => x.toFixed(2);

/** First and last main-road distance of the stretch whose edges are open. */
function openStretch(id: TrackId): { from: number; to: number } {
  const rb = trackOf(id).main;
  let from = -1;
  let to = -1;
  for (let i = 0; i < rb.n; i++) {
    if (rb.edgeL[i] !== EDGE_OPEN && rb.edgeR[i] !== EDGE_OPEN) continue;
    if (from < 0) from = i * rb.step;
    to = i * rb.step;
  }
  return { from, to };
}

describe('a beginner with Steering help', () => {
  const beginners: [string, () => Driver][] = [
    ['first-lap player', () => noviceDriver(1)],
    ['child on a phone', () => thumbDriver(1)],
    ['another child on a phone', () => thumbDriver(5)],
  ];
  for (const id of TRACK_IDS) {
    for (const [name, make] of beginners) {
      it(`${name} gets round ${id} three times without falling, with far fewer wall hits`, () => {
        const off = lapsRun(id, make());
        const on = lapsRun(id, withHelp(make()));
        console.log(
          `[beginner] ${id} / ${name}: OFF falls ${off.falls} walls ${off.walls} obstacles ${off.obstacles} spins ${off.hazards} laps ${off.laps.map(fmt).join(' ')}` +
            ` | ON falls ${on.falls} walls ${on.walls} obstacles ${on.obstacles} spins ${on.hazards} laps ${on.laps.map(fmt).join(' ')}`,
        );
        expect(on.finished).toBe(true);
        expect(on.falls).toBe(0);
        // Well under half: at most four in ten of the hits on the side walls. (A careful driver who
        // touches a wall twice in three laps does it in a hairpin, already on full lock: no worse.)
        expect(on.walls).toBeLessThanOrEqual(Math.max(off.walls * 0.4, Math.min(off.walls, 2)));
        // Pillars and gate halves stand in the middle of the road, where the help leaves the steering
        // to the player: it does not dodge them, and it must not make them much worse either.
        expect(on.obstacles).toBeLessThanOrEqual(off.obstacles + 5);
      });
    }
  }
});

describe('open edges', () => {
  const hold =
    (side: -1 | 1): Driver =>
    (_w, _k, out) => {
      out.steer = side;
      out.throttle = 1;
      out.brake = 0;
    };
  for (const id of TRACK_IDS) {
    for (const side of [-1, 1] as const) {
      it(`${id}: full steer toward the ${side < 0 ? 'left' : 'right'} drop for five seconds stays on the road`, () => {
        const { from, to } = openStretch(id);
        // From the middle of the road at three places along the stretch, at a beginner's and at racing speed.
        let bites = 0;
        let room = Infinity;
        for (const speed of [14, 22, 29]) {
          for (const at of [from - 12, from + 2, from + (to - from) * 0.25]) {
            const off = driveStretch(id, hold(side), { s: at, speed, seconds: 5 });
            const on = driveStretch(id, withHelp(hold(side)), { s: at, speed, seconds: 5 });
            if (off.falls > 0) bites++;
            if (on.openHalf - on.maxOpenD < room) room = on.openHalf - on.maxOpenD;
            expect(on.falls, `help on, ${speed} m/s from ${at.toFixed(0)}`).toBe(0);
          }
        }
        console.log(
          `[hold toward the drop] ${id} side ${side}: falls without help in ${bites} of 9 starts, none with; closest the kart's centre came to the rim with help: ${fmt(room)} m`,
        );
        expect(room).toBeGreaterThan(0.6);
        // (On a bend toward that side a fast kart is past the open stretch before it reaches the rim.)
        expect(bites, 'without help the same player falls: the test bites').toBeGreaterThanOrEqual(5);
      });
    }
    it(`${id}: a driver who steers at every open edge, lap after lap`, () => {
      for (const side of [-1, 1] as const) {
        const off = lapsRun(id, edgeSeeker(side));
        const on = lapsRun(id, withHelp(edgeSeeker(side)));
        console.log(
          `[edge seeker] ${id} side ${side}: OFF falls ${off.falls} | ON falls ${on.falls} walls ${on.walls} laps ${on.laps.map(fmt).join(' ')}`,
        );
        expect(off.falls).toBeGreaterThan(0);
        expect(on.falls).toBe(0);
        expect(on.finished).toBe(true);
      }
    });
  }
});

describe('pedal only', () => {
  for (const id of TRACK_IDS) {
    it(`${id}: the pedal and nothing else gets round with the help on`, () => {
      const off = lapsRun(id, pedalOnly, 3, 200);
      const on = lapsRun(id, withHelp(pedalOnly), 3, 300);
      console.log(
        `[pedal only] ${id}: OFF finished ${off.finished} reached ${off.progress.toFixed(0)} m in 200 s, rescues ${off.falls}, walls ${off.walls}` +
          ` | ON finished ${on.finished} laps ${on.laps.map(fmt).join(' ')} reached ${on.progress.toFixed(0)} of ${(3 * on.world.track.length).toFixed(0)} m, rescues ${on.falls} at ${on.fallAt.join(',')}, walls ${on.walls} obstacles ${on.obstacles} spins ${on.hazards}`,
      );
      if (id === 'orbital') {
        // Halo Station is the one it does not finish. The help leaves the side where the shortcut
        // joins to the player (it must not wall off the entrance), so a kart nobody steers can roll
        // into the cargo tube, and the tube's two half-doors cannot be passed down the middle. That
        // is the track asking for steering, not an edge or a wall: the help does not dodge doors.
        expect(on.progress).toBeGreaterThan(on.world.track.length * 0.8);
        expect(on.walls).toBeLessThan(off.walls * 0.4);
      } else {
        expect(on.finished).toBe(true);
        expect(on.walls).toBeLessThan(off.walls * 0.5);
      }
    });
  }
});

describe('a competent driver', () => {
  for (const id of TRACK_IDS) {
    it(`${id}: laps within three percent of the same driver without help`, () => {
      const off = lapsRun(id, sensibleDriver());
      const on = lapsRun(id, withHelp(sensibleDriver()));
      console.log(
        `[competent] ${id}: OFF laps ${off.laps.map(fmt).join(' ')} walls ${off.walls} falls ${off.falls}` +
          ` | ON laps ${on.laps.map(fmt).join(' ')} walls ${on.walls} falls ${on.falls} (${((mean(on.laps) / mean(off.laps) - 1) * 100).toFixed(2)} % per lap)`,
      );
      expect(on.finished).toBe(true);
      expect(on.falls).toBe(0);
      expect(mean(on.laps)).toBeLessThan(mean(off.laps) * 1.03);
      for (let lap = 0; lap < 3; lap++) expect(on.laps[lap]).toBeLessThan(off.laps[lap]! * 1.03);
      expect(on.walls + on.obstacles).toBeLessThanOrEqual(off.walls + off.obstacles);
    });
    it(`${id}: still takes the shortcut`, () => {
      const off = timeRoute(id, 1);
      const on = timeRoute(id, 1, { driver: withHelp(routeDriver(1)) });
      console.log(
        `[shortcut] ${id}: OFF ${fmt(off.time)} s walls ${off.wallHits} | ON ${fmt(on.time)} s walls ${on.wallHits} used ${on.usedBranch}`,
      );
      expect(off.usedBranch).toBe(true);
      expect(on.usedBranch).toBe(true);
      expect(on.falls).toBe(0);
      expect(on.time).toBeLessThan(off.time * 1.03);
    });
  }
});

describe('jumps', () => {
  /** Where each track's launch span begins and where the kart is surely down again. */
  function jumpOf(id: TrackId): { from: number; to: number } {
    const rb = trackOf(id).main;
    let from = -1;
    let to = -1;
    for (let i = 0; i < rb.n; i++) {
      if ((rb.surface[i]! & (SURF_LAUNCH | SURF_GAP)) === 0) continue;
      if (from < 0) from = i * rb.step;
      to = i * rb.step;
    }
    return { from, to };
  }
  for (const id of TRACK_IDS) {
    it(`${id}: the run-up is not slowed and the landing is the same`, () => {
      const { from, to } = jumpOf(id);
      const track = trackOf(id);
      for (const speed of [24, 29, 34]) {
        for (const d of [0, -3, 3]) {
          const lane = botDriver({ lane: d });
          const flat: Driver = (w, k, out) => {
            lane(w, k, out);
            out.throttle = 1;
            out.brake = 0;
          };
          const lands = (driver: Driver) => {
            let landS = NaN;
            let takeoff = NaN;
            let wasGrounded = true;
            const run = driveStretch(id, driver, {
              s: from - 45,
              d,
              speed,
              seconds: 4.5,
              each: (world) => {
                const k = world.karts[0]!;
                if (wasGrounded && !k.grounded && Number.isNaN(takeoff)) takeoff = k.speed;
                if (!wasGrounded && k.grounded && Number.isNaN(landS))
                  landS = track.mainS(k.at.ribbon, k.at.s);
                wasGrounded = k.grounded;
              },
            });
            return { landS, takeoff, falls: run.falls, travelled: run.travelled };
          };
          const off = lands(flat);
          const on = lands(withHelp(flat));
          expect(off.falls, `${id} ${speed} m/s lane ${d}: fair without help`).toBe(0);
          expect(on.falls).toBe(0);
          // (A kart too slow to leave the ground at a crest has no take-off to compare: the distance does it.)
          expect(Number.isNaN(on.takeoff)).toBe(Number.isNaN(off.takeoff));
          if (!Number.isNaN(off.takeoff)) {
            expect(on.takeoff).toBeGreaterThan(off.takeoff - 0.3);
            expect(Math.abs(on.landS - off.landS)).toBeLessThan(1.5);
            expect(off.landS).toBeGreaterThan(to - 2);
          }
          expect(on.travelled).toBeGreaterThan(off.travelled - 2);
        }
      }
    });
  }
});

describe('the middle of the road', () => {
  it("is the player's: any steering at all comes back untouched, on every track", () => {
    for (const id of TRACK_IDS) {
      const track = trackOf(id);
      const world = makeWorld(track, { karts: 1, speed: 'race' });
      skipCountdown(world);
      const own = input();
      const out = input();
      let tried = 0;
      for (let s = 0; s < track.length; s += 7) {
        const f = track.frameAt(0, s, frame);
        // Straight here and for the next moment: a bend ahead is where the kart is heading too.
        let straight = Math.abs(f.curvature) < 1 / 300;
        for (const more of [8, 16, 24])
          straight = straight && Math.abs(track.frameAt(0, s + more, frame).curvature) < 1 / 300;
        if (!straight) continue;
        for (const d of [-0.3, 0, 0.3]) {
          for (const steer of [-1, -0.4, 0, 0.4, 1]) {
            const k = placeKart(world, 0, { s, d: d * f.halfWidth, speed: 26 });
            k.steer = 0;
            k.yawRate = 0;
            own.steer = steer;
            own.throttle = 1;
            helpSteer(world, 0, own, out);
            expect(out, `${id} s ${s} d ${d} steer ${steer}`).toEqual(own);
            tried++;
          }
        }
      }
      expect(tried).toBeGreaterThan(150);
    }
  });
});

describe('when it keeps out', () => {
  const world = makeWorld(trackOf('megacity'), { karts: 1, speed: 'race' });
  const own = input({ steer: 1, throttle: 1 });
  const out = input();
  /** A kart about to hit the right wall on a straight: the help certainly has something to say. */
  const heading = () => {
    const k = placeKart(world, 0, { s: 320, d: 6, angle: 0.4, speed: 24 });
    k.spinT = 0;
    k.respawnT = 0;
    k.finished = false;
    k.driftDir = 0;
    return k;
  };
  it('acts on a kart heading for a wall (so the cases below mean something)', () => {
    skipCountdown(world);
    heading();
    helpSteer(world, 0, own, out);
    expect(out.steer).toBeLessThan(0);
    expect(own).toEqual(input({ steer: 1, throttle: 1 }));
  });
  it('does nothing in the air, at a standstill, in reverse, spun out, being rescued, finished or drifting at a wall', () => {
    const cases: [string, (k: ReturnType<typeof heading>) => void][] = [
      ['in the air', (k) => void (k.grounded = false)],
      ['standstill', (k) => void ((k.speed = 0), (k.vel.x = k.vel.y = k.vel.z = 0))],
      ['reverse', (k) => void ((k.speed = -5), (k.vel.x *= -0.2), (k.vel.y *= -0.2), (k.vel.z *= -0.2))],
      ['spun out', (k) => void (k.spinT = 0.8)],
      ['rescue', (k) => void (k.respawnT = 0.5)],
      ['finished', (k) => void (k.finished = true)],
      ['drifting toward a wall', (k) => void (k.driftDir = 1)],
    ];
    for (const [name, set] of cases) {
      set(heading());
      helpSteer(world, 0, own, out);
      expect(out, name).toEqual(own);
    }
  });
  it('does nothing during the countdown or once the race is over', () => {
    const fresh = makeWorld(trackOf('megacity'), { karts: 1, laps: 1 });
    placeKart(fresh, 0, { s: 320, d: 6, angle: 0.4, speed: 24 });
    helpSteer(fresh, 0, own, out);
    expect(fresh.phase).toBe('countdown');
    expect(out).toEqual(own);
    skipCountdown(fresh);
    fresh.step();
    fresh.forceFinish();
    fresh.step();
    const k = placeKart(fresh, 0, { s: 320, d: 6, angle: 0.4, speed: 24 });
    k.finished = false;
    expect(fresh.phase).toBe('over');
    helpSteer(fresh, 0, own, out);
    expect(out).toEqual(own);
  });
  it('leaves a drift alone at a wall but not at a drop', () => {
    const track = trackOf('alien');
    const w = makeWorld(track, { karts: 1, speed: 'race' });
    skipCountdown(w);
    const { from } = openStretch('alien');
    const f = track.frameAt(0, from + 20, frame);
    const k = placeKart(w, 0, { s: from + 20, d: f.halfWidth - 1.5, angle: 0.25, speed: 22 });
    k.driftDir = 1;
    const drifting = input({ steer: 1, throttle: 1, drift: true });
    helpSteer(w, 0, drifting, out);
    expect(out.steer).toBeLessThan(1);
  });
});

describe('a road that is not the right way up', () => {
  /** The same banked, rising oval (with its open-edged stretch) turned over in space. */
  function turned(m: (p: Vec3Tuple) => Vec3Tuple): World {
    const def = bare(
      makeOvalDef('orbital', 'Oval', 'orbital', { straight: 150, radius: 42, halfWidth: 8, bank: 12 }),
    );
    const points = def.main.points.map((c) => ({ ...c, p: m(c.p), up: m([0, 1, 0]) }));
    const world = makeWorld({ ...def, main: { ...def.main, points } }, { karts: 1, speed: 'race' });
    skipCountdown(world);
    return world;
  }
  const c = Math.cos(0.7);
  const sn = Math.sin(0.7);
  const flat = turned((p) => p);
  const others: [string, World][] = [
    ['upside down', turned(([x, y, z]) => [-x, -y, z])],
    ['on its side', turned(([x, y, z]) => [-y, x, z])],
    ['tipped over at an odd angle', turned(([x, y, z]) => [x, y * c - z * sn, y * sn + z * c])],
  ];

  it('gets the same help whichever way up the road is: straights, banked turns and the open edge', () => {
    const own = input({ throttle: 1 });
    const a = input();
    const b = input();
    let corrected = 0;
    let braked = 0;
    const answer = (world: World, s: number, d: number, angle: number, speed: number, into: typeof a) => {
      const k = placeKart(world, 0, { s, d, angle, speed });
      k.steer = 0;
      k.yawRate = 0;
      helpSteer(world, 0, own, into);
    };
    for (let s = 3; s < flat.track.length; s += 11) {
      for (const d of [-6.5, -4, 0, 3, 6]) {
        for (const angle of [-0.5, -0.15, 0, 0.2, 0.45]) {
          for (const steer of [-1, 0, 1]) {
            own.steer = steer;
            const speed = 14 + ((s * 7) % 15);
            answer(flat, s, d, angle, speed, a);
            if (a.steer !== steer) corrected++;
            if (a.brake > 0) braked++;
            for (const [name, world] of others) {
              answer(world, s, d, angle, speed, b);
              const what = `${name}: s ${s} d ${d} angle ${angle} steer ${steer}`;
              expect(b.steer, what).toBeCloseTo(a.steer, 3);
              expect(b.throttle, what).toBeCloseTo(a.throttle, 3);
              expect(b.brake, what).toBeCloseTo(a.brake, 3);
            }
          }
        }
      }
    }
    expect(corrected).toBeGreaterThan(500);
    expect(braked).toBeGreaterThan(5);
  });

  it('drives the same lap upside down as the right way up', () => {
    const lap = (world: World) => {
      const drive = withHelp(thumbDriver(3));
      const out = input();
      const k = world.karts[0]!;
      let walls = 0;
      let falls = 0;
      for (let i = 0; i < seconds(45); i++) {
        drive(world, 0, out);
        world.setInput(0, out);
        world.step();
        for (const e of world.drainEvents()) {
          if (e.type === 'wallHit') walls++;
          else if (e.type === 'fall') falls++;
        }
      }
      return { walls, falls, progress: k.maxProgress };
    };
    const up = lap(turned((p) => p));
    const down = lap(turned(([x, y, z]) => [-x, -y, z]));
    console.log(`[turned over] right way up: ${JSON.stringify(up)} | upside down: ${JSON.stringify(down)}`);
    expect(down.falls).toBe(0);
    expect(up.falls).toBe(0);
    expect(down.walls).toBe(up.walls);
    expect(Math.abs(down.progress - up.progress)).toBeLessThan(3);
  });
});

describe('inside the ring of Halo Station', () => {
  const track = trackOf('orbital');
  const rb = track.main;
  /** A walled place on the main road, clear of hazards, where the road's up points as asked. */
  function place(up: (y: number) => boolean, samples = 24): number {
    for (let i = 10; i < rb.n - 30; i++) {
      let ok = true;
      for (let j = i - 2; j <= i + samples && ok; j++) {
        ok =
          up(rb.up[j * 3 + 1]!) &&
          rb.edgeL[j] === EDGE_WALL &&
          rb.edgeR[j] === EDGE_WALL &&
          rb.surface[j] === 0;
      }
      if (
        ok &&
        !track.features.some(
          (f) => f.ribbon === 0 && f.type !== 'boostPad' && Math.abs(f.s - i * rb.step) < 60,
        )
      )
        return i * rb.step;
    }
    return -1;
  }
  const places: [string, number][] = [
    ['upright', place((y) => y > 0.97)],
    ['on the wall of the ring', place((y) => Math.abs(y) < 0.4, 8)],
    ['upside down', place((y) => y < -0.85)],
  ];

  it('steers away from the wall the kart is heading for, whichever way up', () => {
    const world = makeWorld(track, { karts: 1, speed: 'race' });
    skipCountdown(world);
    const own = input({ throttle: 1 });
    const out = input();
    for (const [name, s] of places) {
      expect(s, name).toBeGreaterThanOrEqual(0);
      for (const side of [-1, 1]) {
        const k = placeKart(world, 0, { s, d: side * 5, angle: side * 0.3, speed: 25 });
        k.steer = 0;
        k.yawRate = 0;
        helpSteer(world, 0, own, out);
        expect(out.steer * side, `${name}, heading for the ${side < 0 ? 'left' : 'right'} wall`).toBeLessThan(
          -0.5,
        );
        expect(out.throttle).toBe(1);
        expect(out.brake).toBe(0);
      }
    }
  });

  it('keeps a wandering child off the walls there', () => {
    for (const [name, s] of places) {
      const off = driveStretch('orbital', thumbDriver(3), { s, speed: 24, seconds: 4 });
      const on = driveStretch('orbital', withHelp(thumbDriver(3)), { s, speed: 24, seconds: 4 });
      const hard = driveStretch(
        'orbital',
        withHelp((_w, _k, out) => void ((out.steer = 1), (out.throttle = 1))),
        { s, speed: 24, seconds: 2.5 },
      );
      console.log(
        `[ring] ${name} (s ${s.toFixed(0)}): child OFF walls ${off.wallHits} max |d| ${fmt(off.maxAbsD)} | ON walls ${on.wallHits} max |d| ${fmt(on.maxAbsD)} | full right lock ON walls ${hard.wallHits} max |d| ${fmt(hard.maxAbsD)}`,
      );
      expect(on.wallHits).toBe(0);
      expect(on.falls).toBe(0);
      expect(hard.wallHits).toBe(0);
    }
  });
});

describe('the machinery', () => {
  it('is deterministic: two runs of the same player give the same race', () => {
    const a = soloRun('alien', { driver: withHelp(thumbDriver(2)), laps: 2 });
    const b = soloRun('alien', { driver: withHelp(thumbDriver(2)), laps: 2 });
    expect(a.tally).toEqual(b.tally);
    expect(a.world.karts[0]!.pos).toEqual(b.world.karts[0]!.pos);
    expect(a.world.tick).toBe(b.world.tick);
  });
  it("never changes the player's own input", () => {
    const world = makeWorld(trackOf('megacity'), { karts: 1 });
    skipCountdown(world);
    const own = input();
    const out = input();
    const drive = thumbDriver(4);
    for (let i = 0; i < seconds(40); i++) {
      drive(world, 0, own);
      const before = { ...own };
      const result = helpSteer(world, 0, own, out);
      expect(result).toBe(out);
      expect(own).toEqual(before);
      world.setInput(0, out);
      world.step();
    }
  });
  it('allocates nothing per call: no literals, closures or `new` inside its functions', () => {
    const { pathname } = new URL('../src/sim/assist.ts', import.meta.url);
    const source: string = readFileSync(decodeURIComponent(pathname), 'utf8');
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .map((line) => line.replace(/\/\/.*$/, ''))
      .filter((line) => /^\s+\S/.test(line)); // module-level statements (scratch values) start at column 0
    const inside = code.join('\n');
    expect(inside).not.toMatch(/\bnew\b/);
    expect(inside).not.toMatch(/=>/);
    expect(inside).not.toMatch(/[=(,:?]\s*\[/);
    expect(inside).not.toMatch(/[=(,:?]\s*\{|return\s*\{/);
    expect(inside).not.toMatch(/\.\.\.|`/);
    expect(inside).not.toMatch(/\.(map|filter|slice|concat|push|forEach|reduce)\(/);
  });
});
