/**
 * Neon Heights: a night megacity seen from an elevated speedway. Towers in three layers with lit
 * windows and neon trim, billboards in an alphabet nobody reads, streams of flying traffic,
 * searchlights, a ringed planet, and streets glowing in the haze far below (design §6.7, §10).
 *
 * Everything static is merged into a handful of meshes by material; everything that moves is an
 * instanced mesh whose buffers are rewritten in update().
 */
import {
  AdditiveBlending,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  type Camera,
  type Material,
  type Texture,
} from 'three';
import { Rng } from '@/core/rng';
import type { Quality } from '@/core/types';
import type { Scenery, SceneryContext } from '../types';
import {
  buildBeacons,
  buildCrowd,
  buildPlanet,
  buildSearchlights,
  buildStreets,
  buildTraffic,
  type Animated,
} from './ambient';
import { Batch } from './batch';
import { SKY, type City } from './city';
import { placeSetPieces } from './layout';
import { buildRain } from './rain';
import { cornerChevrons, lampMasts, pylons, roadsideHolograms } from './roadside';
import { buildFarRing, buildTowers, planLanes } from './skyline';
import { makeGlyphTexture, makeStreetTexture, makeWindowTexture } from './textures';

const DENSITY: Record<Quality, number> = { low: 0.4, medium: 0.7, high: 1 };
/** How many pieces the static city is cut into (columns × rows) so the part behind the camera is culled. */
const CHUNKS: Record<Quality, readonly [number, number]> = { low: [2, 1], medium: [2, 2], high: [3, 2] };
/** Rain streaks round the camera. */
const RAIN: Record<Quality, number> = { low: 160, medium: 300, high: 460 };
/** Sign groups pulse at these rates (radians per second) and depths. */
const PULSE: ReadonlyArray<readonly [number, number, number]> = [
  [2.1, 0.16, 0],
  [3.3, 0.22, 1.7],
  [1.3, 0.3, 3.1],
];

export function buildMegacityScenery(ctx: SceneryContext): Scenery {
  const { track, quality } = ctx;
  const rng = new Rng(track.def.scenery.seed);
  const bounds = {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
    minZ: Infinity,
    maxZ: -Infinity,
  };
  for (const rb of track.ribbons) {
    for (let i = 0; i < rb.n; i++) {
      bounds.minX = Math.min(bounds.minX, rb.pos[i * 3]!);
      bounds.maxX = Math.max(bounds.maxX, rb.pos[i * 3]!);
      bounds.minY = Math.min(bounds.minY, rb.pos[i * 3 + 1]!);
      bounds.maxY = Math.max(bounds.maxY, rb.pos[i * 3 + 1]!);
      bounds.minZ = Math.min(bounds.minZ, rb.pos[i * 3 + 2]!);
      bounds.maxZ = Math.max(bounds.maxZ, rb.pos[i * 3 + 2]!);
    }
  }
  const city: City = {
    track,
    quality,
    density: DENSITY[quality],
    rng,
    towers: new Batch(true),
    flat: new Batch(),
    far: new Batch(true),
    signs: [new Batch(true), new Batch(true), new Batch(true)],
    beacons: [],
    roofs: [],
    lanes: [],
    keepouts: [],
    crowd: [],
    floorY: bounds.minY - 130,
    bounds,
  };

  const windows = makeWindowTexture(rng.fork());
  const glyphs = makeGlyphTexture(rng.fork());
  const streets = makeStreetTexture(rng.fork());

  planLanes(city);
  placeSetPieces(city);
  pylons(city);
  lampMasts(city);
  cornerChevrons(city);
  roadsideHolograms(city);
  buildTowers(city);
  buildFarRing(city);

  const group = new Group();
  group.name = 'megacity-scenery';
  const materials: Material[] = [];
  const textures: Texture[] = [windows, glyphs, streets];
  const keep = <T extends Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const [columns, rows] = CHUNKS[quality];
  const bucket = (x: number, z: number): number => {
    const column = Math.min(
      columns - 1,
      Math.max(0, Math.floor(((x - bounds.minX) / (bounds.maxX - bounds.minX || 1)) * columns)),
    );
    const row = Math.min(
      rows - 1,
      Math.max(0, Math.floor(((z - bounds.minZ) / (bounds.maxZ - bounds.minZ || 1)) * rows)),
    );
    return row * columns + column;
  };
  const addStatic = (batch: Batch, material: Material, name: string, pieces: boolean): Mesh[] => {
    const geometries = pieces ? batch.split(bucket, columns * rows) : batch.split(() => 0, 1);
    return geometries.map((geometry, k) => {
      const mesh = new Mesh(geometry, material);
      mesh.name = `megacity-${name}-${k}`;
      group.add(mesh);
      return mesh;
    });
  };

  const streetSheet = buildStreets(city, streets);
  materials.push(streetSheet.material as Material);
  group.add(streetSheet);
  addStatic(
    city.far,
    keep(
      new MeshBasicMaterial({
        map: windows,
        vertexColors: true,
        toneMapped: false,
        fog: false,
        side: DoubleSide,
      }),
    ),
    'far',
    false,
  );
  addStatic(
    city.towers,
    keep(new MeshBasicMaterial({ map: windows, vertexColors: true, toneMapped: false })),
    'towers',
    true,
  );
  addStatic(city.flat, keep(new MeshBasicMaterial({ vertexColors: true, toneMapped: false })), 'city', true);
  const signMaterials = city.signs.map((batch, k) => {
    const material = keep(
      new MeshBasicMaterial({
        map: glyphs,
        vertexColors: true,
        toneMapped: false,
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
        side: DoubleSide,
      }),
    );
    // signs are light hanging in the air: karts may pass near them, and they hide nothing
    for (const mesh of addStatic(batch, material, `signs${k}`, false)) mesh.userData.ignoreRoadCheck = true;
    return material;
  });

  const animated: Animated[] = [buildPlanet()];
  for (const part of [buildTraffic(city), buildSearchlights(city), buildBeacons(city), ...buildCrowd(city)])
    if (part) animated.push(part);
  if (track.def.scenery.params?.rain === true) animated.push(buildRain(track, rng.fork(), RAIN[quality]));
  for (const part of animated) group.add(part.object);

  return {
    group,
    sky: { top: SKY.top, horizon: SKY.horizon, fog: SKY.fog, fogDensity: SKY.fogDensity },
    update(time: number, dt: number, camera: Camera): void {
      for (let k = 0; k < animated.length; k++) animated[k]!.update(time, dt, camera);
      for (let k = 0; k < signMaterials.length; k++) {
        const pulse = PULSE[k]!;
        // a slow swell with a short flicker now and then, as tired neon does
        const flicker = Math.sin(time * 23 + pulse[2]) > 0.96 ? 0.55 : 1;
        signMaterials[k]!.color.setScalar(
          (1 - pulse[1] + pulse[1] * Math.sin(time * pulse[0] + pulse[2])) * flicker,
        );
      }
    },
    dispose(): void {
      group.traverse((o) => {
        const mesh = o as Partial<Mesh>;
        if (mesh.geometry) mesh.geometry.dispose();
        const material = mesh.material;
        if (material && !Array.isArray(material)) material.dispose();
      });
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      group.clear();
    },
  };
}
