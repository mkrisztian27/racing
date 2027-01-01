/**
 * Everything drawn per kart: the model (from render/karts), a blob shadow on the road below it
 * and, for other human players, a floating name in their seat colour.
 */
import { BufferAttribute, CircleGeometry, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshBasicMaterial, Vector3, type PerspectiveCamera } from 'three';
import { SEAT_COLORS } from '@/core/catalog';
import type { IWorld, KartState } from '@/core/sim';
import { SURF_GAP, makeFrame } from '@/core/track';
import type { Quality } from '@/core/types';
import { createKartVisual, type KartVisual } from '../karts';
import { createNameTag, tagOpacityAt, type NameTag } from './nameTag';
import { kartPose, makePose, type Pose } from './pose';

export interface KartLayer {
  readonly group: Group;
  /** Interpolated pose of every kart this frame, index = kart id. */
  readonly poses: readonly Pose[];
  /** `camera` is where the picture was last taken from: name tags are sized and culled against it. */
  update(world: IWorld, alpha: number, dt: number, camera: PerspectiveCamera): void;
  dispose(): void;
}

const TAG_HEIGHT = 2.5;
const TAG_RANGE = 90;

function createShadows(count: number): { mesh: InstancedMesh; dispose(): void } {
  const geometry = new CircleGeometry(1, 18);
  geometry.rotateX(-Math.PI / 2);
  // dark in the middle, fading to nothing at the rim
  const n = geometry.getAttribute('position').count;
  const colors = new Float32Array(n * 4);
  colors[3] = 0.6;
  geometry.setAttribute('color', new BufferAttribute(colors, 4));
  const material = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: false });
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return {
    mesh,
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}

export function createKartLayer(world: IWorld, localKart: number, quality: Quality, reducedMotion = false): KartLayer {
  const group = new Group();
  group.name = 'karts';
  const visuals: KartVisual[] = [];
  const tags: (NameTag | null)[] = [];
  const poses: Pose[] = [];
  for (const k of world.karts) {
    const visual = createKartVisual(k.setup.pilot, k.setup.seat, quality, { reducedMotion });
    visuals.push(visual);
    group.add(visual.object);
    poses.push(makePose());
    const tag = k.setup.human && k.id !== localKart && k.setup.name ? createNameTag(k.setup.name, SEAT_COLORS[k.setup.seat % SEAT_COLORS.length]!) : null;
    tags.push(tag);
    if (tag) group.add(tag.sprite);
  }
  const shadows = createShadows(Math.max(1, world.karts.length));
  group.add(shadows.mesh);

  const frame = makeFrame();
  const m = new Matrix4();
  const x = new Vector3();
  const y = new Vector3();
  const z = new Vector3();
  const p = new Vector3();
  const ZERO = new Matrix4().makeScale(0, 0, 0);
  // Which karts something is homing in on, this frame and the last: the pilot flinches (and a
  // raised shield squashes) once, at the moment a seeker or the comet picks the kart.
  let aimedAt = new Uint8Array(world.karts.length);
  let wasAimedAt = new Uint8Array(world.karts.length);

  const cueTargets = (w: IWorld): void => {
    const swap = wasAimedAt;
    wasAimedAt = aimedAt;
    aimedAt = swap;
    aimedAt.fill(0);
    const entities = w.entities;
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i]!;
      if ((e.kind === 'seeker' || e.kind === 'comet') && e.target >= 0 && e.target < aimedAt.length) aimedAt[e.target] = 1;
    }
    for (let i = 0; i < aimedAt.length; i++) if (aimedAt[i] === 1 && wasAimedAt[i] === 0) visuals[i]?.react?.('targeted');
  };

  const placeShadow = (i: number, k: KartState, pose: Pose): void => {
    const f = world.track.frameAt(k.at.ribbon, k.at.s, frame);
    const h = Math.max(0, k.at.h);
    if (k.respawnT > 0 || h > 14 || f.surface & SURF_GAP || !Number.isFinite(h)) {
      shadows.mesh.setMatrixAt(i, ZERO);
      return;
    }
    y.set(f.n.x, f.n.y, f.n.z);
    z.set(-pose.fwd.x, -pose.fwd.y, -pose.fwd.z);
    x.crossVectors(y, z);
    if (x.lengthSq() < 1e-6) x.set(f.r.x, f.r.y, f.r.z);
    x.normalize();
    z.crossVectors(x, y);
    // the higher the kart, the smaller and fainter-looking the shadow
    const k01 = 1 / (1 + h * 0.18);
    m.makeBasis(x.multiplyScalar(1.25 * k01), y, z.multiplyScalar(1.7 * k01));
    p.set(pose.pos.x, pose.pos.y, pose.pos.z).addScaledVector(y, 0.05 - h);
    shadows.mesh.setMatrixAt(i, m.setPosition(p));
  };

  return {
    group,
    poses,
    update(w, alpha, dt, camera) {
      cueTargets(w);
      w.karts.forEach((k, i) => {
        const visual = visuals[i];
        const pose = poses[i];
        if (!visual || !pose) return;
        kartPose(k, alpha, pose);
        x.set(pose.right.x, pose.right.y, pose.right.z);
        y.set(pose.up.x, pose.up.y, pose.up.z);
        z.set(-pose.fwd.x, -pose.fwd.y, -pose.fwd.z);
        visual.object.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
        visual.object.quaternion.setFromRotationMatrix(m.makeBasis(x, y, z));
        visual.update(k, dt, w.time);
        placeShadow(i, k, pose);
        const tag = tags[i];
        if (tag) {
          tag.sprite.position.set(pose.pos.x, pose.pos.y, pose.pos.z).addScaledVector(y.set(pose.up.x, pose.up.y, pose.up.z), TAG_HEIGHT);
          const distance = tag.sprite.position.distanceTo(camera.position);
          // Where the name falls on the screen: it fades out under the HUD rather than cover it.
          p.copy(tag.sprite.position).project(camera);
          const opacity = p.z > 1 ? 0 : tagOpacityAt(p.x, p.y);
          tag.sprite.visible = distance < TAG_RANGE && opacity > 0.02;
          if (tag.sprite.visible) tag.fit(distance, camera.fov, opacity);
        }
      });
      shadows.mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      for (const v of visuals) v.dispose();
      for (const t of tags) t?.dispose();
      shadows.dispose();
    },
  };
}
