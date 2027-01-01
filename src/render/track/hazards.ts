/**
 * Moving hazards: sweepers, gates and geysers. Their state is a pure function of race time
 * (core/hazards.ts), so what is drawn here is exactly what the simulation collides with.
 * Every hazard warns before it acts: blinking lamps, a swelling glow.
 *
 * Everything is instanced: one draw call per sweeper shape, one for all warning lamps, one for
 * all gate doors, two for all geysers, however many of each a track has.
 */
import { AdditiveBlending, BoxGeometry, CircleGeometry, Color, CylinderGeometry, DataTexture, DoubleSide, DynamicDrawUsage, Group, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, Matrix4, MeshBasicMaterial, RepeatWrapping, SRGBColorSpace, SphereGeometry, Vector3, type BufferGeometry, type Material, type Texture } from 'three';
import { GEYSER_ERUPT_TIME, gateBlockedSide, gateTimeToSwap, geyserPhase, sweeperActive, sweeperD } from '@/core/hazards';
import { damp } from '@/core/math';
import { makeFrame, type GateRuntime, type GeyserRuntime, type SweeperRuntime, type TrackRuntime } from '@/core/track';
import type { ThemePalette } from '../core/palette';
import { GATE_DOOR_LIFT, GATE_HEIGHT, GATE_TOP } from './featureGeometry';
import { frameBasis } from './itemBoxes';
import { buildSweeperModel, stripeTile, sweeperLook, type SweeperLook } from './looks';
import { WALL_HEIGHT } from './ribbonGeometry';
import { toGeometry } from './trackMesh';

export interface HazardVisuals {
  readonly group: Group;
  update(time: number, dt: number): void;
  dispose(): void;
}

/** Seconds of warning the lamps give before a sweeper crosses or a gate swaps. */
const WARN_TIME = 1.5;

function fract(x: number): number {
  return x - Math.floor(x);
}

export function createHazardVisuals(track: TrackRuntime, pal: ThemePalette): HazardVisuals {
  const group = new Group();
  group.name = 'hazards';
  const geometries: BufferGeometry[] = [];
  const materials: Material[] = [];
  const textures: Texture[] = [];
  const meshes: InstancedMesh[] = [];
  const geo = <T extends BufferGeometry>(g: T): T => (geometries.push(g), g);
  const mat = <T extends Material>(m: T): T => (materials.push(m), m);
  const instanced = (geometry: BufferGeometry, material: Material, count: number, order = 0): InstancedMesh => {
    const mesh = new InstancedMesh(geometry, material, count);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    // instances are spread along the whole track
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    meshes.push(mesh);
    group.add(mesh);
    return mesh;
  };

  const sweepers = track.features.filter((f): f is SweeperRuntime => f.type === 'sweeper');
  const gates = track.features.filter((f): f is GateRuntime => f.type === 'gate');
  const geysers = track.features.filter((f): f is GeyserRuntime => f.type === 'geyser');

  const frame = makeFrame();
  const basis = new Matrix4();
  const local = new Matrix4();
  const spin = new Matrix4();
  const out = new Matrix4();
  const p = new Vector3();
  const HIDDEN = new Matrix4().makeScale(0, 0, 0);
  /** The matrix for a model at (d, h, along) in the frame at a feature, scaled per axis (across, up, along), turned about up. */
  const at = (ribbon: number, s: number, d: number, h: number, along: number, sx: number, sy: number, sz: number, turn = 0): Matrix4 => {
    track.frameAt(ribbon, s, frame);
    frameBasis(frame, basis);
    p.set(
      frame.p.x + frame.r.x * d + frame.n.x * h + frame.t.x * along,
      frame.p.y + frame.r.y * d + frame.n.y * h + frame.t.y * along,
      frame.p.z + frame.r.z * d + frame.n.z * h + frame.t.z * along,
    );
    out.copy(basis);
    if (turn !== 0) out.multiply(spin.makeRotationY(turn));
    return out.multiply(local.makeScale(sx, sy, sz)).setPosition(p);
  };

  const updaters: ((time: number, dt: number) => void)[] = [];

  // ---- warning lamps: one instanced mesh, coloured per instance -------------------------------
  const lampCount = (sweepers.length + gates.length) * 2;
  const lamps = lampCount > 0 ? instanced(geo(new SphereGeometry(0.32, 10, 8)), mat(new MeshBasicMaterial({ toneMapped: false })), lampCount) : null;
  const lampOff = new Color(0x2a2a3a);
  const lampWarn = new Color(pal.hazard).multiplyScalar(1.5);
  const lampGo = new Color(0x5dff8a).multiplyScalar(1.3);
  let nextLamp = 0;

  // ---- sweepers: one instanced mesh per shape -------------------------------------------------
  const byLook = new Map<SweeperLook, SweeperRuntime[]>();
  for (const f of sweepers) {
    const look = sweeperLook(f.look);
    byLook.set(look, [...(byLook.get(look) ?? []), f]);
  }
  const modelMaterial = sweepers.length > 0 ? mat(new MeshBasicMaterial({ vertexColors: true, toneMapped: false })) : null;
  for (const [look, list] of byLook) {
    const mesh = instanced(geo(toGeometry(buildSweeperModel(look, pal), 'flat')), modelMaterial!, list.length);
    list.forEach((f, i) => {
      track.frameAt(f.ribbon, f.s, frame);
      const edge = frame.halfWidth + 0.25;
      const lampIndex = nextLamp;
      nextLamp += 2;
      for (const side of [-1, 1]) lamps!.setMatrixAt(lampIndex + (side < 0 ? 0 : 1), at(f.ribbon, f.s, side * edge, WALL_HEIGHT + 0.5, 0, 1.4, 1.4, 1.4));
      // a bus faces the way it travels; the tail's arch leaves over the side the creature sits on
      const heading = look === 'bus' && f.to < f.from ? Math.PI : 0;
      updaters.push((time) => {
        const active = sweeperActive(f, time);
        if (active) {
          const d = sweeperD(f, time);
          const bob = look === 'tail' ? 0 : 0.06 * f.radius * Math.sin(time * 3 + f.id);
          const turn = look === 'drone' ? time * 1.3 + f.id : look === 'tail' ? 0.12 * Math.sin(time * 1.7) : heading;
          mesh.setMatrixAt(i, at(f.ribbon, f.s, d, bob, 0, f.radius, f.radius, f.radius, turn));
        } else {
          mesh.setMatrixAt(i, HIDDEN);
        }
        // 'cross' traffic announces itself before it appears; a ping-pong sweeper just pulses
        const untilNext = (1 - fract(time / f.period + f.phase)) * f.period;
        const warn = f.motion === 'cross' ? active || untilNext < WARN_TIME : true;
        const blink = Math.sin(time * (f.motion === 'cross' ? 14 : 5)) > 0;
        const color = warn && blink ? lampWarn : lampOff;
        lamps!.setColorAt(lampIndex, color);
        lamps!.setColorAt(lampIndex + 1, color);
      });
    });
  }

  // ---- gates: a striped door per half that drops shut and lifts clear ---------------------------
  if (gates.length > 0) {
    const tile = new DataTexture(stripeTile(64, [1, 0.78, 0.1], [0.07, 0.07, 0.1]), 64, 64);
    tile.colorSpace = SRGBColorSpace;
    tile.wrapS = tile.wrapT = RepeatWrapping;
    // smooth close up (a door fills the screen when you reach it) and calm far away
    tile.magFilter = LinearFilter;
    tile.minFilter = LinearMipmapLinearFilter;
    tile.generateMipmaps = true;
    tile.repeat.set(6, 2);
    tile.needsUpdate = true;
    textures.push(tile);
    const doors = instanced(geo(new BoxGeometry(1, 1, 1)), mat(new MeshBasicMaterial({ map: tile, toneMapped: false })), gates.length * 2);
    gates.forEach((f, g) => {
      track.frameAt(f.ribbon, f.s, frame);
      const half = frame.halfWidth;
      const lampIndex = nextLamp;
      nextLamp += 2;
      const sides = [-1, 1] as const;
      sides.forEach((side, i) => lamps!.setMatrixAt(lampIndex + i, at(f.ribbon, f.s, (side * half) / 2, GATE_TOP - 0.1, -0.75, 1.8, 1.8, 1.8)));
      const shut = [0, 0];
      updaters.push((time, dt) => {
        const blocked = gateBlockedSide(f, time);
        const swapping = gateTimeToSwap(f, time) < WARN_TIME && Math.sin(time * 14) > 0;
        sides.forEach((side, i) => {
          const isBlocked = side === blocked;
          shut[i] = damp(shut[i]!, isBlocked ? 1 : 0, 14, dt > 0 ? dt : 1);
          // an open door waits overhead, clear of karts and of the camera behind them
          const lift = GATE_DOOR_LIFT * (1 - shut[i]!);
          doors.setMatrixAt(g * 2 + i, at(f.ribbon, f.s, (side * half) / 2, lift + GATE_HEIGHT / 2, 0, half - 0.25, GATE_HEIGHT, 1));
          lamps!.setColorAt(lampIndex + i, swapping ? lampOff : isBlocked ? lampWarn : lampGo);
        });
      });
    });
  }

  // ---- geysers: a glow on the vent that swells, then a rising column ---------------------------
  if (geysers.length > 0) {
    const discGeometry = geo(new CircleGeometry(1, 24));
    discGeometry.rotateX(-Math.PI / 2);
    const glowMaterial = mat(new MeshBasicMaterial({ color: pal.hazard, transparent: true, opacity: 0.7, blending: AdditiveBlending, depthWrite: false, toneMapped: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    const columnGeometry = geo(new CylinderGeometry(0.55, 1, 1, 14, 1, true));
    columnGeometry.translate(0, 0.5, 0);
    const columnMaterial = mat(new MeshBasicMaterial({ color: pal.line, transparent: true, opacity: 0.6, blending: AdditiveBlending, depthWrite: false, toneMapped: false, side: DoubleSide }));
    const discs = instanced(discGeometry, glowMaterial, geysers.length, 3);
    const columns = instanced(columnGeometry, columnMaterial, geysers.length, 4);
    geysers.forEach((f, i) => {
      updaters.push((time) => {
        const phase = geyserPhase(f, time);
        const t = fract(time / f.period + f.phase) * f.period;
        if (phase === 0) {
          // idle: a wisp of steam shows that this ring on the road is a vent
          discs.setMatrixAt(i, HIDDEN);
          const wisp = 0.9 + 0.35 * Math.sin(time * 2.3 + f.id);
          columns.setMatrixAt(i, at(f.ribbon, f.s, f.d, 0, 0, f.radius * 0.28, wisp, f.radius * 0.28));
        } else if (phase === 1) {
          // the glow swells and flickers faster as the eruption nears
          const k = Math.min(1, Math.max(0, (t - (f.period - GEYSER_ERUPT_TIME - f.warn)) / f.warn));
          const size = f.radius * (0.25 + 0.75 * k) * (1 + 0.08 * Math.sin(time * (10 + 20 * k)));
          discs.setMatrixAt(i, at(f.ribbon, f.s, f.d, 0.2, 0, size, 1, size));
          columns.setMatrixAt(i, at(f.ribbon, f.s, f.d, 0, 0, f.radius * (0.28 + 0.2 * k), 1.2 + 1.6 * k, f.radius * (0.28 + 0.2 * k)));
        } else {
          const k = (t - (f.period - GEYSER_ERUPT_TIME)) / GEYSER_ERUPT_TIME;
          discs.setMatrixAt(i, at(f.ribbon, f.s, f.d, 0.2, 0, f.radius, 1, f.radius));
          const height = 4 + 8 * Math.sin(Math.min(1, k * 1.6) * Math.PI * 0.5);
          columns.setMatrixAt(i, at(f.ribbon, f.s, f.d, 0, 0, f.radius * 0.8, height, f.radius * 0.8));
        }
      });
    });
  }

  return {
    group,
    update(time, dt) {
      for (const fn of updaters) fn(time, dt);
      for (const mesh of meshes) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      for (const mesh of meshes) mesh.dispose();
    },
  };
}
