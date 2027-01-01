/**
 * Moving hazards: sweepers, gates and geysers. Their state is a pure function of race time
 * (core/hazards.ts), so what is drawn here is exactly what the simulation collides with.
 * Every hazard warns before it acts: blinking lamps, a swelling glow.
 *
 * Everything is instanced: one draw call per sweeper shape, one for all warning lamps, one for
 * all gate doors and one for the force fields in their frames, two for all geysers, however many
 * of each a track has. A lamp is a glass dome in a housing, so it is a lamp when it is dark too;
 * a door is a slab with a frame, a window and a status bar, and says from far off whether its
 * half of the road is shut (red), open (green, and lifted clear) or about to change (amber). The shapes and their placement are decided here; their surfaces come from
 * the surface shaders (surface/hazards.ts).
 */
import { BoxGeometry, BufferAttribute, BufferGeometry, CircleGeometry, Color, CylinderGeometry, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, SphereGeometry, Vector3, type Material } from 'three';
import { GEYSER_ERUPT_TIME, gateBlockedSide, gateTimeToSwap, geyserPhase, sweeperActive, sweeperD } from '@/core/hazards';
import { clamp01, damp } from '@/core/math';
import { makeFrame, type GateRuntime, type GeyserRuntime, type SweeperRuntime, type TrackRuntime } from '@/core/track';
import type { SurfaceContext } from '../surface/context';
import { WARN_TIME, createHazardMaterial, lampLit, ventLevel } from '../surface/hazards';
import { frameBasis } from '../surface/itemBoxes';
import { GATE_DOOR_LIFT, GATE_HEIGHT, GATE_TOP } from './featureGeometry';
import { buildSweeperModel, sweeperLook, type SweeperLook } from './looks';
import { WALL_HEIGHT } from './ribbonGeometry';
import { toGeometry } from './trackMesh';

export interface HazardVisuals {
  readonly group: Group;
  update(time: number, dt: number): void;
  dispose(): void;
}

function fract(x: number): number {
  return x - Math.floor(x);
}

/** How deep a gate's door is along the track, and the force field that stands just proud of it. */
const DOOR_DEPTH = 0.6;
const FIELD_DEPTH = 0.72;

/** Where a leaf ends, metres from the centre line: a kart's half width short of it, because a kart in the middle gets past. */
const LEAF_END = 1;
/** … and where two gates stand on one spot: both leaves can be shut at once there, with no way between them. */
const LEAF_END_JOINT = 0.125;
/** How far a hover-bus rises to clear the barriers it crosses. */
const BUS_HOP = 0.7;

/**
 * Gates that stand on one and the same spot are one door in the picture, in the order of the
 * track's features: drawn one inside the other, their leaves and lamps would fight for the same pixels.
 */
export function gateDoors(gates: readonly GateRuntime[]): GateRuntime[][] {
  const doors: GateRuntime[][] = [];
  for (const g of gates) {
    const same = doors.find((d) => d[0]!.ribbon === g.ribbon && Math.abs(d[0]!.s - g.s) < 0.5);
    if (same) same.push(g);
    else doors.push([g]);
  }
  return doors;
}

/** Whether a door's leaf on this side is shut: any one of its gates shuts it. */
export function leafShut(door: readonly GateRuntime[], side: -1 | 1, time: number): boolean {
  return door.some((g) => gateBlockedSide(g, time) === side);
}

/** Whether that leaf opens or shuts within the next `within` seconds. */
export function leafSwaps(door: readonly GateRuntime[], side: -1 | 1, time: number, within: number): boolean {
  const shut = leafShut(door, side, time);
  return door.some((g) => {
    const t = gateTimeToSwap(g, time);
    return t < within && leafShut(door, side, time + t + 1e-3) !== shut;
  });
}

/** How far a bus hovers above its usual height at lateral position d, for a barrier `edge` metres out. */
export function busHop(d: number, edge: number, radius: number): number {
  const k = clamp01((Math.abs(d) - (edge - 2 * radius)) / radius);
  return BUS_HOP * k * k * (3 - 2 * k);
}

/**
 * A warning lamp: a glass dome in a socket with a cap on top. The housing is marked for the lamp
 * shader by texture coordinates outside 0..1 (2, 2), so one mesh carries both.
 */
export function createLampGeometry(): BufferGeometry {
  const parts: [BufferGeometry, boolean][] = [
    // (96 triangles in all, fewer than the bare ball it replaces: the ends nobody sees stay open)
    [new SphereGeometry(0.3, 8, 5), false],
    [new CylinderGeometry(0.28, 0.4, 0.3, 8, 1, true).translate(0, -0.27, 0), true],
    [new CylinderGeometry(0.03, 0.24, 0.1, 8, 1, true).translate(0, 0.32, 0), true],
  ];
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  for (const [part, housing] of parts) {
    const flat = part.index ? part.toNonIndexed() : part;
    position.push(...(flat.getAttribute('position').array as Float32Array));
    normal.push(...(flat.getAttribute('normal').array as Float32Array));
    const uvs = flat.getAttribute('uv').array as Float32Array;
    for (let i = 0; i < uvs.length; i++) uv.push(housing ? 2 : uvs[i]!);
    if (flat !== part) flat.dispose();
    part.dispose();
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  return g;
}

export function createHazardVisuals(track: TrackRuntime, ctx: SurfaceContext): HazardVisuals {
  const group = new Group();
  group.name = 'hazards';
  const pal = ctx.palette;
  const reduced = (): boolean => ctx.motion.value < 0.5;
  const geometries: BufferGeometry[] = [];
  const materials: Material[] = [];
  const meshes: InstancedMesh[] = [];
  const geo = <T extends BufferGeometry>(g: T): T => (geometries.push(g), g);
  const mat = <T extends Material>(m: T): T => (materials.push(m), m);
  /** One float4 per instance for the surface shaders (aState), uploaded every frame. */
  const states: InstancedBufferAttribute[] = [];
  const stateOf = (geometry: BufferGeometry, count: number): Float32Array => {
    const array = new Float32Array(count * 4);
    const attribute = new InstancedBufferAttribute(array, 4);
    attribute.setUsage(DynamicDrawUsage);
    geometry.setAttribute('aState', attribute);
    states.push(attribute);
    return array;
  };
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
  const gates = gateDoors(track.features.filter((f): f is GateRuntime => f.type === 'gate'));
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
  const lamps = lampCount > 0 ? instanced(geo(createLampGeometry()), mat(createHazardMaterial(ctx, 'lamp')), lampCount) : null;
  // a lit lamp is a glow core: its brightest channel lands between 1.3 and 2.5 after the bulb shading
  const lampWarn = new Color(pal.hazard).multiplyScalar(1.8);
  // unlit, the glass keeps a dim tint of its warning colour (the shader adds the dome's highlight)
  const lampOff = new Color(pal.hazard).multiplyScalar(0.13).add(new Color(0x10131c));
  const lampGo = new Color(0x5dff8a).multiplyScalar(1.6);
  let nextLamp = 0;

  // ---- sweepers: one instanced mesh per shape -------------------------------------------------
  const byLook = new Map<SweeperLook, SweeperRuntime[]>();
  for (const f of sweepers) {
    const look = sweeperLook(f.look);
    byLook.set(look, [...(byLook.get(look) ?? []), f]);
  }
  const modelMaterial = sweepers.length > 0 ? mat(createHazardMaterial(ctx, 'model')) : null;
  for (const [look, list] of byLook) {
    const mesh = instanced(geo(toGeometry(buildSweeperModel(look, pal), 'flat')), modelMaterial!, list.length);
    list.forEach((f, i) => {
      track.frameAt(f.ribbon, f.s, frame);
      const edge = frame.halfWidth + 0.25;
      const wall = frame.halfWidth + Math.min(frame.shoulderL, frame.shoulderR);
      const lampIndex = nextLamp;
      nextLamp += 2;
      for (const side of [-1, 1]) lamps!.setMatrixAt(lampIndex + (side < 0 ? 0 : 1), at(f.ribbon, f.s, side * edge, WALL_HEIGHT + 0.5, 0, 1.4, 1.4, 1.4));
      // a bus faces the way it travels; the tail's arch leaves over the side the creature sits on
      const heading = look === 'bus' && f.to < f.from ? Math.PI : 0;
      updaters.push((time) => {
        const active = sweeperActive(f, time);
        if (active) {
          const d = sweeperD(f, time);
          const hop = look === 'bus' && f.motion === 'cross' ? busHop(d, wall, f.radius) : 0;
          const bob = look === 'tail' ? 0 : 0.06 * f.radius * Math.sin(time * 3 + f.id) + hop;
          const turn = look === 'drone' ? time * 1.3 + f.id : look === 'tail' ? 0.12 * Math.sin(time * 1.7) : heading;
          mesh.setMatrixAt(i, at(f.ribbon, f.s, d, bob, 0, f.radius, f.radius, f.radius, turn));
        } else {
          mesh.setMatrixAt(i, HIDDEN);
        }
        // 'cross' traffic announces itself before it appears; a ping-pong sweeper just pulses
        const untilNext = (1 - fract(time / f.period + f.phase)) * f.period;
        const warn = f.motion === 'cross' ? active || untilNext < WARN_TIME : true;
        const color = lampLit(warn, time, f.motion === 'cross' ? 14 : 5, reduced()) ? lampWarn : lampOff;
        lamps!.setColorAt(lampIndex, color);
        lamps!.setColorAt(lampIndex + 1, color);
      });
    });
  }

  // ---- gates: a striped door per half that drops shut and lifts clear ---------------------------
  if (gates.length > 0) {
    const doorGeometry = geo(new BoxGeometry(1, 1, 1));
    const doorState = stateOf(doorGeometry, gates.length * 2);
    const doors = instanced(doorGeometry, mat(createHazardMaterial(ctx, 'door')), gates.length * 2);
    // A force field fills each half of the frame while its door is down: the glowing, humming
    // skin that says "shut" from far off, and it goes out cell by cell as the door lifts.
    // only the two faces you drive towards: the field has no sides
    const fieldGeometry = geo(new BufferGeometry());
    fieldGeometry.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5]), 3));
    fieldGeometry.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1]), 3));
    fieldGeometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1, 1, 0, 0, 0, 0, 1, 1, 1]), 2));
    fieldGeometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    const fieldState = stateOf(fieldGeometry, gates.length * 2);
    const fields = instanced(fieldGeometry, mat(createHazardMaterial(ctx, 'field')), gates.length * 2, 4);
    gates.forEach((door, g) => {
      const f = door[0]!;
      track.frameAt(f.ribbon, f.s, frame);
      const half = frame.halfWidth;
      // each leaf runs from its inner end to just short of the post; the field is a touch wider
      const inner = door.length > 1 ? LEAF_END_JOINT : LEAF_END;
      const leaf = half - 0.125 - inner;
      const middle = inner + leaf / 2;
      const skin = leaf + 0.08;
      const lampIndex = nextLamp;
      nextLamp += 2;
      const shut = [0, 0];
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1;
        lamps!.setMatrixAt(lampIndex + i, at(f.ribbon, f.s, (side * half) / 2, GATE_TOP - 0.1, -0.75, 1.8, 1.8, 1.8));
        // just proud of the door on both faces, and fixed in the frame: the door moves, the field fades
        fields.setMatrixAt(g * 2 + i, at(f.ribbon, f.s, side * middle, GATE_HEIGHT / 2, 0, skin, GATE_HEIGHT + 0.08, FIELD_DEPTH));
        fieldState.set([0, skin, GATE_HEIGHT + 0.08, g * 2 + i], (g * 2 + i) * 4);
      }
      updaters.push((time, dt) => {
        for (let i = 0; i < 2; i++) {
          const side = i === 0 ? -1 : 1;
          const isBlocked = leafShut(door, side, time);
          // about to swap: its lamp blinks; with reduced motion it simply goes dark until it has swapped
          const swapping = leafSwaps(door, side, time, WARN_TIME);
          const dark = swapping && (reduced() || !lampLit(true, time, 14, false));
          // ... and the door's status bar turns amber (steady with reduced motion, else in step with the lamp)
          const amber = swapping ? (dark && !reduced() ? 0.35 : 1) : 0;
          shut[i] = damp(shut[i]!, isBlocked ? 1 : 0, 14, dt > 0 ? dt : 1);
          // an open door waits overhead, clear of karts and of the camera behind them
          const lift = GATE_DOOR_LIFT * (1 - shut[i]!);
          doors.setMatrixAt(g * 2 + i, at(f.ribbon, f.s, side * middle, lift + GATE_HEIGHT / 2, 0, leaf, GATE_HEIGHT, DOOR_DEPTH));
          const o = (g * 2 + i) * 4;
          doorState[o] = shut[i]!;
          doorState[o + 1] = leaf;
          doorState[o + 2] = GATE_HEIGHT;
          doorState[o + 3] = amber;
          fieldState[o] = shut[i]!;
          lamps!.setColorAt(lampIndex + i, dark ? lampOff : isBlocked ? lampWarn : lampGo);
        }
      });
    });
  }

  // ---- geysers: embers on the vent, rings racing outward as it builds, then the jet ------------
  if (geysers.length > 0) {
    const discGeometry = geo(new CircleGeometry(1, 24));
    discGeometry.rotateX(-Math.PI / 2);
    const columnGeometry = geo(new CylinderGeometry(0.55, 1, 1, ctx.tier.columnSegments, 1, true));
    columnGeometry.translate(0, 0.5, 0);
    const discState = stateOf(discGeometry, geysers.length);
    const columnState = stateOf(columnGeometry, geysers.length);
    const discs = instanced(discGeometry, mat(createHazardMaterial(ctx, 'vent')), geysers.length, 3);
    const columns = instanced(columnGeometry, mat(createHazardMaterial(ctx, 'column')), geysers.length, 4);
    geysers.forEach((f, i) => {
      // the mouth lies on the road at its full size all the time: that circle is where not to be
      discs.setMatrixAt(i, at(f.ribbon, f.s, f.d, 0.2, 0, f.radius, 1, f.radius));
      updaters.push((time) => {
        const phase = geyserPhase(f, time);
        const level = ventLevel(f, time);
        discState[i * 4] = level;
        let width = 0.28;
        let height = 0.9 + 0.35 * Math.sin(time * 2.3 + f.id);
        let strength = 0.4;
        if (phase === 1) {
          // the haze climbs and thickens as the eruption nears
          width = 0.28 + 0.2 * level;
          height = 1.2 + 1.6 * level;
          strength = 0.45 + 0.4 * level;
        } else if (phase === 2) {
          const t = fract(time / f.period + f.phase) * f.period;
          const k = (t - (f.period - GEYSER_ERUPT_TIME)) / GEYSER_ERUPT_TIME;
          width = 0.8;
          height = 4 + 8 * Math.sin(Math.min(1, k * 1.6) * Math.PI * 0.5);
          strength = 1.25;
        }
        columnState[i * 4] = strength;
        columnState[i * 4 + 1] = height;
        columns.setMatrixAt(i, at(f.ribbon, f.s, f.d, 0, 0, f.radius * width, height, f.radius * width));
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
      for (const attribute of states) attribute.needsUpdate = true;
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const mesh of meshes) mesh.dispose();
    },
  };
}
