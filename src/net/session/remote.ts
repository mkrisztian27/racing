/**
 * Karts simulated on other devices, shown in the present (design §18.5).
 *
 * A snapshot says where a kart was a moment ago. Instead of drawing it there, we carry it forward
 * to now the way the driving model would (predict.ts), keep the result on the road (a kart we
 * cannot hear must not be drawn through a wall), and ease what is on screen toward that prediction
 * so corrections are smooth. Where the kart's own device moves it in a way no prediction can follow
 * — the rescue flight back to the track — the picture jumps instead of easing.
 */
import { addScaled, copy, dot, normalize, rotateAround, vec3, wrapDelta, type Vec3 } from '@/core/math';
import { KF_GROUNDED, KF_RESPAWN, makeKartNetState, type IWorld, type KartNetState } from '@/core/sim';
import { makeFrame, makeTrackPos, type TrackPos, type TrackRuntime } from '@/core/track';
import { MAX_KARTS } from '@/core/types';
import { DT, KART } from '@/sim/tuning';
import type { KartSnapshot } from '../protocol';
import { NET } from '../tuning';
import { makeMotion, predictMotion, turnRate } from './predict';
import { keepOnRoad } from './road';

/** Test hook: what the replication did with the snapshots it was given. */
export interface RemoteProbe {
  /** A snapshot older than the newest one already seen arrived, and was dropped. */
  stale?(kart: number, stamp: number): void;
  /** A remote kart was moved this tick, from the snapshot with this stamp. */
  applied?(kart: number, stamp: number): void;
}

/** Snapshots of a rescue flight further apart than this (s) say nothing about its speed. */
const CARRY_GAP = 0.25;
/** A rescue flight is carried forward at its measured speed for at most this long (s). */
const CARRY_AHEAD = 0.15;
/** Consecutive snapshots closer than this (m) are located by searching near the last one. */
const NEAR = 30;
/** Progress never runs further than this (m) from the snapshot's own: a bad track search must not reorder the race. */
const MAX_PROGRESS_DRIFT = 80;

interface Track {
  /** Newest snapshot seen. */
  time: number;
  state: KartNetState;
  /** Where that snapshot is on the track (found when it is first used). */
  at: TrackPos;
  located: boolean;
  /** The position `at` was last found for: the place to start looking for the next one. */
  hint: Vec3;
  hinted: boolean;
  /** A rescue flight reports no velocity: this is its speed measured between two snapshots. */
  carryVel: Vec3;
  /** What is on screen, and where that is on the track. */
  shownPos: Vec3;
  shownFwd: Vec3;
  here: TrackPos;
  shownAt: number;
  shown: boolean;
  /** Flags of the snapshot that what is on screen was last taken from. */
  shownFlags: number;
}

const frame = makeFrame();
const pred = makeMotion();
const out = makeKartNetState();

function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Finds a snapshot's place on the track, on the ribbon its owner says it is driving on. */
function locateSnapshot(track: TrackRuntime, t: Track): void {
  const s = t.state;
  const ribbon = track.ribbons[s.ribbon] ? s.ribbon : 0;
  if (t.hinted && t.at.ribbon === ribbon && distance(t.hint, s.pos) < NEAR) {
    track.locate(ribbon, t.at.s, s.pos, t.at, 20);
  } else {
    // Nothing to go by (first snapshot, a jump, another ribbon): look along the whole ribbon.
    track.locate(ribbon, 0, s.pos, t.at, track.ribbons[ribbon]!.n);
  }
  copy(t.hint, s.pos);
  t.hinted = true;
  t.located = true;
}

export class RemoteKarts {
  private tracks: (Track | undefined)[] = new Array<Track | undefined>(MAX_KARTS).fill(undefined);

  constructor(private readonly probe: RemoteProbe | null = null) {}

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
        at: makeTrackPos(),
        located: false,
        hint: vec3(),
        hinted: false,
        carryVel: vec3(),
        shownPos: vec3(),
        shownFwd: vec3(),
        here: makeTrackPos(),
        shownAt: 0,
        shown: false,
        shownFlags: 0,
      };
      return true;
    }
    if (snap.time <= track.time) {
      this.probe?.stale?.(snap.kart, snap.time);
      return false;
    }
    const gap = snap.time - track.time;
    const carried = (snap.state.flags & track.state.flags & KF_RESPAWN) !== 0 && gap <= CARRY_GAP;
    if (carried) {
      track.carryVel.x = (snap.state.pos.x - track.state.pos.x) / gap;
      track.carryVel.y = (snap.state.pos.y - track.state.pos.y) / gap;
      track.carryVel.z = (snap.state.pos.z - track.state.pos.z) / gap;
    } else {
      track.carryVel.x = track.carryVel.y = track.carryVel.z = 0;
    }
    track.time = snap.time;
    track.state = snap.state;
    track.located = false;
    return true;
  }

  /** Moves every 'remote' kart that has a snapshot to where it should be after the coming step. */
  apply(world: IWorld): void {
    // The step about to run takes the owned karts to time + DT: remote karts must meet them there.
    const now = world.time + DT;
    const maxAhead = NET.maxExtrapolateMs / 1000;
    const track = world.track;
    for (const kart of world.karts) {
      const t = this.tracks[kart.id];
      if (!t || kart.control !== 'remote') continue;
      const s = t.state;
      if (!t.located) locateSnapshot(track, t);
      const f = track.frameAt(t.at.ribbon, t.at.s, frame);
      const age = now - t.time;
      const ahead = Math.max(0, Math.min(maxAhead, age));
      const carried = (s.flags & KF_RESPAWN) !== 0;
      if (carried) {
        // The rescue drone has the kart: its own device moves it along a path we do not know.
        const lead = Math.min(ahead, CARRY_AHEAD);
        addScaled(pred.pos, s.pos, t.carryVel, lead);
        if (ahead <= CARRY_AHEAD) copy(pred.vel, t.carryVel);
        else pred.vel.x = pred.vel.y = pred.vel.z = 0;
        copy(pred.fwd, s.fwd);
      } else {
        predictMotion(s, ahead, f.n, f.gravity, pred);
      }
      // Nothing heard for too long: hold the kart where the prediction ran out.
      if (age > maxAhead) pred.vel.x = pred.vel.y = pred.vel.z = 0;

      const step = t.shown ? Math.max(0, Math.min(0.1, now - t.shownAt)) : 0;
      if (t.shown) {
        // Move with the kart first, then close part of the remaining gap: blending toward a
        // moving target without this would always trail behind it.
        addScaled(t.shownPos, t.shownPos, pred.vel, step);
        if (age <= maxAhead && !carried) rotateAround(t.shownFwd, t.shownFwd, f.n, -turnRate(s) * step);
      }
      // Picked up by the drone, or just set down by it: the kart is somewhere else now.
      const moved = ((t.shownFlags ^ s.flags) & KF_RESPAWN) !== 0;
      const snap = !t.shown || moved || distance(pred.pos, t.shownPos) > NET.snapDistance;
      if (snap) {
        copy(t.shownPos, pred.pos);
        copy(t.shownFwd, pred.fwd);
        t.here.ribbon = t.at.ribbon;
        t.here.s = t.at.s;
      } else {
        const k = 1 - Math.exp(-NET.blendRate * step);
        t.shownPos.x += (pred.pos.x - t.shownPos.x) * k;
        t.shownPos.y += (pred.pos.y - t.shownPos.y) * k;
        t.shownPos.z += (pred.pos.z - t.shownPos.z) * k;
        t.shownFwd.x += (pred.fwd.x - t.shownFwd.x) * k;
        t.shownFwd.y += (pred.fwd.y - t.shownFwd.y) * k;
        t.shownFwd.z += (pred.fwd.z - t.shownFwd.z) * k;
        normalize(t.shownFwd, t.shownFwd);
        if (!(dot(t.shownFwd, t.shownFwd) > 0.5)) copy(t.shownFwd, pred.fwd);
      }
      t.shown = true;
      t.shownAt = now;
      t.shownFlags = s.flags;

      // Ranking uses the corrected position too: progress moves with the kart along the track.
      out.progress = s.progress;
      if (!carried) {
        keepOnRoad(track, t.shownPos, pred.vel, t.here, {
          walls: t.at.d <= f.halfWidth + f.shoulderR && -t.at.d <= f.halfWidth + f.shoulderL,
          grounded: (s.flags & KF_GROUNDED) !== 0,
          fromAbove: t.at.h > -KART.captureDepth,
          window: snap ? 24 : 8,
        });
        const along = wrapDelta(
          track.mainS(t.here.ribbon, t.here.s) - track.mainS(t.at.ribbon, t.at.s),
          track.length,
        );
        if (Math.abs(along) < MAX_PROGRESS_DRIFT) out.progress += along;
      }

      copy(out.pos, t.shownPos);
      copy(out.vel, pred.vel);
      copy(out.fwd, t.shownFwd);
      out.steer = s.steer;
      out.yawRate = s.yawRate;
      out.flags = s.flags;
      out.driftTier = s.driftTier;
      out.item = s.item;
      out.lap = s.lap;
      out.ribbon = s.ribbon;
      world.applyRemoteKart(kart.id, out);
      this.probe?.applied?.(kart.id, t.time);
    }
  }
}
