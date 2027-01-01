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
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Points,
  SphereGeometry,
  type BufferGeometry,
  type Camera,
  type Material,
} from 'three';
import { Rng } from '@/core/rng';
import {
  EDGE_WALL,
  SURF_ROUGH,
  type GeyserRuntime,
  type PropRuntime,
  type SweeperRuntime,
  type TrackRuntime,
} from '@/core/track';
import { roadClearance } from '../common/placement';
import type { Scenery, SceneryContext } from '../types';
import { Vapour, buildMotes, buildSkyObjects, mergeSheets, rainbow, sheet, type MoteSpec } from './ambient';
import { canyonRelief, geode } from './canyon';
import { caveArch, caveInterior, type CaveBatches } from './cave';
import { buildColossus, type Colossus } from './colossus';
import {
  boneArch,
  canyonDressing,
  caveDressing,
  floatingIsland,
  hollowLog,
  nest,
  outpostCamp,
  pillarRoots,
  ventRim,
  wader,
  type Dress,
} from './dressing';
import { buildFlora, newInstances } from './flora';
import { bellPond, bellTrees, shellPlant, vergeTuft } from './heroes';
import { Batch, C, offsetPlace, placeOn, tubeGeometry, type Place, type RoadPlace } from './kit';
import { buildRoadInfo, isTunnel } from './roadinfo';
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
  samplePlace,
  vineBridge,
  type Batches,
} from './setpieces';
import { createShaderKit } from './shaders';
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
  const density = quality === 'low' ? 0.31 : quality === 'medium' ? 0.44 : 1;
  const detail = quality === 'low' ? 0 : quality === 'medium' ? 1 : 2;
  const seed = track.def.scenery.seed;
  const rng = new Rng(seed);
  const info = buildRoadInfo(track);
  const group = new Group();
  group.name = 'glowmossCanyon';
  const kit = createShaderKit(detail === 0, SKY.horizon);

  const add = <T extends Mesh | Points>(o: T | null): T | null => {
    if (o) {
      o.matrixAutoUpdate = o.name === 'skyObjects' || o.name === 'colossusPuffs';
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
  if (river) kit.waterY.value = river.y;
  // a coarser grid on the lower tiers: the land is the largest single mesh of the world
  const terrain: Terrain = buildTerrain(info, seed, river, detail === 0 ? 14.5 : detail === 1 ? 7.5 : 6.8);
  {
    // the whole land can carry glowmoss: the shader draws its veins where the ground is flat
    const n = terrain.geometry.getAttribute('position').count;
    const fx = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) fx[i * 2 + 1] = 1;
    terrain.geometry.setAttribute('aFx', new BufferAttribute(fx, 2));
  }
  add(staticMesh(terrain.geometry, kit.solid, 'terrain'));
  const ground = <T extends Place>(p: T): T => ({
    ...p,
    pos: { x: p.pos.x, y: terrain.heightAt(p.pos.x, p.pos.z), z: p.pos.z },
  });

  const b: Batches = { lit: new Batch(), glow: new Batch(), hazard: new Batch(), crystals: newInstances() };
  const vapour = new Vapour();
  const extraMotes: MoteSpec[] = [];
  const fallSheets: BufferGeometry[] = [];
  const dress: Dress = {
    lit: b.lit,
    glow: b.glow,
    hazard: b.hazard,
    vapour,
    motes: extraMotes,
    falls: fallSheets,
    halos: detail === 0,
    detail,
  };
  /** Ground that set pieces stand on: the scatter keeps off it. */
  const keepOut: Array<{ x: number; z: number; r: number }> = [];
  for (const g of buildVerges(info, terrain, detail === 0 ? 5 : detail === 1 ? 3 : 2)) b.lit.push(g);
  const anchors = buildCliffs(info, terrain, rng.fork(), seed, b.lit, b.crystals, density);
  const setRng = rng.fork();
  canyonDressing(dress, anchors, setRng);
  canyonRelief(dress, b.crystals, anchors, setRng);
  {
    // the split geode stands in the foot of the wall at the drop, on whichever side has a wall there
    const tag = track.tags.get('canyonDrop') ?? track.tags.get('canyon2');
    const at = tag && tag.ribbon === 0 ? Math.round(tag.s / track.main.step) : -1;
    let best: (typeof anchors)[number] | null = null;
    for (const a of anchors)
      if (at >= 0 && a.buttress < 0.3 && Math.abs(a.sample - at - 6) < 14 && (!best || Math.abs(a.sample - at - 6) < Math.abs(best.sample - at - 6)))
        best = a;
    if (best) {
      const spot: Place = {
        pos: {
          x: best.foot.x + best.right.x * best.side * 2.4,
          y: best.foot.y + best.right.y * best.side * 2.4,
          z: best.foot.z + best.right.z * best.side * 2.4,
        },
        fwd: best.fwd,
        up: best.up,
        right: best.right,
      };
      geode(dress, spot, best.side, 3.6, setRng);
    }
  }

  // ---- set pieces hung on features ---------------------------------------------------------------
  const hues = [C.pink, C.cyan, C.green];
  let pillars = 0;
  for (const f of track.features) {
    if (f.type === 'pillar')
      pillarRoots(dress, placeOn(track, f.ribbon, f.s, f.d), f.radius, hues[pillars++ % hues.length]!, setRng);
    if (f.type === 'geyser') {
      const g: GeyserRuntime = f;
      const road = placeOn(track, g.ribbon, g.s);
      ventRim(dress, placeOn(track, g.ribbon, g.s, g.d), g.radius);
      for (const side of [-1, 1]) {
        const d =
          side * (road.halfWidth + (side < 0 ? road.shoulderL : road.shoulderR) + setRng.range(6.5, 9));
        const spot = placeOn(track, g.ribbon, g.s + setRng.range(-5, 5), d);
        if (roadClearance(track, spot.pos.x, spot.pos.y, spot.pos.z, 20, 20) < 5.5) continue;
        const vent = geyserSide(b, spot, setRng, detail === 0 ? 8 : detail === 1 ? 10 : 12);
        keepOut.push({ x: spot.pos.x, z: spot.pos.z, r: 6 });
        // steam stands over the side vents between eruptions; a bank of mist lies in the pans
        if (detail > 0 || side < 0) vapour.cone(vent, 0.7, 2.6, 9, C.water, 0.2, 7);
        if (detail > 0 || side < 0) vapour.card(offsetPlace(spot, side * 6, 0.4, 0), 24, 24, 0x3fd8c8, 0.13);
      }
    }
  }

  // ---- the crag over each tunnelled shortcut, with its waterfall, and the scree at its mouth ------
  const cave: CaveBatches = { rock: new Batch(), glow: new Batch() };
  /** The low shoulder of the crag over the cave's way out: the sleeper rests its chin there. */
  let cragBack: { place: RoadPlace; height: number } | null = null;
  const fallProp = track.props.find((p) => p.kind === 'waterfall');
  let hasFall = false;
  for (const rb of track.ribbons) {
    if (rb.index === 0) continue;
    const crag = buildCrag(info, rb, seed, b.lit);
    // where the crag is a sheer skin beside the other road: moss hangs down it and fungus lamps grow on it
    crag.flank.forEach((f, n) => {
      const q = samplePlace(rb, f.sample);
      const d = f.side * (f.reach + 0.13);
      const top = Math.min(f.height, 10.5) - setRng.range(0, 1.5);
      const len = setRng.range(3, 6.5);
      const pt = (h: number, a: number): number[] => {
        const w = offsetPlace(q, d, h, a).pos;
        return [w.x, w.y, w.z];
      };
      const along = setRng.range(-0.8, 0.8);
      b.glow.add(
        tubeGeometry([...pt(top, along), ...pt(top - len * 0.5, along + 0.15), ...pt(top - len, along)], (t) => 0.1 - 0.05 * t, 3),
        { c: 0x14503c, c2: 0x4ad890, gain: 1.2, fx: (t) => 2 + 0.99 * (1 - t) },
      );
      if (n % 2 === 0) {
        const hue = [C.cyan, C.pink, C.amber][(n >> 1) % 3]!;
        const h = setRng.range(2.2, 5.5);
        b.glow.add(
          new SphereGeometry(0.5, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2),
          { c: hue, c2: 0xffffff, gain: 1.4, fx: 1 },
          new Matrix4().makeTranslation(...(pt(h, along + 0.9) as [number, number, number])).multiply(new Matrix4().makeScale(1, 0.55, 1)),
        );
      }
    });
    // the roofed stretch the track really builds: tunnel surface with a wall of its own on both sides
    let r0 = -1;
    let r1 = -1;
    for (let i = 0; i < rb.n; i++)
      if (isTunnel(rb, i) && rb.edgeL[i] === EDGE_WALL && rb.edgeR[i] === EDGE_WALL) {
        if (r0 < 0) r0 = i;
        r1 = i;
      }
    if (r0 >= 0 && r1 - r0 >= 6) {
      caveInterior(dress, cave, rb, r0, r1, seed, setRng);
      const clear = (x: number, y: number, z: number): number => roadClearance(track, x, y, z, 20, 20);
      caveArch(dress, cave, offsetPlace(samplePlace(rb, r0), 0, 0, -rb.step / 2), setRng, C.green, C.amber, clear);
      const end = offsetPlace(samplePlace(rb, r1), 0, 0, rb.step / 2);
      caveArch(
        dress,
        cave,
        { ...end, fwd: { x: -end.fwd.x, y: -end.fwd.y, z: -end.fwd.z }, right: { x: -end.right.x, y: -end.right.y, z: -end.right.z } },
        setRng,
        C.violet,
        C.cyan,
        clear,
      );
      if (crag.back) cragBack = { place: samplePlace(rb, Math.max(r0, r1 - 4)), height: crag.back.height };
    }
    // the rough ground before and inside the mouth: rubble down both sides where there is room
    const scree: Array<{ place: RoadPlace; side: number }> = [];
    for (let i = 0; i < rb.n; i++) {
      if ((rb.surface[i]! & SURF_ROUGH) === 0 || isTunnel(rb, i)) continue;
      for (const side of [-1, 1])
        if (info.freeWidth(rb.index, i, side, 7, 1) >= 5.5) scree.push({ place: samplePlace(rb, i), side });
    }
    caveDressing(dress, scree, crag.front && !hasFall ? samplePlace(rb, crag.front.sample) : null, setRng, (x, y, z) =>
      roadClearance(track, x, y, z, 20, 20),
    );
    if (!crag.front || hasFall) continue;
    hasFall = true;
    const face = offsetPlace(samplePlace(rb, crag.front.sample), 0, 0, -4.0);
    const top = Math.min(fallProp ? num(fallProp, 'height', 26) : 24, crag.front.height * 0.96);
    const half = (fallProp ? num(fallProp, 'width', 14) : 14) / 2;
    const reach = face.halfWidth + 2;
    const DOOR = 2.6;
    const left = Math.min(half, crag.front.leftWidth * 0.8);
    const right = Math.min(half, crag.front.rightWidth * 0.8);
    // several streams of different heights, tallest in the middle: a ragged lip, not a billboard
    const streams = 6;
    for (let k = 0; k < streams; k++) {
      const d0 = -left + ((left + right) * k) / streams;
      const lip = top * (0.72 + 0.28 * Math.sin((Math.PI * (k + 0.5)) / streams)) - (k % 2) * 1.2;
      // ribbons with rock showing between them, each a little nearer or further than its neighbour
      const w = (left + right) / streams;
      fallSheets.push(sheet(offsetPlace(face, 0, 0, (k % 2) * 0.5), d0 + w * 0.14, d0 + w * 0.86, 7.6, lip, true, 0.95));
    }
    for (const side of [-1, 1]) {
      const outer = side < 0 ? left : right;
      const foot = offsetPlace(face, (side * (reach + outer)) / 2, 1, 0);
      if (outer - reach < 1 || roadClearance(track, foot.pos.x, foot.pos.y, foot.pos.z, 12, 12) < 1.5)
        continue;
      // a strip of bare dark rock is left beside the door: that is where the eyes are
      if (outer - reach > DOOR + 1) fallSheets.push(sheet(face, side * (reach + DOOR), side * outer, -6, 8, true, 0.95));
      const pool = ground(offsetPlace(face, (side * (reach + outer)) / 2, 0, -1));
      foam(b, offsetPlace(pool, 0, 0.25, 0), (outer - reach) * 0.9);
      // spray where the water lands
      vapour.cone(offsetPlace(pool, 0, 0.2, -1), 2.2, 4.5, 7, 0xd8fff8, 0.22, 7);
    }
    // what runs off the lip of the opening itself: three thin ribbons the karts drive through
    const lipPlace = r0 >= 0 ? offsetPlace(samplePlace(rb, r0), 0, 0, -rb.step / 2 - 2.9) : face;
    for (let k = 0; k < 3; k++) {
      const d = (k - 1) * reach * 0.55 + (k - 1) * 0.3;
      fallSheets.push(sheet(lipPlace, d - 0.7, d + 0.7, 0.3, 6.9 + (k % 2) * 0.5, true, 0.34));
    }
    if (detail > 0) rainbow(vapour, offsetPlace(face, -left * 0.6, 2, -7), 11);
    vapour.card(offsetPlace(face, 0, 0.5, -9), 30, 16, 0xbff8f0, 0.12);
  }

  // ---- bridges ---------------------------------------------------------------------------------
  for (const [i0, i1] of openSpans(track.main)) {
    vineBridge(b, track.main, i0, i1, setRng);
    // fog in the chasm under the span, and fireflies all round it
    const n = i1 - i0;
    for (let k = 0; k < (detail === 0 ? 2 : 4); k++) {
      const q = samplePlace(track.main, i0 + Math.round(((k + 0.5) * n) / (detail === 0 ? 2 : 4)));
      vapour.card(
        { pos: { x: q.pos.x, y: q.pos.y - 8.5, z: q.pos.z }, fwd: q.fwd, right: q.right, up: { x: 0, y: 1, z: 0 } },
        46,
        (n * track.main.step) / (detail === 0 ? 1.6 : 3),
        0x2fd0c0,
        0.16,
      );
    }
    for (let k = 0; k < (detail === 0 ? 14 : 44); k++) {
      const q = samplePlace(track.main, i0 + setRng.int(n + 1));
      const side = setRng.chance(0.5) ? -1 : 1;
      const d = side * (q.halfWidth + setRng.range(1.5, 9));
      const h = setRng.range(-7, 6);
      extraMotes.push({
        x: q.pos.x + q.right.x * d,
        y: q.pos.y + h,
        z: q.pos.z + q.right.z * d,
        hue: setRng.pick([C.amber, C.green, C.cyan]),
        size: setRng.range(0.4, 0.8),
        kind: 0,
      });
    }
  }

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
    const sweeper = tailSweeper(s);
    // the track draws the hazard's tail arching away to the right of the road: the body lies there
    const side = sweeper
      ? 1
      : info.freeWidth(0, i, -1, 70, 4) >= info.freeWidth(0, i, 1, 70, 4)
        ? -1
        : 1;
    const spot = offsetPlace(road, side * (road.halfWidth + 32 * (span / 90)), 0, -10 * (span / 90));
    // its chin rests on the crag over the cave's way out, when that is near: the face looks down
    // the valley at the karts arriving, over the heads of those that come out of the cave
    // Its neck arches right over the road and its chin rests on the verge on the other side, 40 m
    // back along the approach: the face looks up the valley at the karts arriving, and they drive
    // under the neck. Where there is no room for that it curls up beside the road instead.
    let pillow: Place | null = null;
    const back = s - 39 * (span / 90);
    const hi = (((Math.round(back / track.main.step) % track.main.n) + track.main.n) % track.main.n);
    if (info.freeWidth(0, hi, -side, 30, 4) >= 22) {
      const hr = placeOn(track, 0, back);
      const at = ground(offsetPlace(hr, -side * (hr.halfWidth + (side > 0 ? hr.shoulderL : hr.shoulderR) + 14.5 * (span / 90)), 0, 0));
      const turn = 0.32;
      const fx = -hr.fwd.x * Math.cos(turn) + side * hr.right.x * Math.sin(turn);
      const fz = -hr.fwd.z * Math.cos(turn) + side * hr.right.z * Math.sin(turn);
      const l = Math.hypot(fx, fz) || 1;
      pillow = {
        pos: { x: at.pos.x, y: Math.max(at.pos.y, hr.pos.y - 1.5) - 0.3, z: at.pos.z },
        fwd: { x: fx / l, y: 0, z: fz / l },
        up: { x: 0, y: 1, z: 0 },
        right: { x: -fz / l, y: 0, z: fx / l },
      };
      keepOut.push({ x: at.pos.x, z: at.pos.z, r: 12 * (span / 90) });
    }
    creature.it = buildColossus(
      road,
      side,
      terrain.heightAt(spot.pos.x, spot.pos.z) - road.pos.y - 1,
      span,
      height,
      sweeper,
      kit.glow,
      detail === 0 ? 10 : detail === 1 ? 12 : 20,
      pillow,
      detail > 0,
      pillow ? 35 : 21,
    );
    keepOut.push({ x: spot.pos.x, z: spot.pos.z, r: 26 * (span / 90) });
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
  let hasCamp = false;
  for (const prop of track.props) {
    const p = propPlace(track, prop);
    switch (prop.kind) {
      case 'outpostGantry':
        arch(p);
        if (!hasCamp) {
          hasCamp = true;
          outpostCamp(dress, p, ground, setRng);
          const pod = offsetPlace(p, p.halfWidth + p.shoulderR + 13, 0, -6);
          keepOut.push({ x: pod.pos.x, z: pod.pos.z, r: 8 });
        }
        break;
      case 'outpostDome':
        outpostDome(b, ground(p), prop.scale);
        keepOut.push({ x: p.pos.x, z: p.pos.z, r: 7 * prop.scale });
        break;
      case 'outpostAntenna':
        outpostAntenna(b, ground(p), prop.scale);
        keepOut.push({ x: p.pos.x, z: p.pos.z, r: 3 });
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
  const body = creature.it;
  // its breath: a slow cloud of glowing mist rolling out of the nostrils
  if (body) vapour.cone(body.nose, 1.4, 5, 17, C.cyan, 0.24, 7);

  // ---- something new every hundred metres: logs, bones, nests; islands in the middle distance -----
  const main = track.main;
  const finds = [hollowLog, nest, boneArch] as const;
  let found = 0;
  for (let s = 35; s < main.length - 20; s += 88) {
    const i = Math.round(s / main.step) % main.n;
    const zone = info.zoneOfSample[i]!;
    if (zone === 'bridge' || zone === 'canyon' || isTunnel(main, i)) continue;
    const wl = info.freeWidth(0, i, -1, 22, 4);
    const wr = info.freeWidth(0, i, 1, 22, 4);
    const side = wl > wr ? -1 : 1;
    if (Math.max(wl, wr) < 13 || info.inside(0, i, side) > 0.3) continue;
    const road = samplePlace(main, i);
    const spot = ground(offsetPlace(road, side * (road.halfWidth + (side < 0 ? road.shoulderL : road.shoulderR) + setRng.range(6.5, 9)), 0, 0));
    if (Math.abs(spot.pos.y - road.pos.y) > 4 || keepOut.some((k) => Math.hypot(spot.pos.x - k.x, spot.pos.z - k.z) < k.r + 4)) continue;
    finds[found++ % finds.length]!(dress, { ...spot, up: { x: 0, y: 1, z: 0 } }, setRng);
    keepOut.push({ x: spot.pos.x, z: spot.pos.z, r: 5 });
  }
  // the hairpins and the climb: a stand of tall crystal on the outside of each bend, to steer by
  for (const name of ['hairpin1', 'climb', 'hairpin2', 'finalTurn']) {
    const tag = track.tags.get(name);
    if (!tag || tag.ribbon !== 0) continue;
    const i = Math.round(tag.s / main.step) % main.n;
    for (const side of [-1, 1]) {
      if (info.inside(0, i, side) > 0.3 || info.freeWidth(0, i, side, 26, 4) < 18) continue;
      const road = samplePlace(main, i);
      const spot = ground(offsetPlace(road, side * (road.halfWidth + (side < 0 ? road.shoulderL : road.shoulderR) + 12), 0, 0));
      if (keepOut.some((k) => Math.hypot(spot.pos.x - k.x, spot.pos.z - k.z) < k.r + 6)) continue;
      crystalSpire(b, { ...spot, up: { x: 0, y: 1, z: 0 } }, 1.25, setRng);
      keepOut.push({ x: spot.pos.x, z: spot.pos.z, r: 7 });
      break;
    }
  }
  // the islands inside the hairpins: the coiled shell-plant in the first, the bell pond in the second
  let heroes = 0;
  for (const name of ['hairpin1', 'hairpin2']) {
    const tag = track.tags.get(name);
    if (!tag || tag.ribbon !== 0) continue;
    const i = Math.round(tag.s / main.step) % main.n;
    const cv = main.curvature[i]!;
    if (Math.abs(cv) < 0.02) continue;
    const side = info.inside(0, i, 1) > info.inside(0, i, -1) ? 1 : -1;
    const road = samplePlace(main, i);
    const radius = 1 / Math.abs(cv);
    const room = radius - road.halfWidth - (side < 0 ? road.shoulderL : road.shoulderR);
    if (room < 5) continue;
    const c = ground(offsetPlace(road, side * radius, 0, 0));
    if (roadClearance(track, c.pos.x, c.pos.y, c.pos.z, 30, 30) < 4.5) continue;
    const here: Place = { pos: c.pos, up: { x: 0, y: 1, z: 0 }, right: { x: road.right.x, y: 0, z: road.right.z }, fwd: { x: road.fwd.x, y: 0, z: road.fwd.z } };
    if (heroes++ % 2 === 0) shellPlant(dress, here, Math.min(2.6, room * 0.24), C.pink, setRng);
    else bellPond(dress, here, Math.min(4.2, room * 0.5), setRng);
    keepOut.push({ x: c.pos.x, z: c.pos.z, r: Math.min(8, room) });
  }
  // the inside verge of every bend of the climb: low cushions of moss with small bells, so that the
  // lawn behind the barrier is never bare (nothing here stands taller than a kart's driver)
  {
    const from = track.tags.get('climbIn');
    const to = track.tags.get('finalTurn');
    if (from && to && from.ribbon === 0 && to.ribbon === 0)
      for (let s = from.s; s < to.s + 30 && s < main.length; s += detail === 0 ? 11 : 7) {
        const i = Math.round(s / main.step) % main.n;
        for (const side of [-1, 1]) {
          if (info.inside(0, i, side) < 0.6 || info.freeWidth(0, i, side, 8, 3) < 6) continue;
          const road = samplePlace(main, i);
          const at = ground(offsetPlace(road, side * (road.halfWidth + (side < 0 ? road.shoulderL : road.shoulderR) + setRng.range(2.6, 4.6)), 0, 0));
          if (at.pos.y < road.pos.y - 2 || at.pos.y > road.pos.y + 7) continue;
          vergeTuft(dress, { pos: at.pos, up: { x: 0, y: 1, z: 0 }, right: { x: road.right.x, y: 0, z: road.right.z }, fwd: { x: road.fwd.x, y: 0, z: road.fwd.z } }, -side, setRng);
        }
      }
  }
  // along the climb and into the last corner: stands of tall bell-trees, now on one side, now the other
  {
    const from = track.tags.get('climbIn');
    const to = track.tags.get('finalTurn');
    let stands = 0;
    if (from && to && from.ribbon === 0 && to.ribbon === 0)
      for (let s = from.s + 18; s < to.s + 25 && s < main.length; s += 34) {
        const i = Math.round(s / main.step) % main.n;
        const order = stands % 2 === 0 ? [-1, 1] : [1, -1];
        for (const side of order) {
          if (info.inside(0, i, side) > 0.3 || info.freeWidth(0, i, side, 16, 4) < 9) continue;
          const road = samplePlace(main, i);
          const at = ground(offsetPlace(road, side * (road.halfWidth + (side < 0 ? road.shoulderL : road.shoulderR) + 6.5), 0, 0));
          if (at.pos.y < road.pos.y - 2.2 || at.pos.y > road.pos.y + 5 || keepOut.some((k) => Math.hypot(at.pos.x - k.x, at.pos.z - k.z) < k.r + 3)) continue;
          bellTrees(dress, { pos: at.pos, up: { x: 0, y: 1, z: 0 }, right: { x: road.right.x, y: 0, z: road.right.z }, fwd: { x: road.fwd.x, y: 0, z: road.fwd.z } }, -side, setRng);
          keepOut.push({ x: at.pos.x, z: at.pos.z, r: 5 });
          stands++;
          break;
        }
      }
  }
  let islands = 0;
  for (let s = 80; s < main.length && islands < (detail === 0 ? 3 : 8); s += 120) {
    const i = Math.round(s / main.step) % main.n;
    if (isTunnel(main, i)) continue;
    const side = info.freeWidth(0, i, -1, 60, 6) > info.freeWidth(0, i, 1, 60, 6) ? -1 : 1;
    const road = samplePlace(main, i);
    const off = setRng.range(30, 48);
    const q = offsetPlace(road, side * (road.halfWidth + off), 0, setRng.range(-10, 10));
    const size = setRng.range(5, 9);
    const y = Math.max(terrain.heightAt(q.pos.x, q.pos.z), road.pos.y) + setRng.range(15, 26) + size;
    if (roadClearance(track, q.pos.x, y, q.pos.z, 80, 80) < 14) continue;
    islands++;
    floatingIsland(
      dress,
      { pos: { x: q.pos.x, y, z: q.pos.z }, up: { x: 0, y: 1, z: 0 }, right: { x: 1, y: 0, z: 0 }, fwd: { x: 0, y: 0, z: -1 } },
      size,
      setRng,
    );
  }

  // ---- the river: mist along it, and long-necked waders far down the water ------------------------
  if (river) {
    const n = detail === 0 ? 3 : 6;
    for (let k = 0; k < n; k++)
      vapour.card(offsetPlace(river.place, setRng.range(-6, 6), 1.6, -10 + k * 30), 44, 44, 0x2fd0c0, 0.15);
    const herd = detail === 2 ? 3 : detail === 1 ? 2 : 1;
    for (let k = 0; k < herd; k++) {
      const a = setRng.range(0, 6.28);
      const spot = offsetPlace(river.place, (k - 1) * 9, -1.2, 95 + k * 60);
      wader(
        dress,
        { ...spot, fwd: { x: Math.cos(a), y: 0, z: Math.sin(a) }, right: { x: -Math.sin(a), y: 0, z: Math.cos(a) } },
        1.1 + k * 0.25,
      );
    }
  }

  // ---- light shafts through the canopy, with pollen drifting in them ------------------------------
  const shafts = detail === 0 ? 3 : 7;
  let lit = 0;
  for (let s = 70; s < main.length && lit < shafts; s += main.length / (shafts + 1)) {
    const i = Math.round(s / main.step) % main.n;
    const zone = info.zoneOfSample[i]!;
    if (zone === 'bridge' || zone === 'canyon' || isTunnel(main, i)) continue;
    const side = lit % 2 === 0 ? -1 : 1;
    if (info.freeWidth(0, i, side, 20, 4) < 18) continue;
    const road = samplePlace(main, i);
    const foot = ground(offsetPlace(road, side * (road.halfWidth + setRng.range(8, 14)), 0, 0));
    const lean = setRng.range(0.2, 0.4) * side;
    const up = { x: road.right.x * lean, y: 1, z: road.right.z * lean };
    const len = Math.hypot(up.x, up.y, up.z);
    const beam: Place = { pos: foot.pos, fwd: road.fwd, right: road.right, up: { x: up.x / len, y: up.y / len, z: up.z / len } };
    vapour.cone(beam, 4.2, 1.2, 34, lit % 2 === 0 ? 0xbfffd8 : 0xffe8c0, 0.13);
    for (let k = 0; k < (detail === 0 ? 4 : 10); k++) {
      const h = setRng.range(1.5, 16);
      extraMotes.push({
        x: foot.pos.x + beam.up.x * h + setRng.range(-2, 2),
        y: foot.pos.y + beam.up.y * h,
        z: foot.pos.z + beam.up.z * h + setRng.range(-2, 2),
        hue: 0xfff0c0,
        size: 0.32,
        kind: 0,
        gain: 0.8,
      });
    }
    lit++;
  }

  // ---- assemble ----------------------------------------------------------------------------------
  const flora = buildFlora({
    info,
    terrain,
    rng: rng.fork(),
    density,
    detail,
    kit,
    keepOut,
    extraCrystals: b.crystals,
  });
  // spores puff out of the puffballs and drift off
  for (let k = 0; k < flora.puffs.length; k += 3)
    for (let j = 0; j < 3; j++)
      extraMotes.push({
        x: flora.puffs[k]! + setRng.range(-0.5, 0.5),
        y: flora.puffs[k + 1]! + 0.4 + j * 0.9,
        z: flora.puffs[k + 2]! + setRng.range(-0.5, 0.5),
        hue: C.amber,
        size: 0.3,
        kind: 0,
      });
  add(b.lit.mesh(kit.solid, 'rock'));
  add(b.glow.mesh(kit.glow, 'lights'));
  const stems = add(b.hazard.mesh(kit.glow, 'hazardStems'));
  if (stems) stems.userData.ignoreRoadCheck = true;
  // the cave's lining and what hangs in it keep the tunnel's own corridor (see cave.ts), not the open road's
  for (const mesh of [cave.rock.mesh(kit.solid, 'cave'), cave.glow.mesh(kit.glow, 'caveLights')]) {
    if (!mesh) continue;
    mesh.userData.ignoreRoadCheck = true;
    mesh.userData.tunnelLining = true;
    add(mesh);
  }
  for (const mesh of flora.meshes) add(mesh);
  if (body) {
    add(body.body);
    add(body.tail);
    add(body.eye);
    add(body.puffs);
  }
  if (fallSheets.length > 0) {
    const mesh = add(staticMesh(mergeSheets(fallSheets), kit.fall, 'waterfall'))!;
    // one sheet of it is the veil across the cave road, which is driven through
    mesh.userData.ignoreRoadCheck = true;
    mesh.renderOrder = 4;
  }
  if (river)
    add(
      staticMesh(
        sheet(river.place, -river.width / 2 - 34, river.width / 2 + 34, river.from - 16, 620, false),
        kit.river,
        'river',
      ),
    );
  const sky = add(buildSkyObjects(kit, detail))!;
  add(
    buildMotes(
      track,
      rng.fork(),
      quality === 'low' ? 300 : quality === 'medium' ? 520 : 800,
      terrain.heightAt,
      extraMotes,
      kit,
    ),
  );
  add(vapour.mesh(kit));
  group.updateMatrixWorld(true);

  let disposed = false;
  return {
    group,
    sky: SKY,
    update(time: number, _dt: number, camera: Camera): void {
      // every shader reads the one clock; only the sky and the sleeper are moved from here
      kit.update(time, camera);
      sky.position.copy(camera.position);
      body?.update(time, camera);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      group.traverse((o) => {
        if (o instanceof Mesh || o instanceof Points) o.geometry.dispose();
        if (o instanceof InstancedMesh) o.dispose();
      });
      kit.dispose();
      group.clear();
    },
  };
}
