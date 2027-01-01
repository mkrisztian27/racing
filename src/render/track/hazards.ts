/**
 * Moving hazards: sweepers, gates and geysers. Their state is a pure function of race time
 * (core/hazards.ts), so what is drawn here is exactly what the simulation collides with.
 * Every hazard warns before it acts: blinking lamps, a swelling glow.
 */
import { AdditiveBlending, BoxGeometry, CircleGeometry, CylinderGeometry, DoubleSide, Group, IcosahedronGeometry, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, SphereGeometry, TorusGeometry, Vector3, type BufferGeometry, type Material } from 'three';
import { GEYSER_ERUPT_TIME, gateBlockedSide, gateTimeToSwap, geyserPhase, sweeperActive, sweeperD } from '@/core/hazards';
import { damp } from '@/core/math';
import { makeFrame, type GateRuntime, type GeyserRuntime, type SweeperRuntime, type TrackRuntime } from '@/core/track';
import type { ThemePalette } from '../core/palette';
import { GATE_HEIGHT } from './featureGeometry';
import { frameBasis } from './itemBoxes';
import { WALL_HEIGHT } from './ribbonGeometry';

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
  const geo = <T extends BufferGeometry>(g: T): T => (geometries.push(g), g);
  const mat = <T extends Material>(m: T): T => (materials.push(m), m);

  const lampGeometry = geo(new SphereGeometry(0.32, 10, 8));
  const lampOff = mat(new MeshBasicMaterial({ color: 0x2a2a3a }));
  const lampWarn = mat(new MeshBasicMaterial({ color: pal.hazard, toneMapped: false }));
  const lampGo = mat(new MeshBasicMaterial({ color: 0x5dff8a, toneMapped: false }));
  const droneGeometry = geo(new IcosahedronGeometry(1, 1));
  const droneMaterial = mat(new MeshLambertMaterial({ color: pal.hazard, emissive: pal.hazard, emissiveIntensity: 0.55, flatShading: true }));
  const ringGeometry = geo(new TorusGeometry(1.3, 0.09, 6, 24));
  const ringMaterial = mat(new MeshBasicMaterial({ color: pal.line, toneMapped: false }));
  const panelGeometry = geo(new BoxGeometry(1, 1, 1));
  const panelMaterial = mat(new MeshBasicMaterial({ color: pal.hazard, transparent: true, opacity: 0.78, toneMapped: false, side: DoubleSide }));
  const discGeometry = geo(new CircleGeometry(1, 24));
  const glowMaterial = mat(new MeshBasicMaterial({ color: pal.hazard, transparent: true, opacity: 0.7, blending: AdditiveBlending, depthWrite: false, toneMapped: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  const columnGeometry = geo(new CylinderGeometry(0.75, 1, 1, 14, 1, true));
  columnGeometry.translate(0, 0.5, 0);
  const columnMaterial = mat(new MeshBasicMaterial({ color: pal.line, transparent: true, opacity: 0.6, blending: AdditiveBlending, depthWrite: false, toneMapped: false, side: DoubleSide }));

  const frame = makeFrame();
  const basis = new Matrix4();
  const scaleM = new Matrix4();
  const p = new Vector3();
  const updaters: ((time: number, dt: number) => void)[] = [];

  const fixed = (mesh: Mesh): Mesh => {
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    return mesh;
  };
  /** Places a mesh at (d, h, along) in the frame at a feature, scaled per axis (across, up, along). */
  const place = (mesh: Mesh, ribbon: number, s: number, d: number, h: number, along: number, sx: number, sy: number, sz: number): void => {
    track.frameAt(ribbon, s, frame);
    frameBasis(frame, basis);
    p.set(
      frame.p.x + frame.r.x * d + frame.n.x * h + frame.t.x * along,
      frame.p.y + frame.r.y * d + frame.n.y * h + frame.t.y * along,
      frame.p.z + frame.r.z * d + frame.n.z * h + frame.t.z * along,
    );
    mesh.matrix.copy(basis).multiply(scaleM.makeScale(sx, sy, sz)).setPosition(p);
  };

  const addSweeper = (f: SweeperRuntime): void => {
    const drone = fixed(new Mesh(droneGeometry, droneMaterial));
    const ring = fixed(new Mesh(ringGeometry, ringMaterial));
    track.frameAt(f.ribbon, f.s, frame);
    const edge = frame.halfWidth + 0.25;
    const lamps = [-1, 1].map((side) => {
      const lamp = fixed(new Mesh(lampGeometry, lampOff));
      place(lamp, f.ribbon, f.s, side * edge, WALL_HEIGHT + 0.5, 0, 1.4, 1.4, 1.4);
      return lamp;
    });
    updaters.push((time) => {
      const active = sweeperActive(f, time);
      drone.visible = ring.visible = active;
      if (active) {
        const d = sweeperD(f, time);
        const bob = 0.12 * Math.sin(time * 3 + f.id);
        place(drone, f.ribbon, f.s, d, f.radius * 0.95 + bob, 0, f.radius, f.radius * 0.8, f.radius);
        place(ring, f.ribbon, f.s, d, f.radius * 0.95 + bob, 0, f.radius, f.radius, f.radius);
        ring.matrix.multiply(scaleM.makeRotationX(Math.PI / 2 + 0.25 * Math.sin(time * 2))).multiply(basis.makeRotationZ(time * 2));
      }
      // 'cross' traffic announces itself before it appears; a ping-pong sweeper just pulses
      const untilNext = (1 - fract(time / f.period + f.phase)) * f.period;
      const warn = f.motion === 'cross' ? active || untilNext < WARN_TIME : true;
      const blink = Math.sin(time * (f.motion === 'cross' ? 14 : 5)) > 0;
      for (const lamp of lamps) lamp.material = warn && blink ? lampWarn : lampOff;
    });
  };

  const addGate = (f: GateRuntime): void => {
    track.frameAt(f.ribbon, f.s, frame);
    const half = frame.halfWidth;
    const sides = [-1, 1] as const;
    const panels = sides.map(() => fixed(new Mesh(panelGeometry, panelMaterial)));
    const lamps = sides.map((side) => {
      const lamp = fixed(new Mesh(lampGeometry, lampOff));
      place(lamp, f.ribbon, f.s, (side * half) / 2, GATE_HEIGHT + 1.5, -0.75, 1.8, 1.8, 1.8);
      return lamp;
    });
    const raised = [0, 0];
    updaters.push((time, dt) => {
      const blocked = gateBlockedSide(f, time);
      const swapping = gateTimeToSwap(f, time) < WARN_TIME && Math.sin(time * 14) > 0;
      sides.forEach((side, i) => {
        const isBlocked = side === blocked;
        raised[i] = damp(raised[i]!, isBlocked ? 1 : 0, 14, dt > 0 ? dt : 1);
        const k = raised[i]!;
        const panel = panels[i]!;
        panel.visible = k > 0.02;
        if (panel.visible) place(panel, f.ribbon, f.s, (side * half) / 2, (GATE_HEIGHT * k) / 2, 0, half - 0.25, GATE_HEIGHT * k, 1);
        lamps[i]!.material = swapping ? lampOff : isBlocked ? lampWarn : lampGo;
      });
    });
  };

  const addGeyser = (f: GeyserRuntime): void => {
    const disc = fixed(new Mesh(discGeometry, glowMaterial));
    const column = fixed(new Mesh(columnGeometry, columnMaterial));
    updaters.push((time) => {
      const phase = geyserPhase(f, time);
      const t = fract(time / f.period + f.phase) * f.period;
      disc.visible = phase !== 0;
      column.visible = phase === 2;
      if (phase === 1) {
        // the glow swells and flickers faster as the eruption nears
        const k = Math.min(1, Math.max(0, (t - (f.period - GEYSER_ERUPT_TIME - f.warn)) / f.warn));
        const size = f.radius * (0.25 + 0.75 * k) * (1 + 0.08 * Math.sin(time * (10 + 20 * k)));
        place(disc, f.ribbon, f.s, f.d, 0.05, 0, size, size, size);
        disc.matrix.multiply(scaleM.makeRotationX(-Math.PI / 2));
      } else if (phase === 2) {
        const k = (t - (f.period - GEYSER_ERUPT_TIME)) / GEYSER_ERUPT_TIME;
        place(disc, f.ribbon, f.s, f.d, 0.05, 0, f.radius, f.radius, f.radius);
        disc.matrix.multiply(scaleM.makeRotationX(-Math.PI / 2));
        const height = 4 + 8 * Math.sin(Math.min(1, k * 1.6) * Math.PI * 0.5);
        place(column, f.ribbon, f.s, f.d, 0, 0, f.radius * 0.8, height, f.radius * 0.8);
      }
    });
  };

  for (const f of track.features) {
    if (f.type === 'sweeper') addSweeper(f);
    else if (f.type === 'gate') addGate(f);
    else if (f.type === 'geyser') addGeyser(f);
  }

  return {
    group,
    update(time, dt) {
      for (const fn of updaters) fn(time, dt);
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
