import { describe, expect, it } from 'vitest';
import type { InputState } from '@/core/input';
import { clamp, cross, dot, sub, vec3 } from '@/core/math';
import type { SimEvent } from '@/core/sim';
import { EDGE_JUNCTION, makeTrackPos, type TrackDef } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { BOOST, KART, TOP_SPEED } from '@/sim/tuning';
import type { World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';
import { bare, input, makeWorld, placeKart, run, seconds, skipCountdown } from './helpers/bot';

/** A flat oval with a shortcut across the infield of its north turn. */
function shortcutDef(): TrackDef {
  const def = bare(
    makeOvalDef('megacity', 'Shortcut', 'megacity', {
      straight: 160,
      radius: 45,
      halfWidth: 8,
      bank: 0,
      rise: 0,
    }),
  );
  return {
    ...def,
    main: { points: def.main.points },
    branches: [
      {
        id: 'cut',
        from: { tag: 'boxes1' },
        to: { tag: 'hazards' },
        points: [
          { p: [3, 0, -12], w: 5 },
          { p: [4, 0, -30] },
          { p: [16, 0, -62] },
          { p: [45, 0, -80] },
          { p: [74, 0, -62] },
          { p: [86, 0, -30] },
          { p: [87, 0, -12] },
        ],
      },
    ],
  };
}

const track = buildTrack(shortcutDef());
const aim = vec3();
const to = vec3();
const right = vec3();
const tp = makeTrackPos();

/** Steers along the shortcut's centre line, wherever the kart currently is tracked. */
function followBranch(world: World, out: InputState): InputState {
  const k = world.karts[0]!;
  world.track.locate(1, k.at.ribbon === 1 ? k.at.s : 0, k.pos, tp, 60);
  world.track.toWorld(1, Math.min(tp.s + 12, world.track.ribbons[1]!.length), 0, 0, aim);
  sub(to, aim, k.pos);
  cross(right, k.fwd, k.up);
  out.steer = clamp(Math.atan2(dot(to, right), dot(to, k.fwd)) * 2.5, -1, 1);
  out.throttle = k.speed > 19 ? 0 : 1;
  return out;
}

describe('junctions and shortcuts', () => {
  it('builds the shortcut with junction edges on the main road', () => {
    expect(track.ribbons).toHaveLength(2);
    expect(track.main.links.length).toBe(2);
    expect(Array.from(track.main.edgeR).filter((e) => e === EDGE_JUNCTION).length).toBeGreaterThan(4);
  });

  it('lets a kart drive off the main road onto the shortcut and back, with progress staying one number', () => {
    const world = skipCountdown(makeWorld(track));
    const from = track.main.links[0]!.from;
    const k = placeKart(world, 0, { s: from - 20, d: 3, speed: 18 });
    const inp = input();
    const events: SimEvent[] = [];
    const ribbons: number[] = [];
    let lastProgress = -Infinity;
    let backwards = 0;
    for (let i = 0; i < seconds(16); i++) {
      world.setInput(0, followBranch(world, inp));
      events.push(...run(world, 1));
      if (ribbons[ribbons.length - 1] !== k.at.ribbon) ribbons.push(k.at.ribbon);
      if (k.progress < lastProgress - 0.5) backwards++;
      lastProgress = k.progress;
      if (ribbons.length === 3) break;
    }
    expect(ribbons).toEqual([0, 1, 0]);
    expect(events.filter((e) => e.type === 'fall')).toHaveLength(0);
    expect(events.filter((e) => e.type === 'wallHit')).toHaveLength(0);
    expect(backwards).toBe(0);
    expect(k.grounded).toBe(true);
    // back on the main road beyond the turn the shortcut cuts
    expect(k.at.s).toBeGreaterThan(track.ribbons[1]!.mainTo - 30);
    expect(k.speed).toBeGreaterThan(10);
  });

  it('stops a kart that leaves the shortcut where nothing connects, and never loses it', () => {
    const world = skipCountdown(makeWorld(track));
    const branch = track.ribbons[1]!;
    // in the middle of the shortcut, pointing straight at its wall
    const k = world.karts[0]!;
    track.toWorld(1, branch.length / 2, 0, 0, k.pos);
    k.at.ribbon = 1;
    k.at.s = branch.length / 2;
    k.at.d = 0;
    k.at.h = 0;
    k.vel.x = 0;
    k.vel.y = 0;
    k.vel.z = -TOP_SPEED.race;
    k.fwd.x = 0;
    k.fwd.y = 0;
    k.fwd.z = -1;
    world.setInput(0, input({ throttle: 1 }));
    const events = run(world, seconds(2));
    expect(events.filter((e) => e.type === 'wallHit').length).toBeGreaterThan(0);
    expect(events.filter((e) => e.type === 'fall')).toHaveLength(0);
    expect(k.at.ribbon).toBe(1);
    expect(Math.abs(k.at.d)).toBeLessThanOrEqual(5 - KART.radius + 1e-3);
    expect(k.grounded).toBe(true);
  });

  it('hands a warping kart over to the main road where the shortcut meets it, without a jump', () => {
    const world = skipCountdown(makeWorld(track));
    const branch = track.ribbons[1]!;
    const k = world.karts[0]!;
    track.toWorld(1, branch.length - 30, 0, 0, k.pos);
    k.at.ribbon = 1;
    k.at.s = branch.length - 30;
    k.at.d = 0;
    k.at.h = 0;
    k.warpT = 2;
    world.setInput(0, input());
    const perTick = (BOOST.warp * TOP_SPEED.race) / 60;
    const last = vec3();
    let furthest = 0;
    let handedOver = false;
    for (let i = 0; i < seconds(1.5); i++) {
      last.x = k.pos.x;
      last.y = k.pos.y;
      last.z = k.pos.z;
      run(world, 1);
      sub(to, k.pos, last);
      furthest = Math.max(furthest, Math.hypot(to.x, to.y, to.z));
      if (k.at.ribbon === 0) handedOver = true;
    }
    expect(handedOver).toBe(true);
    expect(furthest).toBeLessThan(perTick * 1.5);
    // and it is on the main road past the junction, easing back to the centre line
    expect(k.at.s).toBeGreaterThan(track.sOf({ tag: 'hazards' }));
    expect(Math.abs(k.at.d)).toBeLessThan(3);
  });
});
