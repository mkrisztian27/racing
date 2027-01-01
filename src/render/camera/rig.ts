/**
 * The camera. It obeys the local-frame rule: "up" is the smoothed up of the kart it follows (or
 * of the track frame during the flyover), never world +Y, so it keeps working on a banked wall
 * and upside-down inside the ring.
 */
import { MathUtils, Vector3, type PerspectiveCamera } from 'three';
import { PILOTS } from '@/core/catalog';
import type { IWorld, KartState } from '@/core/sim';
import type { PilotId, WeightClass } from '@/core/types';
import { EDGE_WALL, makeFrame, makeTrackPos, type Frame, type TrackPos } from '@/core/track';
import type { CameraMode } from '@/core/view';
import type { Pose } from '../core/pose';
import { BASE_FOV, BOOST_FOV, verticalFovFor } from './fov';

/**
 * The chase camera sits close and low: the player's kart fills about a fifth of a laptop's width
 * (it is what they look at all race) and the horizon lies about 40% down the picture.
 */
export const CHASE_BACK = 4.2;
export const CHASE_UP = 1.9;
/**
 * Extra distance behind the kart while a boost burns (the pull-back). Small: with the wider view
 * of a boost on top, the kart keeps about three quarters of its size instead of two thirds.
 */
export const BOOST_PULL_BACK = 0.45;
/** While a Warp Drive burns the view turns to look this far down the road, metres. */
export const WARP_LOOK_AHEAD = 6;
/**
 * The three chassis are not the same size: the camera stands a little nearer a light kart and a
 * little farther from (and higher over) a heavy one, so each fills about the same share of the
 * screen and a bruiser's horns do not cover the road ahead.
 */
export const CHASE_SIZE: Record<WeightClass, number> = { light: 0.94, medium: 1, heavy: 1.15 };

/** Distance behind and height above the kart for a pilot's chassis, before the boost pull-back. */
export function chaseOffset(pilot: PilotId): { back: number; up: number } {
  const size = CHASE_SIZE[PILOTS[pilot]?.weight] ?? 1;
  return { back: CHASE_BACK * size, up: CHASE_UP + (size - 1) * 1.2 };
}
/** Seconds the heading takes to catch up with the kart. */
export const CHASE_LAG = 0.12;
/**
 * Fastest the view swings round, rad/s. Far above any steering, so driving feels the same, but a
 * kart flung round by a wall or a hit no longer whips the whole picture with it.
 */
export const MAX_TURN_RATE = 3.4;
/** The camera looks at a point this far ahead of the kart and this far above the road. */
export const LOOK_AHEAD = 8;
export const LOOK_UP = 0.15;
/** The chase camera keeps at least this far above the road under it (dips, the foot of a drop) … */
export const MIN_CLEARANCE = 1.6;
/** … and this far inside a wall, which may be the shell of a tunnel or of the glass tube. */
export const WALL_MARGIN = 0.45;
const INTRO_SECONDS = 6;
const TRAUMA_DECAY = 1.5;
const MAX_SHAKE = 0.045;

export class CameraRig {
  mode: CameraMode = 'chase';
  reducedMotion = false;
  /** Kart the camera followed last frame (-1 before the first frame). */
  targetKart = -1;
  /** Photo mode for tools: while set, the camera is held exactly here instead of following. */
  photo: { pos: Vector3; look: Vector3; up: Vector3 } | null = null;

  private readonly up = new Vector3(0, 1, 0);
  private readonly dir = new Vector3(0, 0, -1);
  private readonly pos = new Vector3();
  private readonly look = new Vector3();
  private readonly want = new Vector3();
  private readonly tmp = new Vector3();
  private readonly pos2 = new Vector3();
  private readonly look2 = new Vector3();
  private readonly up2 = new Vector3();
  private readonly frame: Frame = makeFrame();
  private readonly at: TrackPos = makeTrackPos();
  private snap = true;
  private boost = 0;
  private trauma = 0;
  private clock = 0;
  private introT = 0;
  private orbit = Math.PI;

  setMode(mode: CameraMode): void {
    if (mode === this.mode) return;
    if (mode === 'intro') this.introT = 0;
    if (mode === 'finish') this.orbit = Math.PI;
    // chase <-> lookBack is a deliberate cut; so is swapping the followed kart
    if (mode === 'spectate' || this.mode === 'spectate') this.snap = true;
    this.mode = mode;
  }

  /** Forget all smoothing (new race, teleport). */
  reset(): void {
    this.snap = true;
    this.boost = 0;
    this.trauma = 0;
    this.introT = 0;
    this.orbit = Math.PI;
    this.targetKart = -1;
  }

  /** Jump straight to the target on the next frame instead of gliding there (rescue, warp). */
  cut(): void {
    this.snap = true;
  }

  /** Adds screen shake: 0.6 for a hit, 0.3 for a wall. Ignored when motion is reduced. */
  addTrauma(amount: number): void {
    if (this.reducedMotion) return;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /** The best-placed kart still racing; the winner once everyone has finished. */
  static leader(world: IWorld): number {
    let best = -1;
    let bestRank = Infinity;
    let first = 0;
    for (const k of world.karts) {
      if (k.rank === 1) first = k.id;
      if (!k.finished && k.rank < bestRank) {
        bestRank = k.rank;
        best = k.id;
      }
    }
    return best >= 0 ? best : first;
  }

  update(camera: PerspectiveCamera, world: IWorld, localKart: number, poses: readonly Pose[], dt: number): void {
    const follow = this.mode === 'spectate' ? CameraRig.leader(world) : localKart;
    const index = world.karts[follow] ? follow : 0;
    const kart = world.karts[index];
    const pose = poses[index];
    if (!kart || !pose) return;
    if (index !== this.targetKart) this.snap = true;
    this.targetKart = index;
    this.clock += dt;

    this.follow(world, kart, pose, dt);
    const behind = this.mode === 'lookBack' ? -1 : 1;
    const size = CHASE_SIZE[PILOTS[kart.setup.pilot]?.weight] ?? 1;
    const back = CHASE_BACK * size + BOOST_PULL_BACK * this.boost;
    this.pos.set(pose.pos.x, pose.pos.y, pose.pos.z).addScaledVector(this.dir, -back * behind).addScaledVector(this.up, CHASE_UP + (size - 1) * 1.2);
    this.look.set(pose.pos.x, pose.pos.y, pose.pos.z).addScaledVector(this.dir, LOOK_AHEAD * behind).addScaledVector(this.up, LOOK_UP);
    let up = this.up;
    if (this.mode === 'chase' || this.mode === 'lookBack') this.stayOverRoad(world, kart);

    if (this.mode === 'finish') {
      this.orbit += dt * 0.45;
      const c = Math.cos(this.orbit) * 7.5;
      const s = Math.sin(this.orbit) * 7.5;
      this.pos
        .set(pose.pos.x, pose.pos.y, pose.pos.z)
        .addScaledVector(this.tmp.set(pose.fwd.x, pose.fwd.y, pose.fwd.z), c)
        .addScaledVector(this.tmp.set(pose.right.x, pose.right.y, pose.right.z), s)
        .addScaledVector(this.up, 2.4);
      this.look.set(pose.pos.x, pose.pos.y, pose.pos.z).addScaledVector(this.up, 0.8);
    } else if (this.mode === 'intro') {
      this.introT += dt;
      const u = Math.min(1, this.introT / INTRO_SECONDS);
      if (u < 1) {
        this.flyover(world, kart, u);
        const blend = MathUtils.smoothstep(u, 0.78, 1);
        this.pos.lerpVectors(this.pos2, this.pos, blend);
        this.look.lerpVectors(this.look2, this.look, blend);
        up = this.up2.lerp(this.up, blend).normalize();
      }
    }

    const desired = MathUtils.lerp(BASE_FOV, BOOST_FOV, this.boost);
    const fov = verticalFovFor(desired, camera.aspect);
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    if (this.photo) {
      camera.position.copy(this.photo.pos);
      camera.up.copy(this.photo.up);
      camera.lookAt(this.photo.look);
      return;
    }
    camera.position.copy(this.pos);
    camera.up.copy(up);
    camera.lookAt(this.look);

    this.trauma = Math.max(0, this.trauma - TRAUMA_DECAY * dt);
    if (this.trauma > 0 && !this.reducedMotion) {
      const k = this.trauma * this.trauma * MAX_SHAKE;
      const t = this.clock;
      camera.rotateZ(k * Math.sin(t * 47.3 + 1.1));
      camera.rotateX(k * 0.7 * Math.sin(t * 39.7 + 4.2));
      camera.rotateY(k * 0.7 * Math.sin(t * 53.1 + 2.6));
    }
  }

  /**
   * Keeps the chase position over the road the kart is on: clear of the surface where the road
   * behind the kart rises toward the camera, and inside the walls in a tight bend, so the view
   * never ends up under the road or outside a tunnel.
   */
  private stayOverRoad(world: IWorld, kart: KartState): void {
    // In the air (a jump, a fall off an open edge) the road below is no guide. The correction
    // fades out with height instead of switching off, so leaving the ground never jerks the view.
    const h = kart.at.h;
    const weight = Math.min(1, Math.max(0, (3 - h) / 1.5)) * Math.min(1, Math.max(0, 1 + h));
    if (!(weight > 0) || kart.respawnT > 0) return;
    const track = world.track;
    if (!track.ribbons[kart.at.ribbon]) return;
    const at = track.locate(kart.at.ribbon, kart.at.s, this.pos, this.at, 10);
    const f = track.frameAt(at.ribbon, at.s, this.frame);
    const edge = at.d < 0 ? f.edgeL : f.edgeR;
    const limit = f.halfWidth + (at.d < 0 ? f.shoulderL : f.shoulderR) - WALL_MARGIN;
    if (edge === EDGE_WALL && Math.abs(at.d) > limit) {
      const push = (limit - Math.abs(at.d)) * Math.sign(at.d) * weight;
      this.pos.x += f.r.x * push;
      this.pos.y += f.r.y * push;
      this.pos.z += f.r.z * push;
    }
    if (at.h < MIN_CLEARANCE) {
      const lift = Math.min(MIN_CLEARANCE - at.h, 4) * weight;
      this.pos.x += f.n.x * lift;
      this.pos.y += f.n.y * lift;
      this.pos.z += f.n.z * lift;
    }
  }

  /** Smooths the heading and the up vector toward the kart. */
  private follow(world: IWorld, kart: KartState, pose: Pose, dt: number): void {
    const up = this.tmp.set(pose.up.x, pose.up.y, pose.up.z);
    // follow where the kart is GOING when it is moving forward (drifts, spin-outs), else where it points
    this.want.set(pose.fwd.x, pose.fwd.y, pose.fwd.z);
    if (kart.speed > 4) {
      const v = kart.vel;
      const along = v.x * up.x + v.y * up.y + v.z * up.z;
      this.pos2.set(v.x - up.x * along, v.y - up.y * along, v.z - up.z * along);
      const l = this.pos2.length();
      if (l > 1) this.want.lerp(this.pos2.multiplyScalar(1 / l), Math.min(1, (kart.speed - 4) / 6)).normalize();
    }
    // Warp Drive steers the kart for the player and throws it about: the view settles on the road
    // ahead instead of on the kart's nose, so the player sees where they are being taken.
    if (kart.warpT > 0 && kart.respawnT <= 0 && world.track.ribbons[kart.at.ribbon]) {
      const f = world.track.frameAt(kart.at.ribbon, kart.at.s + WARP_LOOK_AHEAD, this.frame);
      this.pos2.set(f.t.x, f.t.y, f.t.z);
      this.pos2.addScaledVector(up, -this.pos2.dot(up));
      if (this.pos2.lengthSq() > 0.01 && this.pos2.normalize().dot(this.want) > 0) this.want.copy(this.pos2);
    }
    if (this.snap) {
      this.dir.copy(this.want);
      this.up.copy(up);
      this.boost = kart.boostT > 0 ? 1 : 0;
      this.snap = false;
    } else {
      this.up.lerp(up, 1 - Math.exp(-dt * 7));
      if (this.up.lengthSq() < 1e-6) this.up.copy(up);
      this.up.normalize();
      // Turn the heading about the up axis by a share of the angle. (Blending the two vectors
      // instead would never turn around when they point exactly opposite ways.)
      const sin = this.look2.crossVectors(this.dir, this.want).dot(this.up);
      const angle = Math.atan2(sin, this.dir.dot(this.want));
      const most = MAX_TURN_RATE * dt;
      this.dir.applyAxisAngle(this.up, Math.min(most, Math.max(-most, angle * (1 - Math.exp(-dt / CHASE_LAG)))));
      this.boost += ((kart.boostT > 0 ? 1 : 0) - this.boost) * (1 - Math.exp(-dt * 5));
    }
    // keep the heading in the plane of the (smoothed) ground
    this.dir.addScaledVector(this.up, -this.dir.dot(this.up));
    if (this.dir.lengthSq() < 1e-6) this.dir.copy(this.want).addScaledVector(this.up, -this.want.dot(this.up));
    this.dir.normalize();
  }

  /** Flyover pose for intro progress u: sweeps the last half lap from high above down to the grid. */
  private flyover(world: IWorld, kart: KartState, u: number): void {
    const track = world.track;
    const ease = MathUtils.smootherstep(u, 0, 1);
    const sEnd = kart.at.ribbon === 0 ? kart.at.s : track.startS;
    const s = sEnd - track.length * 0.5 * (1 - ease);
    const height = MathUtils.lerp(20, 5, ease);
    const f = track.frameAt(0, s, this.frame);
    const sway = Math.sin(u * Math.PI * 2) * Math.min(6, f.halfWidth * 0.6);
    this.pos2.set(f.p.x + f.n.x * height + f.r.x * sway, f.p.y + f.n.y * height + f.r.y * sway, f.p.z + f.n.z * height + f.r.z * sway);
    this.up2.set(f.n.x, f.n.y, f.n.z);
    const g = track.frameAt(0, s + MathUtils.lerp(45, 18, ease), this.frame);
    this.look2.set(g.p.x + g.n.x, g.p.y + g.n.y, g.p.z + g.n.z);
  }
}
