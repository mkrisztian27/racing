import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { IWorld, KartState } from '@/core/sim';
import { buildTrack } from '@/sim/track/build';
import { createWorld } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';
import { PILOT_IDS } from '@/core/types';
import { kartPose, makePose, type Pose } from '../core/pose';
import { BASE_FOV, BOOST_FOV, MIN_HORIZONTAL_FOV, horizontalFov, verticalFovFor } from './fov';
import { BOOST_PULL_BACK, CHASE_BACK as MEDIUM_BACK, CHASE_UP as MEDIUM_UP, CHASE_SIZE, CameraRig, MIN_CLEARANCE, chaseOffset } from './rig';

// Kart 0 of the test world is Pix, on the light chassis; kart 3 is Nova, on the medium one.
const { back: CHASE_BACK, up: CHASE_UP } = chaseOffset('pix');

const track = buildTrack(makeOvalDef('megacity', 'Oval', 'megacity'));

function makeWorld(): IWorld {
  const karts = PILOT_IDS.map((pilot, i) => ({ id: i, seat: i, name: `K${i}`, pilot, human: i === 0, entrant: `e${i}`, upgrades: [] }));
  return createWorld({ raceId: 1, trackId: 'megacity', laps: 1, speed: 'race', cpu: 'normal', seed: 1, karts }, track);
}

function poses(world: IWorld): Pose[] {
  return world.karts.map((k) => kartPose(k, 1, makePose()));
}

function put(k: KartState, pos: [number, number, number], fwd: [number, number, number], up: [number, number, number]): void {
  k.pos = { x: pos[0], y: pos[1], z: pos[2] };
  k.prevPos = { ...k.pos };
  k.fwd = { x: fwd[0], y: fwd[1], z: fwd[2] };
  k.prevFwd = { ...k.fwd };
  k.up = { x: up[0], y: up[1], z: up[2] };
  k.prevUp = { ...k.up };
  k.vel = { x: 0, y: 0, z: 0 };
  k.speed = 0;
}

describe('field of view', () => {
  it('keeps the base field of view on a landscape screen', () => {
    expect(verticalFovFor(BASE_FOV, 16 / 9)).toBe(BASE_FOV);
  });

  it('widens the vertical field of view in portrait so the horizontal one stays at least 60 degrees', () => {
    const aspect = 390 / 664;
    const v = verticalFovFor(BASE_FOV, aspect);
    expect(v).toBeGreaterThan(BASE_FOV);
    expect(horizontalFov(v, aspect)).toBeGreaterThanOrEqual(MIN_HORIZONTAL_FOV - 1e-6);
  });
});

describe('CameraRig', () => {
  it('chases from behind and above in the kart frame (4.2 m and 1.9 m for a medium kart), with the kart up as camera up', () => {
    const world = makeWorld();
    const k = world.karts[0]!;
    put(k, [10, 5, -20], [1, 0, 0], [0, 0, 1]); // driving along +X on a wall whose "up" is +Z
    const camera = new PerspectiveCamera(70, 16 / 9, 0.3, 2000);
    const rig = new CameraRig();
    rig.update(camera, world, 0, poses(world), 1 / 60);
    expect(camera.position.x).toBeCloseTo(10 - CHASE_BACK, 4);
    expect(camera.position.y).toBeCloseTo(5, 4);
    expect(camera.position.z).toBeCloseTo(-20 + CHASE_UP, 4);
    expect(camera.up.z).toBeCloseTo(1, 5);
    // looking forward along the kart's heading
    expect(camera.getWorldDirection(new Vector3()).x).toBeGreaterThan(0.9);
  });

  it('works upside-down: the camera sits on the kart-up side, below it in world terms', () => {
    const world = makeWorld();
    const k = world.karts[0]!;
    put(k, [0, 40, 0], [0, 0, 1], [0, -1, 0]);
    const camera = new PerspectiveCamera(70, 16 / 9, 0.3, 2000);
    const rig = new CameraRig();
    for (let i = 0; i < 30; i++) rig.update(camera, world, 0, poses(world), 1 / 60);
    expect(camera.position.y).toBeCloseTo(40 - CHASE_UP, 3);
    expect(camera.position.z).toBeCloseTo(-CHASE_BACK, 3);
    expect(camera.up.y).toBeCloseTo(-1, 4);
    // the camera's own up axis points down in world space: the road stays at the bottom of the screen
    const screenUp = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    expect(screenUp.y).toBeLessThan(-0.9);
  });

  it('turns around when the kart suddenly faces the opposite way', () => {
    const world = makeWorld();
    const k = world.karts[0]!;
    put(k, [0, 0, 0], [0, 0, -1], [0, 1, 0]);
    const camera = new PerspectiveCamera(70, 16 / 9, 0.3, 2000);
    const rig = new CameraRig();
    rig.update(camera, world, 0, poses(world), 1 / 60);
    put(k, [0, 0, 0], [0, 0, 1], [0, 1, 0]);
    for (let i = 0; i < 60; i++) rig.update(camera, world, 0, poses(world), 1 / 60);
    expect(camera.getWorldDirection(new Vector3()).z).toBeGreaterThan(0.95);
    expect(camera.position.z).toBeLessThan(-CHASE_BACK + 0.2);
  });

  it('looks back from in front of the kart', () => {
    const world = makeWorld();
    const k = world.karts[0]!;
    put(k, [0, 0, 0], [0, 0, -1], [0, 1, 0]);
    const camera = new PerspectiveCamera(70, 16 / 9, 0.3, 2000);
    const rig = new CameraRig();
    rig.setMode('lookBack');
    rig.update(camera, world, 0, poses(world), 1 / 60);
    expect(camera.position.z).toBeCloseTo(-CHASE_BACK, 4);
    expect(camera.getWorldDirection(new Vector3()).z).toBeGreaterThan(0.9);
  });

  it('widens the field of view from 62 to 69 while boosting', () => {
    const world = makeWorld();
    const k = world.karts[0]!;
    const camera = new PerspectiveCamera(70, 16 / 9, 0.3, 2000);
    const rig = new CameraRig();
    rig.update(camera, world, 0, poses(world), 1 / 60);
    expect(camera.fov).toBeCloseTo(BASE_FOV, 3);
    k.boostT = 1;
    for (let i = 0; i < 180; i++) rig.update(camera, world, 0, poses(world), 1 / 60);
    expect(camera.fov).toBeGreaterThan(BOOST_FOV - 0.5);
    expect(camera.fov).toBeLessThanOrEqual(BOOST_FOV);
  });

  /** A kart standing at the origin facing -Z, seen by a settled chase camera of the given size. */
  function framed(width: number, height: number, boosting = false): { camera: PerspectiveCamera; at: (x: number, y: number, z: number) => Vector3 } {
    const world = makeWorld();
    const k = world.karts[3]!;
    put(k, [0, 0, 0], [0, 0, -1], [0, 1, 0]);
    k.boostT = boosting ? 5 : 0;
    const camera = new PerspectiveCamera(BASE_FOV, width / height, 0.3, 2000);
    const rig = new CameraRig();
    for (let i = 0; i < 240; i++) rig.update(camera, world, 3, poses(world), 1 / 60);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    return { camera, at: (x, y, z) => new Vector3(x, y, z).project(camera) };
  }

  it('shows the kart at about a fifth of a laptop screen, with the horizon 40% down', () => {
    for (const pilot of PILOT_IDS) expect(chaseOffset(pilot).up).toBeGreaterThan(MIN_CLEARANCE + 0.15);
    // a heavy kart is seen from farther back, a light one from nearer: each fills a similar share
    expect(chaseOffset('rook').back).toBeGreaterThan(chaseOffset('nova').back);
    expect(chaseOffset('pix').back).toBeLessThan(chaseOffset('nova').back);
    expect(CHASE_SIZE.medium).toBe(1);
    expect(chaseOffset('nova')).toEqual({ back: MEDIUM_BACK, up: MEDIUM_UP });
    const { at } = framed(1280, 720);
    // the tail of a kart: 1.6 m wide, 1.1 m behind the kart's centre
    const share = (at(0.8, 0.5, 1.1).x - at(-0.8, 0.5, 1.1).x) / 2;
    // (the widest box a kart could fill; the bodies as drawn are a little narrower than that)
    expect(share).toBeGreaterThan(0.19);
    expect(share).toBeLessThan(0.235);
    // the road far ahead: the horizon, as a share of the screen height from the top
    const horizon = (1 - at(0, 0, -5000).y) / 2;
    expect(horizon).toBeGreaterThan(0.36);
    expect(horizon).toBeLessThan(0.44);
    // the whole kart, pilot included, sits below the upper third and clear of the bottom edge
    expect(at(0, 1.7, 0).y).toBeLessThan(0.3);
    expect(at(0, 0, 1.3).y).toBeGreaterThan(-0.8);
  });

  it('keeps the whole kart in view on a phone, upright and sideways, boosting or not', () => {
    for (const [w, h] of [[390, 664], [750, 340], [1280, 720]] as const) {
      for (const boosting of [false, true]) {
        const { at } = framed(w, h, boosting);
        for (const x of [-0.95, 0.95]) {
          for (const [y, z] of [[0, 1.35], [0, -1.35], [1.8, 0.3]] as const) {
            const p = at(x, y, z);
            expect(Math.abs(p.x)).toBeLessThan(0.9);
            expect(Math.abs(p.y)).toBeLessThan(0.9);
          }
        }
      }
    }
  });

  it('pulls back on a boost, so the kart shrinks a little instead of the flame hiding it', () => {
    const rest = framed(1280, 720);
    const boost = framed(1280, 720, true);
    expect(boost.camera.position.z).toBeCloseTo(MEDIUM_BACK + BOOST_PULL_BACK, 2);
    const width = (f: typeof rest): number => f.at(0.8, 0.5, 1.1).x - f.at(-0.8, 0.5, 1.1).x;
    expect(width(boost)).toBeLessThan(width(rest));
    // it keeps about three quarters of its width: a boost must not shrink the hero by a third
    expect(width(boost)).toBeGreaterThan(width(rest) * 0.72);
  });

  it('shakes on a hit, and not at all with reduced motion', () => {
    const still = (reduced: boolean): number => {
      const world = makeWorld();
      const camera = new PerspectiveCamera(70, 16 / 9, 0.3, 2000);
      const rig = new CameraRig();
      rig.reducedMotion = reduced;
      rig.update(camera, world, 0, poses(world), 1 / 60);
      const before = camera.quaternion.clone();
      rig.addTrauma(0.6);
      rig.update(camera, world, 0, poses(world), 1 / 60);
      return before.angleTo(camera.quaternion);
    };
    expect(still(false)).toBeGreaterThan(0.001);
    expect(still(true)).toBeLessThan(1e-6);
  });

  it('spectate follows the leader and never produces a non-finite camera in any mode', () => {
    const world = makeWorld();
    const camera = new PerspectiveCamera(70, 16 / 9, 0.3, 2000);
    const rig = new CameraRig();
    for (const mode of ['intro', 'chase', 'finish', 'spectate', 'lookBack'] as const) {
      rig.setMode(mode);
      for (let i = 0; i < 240; i++) {
        world.step();
        rig.update(camera, world, 3, poses(world), 1 / 60);
        const p = camera.position;
        expect(Number.isFinite(p.x + p.y + p.z + camera.quaternion.w)).toBe(true);
      }
      if (mode === 'spectate') expect(rig.targetKart).toBe(CameraRig.leader(world));
    }
    expect(world.karts[CameraRig.leader(world)]!.rank).toBe(1);
  });
});
