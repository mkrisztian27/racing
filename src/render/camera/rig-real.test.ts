/**
 * The camera on the three real layouts. A kart is put on rails (gliding along a ribbon at racing
 * speed, as the render preview does) so the result does not depend on anybody's driving, and the
 * camera is checked every tick of a whole lap: the right way up in the road's own frame, above
 * the surface, inside the walls, never spinning, the kart always in view.
 */
import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { IWorld, KartState } from '@/core/sim';
import { EDGE_WALL, makeFrame, makeTrackPos, type TrackRuntime } from '@/core/track';
import { PILOT_IDS } from '@/core/types';
import { buildTrack } from '@/sim/track/build';
import { createWorld } from '@/sim/world';
import { TRACK_DEFS } from '@/tracks';
import { kartPose, makePose } from '../core/pose';
import { CameraRig } from './rig';

const DT = 1 / 60;
const SPEED = 27;
const tracks = Object.values(TRACK_DEFS).map((def) => buildTrack(def));

function makeWorld(track: TrackRuntime): IWorld {
  const karts = PILOT_IDS.map((pilot, i) => ({ id: i, seat: i, name: `K${i}`, pilot, human: i === 0, entrant: `e${i}`, upgrades: [] }));
  return createWorld({ raceId: 1, trackId: track.def.id, laps: 1, speed: 'race', cpu: 'normal', seed: 1, karts }, track);
}

function onRail(track: TrackRuntime, k: KartState, ribbon: number, s: number, d: number): void {
  const rb = track.ribbons[ribbon]!;
  const at = rb.closed ? ((s % rb.length) + rb.length) % rb.length : Math.min(rb.length, Math.max(0, s));
  const f = track.frameAt(ribbon, at, makeFrame());
  k.prevPos = { ...k.pos };
  k.prevFwd = { ...k.fwd };
  k.prevUp = { ...k.up };
  k.pos = { x: f.p.x + f.r.x * d, y: f.p.y + f.r.y * d, z: f.p.z + f.r.z * d };
  k.fwd = { ...f.t };
  k.up = { ...f.n };
  k.vel = { x: f.t.x * SPEED, y: f.t.y * SPEED, z: f.t.z * SPEED };
  k.speed = SPEED;
  k.at = { ribbon, s: at, d, h: 0 };
  k.grounded = true;
}

interface Worst {
  upDot: number;
  height: number;
  outside: number;
  turn: number;
  roll: number;
  offScreen: number;
  where: Record<string, string>;
}

/** Glides kart 0 along a ribbon at lateral offset `side`·(half-width − 1.6 m) and records the worst the camera did. */
function glide(track: TrackRuntime, ribbon: number, side: -1 | 0 | 1): Worst {
  const world = makeWorld(track);
  const k = world.karts[0]!;
  const rb = track.ribbons[ribbon]!;
  const camera = new PerspectiveCamera(70, 16 / 9, 0.3, 2000);
  const rig = new CameraRig();
  const poses = world.karts.map(() => makePose());
  const f = makeFrame();
  const at = makeTrackPos();
  const forward = new Vector3();
  const lastForward = new Vector3();
  const up = new Vector3();
  const lastUp = new Vector3();
  const ndc = new Vector3();
  const worst: Worst = { upDot: 1, height: Infinity, outside: -Infinity, turn: 0, roll: 0, offScreen: 0, where: {} };
  const note = (key: keyof Omit<Worst, 'where'>, value: number, better: (a: number, b: number) => boolean, s: number): void => {
    if (better(worst[key], value)) return;
    worst[key] = value;
    worst.where[key] = `s=${s.toFixed(0)}`;
  };
  const start = rb.closed ? 0 : 2;
  const end = rb.closed ? rb.length : rb.length - 2;
  const offset = (s: number): number => side * Math.max(0, track.frameAt(ribbon, s, f).halfWidth - 1.6);
  onRail(track, k, ribbon, start, offset(start));
  onRail(track, k, ribbon, start, offset(start));
  let first = true;
  for (let s = start; s < end; s += SPEED * DT) {
    onRail(track, k, ribbon, s, offset(s));
    world.karts.forEach((kart, i) => kartPose(kart, 1, poses[i]!));
    rig.update(camera, world, 0, poses, DT);
    camera.updateMatrixWorld();

    track.frameAt(ribbon, k.at.s, f);
    camera.getWorldDirection(forward);
    up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    note('upDot', up.x * f.n.x + up.y * f.n.y + up.z * f.n.z, (a, b) => a <= b, s);
    if (!first) {
      note('turn', (forward.angleTo(lastForward) * 180) / Math.PI, (a, b) => a >= b, s);
      note('roll', (up.angleTo(lastUp) * 180) / Math.PI, (a, b) => a >= b, s);
    }
    lastForward.copy(forward);
    lastUp.copy(up);
    first = false;

    // where the camera itself is over the road
    track.locate(ribbon, k.at.s, { x: camera.position.x, y: camera.position.y, z: camera.position.z }, at, 12);
    track.frameAt(ribbon, at.s, f);
    note('height', at.h, (a, b) => a <= b, s);
    if (at.d < 0 ? f.edgeL === EDGE_WALL : f.edgeR === EDGE_WALL) note('outside', Math.abs(at.d) - f.halfWidth, (a, b) => a >= b, s);

    ndc.set(k.pos.x, k.pos.y, k.pos.z).project(camera);
    note('offScreen', Math.max(Math.abs(ndc.x), Math.abs(ndc.y), ndc.z > 1 ? 9 : 0), (a, b) => a >= b, s);
  }
  return worst;
}

describe('chase camera on the real tracks', () => {
  for (const track of tracks) {
    for (const side of [0, -1, 1] as const) {
      it(`${track.def.id}: a whole lap ${side === 0 ? 'down the middle' : side < 0 ? 'along the left wall' : 'along the right wall'}`, () => {
        const w = glide(track, 0, side);
        const report = JSON.stringify(w);
        // the right way up in the ROAD's frame all the way round, also upside-down inside the ring
        expect(w.upDot, report).toBeGreaterThan(0.9);
        // above the road, never under it or skimming it
        expect(w.height, report).toBeGreaterThan(1.5);
        // inside the walls (they may be the shell of a tunnel or a glass tube)
        expect(w.outside, report).toBeLessThan(-0.4);
        // no flips and no snaps: at most a few degrees per tick
        expect(w.turn, report).toBeLessThan(3);
        expect(w.roll, report).toBeLessThan(3);
        expect(w.offScreen, report).toBeLessThan(0.8);
      });
    }
    for (const rb of track.ribbons.slice(1)) {
      for (const side of [0, -1, 1] as const) {
        it(`${track.def.id}: through the ${rb.id} shortcut ${side === 0 ? 'down the middle' : side < 0 ? 'along the left wall' : 'along the right wall'}`, () => {
          const w = glide(track, rb.index, side);
          const report = JSON.stringify(w);
          expect(w.upDot, report).toBeGreaterThan(0.9);
          expect(w.height, report).toBeGreaterThan(1.5);
          expect(w.outside, report).toBeLessThan(-0.4);
          expect(w.turn, report).toBeLessThan(3);
          expect(w.offScreen, report).toBeLessThan(0.8);
        });
      }
    }
  }

  it('turns all the way over inside the ring of Halo Station', () => {
    const halo = tracks.find((t) => t.def.id === 'orbital')!;
    const top = halo.frameAt(0, halo.tags.get('ringTop')!.s, makeFrame());
    expect(top.n.y).toBeLessThan(-0.9); // the layout really is upside-down there
  });
});
