/**
 * One kart on screen: builds the merged geometry and its little skeleton, then poses it from the
 * kart's state every frame.
 *
 * Draw calls: the solid body (1) and the glow parts (1) are always drawn; sparks or smoke (1), the
 * shield bubble (1), the item icon (1) and the carrier beam (1) only while they
 * show. Everything that moves inside the solid and glow meshes moves through bones, so moving
 * parts cost no extra draw calls; small parts that switch on and off (brake lamps, boost flame,
 * eyelids) are bones scaled to nothing.
 */
import {
  Bone as Joint,
  Group,
  Matrix4,
  Mesh,
  Skeleton,
  SkinnedMesh,
  Sphere,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
  type ShaderMaterial,
} from 'three';
import { PILOTS, SEAT_COLORS } from '@/core/catalog';
import type { KartState } from '@/core/sim';
import { Item, type ItemId, type PilotId, type Quality } from '@/core/types';
import { GeoBuilder, type V3 } from './builder';
import { BONE_COUNT, Bone, buildChassis, type ChassisLayout, type KartColors } from './chassis';
import { ShardPool } from './particles';
import { PILOT_DEFS, type PilotRig } from './pilots';
import { acquireShared, releaseShared, type KartShared } from './shared';

const IDENTITY = new Matrix4();
const TAU = Math.PI * 2;
/** Speed at which the thruster flame is at full length, m/s (top speed of the Race class). */
const FLAME_FULL_SPEED = 29;
const LEAN_MAX = (12 * Math.PI) / 180;
/** The boost flame points this far below straight back, radians (12 degrees). */
const BOOST_FLAME_TILT = 0.21;
/** Seconds the flame stays swollen after a boost lights. */
const IGNITE_SECONDS = 0.15;
/** Longest the boost flame stretches, as a multiple of its built length (1.3 m). */
const BOOST_FLAME_MAX = 1.5;
/** A bone scaled to exactly zero makes degenerate normals; this is small enough to vanish. */
const HIDDEN = 1e-4;

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

/**
 * Paint that differs from the catalogue's two colours, so that every model has one dominant
 * colour, one secondary and one dark neutral: Rook is a deep royal purple with gunmetal armour
 * (white is kept for the horns), Nova's kart is orange all over and leaves white to the pilot.
 */
const PAINT: Partial<Record<PilotId, Partial<KartColors>>> = {
  rook: { body: '#6a35e8', trim: '#3a3f63' },
  nova: { panel: '#e2571a' },
  pix: { panel: '#f2fbff' },
  boulder: { panel: '#5a4632' },
};

export function kartColors(pilot: PilotId, seat: number): KartColors {
  const info = PILOTS[pilot];
  const n = SEAT_COLORS.length;
  const index = ((seat % n) + n) % n;
  return {
    body: info.color,
    trim: info.trim,
    accent: SEAT_COLORS[index] ?? '#ffffff',
    seat: index,
    ...PAINT[pilot],
  };
}

export class KartRig {
  readonly object = new Group();
  /** Triangles by draw call, for budgets: what is always drawn and the most the rest can add. */
  readonly triangles: {
    solid: number;
    glow: number;
    shards: number;
    shield: number;
    icon: number;
    /** The carrier beam. */
    state: number;
  };

  private readonly shared: KartShared;
  private readonly layout: ChassisLayout;
  private readonly pilotRig: PilotRig;
  private readonly body = new Group();
  private readonly joints: Joint[] = [];
  private readonly skeleton: Skeleton;
  private readonly solid: SkinnedMesh;
  private readonly glow: SkinnedMesh;
  private readonly shield: Mesh;
  private readonly beamMesh: Mesh;
  private readonly icon: Mesh;
  private readonly shards: ShardPool;
  private readonly geometries: BufferGeometry[] = [];
  private readonly pilotY: number;
  private readonly phase: number;

  // Animation state: plain numbers, so update() never allocates.
  private wasGrounded = true;
  private wasHit = false;
  private landT = 10;
  private landPower = 0;
  private airStretch = 0;
  private hopMax = 0;
  private spin = 0;
  private yaw = 0;
  private lean = 0;
  private pitch = 0;
  private warp = 0;
  private beam = 0;
  private brake = 0;
  private boost = 0;
  private wasBoosting = false;
  private ignite = 0;
  private fadeLevel = 1;
  private headYaw = 0;
  private twist = 0;
  private cheer = 0;
  private flinch = 0;
  private bounce = 0;
  private bounceVel = 0;
  private yoke = 0;
  private fan = 0;
  private featureAngle = 0;
  private featureVel = 0;
  private feature2Angle = 0;
  private feature2Vel = 0;
  private featureSpin = 0;
  private lastLean = 0;
  private blinkIn = 1;
  private blinkLeft = 0;
  private blinkSeed: number;
  private shownIcon = -1;
  private brow = 0;
  private browY = 0;
  private signal = 0;
  private shieldPop = 0;
  private shieldVel = 0;

  constructor(
    pilot: PilotId,
    seat: number,
    quality: Quality,
    private readonly reducedMotion = false,
  ) {
    this.shared = acquireShared();
    const colors = kartColors(pilot, seat);
    const def = PILOT_DEFS[pilot];
    this.pilotRig = def.rig;
    this.phase = seat * 0.9;
    this.blinkSeed = ((seat + 1) * 2654435761) >>> 0 || 1;
    this.blinkIn = 0.6 + (seat % 5) * 0.55;

    const solid = new GeoBuilder(quality, 'solid');
    const glow = new GeoBuilder(quality, 'glow');
    const L = buildChassis(pilot, solid, glow, colors);
    this.layout = L;
    solid.setFrame(L.seat, L.pilotScale);
    glow.setFrame(L.seat, L.pilotScale);
    def.build(solid, glow, colors);
    this.pilotY = L.seat[1];

    this.skeleton = this.buildSkeleton(L, def.rig);
    const solidGeo = solid.build(true);
    const glowGeo = glow.build(true);
    this.geometries.push(solidGeo, glowGeo);
    this.solid = this.skinned(solidGeo, this.shared.materials.toon, new Sphere(new Vector3(0, 1, 0.3), 3));
    // The glow mesh holds flames that reach well behind the kart.
    this.glow = this.skinned(glowGeo, this.shared.materials.glow, new Sphere(new Vector3(0, 1, 1.5), 4.5));
    this.glow.renderOrder = 2;

    this.shield = new Mesh(this.shared.shield, this.shared.materials.glow);
    this.shield.name = 'shield';
    this.shield.position.set(0, 0.68, 0.05);
    this.shield.renderOrder = 3;
    this.shield.visible = false;

    this.beamMesh = new Mesh(this.shared.beam, this.shared.materials.glow);
    this.beamMesh.renderOrder = 2;
    this.beamMesh.visible = false;

    this.icon = new Mesh(this.shared.icons.question, this.shared.materials.toon);
    this.icon.position.set(0, L.iconY, 0.1);
    this.icon.visible = false;

    this.shards = new ShardPool(quality, this.shared.materials.glow, seat + 1);
    this.shards.mesh.renderOrder = 2;

    const root = this.joints[Bone.Root];
    if (root) this.body.add(root);
    this.body.add(this.solid, this.glow, this.shield, this.beamMesh);
    this.body.rotation.order = 'YXZ';
    // Raise first, then swing: the wave goes side to side whatever way the resting arm points.
    this.joint(Bone.Arm).rotation.order = 'ZXY';
    this.joint(Bone.ArmL).rotation.order = 'ZXY';
    this.object.add(this.body, this.shards.mesh, this.icon);
    // Every kart shares the two materials, so a kart's own fade is handed to them just before
    // each of its meshes is drawn and taken back straight after. Costs nothing at full strength.
    const before = (_r: unknown, _s: unknown, _c: unknown, _g: unknown, material: Material): void => {
      if (this.fadeLevel >= 1) return;
      const uniform = (material as ShaderMaterial).uniforms?.uFade;
      if (!uniform) return;
      uniform.value = this.fadeLevel;
      (material as ShaderMaterial).uniformsNeedUpdate = true;
    };
    const after = (_r: unknown, _s: unknown, _c: unknown, _g: unknown, material: Material): void => {
      if (this.fadeLevel >= 1) return;
      const uniform = (material as ShaderMaterial).uniforms?.uFade;
      if (!uniform) return;
      uniform.value = 1;
      (material as ShaderMaterial).uniformsNeedUpdate = true;
    };
    for (const mesh of [this.solid, this.glow, this.shield, this.beamMesh, this.icon, this.shards.mesh] as Object3D[]) {
      mesh.onBeforeRender = before as Object3D['onBeforeRender'];
      mesh.onAfterRender = after as Object3D['onAfterRender'];
    }

    this.triangles = {
      solid: solid.triangles,
      glow: glow.triangles,
      shards: this.shards.triangles,
      shield: this.shared.shieldTriangles,
      icon: this.shared.icons.maxTriangles,
      state: this.shared.stateTriangles,
    };
  }

  private skinned(
    geometry: BufferGeometry,
    material: KartShared['materials']['toon'],
    bounds: Sphere,
  ): SkinnedMesh {
    const mesh = new SkinnedMesh(geometry, material);
    mesh.bind(this.skeleton, IDENTITY);
    // Fixed bounds: three would otherwise walk every vertex through its bone to compute them.
    geometry.boundingSphere = bounds;
    mesh.boundingSphere = bounds.clone();
    return mesh;
  }

  private buildSkeleton(L: ChassisLayout, rig: PilotRig): Skeleton {
    const s = L.pilotScale;
    const inSeat = (p: V3): V3 => [L.seat[0] + p[0] * s, L.seat[1] + p[1] * s, L.seat[2] + p[2] * s];
    const pivots: V3[] = [];
    pivots[Bone.Root] = [0, 0, 0];
    pivots[Bone.Pilot] = L.seat;
    pivots[Bone.Head] = inSeat(rig.head);
    pivots[Bone.Arm] = inSeat(rig.arm);
    pivots[Bone.ArmL] = inSeat([-rig.arm[0], rig.arm[1], rig.arm[2]]);
    pivots[Bone.Feature] = inSeat(rig.feature);
    pivots[Bone.Feature2] = inSeat(rig.feature2 ?? rig.head);
    pivots[Bone.Blink] = inSeat(rig.blink);
    pivots[Bone.Yoke] = L.yoke;
    pivots[Bone.Spin] = L.fan;
    pivots[Bone.Brake] = L.nozzle;
    pivots[Bone.Flame] = L.nozzle;
    pivots[Bone.Boost] = L.nozzle;
    pivots[Bone.Brow] = inSeat(rig.blink);
    pivots[Bone.Signal] = inSeat(rig.signal ?? rig.blink);
    const parents: number[] = [];
    parents[Bone.Pilot] = Bone.Root;
    parents[Bone.Head] = Bone.Pilot;
    parents[Bone.Arm] = Bone.Pilot;
    parents[Bone.ArmL] = Bone.Pilot;
    parents[Bone.Feature] = rig.featureOn === 'head' ? Bone.Head : Bone.Pilot;
    parents[Bone.Feature2] = Bone.Head;
    parents[Bone.Blink] = rig.blinkOn === 'feature' ? Bone.Feature : Bone.Head;
    parents[Bone.Brow] = Bone.Head;
    parents[Bone.Signal] = rig.signalOn === 'pilot' ? Bone.Pilot : Bone.Head;
    for (const b of [Bone.Yoke, Bone.Spin, Bone.Brake, Bone.Flame, Bone.Boost]) {
      parents[b] = Bone.Root;
    }

    for (let i = 0; i < BONE_COUNT; i++) this.joints.push(new Joint());
    for (let i = 1; i < BONE_COUNT; i++) {
      const parent = parents[i] ?? 0;
      const at = pivots[i] ?? [0, 0, 0];
      const from = pivots[parent] ?? [0, 0, 0];
      const joint = this.joints[i];
      if (!joint) continue;
      joint.position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2]);
      this.joints[parent]?.add(joint);
    }
    this.browY = this.joints[Bone.Brow]?.position.y ?? 0;
    this.joints[Bone.Root]?.updateMatrixWorld(true);
    return new Skeleton(this.joints);
  }

  private joint(id: number): Joint {
    return this.joints[id] as Joint;
  }

  /** The pilot ducks and shuts its eyes for a moment: something is homing in on the kart. */
  react(cue: 'targeted'): void {
    if (cue !== 'targeted') return;
    this.flinch = 1;
    // A raised shield takes the knock: it squashes and rings back.
    if (this.shieldPop > 0.5 && !this.reducedMotion) this.shieldVel -= 4.5;
  }

  /**
   * How much of the kart is drawn: 1 all of it, less = thinned out pixel by pixel (its glow
   * dimmed to match), 0 = not at all. For a rival that comes between the camera and the player.
   */
  setFade(level: number): void {
    this.fadeLevel = level >= 0.995 ? 1 : Math.max(0, level);
    this.object.visible = this.fadeLevel > 0.02;
  }

  /** A number in 0..1 from the kart's own little generator (blink timing). */
  private random(): number {
    this.blinkSeed = (Math.imul(this.blinkSeed, 1664525) + 1013904223) >>> 0;
    return this.blinkSeed / 4294967296;
  }

  update(k: KartState, rawDt: number, time: number): void {
    const dt = Math.min(Math.max(rawDt, 0), 0.1);
    const L = this.layout;
    const calm = this.reducedMotion;
    const t = time + this.phase;
    const speed01 = Math.min(1, Math.abs(k.speed) / FLAME_FULL_SPEED);
    const carried = k.respawnT > 0;
    const stalled = k.stallT > 0;
    const boosting = k.boostT > 0;
    const braking = k.input.brake > 0.1;

    // Landing: a squash that rings out. Airborne: a slight stretch.
    if (k.grounded && !this.wasGrounded) {
      this.landT = 0;
      this.landPower = Math.min(0.26, 0.1 + this.airStretch * 2.2);
      this.bounceVel -= 1.1 + this.landPower * 5;
    }
    this.wasGrounded = k.grounded;
    // A hit (spun out or zapped): the kart squashes and the pilot flinches.
    const hit = k.spinT > 0 || stalled;
    if (hit && !this.wasHit) {
      this.landT = 0;
      this.landPower = 0.2;
      this.flinch = 1;
    }
    this.wasHit = hit;
    this.landT += dt;
    const squash =
      this.landT < 0.9 ? this.landPower * Math.exp(-6.5 * this.landT) * Math.cos(17 * this.landT) : 0;
    this.airStretch = damp(this.airStretch, k.grounded || carried ? 0 : 0.08, 8, dt);

    // The hop that starts a drift: hopT counts down from a length we learn as it starts.
    let hop = 0;
    if (k.hopT > 0) {
      this.hopMax = Math.max(this.hopMax, k.hopT);
      hop = Math.sin(Math.PI * (1 - k.hopT / this.hopMax)) * 0.2;
    } else {
      this.hopMax = 0;
    }

    // Spin-out: whirl while it lasts, then unwind the short way.
    if (k.spinT > 0) {
      this.spin += dt * 13;
    } else if (this.spin !== 0) {
      this.spin -= Math.round(this.spin / TAU) * TAU;
      this.spin = damp(this.spin, 0, 12, dt);
      if (Math.abs(this.spin) < 1e-3) this.spin = 0;
    }

    // Drifting right swings the nose right (negative yaw about +Y) and rolls into the turn.
    this.yaw = damp(this.yaw, -k.driftDir * 0.4, 9, dt);
    const steer = Math.max(-1, Math.min(1, k.steer));
    this.lean = damp(this.lean, -(steer * LEAN_MAX + k.driftDir * 0.07), 9, dt);
    this.pitch = damp(this.pitch, boosting ? 0.07 : braking ? -0.05 : 0, 8, dt);
    this.warp = damp(this.warp, k.warpT > 0 ? 1 : 0, 10, dt);
    this.beam = damp(this.beam, carried ? 1 : 0, 12, dt);

    const body = this.body;
    body.position.set(
      stalled && !calm ? Math.sin(time * 47) * 0.012 : 0,
      Math.sin(t * 3.1) * 0.035 + hop + (carried ? 0.3 + Math.sin(time * 2.4) * 0.08 : 0),
      0,
    );
    body.rotation.set(
      this.pitch + Math.sin(t * 1.55) * 0.012,
      this.yaw + this.spin,
      this.lean + (carried ? Math.sin(time * 1.7) * 0.1 : 0),
    );
    const wide = (1 + squash * 0.5) * (1 - this.warp * 0.1);
    body.scale.set(wide, 1 - squash + this.airStretch, (1 + squash * 0.5) * (1 + this.warp * 0.28));

    // Blink while invulnerable. Only the solid mesh blinks: flames and bubble stay readable.
    this.solid.visible = calm || k.invulnT <= 0 || Math.sin(time * 38) > -0.35;

    this.posePilot(k, dt, t, steer, speed01);

    // Steering yoke and engine fan.
    this.yoke = damp(this.yoke, -steer * 0.65, 12, dt);
    this.joint(Bone.Yoke).rotation.z = this.yoke;
    this.fan = (this.fan + dt * (stalled ? 0.6 : 5 + speed01 * 26)) % TAU;
    if (L.fanAxis === 'y') this.joint(Bone.Spin).rotation.y = this.fan;
    else this.joint(Bone.Spin).rotation.z = this.fan;

    // Thrusters, lamps and the on/off glows.
    const flicker = calm
      ? 1
      : 1 + Math.sin(time * 38 + this.phase * 5) * 0.09 + Math.sin(time * 61 + this.phase) * 0.05;
    const idle = stalled || carried;
    // Cruising, the plume is about as long as the nozzle; only a boost stretches it.
    const flutter = calm ? 1 : 1 + Math.sin(time * 53 + this.phase * 3) * 0.07;
    const flameWidth = (idle ? 0.45 : 0.86 + 0.14 * speed01) * flutter;
    const flameLen = idle ? 0.14 : 0.5 + speed01 * 0.32 + k.input.throttle * 0.12;
    this.boost = damp(this.boost, boosting ? 1 : 0, 18, dt);
    // One flame per nozzle: the boost flame takes the ion flame's place, it does not burn round
    // it (the two together, and the glow pass on top, used to bury the kart in a white ball).
    const ion = Math.max(HIDDEN, flameWidth * (1 - this.boost));
    this.joint(Bone.Flame).scale.set(ion, ion, Math.max(HIDDEN, flameLen * flicker * (1 - this.boost)));
    // Ignition: the flame swells for a blink as the boost lights, then settles.
    if (boosting && !this.wasBoosting && !calm) this.ignite = 1;
    this.wasBoosting = boosting;
    this.ignite = Math.max(0, this.ignite - dt / IGNITE_SECONDS);
    const boostWidth = Math.max(HIDDEN, this.boost * (0.9 + 0.1 * flicker) * flutter * (1 + 0.6 * this.ignite));
    // The harder the boost, the longer the flame (0.8 to 1.5 of its built length: 1 to 2 m); it
    // is never wider than its nozzle, so the body, the pilot and the number stay in view.
    const boostLen = Math.max(
      HIDDEN,
      this.boost * Math.min(BOOST_FLAME_MAX, 0.8 + Math.max(0, k.boostMul - 1) * 1.4) * flicker,
    );
    const boostJoint = this.joint(Bone.Boost);
    boostJoint.scale.set(boostWidth, boostWidth, boostLen);
    // Tilted down a little: seen from the chase camera the flame lays a streak on the road
    // instead of pointing straight at the lens.
    boostJoint.rotation.x = BOOST_FLAME_TILT;
    this.brake = damp(this.brake, braking ? 1 : 0, 25, dt);
    this.joint(Bone.Brake).scale.setScalar(Math.max(HIDDEN, this.brake));
    // The carrier beam is drawn only while it shows.
    const beamMesh = this.beamMesh;
    beamMesh.visible = this.beam > 0.02;
    if (beamMesh.visible) {
      const wide = L.halfWidth * 1.35 * this.beam;
      beamMesh.scale.set(wide, 1, wide);
      beamMesh.rotation.y = time * 1.5;
    }

    // Shield bubble: pops open with a wobble, breathes, and flickers in its last second. It is a
    // child of the body, so a landing or a bump squashes and stretches it with the kart.
    const shield = this.shield;
    const shielded = k.shieldT > 0;
    this.shieldVel += ((shielded ? 1 : 0) - this.shieldPop) * 240 * dt - this.shieldVel * 13 * dt;
    this.shieldPop = Math.max(0, Math.min(1.4, this.shieldPop + this.shieldVel * dt));
    if (!shielded) {
      this.shieldPop = 0;
      this.shieldVel = 0;
    }
    shield.visible = shielded && (calm || k.shieldT > 1 || Math.sin(time * 26) > -0.2);
    if (shield.visible) {
      const pop = calm ? 1 : 0.3 + 0.7 * this.shieldPop;
      const pulse = 1 + Math.sin(time * 5) * 0.025;
      // A snug fit: about 1.15 times the kart with its pilot.
      shield.scale.set(
        L.halfWidth * 1.3 * pop * pulse,
        1.2 * pop * (2 - pulse),
        L.halfLength * 1.16 * pop * pulse,
      );
      // The honeycomb drifts upward; it holds still when motion is reduced.
      this.shared.materials.glow.uniforms.uTime!.value = calm ? 0 : time;
    }

    this.poseIcon(k, time, carried);
    // Drift sparks are the effects layer's (render/fx): one owner, one set of colours. The pool
    // here only puffs smoke while the engine is stalled.
    this.shards.update(dt, 0, 0, stalled, L.spark, L.engine, calm);
  }

  private posePilot(k: KartState, dt: number, t: number, steer: number, speed01: number): void {
    const calm = this.reducedMotion;
    const pilot = this.joint(Bone.Pilot);
    const spinning = k.spinT > 0;
    const lookBack = k.input.lookBack;

    // Flinch: ducks down and comes back up. Landing: the pilot bounces on the seat, a beat late.
    this.flinch = damp(this.flinch, 0, 3.2, dt);
    this.bounceVel += (-this.bounce * 260 - this.bounceVel * 14) * dt;
    this.bounce = Math.max(-0.14, Math.min(0.1, this.bounce + this.bounceVel * dt));
    this.cheer = damp(this.cheer, k.finished ? 1 : 0, 7, dt);
    this.twist = damp(this.twist, lookBack ? 0.55 : 0, 10, dt);
    const duck = this.flinch * this.flinch;
    const jump = this.cheer * Math.abs(Math.sin(t * 6)) * 0.07;

    // The body leans into the corner and turns with a look over the shoulder.
    pilot.position.y = this.pilotY + jump + this.bounce - duck * 0.07;
    pilot.rotation.set(duck * -0.2, this.twist - steer * 0.14, this.lean * 0.6 - steer * 0.2);
    pilot.scale.set(1 + duck * 0.06, 1 - duck * 0.13 + this.bounce * 0.5, 1 + duck * 0.06);

    // The head looks into the turn, over the shoulder when looking back, and lolls in a spin-out.
    const head = this.joint(Bone.Head);
    // Into a corner the head turns far enough (about 37 degrees) for the chase camera to catch a
    // cheek and an eye.
    const headTarget = lookBack ? 2.0 : k.finished ? Math.sin(t * 2.2) * 0.5 : -steer * 0.65;
    this.headYaw = damp(this.headYaw, headTarget, 10, dt);
    const dizzy = spinning && !calm;
    head.rotation.set(
      (dizzy ? Math.sin(t * 9) * 0.2 : Math.sin(t * 1.3) * 0.03) - duck * 0.3 - this.bounce * 1.6,
      this.headYaw,
      (dizzy ? Math.cos(t * 9) * 0.26 : Math.sin(t * 0.9) * 0.025) - steer * 0.1,
    );

    // Eyes: a blink every few seconds; shut tight while flinching or dizzy.
    this.blinkIn -= dt;
    this.blinkLeft -= dt;
    if (this.blinkIn <= 0) {
      this.blinkLeft = 0.12;
      // Now and then two blinks close together.
      this.blinkIn = this.random() < 0.2 ? 0.3 : 2 + this.random() * 3.5;
    }
    const shut = this.blinkLeft > 0 || duck > 0.2 || spinning;
    this.joint(Bone.Blink).scale.setScalar(shut ? 1 : HIDDEN);
    // Brows: up in alarm on a hit, down and set on a boost, with a little life in between.
    const browTarget = duck > 0.05 || spinning ? 1 : k.boostT > 0 ? -1 : k.finished ? 0.6 : 0;
    this.brow = damp(this.brow, browTarget, 14, dt);
    this.joint(Bone.Brow).position.y =
      this.browY + (this.brow * 0.04 + Math.sin(t * 0.7) * 0.004) * this.layout.pilotScale;
    // The signal: a beacon that flashes once a second, or something that lights up with speed.
    const beacon = this.pilotRig.signalMode === 'beacon';
    const signalOn = beacon ? calm || t % 1.1 < 0.35 : k.boostT > 0 || (k.driftDir !== 0 && k.driftTier > 0);
    this.signal = beacon ? (signalOn ? 1 : 0) : damp(this.signal, signalOn ? 1 : 0, 16, dt);
    this.joint(Bone.Signal).scale.setScalar(Math.max(HIDDEN, this.signal));

    // Arms: hands follow the yoke; both go up to cheer at the finish, or half up to shield the face.
    const up = Math.max(this.cheer, duck * 0.45);
    const reach = 1 + this.cheer * 0.7;
    const armR = this.joint(Bone.Arm);
    const armL = this.joint(Bone.ArmL);
    armR.rotation.set(up * 2.1 - steer * 0.2 * (1 - up), 0, this.cheer * (-0.45 + Math.sin(t * 9) * 0.4));
    armL.rotation.set(
      up * 2.1 + steer * 0.2 * (1 - up),
      0,
      this.cheer * (0.45 + Math.sin(t * 9 + 1.6) * 0.4),
    );
    // Cartoon reach: the arms grow as they go up, so the cheer clears the head and reads from far away.
    armR.scale.setScalar(reach);
    armL.scale.setScalar(reach);

    // The loose parts spring against changes of lean and settle again; they never quite stop.
    const leanRate = dt > 0 ? (this.lean - this.lastLean) / dt : 0;
    this.lastLean = this.lean;
    this.featureVel += (-this.featureAngle * 110 - this.featureVel * 7 - leanRate * 9) * dt;
    this.featureAngle = Math.max(-0.7, Math.min(0.7, this.featureAngle + this.featureVel * dt));
    this.feature2Vel +=
      (-this.feature2Angle * 190 - this.feature2Vel * 9 - leanRate * 6 + this.bounceVel * 30) * dt;
    this.feature2Angle = Math.max(-0.5, Math.min(0.5, this.feature2Angle + this.feature2Vel * dt));
    const feature = this.joint(Bone.Feature);
    const flutter = Math.sin(t * 13) * 0.04 * speed01;
    const sway = Math.sin(t * 1.9) * 0.05;
    switch (this.pilotRig.featureMotion) {
      case 'spin':
        this.featureSpin = (this.featureSpin + dt * (6 + speed01 * 34)) % TAU;
        feature.rotation.set(0, this.featureSpin, 0);
        break;
      case 'swish':
        // A tail: it whips from side to side, further when the kart changes direction.
        feature.rotation.set(
          speed01 * 0.22 + Math.sin(t * 6.6) * 0.06,
          0,
          Math.sin(t * 3.3) * 0.42 + this.featureAngle * 1.4,
        );
        break;
      default:
        feature.rotation.set(speed01 * 0.2 + flutter + Math.sin(t * 1.4) * 0.03, 0, this.featureAngle + sway);
    }
    if (this.pilotRig.feature2Motion === 'wind') {
      // A wind-up key: it turns about the axis it sticks out along, faster with speed.
      this.joint(Bone.Feature2).rotation.set(0, 0, (t * (1.5 + speed01 * 7)) % TAU);
    } else {
      this.joint(Bone.Feature2).rotation.set(
        speed01 * 0.12 + Math.sin(t * 2.3 + 1) * 0.05 + this.feature2Angle * 0.4,
        0,
        this.feature2Angle + Math.sin(t * 1.7) * 0.05,
      );
    }
  }

  private poseIcon(k: KartState, time: number, carried: boolean): void {
    const icon = this.icon;
    const rolling = k.rouletteT > 0;
    const item: ItemId = rolling ? Item.None : k.item;
    const geometry = rolling ? this.shared.icons.question : this.shared.icons.get(item);
    icon.visible = geometry !== null && !carried;
    if (!geometry || !icon.visible) return;
    const key = rolling ? 100 : item;
    if (key !== this.shownIcon) {
      icon.geometry = geometry;
      this.shownIcon = key;
    }
    icon.position.y =
      this.layout.iconY + Math.sin(time * 2.6) * 0.05 + (rolling ? Math.abs(Math.sin(time * 9)) * 0.08 : 0);
    icon.rotation.y = (time * (rolling ? 13 : 2.2)) % TAU;
  }

  dispose(): void {
    this.object.removeFromParent();
    for (const geometry of this.geometries) geometry.dispose();
    this.shards.dispose();
    this.skeleton.dispose();
    releaseShared();
  }
}
