/**
 * Karts simulated on other devices, shown in the present (design §18.5).
 *
 * A snapshot says where a kart was a moment ago. Instead of drawing it there, we carry it forward
 * to now along the arc it was driving (its velocity turning at its yaw rate), and ease what is on
 * screen toward that prediction so corrections are smooth. Measured in docs/research/kart-design.md
 * §8: about 0.4 m off at 100 ms latency, against 7 m behind for the usual delayed interpolation.
 */
import { addScaled, copy, cross, dot, normalize, rotateAround, vec3, type Vec3 } from '@/core/math';
import { KF_GROUNDED, KF_SPIN, makeKartNetState, type IWorld, type KartNetState } from '@/core/sim';
import { MAX_KARTS } from '@/core/types';
import { DT } from '@/sim/tuning';
import type { KartSnapshot } from '../protocol';
import { NET } from '../tuning';

/** Fastest turn we will extrapolate, rad/s: a wild value must not fling a kart sideways. */
const MAX_YAW_RATE = 4;

interface Track {
  /** Newest snapshot seen. */
  time: number;
  state: KartNetState;
  /** What is on screen. */
  shownPos: Vec3;
  shownFwd: Vec3;
  shownAt: number;
  shown: boolean;
}

const inPlane = vec3();
const side = vec3();
const predPos = vec3();
const predVel = vec3();
const predFwd = vec3();
const out = makeKartNetState();

/** The yaw rate we extrapolate with: none in the air or mid-spin, and never a wild one. */
function turnRate(s: KartNetState): number {
  if ((s.flags & KF_GROUNDED) === 0 || (s.flags & KF_SPIN) !== 0) return 0;
  return Math.max(-MAX_YAW_RATE, Math.min(MAX_YAW_RATE, s.yawRate));
}

/**
 * Carries `s` forward by `t` seconds along a constant-turn arc about `up`.
 * Turning right (positive yaw rate) is a negative right-hand rotation about up.
 */
export function predictArc(s: KartNetState, t: number, up: Vec3, pos: Vec3, vel: Vec3, fwd: Vec3): void {
  const rate = -turnRate(s);
  const angle = rate * t;
  if (Math.abs(angle) < 1e-4) {
    addScaled(pos, s.pos, s.vel, t);
    copy(vel, s.vel);
    copy(fwd, s.fwd);
    return;
  }
  // Split the velocity into the part that turns (in the road plane) and the part along up.
  const along = dot(s.vel, up);
  addScaled(inPlane, s.vel, up, -along);
  cross(side, up, inPlane);
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  addScaled(pos, s.pos, inPlane, sin / rate);
  addScaled(pos, pos, side, (1 - cos) / rate);
  addScaled(pos, pos, up, along * t);
  rotateAround(vel, s.vel, up, angle);
  rotateAround(fwd, s.fwd, up, angle);
}

export class RemoteKarts {
  private tracks: (Track | undefined)[] = new Array<Track | undefined>(MAX_KARTS).fill(undefined);

  reset(): void {
    this.tracks.fill(undefined);
  }

  forget(kart: number): void {
    this.tracks[kart] = undefined;
  }

  /** Race time of the newest snapshot of a kart, or undefined. */
  latestTime(kart: number): number | undefined {
    return this.tracks[kart]?.time;
  }

  /** Takes a snapshot in. One older than the newest already seen is ignored. Returns whether it was used. */
  push(snap: KartSnapshot): boolean {
    const track = this.tracks[snap.kart];
    if (!track) {
      this.tracks[snap.kart] = {
        time: snap.time,
        state: snap.state,
        shownPos: vec3(),
        shownFwd: vec3(),
        shownAt: 0,
        shown: false,
      };
      return true;
    }
    if (snap.time <= track.time) return false;
    track.time = snap.time;
    track.state = snap.state;
    return true;
  }

  /** Moves every 'remote' kart that has a snapshot to where it should be after the coming step. */
  apply(world: IWorld): void {
    // The step about to run takes the owned karts to time + DT: remote karts must meet them there.
    const now = world.time + DT;
    const maxAhead = NET.maxExtrapolateMs / 1000;
    for (const kart of world.karts) {
      const track = this.tracks[kart.id];
      if (!track || kart.control !== 'remote') continue;
      const s = track.state;
      const age = now - track.time;
      const ahead = Math.max(0, Math.min(maxAhead, age));
      predictArc(s, ahead, kart.up, predPos, predVel, predFwd);
      // Nothing heard for too long: hold the kart where the prediction ran out.
      if (age > maxAhead) {
        predVel.x = 0;
        predVel.y = 0;
        predVel.z = 0;
      }

      const step = track.shown ? Math.max(0, Math.min(0.1, now - track.shownAt)) : 0;
      if (track.shown) {
        // Move with the kart first, then close part of the remaining gap: blending toward a
        // moving target without this would always trail behind it.
        addScaled(track.shownPos, track.shownPos, predVel, step);
        if (age <= maxAhead) rotateAround(track.shownFwd, track.shownFwd, kart.up, -turnRate(s) * step);
      }
      const gap = Math.hypot(
        predPos.x - track.shownPos.x,
        predPos.y - track.shownPos.y,
        predPos.z - track.shownPos.z,
      );
      if (!track.shown || gap > NET.snapDistance) {
        copy(track.shownPos, predPos);
        copy(track.shownFwd, predFwd);
      } else {
        const k = 1 - Math.exp(-NET.blendRate * step);
        track.shownPos.x += (predPos.x - track.shownPos.x) * k;
        track.shownPos.y += (predPos.y - track.shownPos.y) * k;
        track.shownPos.z += (predPos.z - track.shownPos.z) * k;
        track.shownFwd.x += (predFwd.x - track.shownFwd.x) * k;
        track.shownFwd.y += (predFwd.y - track.shownFwd.y) * k;
        track.shownFwd.z += (predFwd.z - track.shownFwd.z) * k;
        normalize(track.shownFwd, track.shownFwd);
        if (!(dot(track.shownFwd, track.shownFwd) > 0.5)) copy(track.shownFwd, predFwd);
      }
      track.shown = true;
      track.shownAt = now;

      copy(out.pos, track.shownPos);
      copy(out.vel, predVel);
      copy(out.fwd, track.shownFwd);
      out.steer = s.steer;
      out.yawRate = s.yawRate;
      // Ranking uses the corrected position too: carry progress forward at the kart's own pace.
      out.progress = s.progress + dot(s.vel, s.fwd) * (age > maxAhead ? maxAhead : ahead);
      out.flags = s.flags;
      out.driftTier = s.driftTier;
      out.item = s.item;
      out.lap = s.lap;
      out.ribbon = s.ribbon;
      world.applyRemoteKart(kart.id, out);
    }
  }
}
