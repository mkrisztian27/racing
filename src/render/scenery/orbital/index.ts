/**
 * Halo Station: the ring station, its hull and hangars, the planet below, ships drifting by.
 *
 * There is no ground and no world "up" here. The flat parts of the lap share one deck plane, taken
 * from the road frame at the start line; everything inside the ring is placed in the ring's own
 * coordinates, which are worked out from the road frames where the lap enters it. Set pieces hang
 * on the track author's props (`def.scenery.props`) and tags; a layout without them still gets the
 * backdrop, decks and roadside dressing.
 */
import { BoxGeometry, Color, DoubleSide, Group, InstancedMesh, LineSegments, Matrix4, Mesh, MeshBasicMaterial, Points, Vector3, type Material } from 'three';
import { gateBlockedSide } from '@/core/hazards';
import { EDGE_OPEN, makeFrame, SURF_GAP, type GateRuntime, type TrackRuntime } from '@/core/track';
import type { Scenery, SceneryContext } from '../types';
import { buildBackdrop, type Docked } from './backdrop';
import { cargoCrane, cargoFloor, containerStack, doorSignal, gatesOnRibbon, stackFits, tunnelCasings } from './cargo';
import { buildBridge, buildOuterHull, buildPlinth, Deck } from './deck';
import { bridgeFittings, holoSigns, outliers, roadsideScatter, stationCore, tubeExterior } from './dressing';
import { at, moved, splitByPlace, vec } from './geo';
import { airlockFrame, hangarBay, startGantry } from './hangar';
import { antennaMast, hullBreach, solarArray, type Debris } from './hull';
import { createKit, deckBasis, N, placeAt, tagS } from './kit';
import { habitatRing, ringFloorDressing, ringPortal, ringShape, type RingShape } from './ring';
import { fxMaterial, glowMaterial, litMaterial, TIME_WRAP } from './shaders';

/**
 * The hole in the road nearest to `s`, read from the surface flags: [start, end] in metres. The
 * simulation takes the nearest sample, so a hole begins half a step before its first flagged sample.
 */
function gapNear(track: TrackRuntime, ribbon: number, s: number): [number, number] | null {
  const rb = track.ribbons[ribbon];
  if (!rb) return null;
  let best = -1;
  for (let k = 0; k < rb.n; k++) if ((rb.surface[k]! & SURF_GAP) !== 0 && (best < 0 || Math.abs(k * rb.step - s) < Math.abs(best * rb.step - s))) best = k;
  if (best < 0 || Math.abs(best * rb.step - s) > 60) return null;
  let k0 = best;
  let k1 = best;
  while (k0 > 0 && (rb.surface[k0 - 1]! & SURF_GAP) !== 0) k0--;
  while (k1 < rb.n - 1 && (rb.surface[k1 + 1]! & SURF_GAP) !== 0) k1++;
  return [(k0 - 0.5) * rb.step, (k1 + 0.5) * rb.step];
}

/** The longest stretch of the main road with an open edge on either side: where the outer hull shows. */
function openRun(track: TrackRuntime): [number, number] | null {
  const rb = track.main;
  let best: [number, number] | null = null;
  let from = -1;
  for (let k = 0; k <= rb.n; k++) {
    const open = k < rb.n && (rb.edgeL[k] === EDGE_OPEN || rb.edgeR[k] === EDGE_OPEN);
    if (open && from < 0) from = k;
    if (!open && from >= 0) {
      if (!best || k - from > (best[1] - best[0]) / rb.step) best = [from * rb.step, (k - 1) * rb.step];
      from = -1;
    }
  }
  return best && best[1] - best[0] > 20 ? best : null;
}

const SKY = { top: 0x000003, horizon: 0x02060f, fog: 0x010206, fogDensity: 0.0006 };

export function buildOrbitalScenery(ctx: SceneryContext): Scenery {
  const { track } = ctx;
  const calm = ctx.reducedMotion ?? (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const kit = createKit(track, ctx.quality, calm);
  const group = new Group();
  group.name = 'halo-station';
  const f = makeFrame();
  const halfWidthAt = (ribbon: number, s: number): number => track.frameAt(ribbon, s, f).halfWidth;
  const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const prop = (kind: string) => track.props.find((p) => p.kind === kind);
  const gateNear = (ribbon: number, s: number): GateRuntime | undefined => track.features.find((g): g is GateRuntime => g.type === 'gate' && g.ribbon === ribbon && Math.abs(g.s - s) < 6);

  // ---- the deck, and where it must not go --------------------------------------------------
  const hangar = prop('hangar-bay');
  const airlock = prop('airlock-frame');
  const sAirlock = airlock && airlock.ribbon === 0 ? airlock.s : tagS(track, 'airlock');
  const hangarLength = hangar ? num(hangar.params.length, 180) : 0;
  const hangarWidth = hangar ? num(hangar.params.width, 44) : 0;
  const hangarHeight = hangar ? num(hangar.params.height, 16) : 0;
  const aheadOfHangar = hangar && sAirlock !== null ? sAirlock - hangar.s : Infinity;
  const hangarEnd = hangar ? Math.min(hangarLength / 2, aheadOfHangar > 0 ? aheadOfHangar + 12 : Infinity) : 0;
  // the grid is lined up with the hangar so its floor ends exactly at the walls
  const grid = hangar ? moved(deckBasis(kit, hangar), 0, 0, -hangarLength / 2) : deckBasis(kit, placeAt(track, 0, track.startS));
  const deck = new Deck(kit, grid);
  if (hangar) deck.setReach(hangar.s - hangarLength / 2, hangar.s + hangarEnd, Math.max(0, hangarWidth / 2 - halfWidthAt(0, hangar.s) - 1.5));

  const sGlassOut = tagS(track, 'glassOut');
  const sGlassIn = tagS(track, 'glassIn');
  const bridge: [number, number] | null = sAirlock !== null && sGlassOut !== null && sGlassOut > sAirlock ? [sAirlock + 14, sGlassOut - 2] : null;
  if (bridge) deck.setReach(bridge[0], bridge[1], 0, 26);
  const sCargo = tagS(track, 'cargo');
  // the outer hull replaces the deck exactly where the road's edges are open, as the road was built
  const openEdges = openRun(track);
  const hullRun: [number, number] | null = openEdges ? [openEdges[0] - 2, openEdges[1] + 2] : null;
  if (hullRun) deck.setReach(hullRun[0] + 4, hullRun[1] - 4, 0, 30);

  // ---- set pieces on the author's props ----------------------------------------------------
  const sIn = tagS(track, 'ringIn');
  const sOut = tagS(track, 'ringOut');
  let ring: RingShape | null = null;
  if (sIn !== null && sOut !== null && sOut > sIn) {
    const hint = prop('habitat-ring');
    ring = ringShape(track, sIn, sOut, hint ? { centre: vec(hint.pos), radius: num(hint.params.radius, NaN) || undefined, width: num(hint.params.width, NaN) || undefined } : undefined);
    habitatRing(kit, ring);
    ringFloorDressing(kit, ring);
    kit.reserved.push({ c: at({ o: ring.centre, x: ring.axis, y: ring.down, z: ring.fwd }, 0, ring.radius, 0), r: ring.width / 2 + 14 });
  }
  let debris: Debris | null = null;
  const signRng = kit.rng.fork();
  for (const p of track.props) {
    const hw = p.ribbon >= 0 ? halfWidthAt(p.ribbon, p.s) : 8;
    switch (p.kind) {
      case 'hangar-bay':
        hangarBay(kit, p, { length: hangarLength, width: hangarWidth, height: hangarHeight, endAt: hangarEnd }, deck);
        break;
      case 'start-gantry':
        startGantry(kit, p, hw);
        break;
      case 'airlock-frame': {
        const inside = hangar !== undefined && Math.abs(aheadOfHangar) < hangarLength / 2;
        airlockFrame(kit, p, hw, inside ? hangarWidth / 2 : hw + 8, inside ? hangarHeight : 11, gateNear(p.ribbon, p.s));
        break;
      }
      case 'ring-portal':
        if (ring) ringPortal(kit, p.ribbon, p.s, Math.abs(p.s - ring.sIn) < Math.abs(p.s - ring.sOut) ? -1 : 1, ring, signRng);
        break;
      case 'hull-breach': {
        // the prop only says which hole is meant: where it starts and ends is read off the road
        const gap = p.ribbon >= 0 ? gapNear(track, p.ribbon, p.s) : null;
        if (gap) debris = hullBreach(kit, placeAt(track, p.ribbon, (gap[0] + gap[1]) / 2), hw, gap[1] - gap[0], deck, group, p.ribbon, gap[0]);
        else debris = hullBreach(kit, p, hw, num(p.params.length, 10), deck, group, Math.max(0, p.ribbon), p.s);
        break;
      }
      case 'solar-array':
        solarArray(kit, p, p.scale);
        break;
      case 'antenna-mast':
        antennaMast(kit, p);
        break;
      case 'container-stack': {
        const b = deckBasis(kit, p);
        if (stackFits(kit, b, 3, 2, 3)) containerStack(kit, b, signRng, 3, 2, 3);
        cargoFloor(kit, b, signRng);
        kit.reserved.push({ c: b.o, r: 10 });
        break;
      }
      case 'cargo-crane':
        cargoCrane(kit, p, signRng);
        kit.reserved.push({ c: deckBasis(kit, p).o, r: 12 });
        break;
      case 'tube-door-signal':
        doorSignal(kit, p, gatesOnRibbon(kit, p.params.ribbon), signRng, Math.sign(p.d));
        break;
      default:
        break;
    }
  }
  tunnelCasings(kit, (ribbon, s) => ribbon === 0 && sAirlock !== null && airlock !== undefined && Math.abs(s - sAirlock) < 16);

  // ---- general systems ---------------------------------------------------------------------
  deck.build();
  buildPlinth(kit, deck);
  if (bridge) buildBridge(kit, bridge[0] + 2, bridge[1]);
  // (the deck-less stretch runs on through the glass tube; the gantries belong to the open part)
  if (bridge) bridgeFittings(kit, bridge[0] + 2, sGlassIn !== null && sGlassIn > bridge[0] + 30 ? Math.min(bridge[1], sGlassIn - 4) : bridge[1]);
  if (sGlassIn !== null && sGlassOut !== null) tubeExterior(kit, sGlassIn, sGlassOut);
  if (hullRun) buildOuterHull(kit, hullRun[0], hullRun[1]);
  stationCore(kit);
  const docked: Docked[] = [];
  outliers(kit, docked);
  const sTubeOut = tagS(track, 'tubeOut');
  roadsideScatter(kit, deck, sCargo !== null && sTubeOut !== null ? [sCargo, sTubeOut] : null);
  holoSigns(kit);
  const backdrop = buildBackdrop(kit, group, docked);

  // ---- meshes ------------------------------------------------------------------------------
  kit.neon.append(kit.chase);
  const materials: Material[] = [litMaterial(kit.fx, false), litMaterial(kit.fx, true), glowMaterial(kit.fx), fxMaterial(kit.fx)];
  const layers = [
    { name: 'station', geo: kit.lit },
    { name: 'station-moving', geo: kit.mov },
    { name: 'station-glow', geo: kit.neon },
    { name: 'station-fields', geo: kit.field },
  ];
  layers.forEach((layer, i) => {
    if (layer.geo.empty) {
      materials[i]!.dispose();
      return;
    }
    const whole = layer.geo.toGeometry();
    // Medium is where every phone starts: there the solid hull goes up in parts, and a frame draws
    // those in view. (Low has little to leave out, and High runs where it does not matter.)
    if (layer.name === 'station' && ctx.quality === 'medium') {
      for (const part of splitByPlace(whole, 3)) {
        const mesh = new Mesh(part, materials[i]);
        mesh.name = layer.name;
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
      }
      return;
    }
    const mesh = new Mesh(whole, materials[i]);
    mesh.name = layer.name;
    mesh.matrixAutoUpdate = false;
    // parts move in the vertex shader, cards turn to the camera: the resting bounds mean little
    if (i === 1 || i === 3) mesh.frustumCulled = false;
    // the fields are light you can drive through, never a solid thing
    if (layer.name === 'station-fields') {
      mesh.userData.ignoreRoadCheck = true;
      mesh.renderOrder = 4;
    }
    group.add(mesh);
  });

  // signal lamps: one box each, recoloured when its gates change (double-sided, because a road
  // frame is left-handed and turns the unit box inside out)
  const open = new Color().setRGB(N.green[0], N.green[1], N.green[2]);
  const shut = new Color().setRGB(N.red[0], N.red[1], N.red[2]);
  const lamps = kit.signals;
  const lampState = new Int8Array(lamps.length).fill(-1);
  let lampMesh: InstancedMesh | null = null;
  if (lamps.length > 0) {
    lampMesh = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ toneMapped: false, side: DoubleSide }), lamps.length);
    lampMesh.name = 'signal-lamps';
    const m = new Matrix4();
    const x = new Vector3();
    const y = new Vector3();
    const z = new Vector3();
    lamps.forEach((lamp, i) => {
      const { basis: b, size } = lamp;
      m.makeBasis(x.set(b.x[0], b.x[1], b.x[2]).multiplyScalar(size[0]), y.set(b.y[0], b.y[1], b.y[2]).multiplyScalar(size[1]), z.set(b.z[0], b.z[1], b.z[2]).multiplyScalar(size[2]));
      m.setPosition(b.o[0], b.o[1], b.o[2]);
      lampMesh!.setMatrixAt(i, m);
      lampMesh!.setColorAt(i, shut);
    });
    group.add(lampMesh);
  }
  const setLamps = (time: number): void => {
    if (!lampMesh) return;
    let changed = false;
    for (let i = 0; i < lamps.length; i++) {
      const lamp = lamps[i]!;
      let isOpen = 1;
      for (let g = 0; g < lamp.gates.length; g++) if (gateBlockedSide(lamp.gates[g]!, time) !== lamp.blockedSide) isOpen = 0;
      if (lampState[i] === isOpen) continue;
      lampState[i] = isOpen;
      lampMesh.setColorAt(i, isOpen ? open : shut);
      changed = true;
    }
    if (changed && lampMesh.instanceColor) lampMesh.instanceColor.needsUpdate = true;
  };
  setLamps(0);

  return {
    group,
    sky: SKY,
    update(time, _dt, camera) {
      // the one clock of every shader here, wrapped so single precision holds for hours
      kit.fx.time.value = time % TIME_WRAP;
      backdrop.update(time, camera);
      debris?.update(time);
      setLamps(time);
    },
    dispose() {
      // the fleets share one material: each is freed once
      const used = new Set<Material>();
      group.traverse((o) => {
        if (!(o instanceof Mesh || o instanceof Points || o instanceof LineSegments)) return;
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) used.add(m);
        if (o instanceof InstancedMesh) o.dispose();
      });
      for (const m of used) m.dispose();
      group.clear();
    },
  };
}
