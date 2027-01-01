/** Frees every GPU resource reachable from an object. Safe to call on things already disposed. */
import type { BufferGeometry, Material, Object3D, Texture } from 'three';

interface Disposable {
  geometry?: BufferGeometry;
  material?: Material | Material[];
  dispose?: () => void;
}

function disposeMaterial(material: Material): void {
  for (const value of Object.values(material as unknown as Record<string, unknown>)) {
    if (value && (value as Texture).isTexture) (value as Texture).dispose();
  }
  material.dispose();
}

export function disposeTree(root: Object3D): void {
  root.traverse((object) => {
    const o = object as Object3D & Disposable;
    o.geometry?.dispose();
    if (Array.isArray(o.material)) o.material.forEach(disposeMaterial);
    else if (o.material) disposeMaterial(o.material);
    // InstancedMesh and friends hold extra buffers of their own
    if (typeof o.dispose === 'function' && (o as { isInstancedMesh?: boolean }).isInstancedMesh) o.dispose();
  });
}
