/**
 * Where a kart will be a moment after a snapshot of it was taken, if its driver keeps doing what
 * they were doing (design §18.5). It takes the same steps as the driving model does each tick
 * (sim/kart/drive.ts) with the steering and the speed held: the heading keeps turning at the yaw
 * rate, and the direction of travel swings round to the heading at the grip rate. A kart in a
 * steady turn therefore follows its circle, and one that is sliding (after a bump, into or out of a
 * drift) straightens out the way it will on its own device. In the air it falls.
 */
import { addScaled, cross, dot, length, lengthSq, normalize, scale, vec3, type Vec3 } from '@/core/math';
import { KF_DRIFT_L, KF_DRIFT_R, KF_GROUNDED, type KartNetState } from '@/core/sim';
import { DRIFT, DT, KART } from '@/sim/tuning';

export interface Motion {
  pos: Vec3;
  vel: Vec3;
  fwd: Vec3;
}

export function makeMotion(): Motion {
  return { pos: vec3(), vel: vec3(), fwd: vec3(0, 0, -1) };
}

/** Fastest turn we will extrapolate, rad/s: a wild value must not fling a kart sideways. */
const MAX_YAW_RATE = 4;

/** The yaw rate to carry a kart forward with: rad/s, positive = turning right, never a wild one. */
export function turnRate(s: KartNetState): number {
  const rate = s.yawRate;
  return Number.isFinite(rate) ? Math.max(-MAX_YAW_RATE, Math.min(MAX_YAW_RATE, rate)) : 0;
}

const TAU = Math.PI * 2;
const travelDir = vec3();
const leftDir = vec3();
const flat = vec3();

/**
 * Carries `s` forward by `t` seconds into `out`. `up` is the road's normal where the kart is and
 * `gravity` the gravity multiplier there (1 except in low-gravity spans).
 */
export function predictMotion(s: KartNetState, t: number, up: Vec3, gravity: number, out: Motion): Motion {
  const grounded = (s.flags & KF_GROUNDED) !== 0;
  const drifting = (s.flags & (KF_DRIFT_L | KF_DRIFT_R)) !== 0;

  // Work in the road plane: angles are measured from the direction of travel, right-handed about
  // up — so turning right (a positive yaw rate) makes them smaller, as in the driving model.
  let vn = dot(s.vel, up);
  addScaled(travelDir, s.vel, up, -vn);
  const v = length(travelDir);
  addScaled(flat, s.fwd, up, -dot(s.fwd, up));
  if (v > 0.05) scale(travelDir, travelDir, 1 / v);
  else normalize(travelDir, flat);
  if (lengthSq(travelDir) < 0.5) {
    // Neither moving nor pointing anywhere along the road: there is nothing to carry forward.
    addScaled(out.pos, s.pos, s.vel, t);
    out.vel.x = s.vel.x;
    out.vel.y = s.vel.y;
    out.vel.z = s.vel.z;
    out.fwd.x = s.fwd.x;
    out.fwd.y = s.fwd.y;
    out.fwd.z = s.fwd.z;
    return out;
  }
  cross(leftDir, up, travelDir);
  let heading = lengthSq(flat) > 1e-6 ? Math.atan2(dot(flat, leftDir), dot(flat, travelDir)) : 0;
  let travel = 0;
  // Rolling backwards slowly is reversing: the travel direction then follows the tail.
  const reversing = grounded && Math.cos(heading) < 0 && v < KART.reverseMax * 1.5;

  const steps = Math.max(0, Math.ceil(t / DT - 1e-6));
  const h = steps > 0 ? t / steps : 0;
  const rate = turnRate(s);
  const grip = !grounded ? KART.grip * KART.airControl : drifting ? DRIFT.grip : KART.grip;
  const pull = 1 - Math.exp(-grip * h);
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < steps; i++) {
    heading -= rate * h;
    let slip = (reversing ? heading + Math.PI : heading) - travel;
    slip -= TAU * Math.round(slip / TAU);
    // In the air only a kart that still points roughly where it flies can bend its path.
    if (grounded || Math.cos(slip) > 0) travel += slip * pull;
    if (!grounded) {
      vn -= (vn > 0 ? KART.gravityRise : KART.gravity) * gravity * h;
      if (vn < -KART.maxFallSpeed) vn = -KART.maxFallSpeed;
    }
    x += Math.cos(travel) * v * h;
    y += Math.sin(travel) * v * h;
    z += vn * h;
  }

  const ct = Math.cos(travel);
  const st = Math.sin(travel);
  const ch = Math.cos(heading);
  const sh = Math.sin(heading);
  out.pos.x = s.pos.x + travelDir.x * x + leftDir.x * y + up.x * z;
  out.pos.y = s.pos.y + travelDir.y * x + leftDir.y * y + up.y * z;
  out.pos.z = s.pos.z + travelDir.z * x + leftDir.z * y + up.z * z;
  out.vel.x = (travelDir.x * ct + leftDir.x * st) * v + up.x * vn;
  out.vel.y = (travelDir.y * ct + leftDir.y * st) * v + up.y * vn;
  out.vel.z = (travelDir.z * ct + leftDir.z * st) * v + up.z * vn;
  out.fwd.x = travelDir.x * ch + leftDir.x * sh;
  out.fwd.y = travelDir.y * ch + leftDir.y * sh;
  out.fwd.z = travelDir.z * ch + leftDir.z * sh;
  return out;
}
