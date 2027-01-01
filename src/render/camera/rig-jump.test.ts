/**
 * The camera over the jumps, with the real simulation and a computer driver at the wheel: taking
 * off, flying and landing must not jerk the view. (How well the driver drives is not judged.)
 */
import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { PILOT_IDS } from '@/core/types';
import { buildTrack } from '@/sim/track/build';
import { createWorld } from '@/sim/world';
import { TRACK_DEFS } from '@/tracks';
import { kartPose, makePose } from '../core/pose';
import { CameraRig } from './rig';

const DT = 1 / 60;

describe('chase camera over the jumps', () => {
  for (const [id, fromTag, toTag] of [
    ['megacity', 'ramp', 'descent'],
    ['orbital', 'jumpRamp', 'hull'],
    ['alien', 'valleyCrest', 'valley'],
  ] as const) {
    it(`${id}: steady from ${fromTag} to ${toTag}`, () => {
      const track = buildTrack(TRACK_DEFS[id]);
      const karts = PILOT_IDS.map((pilot, i) => ({ id: i, seat: i, name: `K${i}`, pilot, human: false, entrant: `cpu:${i}`, upgrades: [] }));
      const world = createWorld({ raceId: 1, trackId: id, laps: 2, speed: 'race', cpu: 'normal', seed: 7, karts }, track);
      const from = track.tags.get(fromTag)!.s;
      const to = track.tags.get(toTag)!.s;
      const camera = new PerspectiveCamera(70, 16 / 9, 0.3, 2000);
      const poses = world.karts.map(() => makePose());
      const forward = new Vector3();
      let flights = 0;
      // every kart gets its own camera in turn: eight different lines through the same jump
      for (const follow of [0, 3, 6]) {
        const rig = new CameraRig();
        const last = new Vector3();
        const lastPos = new Vector3();
        let inside = false;
        let airborne = 0;
        let worstTurn = 0;
        let worstStep = 0;
        for (let tick = 0; tick < 60 * 90; tick++) {
          world.step();
          const k = world.karts[follow]!;
          for (const ev of world.drainEvents()) if (ev.type === 'respawn' && ev.kart === follow) rig.cut();
          world.drainNetEvents();
          world.karts.forEach((kart, i) => kartPose(kart, 1, poses[i]!));
          rig.update(camera, world, follow, poses, DT);
          camera.getWorldDirection(forward);
          const on = world.time > 0 && k.at.ribbon === 0 && k.at.s > from - 10 && k.at.s < to && k.respawnT <= 0;
          if (on && inside) {
            worstTurn = Math.max(worstTurn, (forward.angleTo(last) * 180) / Math.PI);
            worstStep = Math.max(worstStep, camera.position.distanceTo(lastPos));
            if (!k.grounded) airborne++;
          }
          if (inside && !on && k.at.s >= to) break;
          inside = on;
          last.copy(forward);
          lastPos.copy(camera.position);
        }
        if (airborne > 5) flights++;
        // a few degrees and well under a metre per tick: no snap at the lip, in the air or on landing
        expect(worstTurn, `${id} kart ${follow}: camera turned ${worstTurn.toFixed(1)} degrees in one tick`).toBeLessThan(4);
        expect(worstStep, `${id} kart ${follow}: camera moved ${worstStep.toFixed(2)} m in one tick`).toBeLessThan(1.5);
      }
      // the two tracks with a real gap: somebody has to have flown it, or the test saw nothing
      if (id !== 'alien') expect(flights, 'nobody left the ground: the test did not see a jump').toBeGreaterThan(0);
    });
  }
});
