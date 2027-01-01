/** Item boxes: spinning, glowing cubes; hidden while their respawn timer runs. Two draw calls. */
import { BoxGeometry, BufferAttribute, Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshBasicMaterial, OctahedronGeometry, Quaternion, Vector3 } from 'three';
import type { IWorld } from '@/core/sim';
import { makeFrame, type Frame, type TrackRuntime } from '@/core/track';

export interface ItemBoxVisuals {
  readonly group: Group;
  update(world: IWorld): void;
  dispose(): void;
}

/** Rotation that takes model axes (x right, y up, z back) to a track frame. */
export function frameBasis(f: Frame, out: Matrix4): Matrix4 {
  return out.set(f.r.x, f.n.x, -f.t.x, 0, f.r.y, f.n.y, -f.t.y, 0, f.r.z, f.n.z, -f.t.z, 0, 0, 0, 0, 1);
}

const HOVER = 1.15;

export function createItemBoxVisuals(track: TrackRuntime): ItemBoxVisuals {
  const group = new Group();
  group.name = 'itemBoxes';
  const count = track.itemBoxes.length;
  if (count === 0) return { group, update() {}, dispose() {} };

  // Unlit, so shade the faces by hand: the cube still reads as a solid when it spins.
  const shellGeometry = new BoxGeometry(1.15, 1.15, 1.15);
  const shades = [0.8, 0.8, 1.35, 0.45, 1.05, 0.6];
  const colors = new Float32Array(24 * 3);
  for (let v = 0; v < 24; v++) colors.fill(shades[Math.floor(v / 4)]!, v * 3, v * 3 + 3);
  shellGeometry.setAttribute('color', new BufferAttribute(colors, 3));
  const shellMaterial = new MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const shell = new InstancedMesh(shellGeometry, shellMaterial, count);
  const coreGeometry = new OctahedronGeometry(0.98);
  const coreMaterial = new MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const core = new InstancedMesh(coreGeometry, coreMaterial, count);
  for (const mesh of [shell, core]) {
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  const frame = makeFrame();
  const bases: Quaternion[] = [];
  const homes: Vector3[] = [];
  const ups: Vector3[] = [];
  const m = new Matrix4();
  const color = new Color();
  track.itemBoxes.forEach((box, i) => {
    track.frameAt(box.ribbon, box.s, frame);
    bases.push(new Quaternion().setFromRotationMatrix(frameBasis(frame, m)));
    homes.push(new Vector3(frame.p.x + frame.r.x * box.d, frame.p.y + frame.r.y * box.d, frame.p.z + frame.r.z * box.d));
    ups.push(new Vector3(frame.n.x, frame.n.y, frame.n.z));
    shell.setColorAt(i, color.setHSL((i * 0.13) % 1, 1, 0.55));
  });

  const spin = new Quaternion();
  const tilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 1).normalize(), 0.62);
  const q = new Quaternion();
  const p = new Vector3();
  const scale = new Vector3();
  const axisY = new Vector3(0, 1, 0);

  return {
    group,
    update(world) {
      const t = world.time;
      for (let i = 0; i < count; i++) {
        const hidden = (world.boxTimers[i] ?? 0) > 0;
        const k = hidden ? 0 : 1 + 0.06 * Math.sin(t * 5 + i);
        spin.setFromAxisAngle(axisY, t * 1.6 + i * 0.7);
        q.copy(bases[i]!).multiply(spin).multiply(tilt);
        p.copy(homes[i]!).addScaledVector(ups[i]!, HOVER + 0.14 * Math.sin(t * 2.2 + i * 1.3));
        shell.setMatrixAt(i, m.compose(p, q, scale.setScalar(k)));
        core.setMatrixAt(i, m.compose(p, q, scale.setScalar(k * (0.9 + 0.25 * Math.sin(t * 6 + i)))));
      }
      shell.instanceMatrix.needsUpdate = true;
      core.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      shellGeometry.dispose();
      shellMaterial.dispose();
      coreGeometry.dispose();
      coreMaterial.dispose();
      shell.dispose();
      core.dispose();
    },
  };
}
