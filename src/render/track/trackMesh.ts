/** The track as Three.js objects: merged static meshes plus the moving features. */
import { BufferAttribute, BufferGeometry, Group, Mesh, type Material } from 'three';
import type { IWorld } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import type { Quality } from '@/core/types';
import type { ThemePalette } from '../core/palette';
import { buildTrackGeometry, type TrackGeometry } from './geometry';
import { createHazardVisuals, type HazardVisuals } from './hazards';
import { createItemBoxVisuals, type ItemBoxVisuals } from './itemBoxes';
import { createTrackMaterials, type TrackMaterials } from './materials';
import type { MeshData } from './meshBuilder';

export interface TrackVisual {
  readonly group: Group;
  /** Triangles in the static meshes (for budgets). */
  readonly triangles: number;
  update(world: IWorld, dt: number): void;
  dispose(): void;
}

export function toGeometry(data: MeshData, kind: 'road' | 'lit' | 'flat'): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(data.positions, 3));
  if (kind === 'road') {
    g.setAttribute('aRoad', new BufferAttribute(data.uvs, 4));
    g.setAttribute('aSurf', new BufferAttribute(data.extras, 4));
  } else {
    g.setAttribute('color', new BufferAttribute(data.colors, 3));
    if (kind === 'lit') g.setAttribute('normal', new BufferAttribute(data.normals, 3));
  }
  g.setIndex(new BufferAttribute(data.indices, 1));
  g.computeBoundingSphere();
  return g;
}

/** What the track's materials may take from the race around them. */
export interface TrackVisualOptions {
  reducedMotion?: boolean;
  /** Sky colours for reflections on the road (sRGB hex). */
  sky?: { top: number; horizon: number };
}

export function createTrackVisual(
  track: TrackRuntime,
  pal: ThemePalette,
  _quality: Quality = 'medium',
  _options: TrackVisualOptions = {},
): TrackVisual {
  const group = new Group();
  group.name = 'track';
  const data: TrackGeometry = buildTrackGeometry(track, pal);
  const materials: TrackMaterials = createTrackMaterials(pal);
  const geometries: BufferGeometry[] = [];
  let triangles = 0;

  const add = (mesh: MeshData, kind: 'road' | 'lit' | 'flat', material: Material, order = 0): void => {
    if (mesh.indices.length === 0) return;
    const geometry = toGeometry(mesh, kind);
    geometries.push(geometry);
    triangles += mesh.indices.length / 3;
    const object = new Mesh(geometry, material);
    object.matrixAutoUpdate = false;
    object.renderOrder = order;
    group.add(object);
  };
  add(data.road, 'road', materials.road);
  add(data.roadBranch, 'road', materials.roadBranch);
  add(data.body, 'lit', materials.body);
  add(data.neon, 'flat', materials.neon);
  add(data.decal, 'flat', materials.decal);
  add(data.boostPads, 'road', materials.pads);
  // glass last: it is transparent and must not hide what is inside the tube
  add(data.glass, 'flat', materials.glass, 5);

  const boxes: ItemBoxVisuals = createItemBoxVisuals(track);
  const hazards: HazardVisuals = createHazardVisuals(track, pal);
  group.add(boxes.group, hazards.group);

  return {
    group,
    triangles,
    update(world, dt) {
      materials.time.value = world.time;
      boxes.update(world);
      hazards.update(world.time, dt);
    },
    dispose() {
      for (const g of geometries) g.dispose();
      materials.dispose();
      boxes.dispose();
      hazards.dispose();
    },
  };
}
