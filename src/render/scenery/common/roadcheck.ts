/** A safety check for scenery builders: nothing may stand in the space karts drive through. */
import { InstancedMesh, Matrix4, Mesh, Vector3, type Object3D } from 'three';
import type { TrackRuntime } from '@/core/track';
import { roadClearance } from './placement';

export interface RoadIntrusion {
  object: string;
  x: number;
  y: number;
  z: number;
  /** How far inside the road's width the point is, metres. */
  depth: number;
}

/** Corridor that must stay empty: from just above the surface to this height, metres. */
const CORRIDOR_TOP = 5;
const CORRIDOR_FLOOR = 0.4;
const MAX_POINTS_PER_MESH = 6000;

/**
 * Finds scenery geometry that pokes into the driving corridor (over the road, between 0.4 m and
 * 5 m above it). Tests mesh vertices (sampled on very dense meshes), so a huge triangle spanning
 * the road with no vertex inside can slip through: treat an empty result as necessary, not
 * sufficient, and still look at screenshots. Objects (or ancestors) with
 * `userData.ignoreRoadCheck = true` are skipped: use it for things that are meant to be driven
 * through, such as holograms or light shafts.
 */
export function findRoadIntrusions(track: TrackRuntime, root: Object3D, maxReport = 20): RoadIntrusion[] {
  const out: RoadIntrusion[] = [];
  const v = new Vector3();
  const m = new Matrix4();
  root.updateMatrixWorld(true);

  const test = (name: string): void => {
    // clearance is negative over the road; only count points well inside the width
    const c = roadClearance(track, v.x, v.y, v.z, CORRIDOR_TOP, -CORRIDOR_FLOOR);
    if (c < -0.3 && out.length < maxReport) out.push({ object: name, x: v.x, y: v.y, z: v.z, depth: -c });
  };

  const ignored = (o: Object3D | null): boolean => {
    for (let p = o; p; p = p.parent) if (p.userData.ignoreRoadCheck === true) return true;
    return false;
  };

  root.traverse((o) => {
    if (out.length >= maxReport || !(o instanceof Mesh) || ignored(o)) return;
    const position = o.geometry.getAttribute('position');
    if (!position) return;
    const name = o.name || o.type;
    if (o instanceof InstancedMesh) {
      const perInstance = Math.max(8, Math.floor(MAX_POINTS_PER_MESH / Math.max(1, o.count)));
      const stride = Math.max(1, Math.ceil(position.count / perInstance));
      for (let i = 0; i < o.count && out.length < maxReport; i++) {
        o.getMatrixAt(i, m);
        m.premultiply(o.matrixWorld);
        for (let k = 0; k < position.count; k += stride) {
          v.fromBufferAttribute(position, k).applyMatrix4(m);
          test(`${name}[${i}]`);
        }
      }
      return;
    }
    const stride = Math.max(1, Math.ceil(position.count / MAX_POINTS_PER_MESH));
    for (let k = 0; k < position.count && out.length < maxReport; k += stride) {
      v.fromBufferAttribute(position, k).applyMatrix4(o.matrixWorld);
      test(name);
    }
  });
  return out;
}
