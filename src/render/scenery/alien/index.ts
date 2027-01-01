/**
 * Glowmoss Canyon: a glowing twilight jungle. Terrain under and around the road, mushroom forest,
 * crystal canyon, geyser field, the crag with its waterfall, the sleeping colossus, the vine
 * bridge, moons and a ringed planet (design §6.7, §10).
 *
 * Set pieces hang on the layout's props (`scenery.props` kinds), features (pillars, geysers, the
 * sweeper) and edge/surface codes (open spans, tunnels); stretches of the lap are told apart by
 * tags (see roadinfo.ts). A layout that lacks any of them simply gets the general jungle there.
 */
import {
  BufferAttribute,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Points,
  type BufferGeometry,
  type Camera,
  type Material,
  type Texture,
} from 'three';
import { Rng } from '@/core/rng';
import type { GeyserRuntime, PropRuntime, SweeperRuntime, TrackRuntime } from '@/core/track';
import { roadClearance } from '../common/placement';
import type { Scenery, SceneryContext } from '../types';
import {
  buildFireflies,
  buildMist,
  buildSkyObjects,
  buildSteam,
  sheet,
  vapourMaterial,
  waterTexture,
} from './ambient';
import { buildColossus, type Colossus } from './colossus';
import { buildFlora, newInstances } from './flora';
import { Batch, C, offsetPlace, placeOn, type Place, type RoadPlace } from './kit';
import { buildRoadInfo } from './roadinfo';
import { buildCliffs, buildCrag, rockArch } from './rocks';
import {
  archCrystals,
  crystalSpire,
  finishArch,
  foam,
  geyserSide,
  giantCanopy,
  openSpans,
  outpostAntenna,
  outpostDome,
  pillarCap,
  samplePlace,
  vineBridge,
  type Batches,
} from './setpieces';
import { buildTerrain, buildVerges, type RiverCut, type Terrain } from './terrain';

const SKY = { top: 0x170a40, horizon: 0x1f9f96, fog: 0x10303e, fogDensity: 0.0036 };

function num(prop: PropRuntime, key: string, fallback: number): number {
  const v = prop.params[key];
  return typeof v === 'number' ? v : fallback;
}

/** A prop as a place; props given in track coordinates also get the road's width there. */
function propPlace(track: TrackRuntime, prop: PropRuntime): RoadPlace {
  const road = prop.ribbon >= 0 ? placeOn(track, prop.ribbon, prop.s) : null;
  return {
    pos: { ...prop.pos },
    fwd: { ...prop.fwd },
    up: { ...prop.up },
    right: { ...prop.right },
    halfWidth: road?.halfWidth ?? 0,
    shoulderL: road?.shoulderL ?? 0,
    shoulderR: road?.shoulderR ?? 0,
  };
}

/** The river's course: along the prop's axis, towards whichever end is free of other roads. */
function riverFrom(track: TrackRuntime): (RiverCut & { place: Place }) | null {
  const prop = track.props.find((p) => p.kind === 'glowRiver');
  let origin: Place | null = prop ? propPlace(track, prop) : null;
  let width = prop ? num(prop, 'width', 30) : 30;
  if (!origin) {
    // no prop: any long open span gets a river across it, 12 m down
    const span = openSpans(track.main)[0];
    if (!span) return null;
    const mid = samplePlace(track.main, (span[0] + span[1]) >> 1);
    origin = offsetPlace(
      { ...mid, fwd: mid.right, right: { x: -mid.fwd.x, y: -mid.fwd.y, z: -mid.fwd.z } },
      0,
      -12,
      0,
    );
    width = 26;
  }
  const len = Math.hypot(origin.fwd.x, origin.fwd.z) || 1;
  let dirX = origin.fwd.x / len;
  let dirZ = origin.fwd.z / len;
  const room = (sign: number): number => {
    let least = Infinity;
    for (let a = 40; a <= 160; a += 20)
      least = Math.min(
        least,
        roadClearance(
          track,
          origin.pos.x + dirX * a * sign,
          origin.pos.y,
          origin.pos.z + dirZ * a * sign,
          200,
          200,
        ),
      );
    return least;
  };
  if (room(-1) > room(1)) {
    dirX = -dirX;
    dirZ = -dirZ;
  }
  const place: Place = {
    pos: origin.pos,
    fwd: { x: dirX, y: 0, z: dirZ },
    up: { x: 0, y: 1, z: 0 },
    right: { x: -dirZ, y: 0, z: dirX },
  };
  return { x: origin.pos.x, z: origin.pos.z, y: origin.pos.y, dirX, dirZ, width, from: -24, place };
}

export function buildAlienScenery(ctx: SceneryContext): Scenery {
  const { track, quality } = ctx;
  const density = quality === 'low' ? 0.4 : quality === 'medium' ? 0.7 : 1;
  const seed = track.def.scenery.seed;
  const rng = new Rng(seed);
  const info = buildRoadInfo(track);
  const group = new Group();
  group.name = 'glowmossCanyon';

  const lit = new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide });
  const glow = new MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: DoubleSide });
  const mushroomMaterials = [0, 1, 2].map(
    () => new MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: DoubleSide }),
  );
  const vapour = vapourMaterial();
  const water = waterTexture(seed);
  const fallMaterial = new MeshBasicMaterial({
    map: water,
    color: 0xb8fff4,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    toneMapped: false,
    side: DoubleSide,
  });
  const veilMaterial = new MeshBasicMaterial({
    map: water,
    color: 0xb8fff4,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
    toneMapped: false,
    side: DoubleSide,
  });
  const riverTexture: Texture = waterTexture(seed + 1, true);
  const riverMaterial = new MeshBasicMaterial({ map: riverTexture, color: 0x6affe8, toneMapped: false });

  const add = <T extends Mesh | Points>(o: T | null): T | null => {
    if (o) {
      o.matrixAutoUpdate = o.name === 'skyObjects';
      group.add(o);
    }
    return o;
  };
  const staticMesh = (geometry: BufferGeometry, material: Material, name: string): Mesh => {
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    return mesh;
  };

  // ---- land --------------------------------------------------------------------------------
  const river = riverFrom(track);
  const terrain: Terrain = buildTerrain(info, seed, river);
  add(staticMesh(terrain.geometry, lit, 'terrain'));
  const ground = (p: Place): Place => ({
    ...p,
    pos: { x: p.pos.x, y: terrain.heightAt(p.pos.x, p.pos.z), z: p.pos.z },
  });

  const b: Batches = { lit: new Batch(), glow: new Batch(), hazard: new Batch(), crystals: newInstances() };
  for (const g of buildVerges(info, terrain)) b.lit.push(g);
  buildCliffs(info, terrain, rng.fork(), seed, b.lit, b.crystals, density);

  // ---- set pieces hung on features ---------------------------------------------------------------
  const hues = [C.pink, C.cyan, C.green];
  let pillars = 0;
  const steamVents: Array<{ place: Place; size: number; period: number; phase: number }> = [];
  const mistPlaces: Array<{ place: Place; radius: number; hue: number }> = [];
  const setRng = rng.fork();
  for (const f of track.features) {
    if (f.type === 'pillar')
      pillarCap(b, placeOn(track, f.ribbon, f.s, f.d), f.radius, hues[pillars++ % hues.length]!);
    if (f.type === 'geyser') {
      const g: GeyserRuntime = f;
      const road = placeOn(track, g.ribbon, g.s);
      for (const side of [-1, 1]) {
        const d =
          side * (road.halfWidth + (side < 0 ? road.shoulderL : road.shoulderR) + setRng.range(6.5, 9));
        const spot = placeOn(track, g.ribbon, g.s + setRng.range(-5, 5), d);
        if (roadClearance(track, spot.pos.x, spot.pos.y, spot.pos.z, 20, 20) < 5.5) continue;
        const vent = geyserSide(b, spot, setRng);
        steamVents.push({ place: vent, size: 1.1, period: g.period, phase: g.phase + (side < 0 ? 0 : 0.5) });
        if (quality !== 'low' || side < 0)
          mistPlaces.push({ place: offsetPlace(spot, side * 6, -1.4, 0), radius: 13, hue: 0x3fd8c8 });
      }
    }
  }

  // ---- the crag over each tunnelled shortcut, with its waterfall ---------------------------------
  const fallProp = track.props.find((p) => p.kind === 'waterfall');
  const fallSheets: BufferGeometry[] = [];
  let veil: BufferGeometry | null = null;
  for (const rb of track.ribbons) {
    if (rb.index === 0) continue;
    const crag = buildCrag(info, rb, seed, b.lit);
    if (!crag.front || veil) continue;
    const face = offsetPlace(samplePlace(rb, crag.front.sample), 0, 0, -1.6);
    const top = Math.min(fallProp ? num(fallProp, 'height', 26) : 24, crag.front.height * 0.96);
    const half = (fallProp ? num(fallProp, 'width', 14) : 14) / 2;
    const reach = face.halfWidth + 2;
    const left = Math.min(half, crag.front.leftWidth * 0.8);
    const right = Math.min(half, crag.front.rightWidth * 0.8);
    // several streams of different heights, tallest in the middle: a ragged lip, not a billboard
    const streams = 6;
    for (let k = 0; k < streams; k++) {
      const d0 = -left + ((left + right) * k) / streams;
      const lip = top * (0.72 + 0.28 * Math.sin((Math.PI * (k + 0.5)) / streams)) - (k % 2) * 1.2;
      fallSheets.push(sheet(face, d0, d0 + (left + right) / streams, 8, lip, true, 5));
    }
    for (const side of [-1, 1]) {
      const outer = side < 0 ? left : right;
      const foot = offsetPlace(face, (side * (reach + outer)) / 2, 1, 0);
      if (outer - reach < 1 || roadClearance(track, foot.pos.x, foot.pos.y, foot.pos.z, 12, 12) < 1.5)
        continue;
      fallSheets.push(sheet(face, side * reach, side * outer, -6, 8, true, 5));
      const pool = ground(offsetPlace(face, (side * (reach + outer)) / 2, 0, -1));
      foam(b, offsetPlace(pool, 0, 0.25, 0), (outer - reach) * 0.9);
      steamVents.push({ place: pool, size: 1.6, period: 6, phase: side * 0.25 });
    }
    // the thin veil karts drive through: see-through, so the cave road stays readable
    veil = sheet(face, -reach, reach, 0.3, 8, true, 5);
  }

  // ---- bridges ---------------------------------------------------------------------------------
  for (const [i0, i1] of openSpans(track.main)) vineBridge(b, track.main, i0, i1, setRng);

  // ---- props -----------------------------------------------------------------------------------
  const creature: { it: Colossus | null } = { it: null };
  let hasArch = false;
  const tailSweeper = (s: number): SweeperRuntime | null => {
    let best: SweeperRuntime | null = null;
    for (const f of track.features)
      if (
        f.type === 'sweeper' &&
        f.ribbon === 0 &&
        Math.abs(f.s - s) < 30 &&
        (!best || Math.abs(f.s - s) < Math.abs(best.s - s))
      )
        best = f;
    return best;
  };
  const sleep = (road: RoadPlace, s: number, span: number, height: number): void => {
    const i = Math.round(s / track.main.step) % track.main.n;
    const side = info.freeWidth(0, i, -1, 70, 4) >= info.freeWidth(0, i, 1, 70, 4) ? -1 : 1;
    const spot = offsetPlace(road, side * (road.halfWidth + 32 * (span / 90)), 0, 0);
    creature.it = buildColossus(
      road,
      side,
      terrain.heightAt(spot.pos.x, spot.pos.z) - road.pos.y - 1,
      span,
      height,
      tailSweeper(s),
      glow,
    );
  };
  const arch = (p: RoadPlace): void => {
    hasArch = true;
    // its feet stand 6.5 m out: leave it off where another road runs that close to the line
    for (const side of [-1, 1]) {
      const foot = offsetPlace(p, side * (p.halfWidth + Math.max(p.shoulderL, p.shoulderR) + 6.5), 1, 0);
      if (roadClearance(track, foot.pos.x, foot.pos.y, foot.pos.z, 20, 20) < 3) return;
    }
    finishArch(b, p, setRng);
  };
  for (const prop of track.props) {
    const p = propPlace(track, prop);
    switch (prop.kind) {
      case 'outpostGantry':
        arch(p);
        break;
      case 'outpostDome':
        outpostDome(b, ground(p), prop.scale);
        break;
      case 'outpostAntenna':
        outpostAntenna(b, ground(p), prop.scale);
        break;
      case 'mushroomCanopy': {
        const i = Math.round(prop.s / track.main.step) % track.main.n;
        const side = info.freeWidth(0, i, -1, 30, 4) >= info.freeWidth(0, i, 1, 30, 4) ? -1 : 1;
        giantCanopy(b, p, Math.max(10, prop.h), prop.scale, side, setRng);
        break;
      }
      case 'crystalArch':
        rockArch(b.lit, p, seed + Math.round(prop.s));
        archCrystals(b, p, setRng);
        break;
      case 'crystalSpire':
        crystalSpire(b, ground(p), prop.scale, setRng);
        break;
      case 'colossus':
        if (prop.ribbon === 0)
          sleep(placeOn(track, 0, prop.s), prop.s, num(prop, 'span', 90), num(prop, 'height', 38));
        break;
      default:
        // waterfall, glowRiver and vineBridgeAnchor are placed from the road itself, above
        break;
    }
  }
  if (!hasArch) arch(placeOn(track, 0, track.startS));
  if (!creature.it) {
    const f = track.features.find(
      (x): x is SweeperRuntime => x.type === 'sweeper' && x.look === 'colossusTail',
    );
    if (f) sleep(placeOn(track, 0, f.s), f.s, 90, 38);
  }

  // ---- mist in the low places --------------------------------------------------------------------
  if (river) {
    const n = quality === 'low' ? 3 : 6;
    for (let k = 0; k < n; k++)
      mistPlaces.push({
        place: offsetPlace(river.place, setRng.range(-6, 6), 1.6, -10 + k * 26),
        radius: 24,
        hue: 0x2fd0c0,
      });
  }

  // ---- assemble ----------------------------------------------------------------------------------
  add(b.lit.mesh(lit, 'rock'));
  add(b.glow.mesh(glow, 'lights'));
  const stems = add(b.hazard.mesh(lit, 'hazardStems'));
  if (stems) stems.userData.ignoreRoadCheck = true;
  const flora = buildFlora({
    info,
    terrain,
    rng: rng.fork(),
    density,
    glow,
    lit,
    mushroomMaterials,
    extraCrystals: b.crystals,
  });
  for (const mesh of flora.meshes) add(mesh);
  const body = creature.it;
  if (body) {
    add(body.body);
    add(body.tail);
  }
  if (fallSheets.length > 0) {
    add(staticMesh(mergeSheets(fallSheets), fallMaterial, 'waterfall'));
  }
  if (veil) {
    const mesh = add(staticMesh(veil, veilMaterial, 'waterfallVeil'))!;
    mesh.userData.ignoreRoadCheck = true;
  }
  if (river)
    add(
      staticMesh(
        sheet(river.place, -river.width / 2 - 34, river.width / 2 + 34, river.from - 16, 620, false, 14),
        riverMaterial,
        'river',
      ),
    );
  const sky = add(buildSkyObjects())!;
  const fireflies = buildFireflies(
    track,
    rng.fork(),
    quality === 'low' ? 260 : quality === 'medium' ? 480 : 760,
    terrain.heightAt,
  );
  add(fireflies.points);
  add(buildMist(mistPlaces, vapour));
  const steam = buildSteam(quality === 'low' ? steamVents.filter((_, i) => i % 2 === 0) : steamVents, vapour);
  if (steam) add(steam.mesh);
  group.updateMatrixWorld(true);

  const sway = new Matrix4();
  const m = new Matrix4();
  let disposed = false;
  return {
    group,
    sky: SKY,
    update(time: number, _dt: number, camera: Camera): void {
      sky.position.copy(camera.position);
      fireflies.update(time);
      steam?.update(time);
      body?.update(time);
      // each mushroom shape breathes light on its own slow beat
      for (let k = 0; k < mushroomMaterials.length; k++)
        mushroomMaterials[k]!.color.setScalar(1 + 0.16 * Math.sin(time * 1.1 + k * 2.1));
      water.offset.y = time * 0.55;
      riverTexture.offset.y = -time * 0.12;
      const t = flora.tentacles;
      if (t) {
        for (let i = 0; i < flora.tentacleRest.length; i++) {
          m.multiplyMatrices(
            flora.tentacleRest[i]!,
            sway.makeRotationZ(Math.sin(time * 0.9 + i * 1.7) * 0.14),
          );
          t.setMatrixAt(i, m);
        }
        t.instanceMatrix.needsUpdate = true;
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      const materials = new Set<Material>();
      group.traverse((o) => {
        if (o instanceof Mesh || o instanceof Points) {
          o.geometry.dispose();
          for (const mat of Array.isArray(o.material) ? o.material : [o.material])
            materials.add(mat as Material);
        }
        if (o instanceof InstancedMesh) o.dispose();
      });
      for (const mat of materials) {
        const map = (mat as MeshBasicMaterial).map;
        if (map) map.dispose();
        mat.dispose();
      }
      for (const mat of [lit, glow, vapour, fallMaterial, veilMaterial, riverMaterial, ...mushroomMaterials])
        mat.dispose();
      water.dispose();
      riverTexture.dispose();
      group.clear();
    },
  };
}

/** Joins uv-mapped sheets into one geometry (they share one material and one draw call). */
function mergeSheets(sheets: BufferGeometry[]): BufferGeometry {
  if (sheets.length === 1) return sheets[0]!;
  let count = 0;
  for (const s of sheets) count += s.getAttribute('position').count;
  const first = sheets[0]!;
  const position = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  let o = 0;
  for (const s of sheets) {
    position.set(s.getAttribute('position').array as Float32Array, o * 3);
    uv.set(s.getAttribute('uv').array as Float32Array, o * 2);
    o += s.getAttribute('position').count;
    if (s !== first) s.dispose();
  }
  first.setAttribute('position', new BufferAttribute(position, 3));
  first.setAttribute('uv', new BufferAttribute(uv, 2));
  return first;
}
