/**
 * Neon Heights: a night megacity in the rain, seen from an elevated speedway. Towers with
 * setbacks, fins and crowns in three layers, landmark towers at the end of the straights, a
 * monorail, an airship, a giant hologram koi, billboards in an alphabet nobody reads, streams of
 * flying traffic, searchlights, steam, and streets glowing in the haze far below.
 *
 * Everything static is merged into a handful of meshes by material; what moves is either moved by
 * the vertex shader (lifts, the train, lanterns, drones) or is an instanced mesh whose buffers
 * are rewritten in update(). All materials come from shaders.ts and share one clock.
 */
import { Group, InstancedMesh, Mesh, type Camera, type Material, type Texture } from 'three';
import { Rng } from '@/core/rng';
import type { Quality } from '@/core/types';
import type { Scenery, SceneryContext } from '../types';
import {
  buildBeacons,
  buildCrowd,
  buildGlowDome,
  buildPlanet,
  buildSearchlights,
  buildStreets,
  buildTraffic,
  type Animated,
} from './ambient';
import { Batch } from './batch';
import { SKY, type City } from './city';
import { placeLandmarks } from './landmarks';
import { placeSetPieces } from './layout';
import { buildRain } from './rain';
import { cornerChevrons, lampMasts, pylons, roadsideDecks, roadsideHolograms } from './roadside';
import { WRAP, makeMaterials, makeShared } from './shaders';
import { buildFarRing, buildSkyBridges, buildTowers, planLanes } from './skyline';
import { makeFigureTexture, makeGlyphTexture, makeStreetTexture } from './textures';
import { buildAirship, buildKoi, buildMonorail } from './transit';

const DENSITY: Record<Quality, number> = { low: 0.4, medium: 0.7, high: 1 };
/** How many pieces the static city is cut into (columns × rows) so the part behind the camera is culled. */
const CHUNKS: Record<Quality, readonly [number, number]> = { low: [2, 1], medium: [2, 2], high: [3, 2] };
/** Rain streaks round the camera. */
const RAIN: Record<Quality, number> = { low: 160, medium: 300, high: 460 };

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
    sign: new Batch(true),
    fx: new Batch(true),
    movers: new Batch(),
    tops: [],
    beacons: [],
    roofs: [],
    lanes: [],
    orbits: [],
    airship: null,
    hero: null,
    keepouts: [],
    crowd: [],
    floorY: bounds.minY - 130,
    bounds,
  };

  const glyphs = makeGlyphTexture(rng.fork());
  const streets = makeStreetTexture(rng.fork());
  const shared = makeShared(SKY.fog, SKY.horizon, SKY.top, city.floorY, bounds.minY, ctx.reducedMotion);
  const mats = makeMaterials(quality, shared, glyphs);

  planLanes(city);
  placeSetPieces(city);
  pylons(city);
  lampMasts(city);
  cornerChevrons(city);
  roadsideHolograms(city);
  roadsideDecks(city);
  const monorail = buildMonorail(city, shared);
  placeLandmarks(city);
  buildTowers(city);
  buildSkyBridges(city);
  buildFarRing(city);

  const group = new Group();
  group.name = 'megacity-scenery';
  const materials: Material[] = [...mats.all];
  const figure = makeFigureTexture();
  const textures: Texture[] = [glyphs, streets, figure];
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
  addStatic(city.far, mats.glass, 'far', false);
  addStatic(city.towers, mats.glass, 'towers', true);
  addStatic(city.flat, mats.body, 'city', true);
  // what the vertex shader carries round the city (the train) must never be culled by where it was built
  for (const mesh of addStatic(city.movers, mats.body, 'movers', false)) mesh.frustumCulled = false;
  // signs and soft light hang in the air: karts may pass through them, and they hide nothing
  for (const mesh of addStatic(city.sign, mats.sign, 'signs', false)) {
    mesh.userData.ignoreRoadCheck = true;
    mesh.frustumCulled = false;
  }
  for (const mesh of addStatic(city.fx, mats.fx, 'fx', false)) {
    mesh.userData.ignoreRoadCheck = true;
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
  }

  const calm = shared.uCalm.value > 0.5;
  const animated: Animated[] = [buildPlanet(), buildGlowDome(city, mats)];
  for (const part of [
    buildTraffic(city, mats),
    buildSearchlights(city, mats),
    buildBeacons(city, calm),
    ...buildCrowd(city, figure, calm),
    buildAirship(city, mats),
    buildKoi(city, mats),
  ])
    if (part) animated.push(part);
  if (track.def.scenery.params?.rain === true) animated.push(buildRain(track, rng.fork(), RAIN[quality]));
  for (const part of animated) group.add(part.object);
  void monorail;

  return {
    group,
    sky: { top: SKY.top, horizon: SKY.horizon, fog: SKY.fog, fogDensity: SKY.fogDensity },
    update(time: number, dt: number, camera: Camera): void {
      // one clock for every shader, wrapped so it keeps its precision through a long session
      shared.uTime.value = ((time % WRAP) + WRAP) % WRAP;
      for (let k = 0; k < animated.length; k++) animated[k]!.update(time, dt, camera);
    },
    dispose(): void {
      group.traverse((o) => {
        const mesh = o as Partial<Mesh>;
        if (mesh.geometry) mesh.geometry.dispose();
        if (o instanceof InstancedMesh) o.dispose(); // its matrices are a buffer of their own
        const material = mesh.material;
        if (material && !Array.isArray(material)) material.dispose();
      });
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      group.clear();
    },
  };
}
