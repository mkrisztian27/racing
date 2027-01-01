/**
 * Moving hazards with the new surfaces: force-field gates, strobing warning lamps, geyser vents
 * with a heat haze and a rising column, sweeper drones with an emissive band. A drop-in for
 * track/hazards.ts: the same group / update(time, dt) / dispose(), and the same pure functions of
 * race time (core/hazards.ts) decide what is drawn, so it is exactly what the simulation collides
 * with.
 */
import { AdditiveBlending, BoxGeometry, CircleGeometry, CylinderGeometry, DoubleSide, Group, IcosahedronGeometry, Matrix4, Mesh, ShaderMaterial, SphereGeometry, TorusGeometry, UniformsLib, UniformsUtils, Vector3, type BufferGeometry, type IUniform, type Material } from 'three';
import { GEYSER_ERUPT_TIME, gateBlockedSide, gateTimeToSwap, geyserPhase, sweeperActive, sweeperD } from '@/core/hazards';
import { damp } from '@/core/math';
import { makeFrame, type Frame, type GateRuntime, type GeyserRuntime, type SweeperRuntime, type TrackRuntime } from '@/core/track';
import { GATE_HEIGHT } from '../track/featureGeometry';
import { WALL_HEIGHT } from '../track/ribbonGeometry';
import { GLOW_GAIN, type SurfaceContext } from './context';
import { GLSL_COMMON, GLSL_HEX } from './glsl';

/** Seconds of warning the lamps give before a sweeper crosses or a gate swaps. */
export const WARN_TIME = 1.5;

const BASIC_VERTEX = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalV;
varying vec3 vViewPos;
varying vec3 vLocal;
#include <common>
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vLocal = position;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vViewPos = mvPosition.xyz;
  vNormalV = normalMatrix * normal;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAGMENT_HEAD = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uColor2;
uniform float uLevel;
uniform vec2 uSize;
uniform highp float uTime;
uniform float uMotion;
uniform sampler2D uNoise;
varying vec2 vUv;
varying vec3 vNormalV;
varying vec3 vViewPos;
varying vec3 vLocal;
#include <common>
#include <fog_pars_fragment>
${GLSL_COMMON}
`;

const FRAGMENT_TAIL = /* glsl */ `
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

// A force-field door. uLevel 1 = shut and solid, 0 = gone; in between the cells switch off one by one.
const FIELD_FRAGMENT = /* glsl */ `${FRAGMENT_HEAD}${GLSL_HEX}
void main() {
  vec2 p = (vUv - 0.5) * uSize;
  vec2 hp = p / 0.62;
  hp.y += 1.7320508 * fract(uTime * 0.2);
  vec4 hx = hexCell(hp);
  float hd = hexDist(hx.xy);
  float rnd = hash21(hx.zw);
  float alive = smoothstep(rnd * 0.75, rnd * 0.75 + 0.25, uLevel);
  float wire = smoothstep(0.38, 0.47, hd);
  float cell = 1.0 - smoothstep(0.0, 0.46, hd);
  float glowCell = 0.5;
#if SURF_TIER >= 1
  glowCell = 0.35 + 0.45 * tail(0.5 + 0.5 * sin(TAU * (rnd + uTime * 0.45)));
  glowCell += 0.5 * tail(fract(vUv.y - uTime * 0.5));
#endif
  // the frame of the door crackles
  vec2 bd = (0.5 - abs(vUv - 0.5)) * uSize;
  float border = 1.0 - smoothstep(0.0, 0.22, min(bd.x, bd.y));
  float crackle = mix(1.0, 0.72 + 0.28 * sin(TAU * uTime * 11.0) * sin(TAU * (uTime * 3.7 + p.y * 0.8)), uMotion);
  vec3 col = uColor * (0.42 + glowCell * (1.0 - cell) * 0.9) + uColor2 * wire * 1.5;
  float alpha = (0.66 + 0.3 * wire) * alive;
  col = col * alive + uColor2 * border * 2.2 * crackle * smoothstep(0.0, 0.3, uLevel);
  alpha = max(alpha, border * smoothstep(0.0, 0.3, uLevel));
  gl_FragColor = vec4(col, alpha);
${FRAGMENT_TAIL}`;

// A lamp: a glowing bulb, brightest where it faces the viewer. uLevel scales the light.
const LAMP_FRAGMENT = /* glsl */ `${FRAGMENT_HEAD}
void main() {
  float ndv = abs(dot(normalize(vNormalV), normalize(-vViewPos)));
  vec3 col = uColor * (0.5 + 1.6 * ndv * ndv) * uLevel + uColor2 * (1.0 - ndv) * 0.35;
  gl_FragColor = vec4(col, 1.0);
${FRAGMENT_TAIL}`;

// A geyser vent on the road: embers when idle, rings racing outward as the warning builds.
const VENT_FRAGMENT = /* glsl */ `${FRAGMENT_HEAD}
void main() {
  vec2 c = vUv - 0.5;
  float r = length(c) * 2.0;
  float heat = (1.0 - r) * (1.0 - r);
  float rings = tail(fract(r * 1.5 - uTime * 1.4)) * (1.0 - r);
  float n = 1.0;
#if SURF_TIER >= 1
  n = 0.55 + 0.9 * texture(uNoise, c * 0.9 + vec2(uTime * 0.11, uTime * 0.07)).r;
#endif
  float k = heat * (0.28 + 1.3 * uLevel) + rings * uLevel * 1.2;
  vec3 col = mix(uColor, uColor2, clamp(heat * uLevel, 0.0, 1.0)) * k * n * smoothstep(1.0, 0.9, r);
  gl_FragColor = vec4(col, 1.0);
${FRAGMENT_TAIL}`;

// The column above a vent: a faint wavering haze when idle, a roaring jet when it erupts.
const COLUMN_FRAGMENT = /* glsl */ `${FRAGMENT_HEAD}
void main() {
  float ndv = abs(dot(normalize(vNormalV), normalize(-vViewPos)));
  float streak = 0.6;
#if SURF_TIER >= 1
  streak = smoothstep(0.3, 0.75, texture(uNoise, vec2(vUv.x * 2.0, vUv.y * uSize.y * 0.09 - uTime * 1.3)).r);
  streak = 0.25 + 0.75 * streak + 0.5 * smoothstep(0.55, 0.8, texture(uNoise, vec2(vUv.x * 3.0 + 0.5, vUv.y * uSize.y * 0.21 - uTime * 2.1)).r);
#endif
  float rise = (1.0 - vUv.y) * (1.0 - vUv.y) * smoothstep(0.0, 0.06, vUv.y);
  vec3 col = mix(uColor, uColor2, ndv * ndv * uLevel) * (0.35 + 0.65 * ndv) * streak * rise * uLevel * 1.5;
  gl_FragColor = vec4(col, 1.0);
${FRAGMENT_TAIL}`;

// A sweeper drone: faceted, lit from the camera's up, with an emissive band round its middle.
const DRONE_FRAGMENT = /* glsl */ `${FRAGMENT_HEAD}
void main() {
  vec3 N = normalize(cross(dFdx(vViewPos), dFdy(vViewPos)));
  float lit = 0.35 + 0.65 * clamp(0.5 + 0.5 * N.y, 0.0, 1.0) + 0.5 * max(N.z, 0.0) * max(N.x, 0.0);
  float wy = fwidth(vLocal.y) + 0.0005;
  float bandK = line(abs(vLocal.y), 0.16, wy);
  float eye = line(abs(abs(vLocal.y) - 0.55), 0.04, wy);
  float pulse = 0.75 + 0.25 * sin(TAU * uTime * 0.9);
  vec3 col = uColor * 0.5 * lit * (1.0 - bandK) + uColor2 * (bandK * 2.0 * pulse + eye * 0.8);
  gl_FragColor = vec4(col, 1.0);
${FRAGMENT_TAIL}`;

/** Rotation that takes model axes (x right, y up, z back) to a track frame. */
function frameBasis(f: Frame, out: Matrix4): Matrix4 {
  return out.set(f.r.x, f.n.x, -f.t.x, 0, f.r.y, f.n.y, -f.t.y, 0, f.r.z, f.n.z, -f.t.z, 0, 0, 0, 0, 1);
}

function fract(x: number): number {
  return x - Math.floor(x);
}

/**
 * Whether a warning lamp is lit at this moment. With reduced motion there is no strobe: the lamp
 * simply stays on for as long as the warning lasts.
 */
export function lampLit(warn: boolean, time: number, hz: number, reducedMotion: boolean): boolean {
  if (!warn) return false;
  if (reducedMotion) return true;
  return Math.sin(time * hz) > 0;
}

/** Strength of a geyser vent's glow: 0 idle, rising to 1 through the warning, above 1 while erupting. */
export function ventLevel(f: GeyserRuntime, time: number): number {
  const phase = geyserPhase(f, time);
  if (phase === 0) return 0;
  if (phase === 2) return 1.6;
  const t = fract(time / f.period + f.phase) * f.period;
  return Math.min(1, Math.max(0, (t - (f.period - GEYSER_ERUPT_TIME - f.warn)) / f.warn));
}

export interface SurfaceHazards {
  readonly group: Group;
  /** Draw calls added to the scene at most (all hazards visible). */
  readonly meshes: number;
  update(time: number, dt: number): void;
  dispose(): void;
}

export function createSurfaceHazards(track: TrackRuntime, ctx: SurfaceContext): SurfaceHazards {
  const group = new Group();
  group.name = 'hazards';
  const pal = ctx.palette;
  const geometries: BufferGeometry[] = [];
  const materials: Material[] = [];
  const geo = <T extends BufferGeometry>(g: T): T => (geometries.push(g), g);
  const reduced = (): boolean => ctx.motion.value < 0.5;

  type Kind = 'field' | 'lamp' | 'vent' | 'column' | 'drone';
  const fragments: Record<Kind, string> = { field: FIELD_FRAGMENT, lamp: LAMP_FRAGMENT, vent: VENT_FRAGMENT, column: COLUMN_FRAGMENT, drone: DRONE_FRAGMENT };
  const glow = (hex: number, gain = GLOW_GAIN): IUniform<Vector3> => {
    const c = ctx.color(hex).value;
    return { value: new Vector3(c.r * gain, c.g * gain, c.b * gain) };
  };
  /** Each mesh that animates by itself gets its own material for its own uLevel; the program is shared. */
  const make = (kind: Kind, color: IUniform<Vector3>, color2: IUniform<Vector3>, level = 1, size: [number, number] = [1, 1]): ShaderMaterial => {
    const glowing = kind === 'vent' || kind === 'column';
    const m = new ShaderMaterial({
      name: `surface-${kind}`,
      uniforms: { ...UniformsUtils.clone(UniformsLib.fog), uColor: color, uColor2: color2, uLevel: { value: level }, uSize: { value: size }, uTime: ctx.time, uMotion: ctx.motion, uNoise: ctx.noise },
      defines: { ...ctx.defines },
      vertexShader: BASIC_VERTEX,
      fragmentShader: fragments[kind],
      fog: true,
      toneMapped: false,
      transparent: kind === 'field' || glowing,
      depthWrite: !(kind === 'field' || glowing),
      polygonOffset: kind === 'vent',
      polygonOffsetFactor: kind === 'vent' ? -4 : 0,
      polygonOffsetUnits: kind === 'vent' ? -4 : 0,
    });
    if (glowing) m.blending = AdditiveBlending;
    if (kind !== 'lamp' && kind !== 'drone') m.side = DoubleSide;
    materials.push(m);
    return m;
  };

  const hazard = glow(pal.hazard);
  const hot = glow(pal.line);
  const dim = glow(0x2a2a3a, 1);
  const lampGeometry = geo(new SphereGeometry(0.32, 10, 8));
  const lampOff = make('lamp', dim, dim, 0.6);
  const lampWarn = make('lamp', glow(pal.hazard, 2.4), hot, 1);
  const lampGo = make('lamp', glow(0x5dff8a, 2.0), hot, 1);
  const droneGeometry = geo(new IcosahedronGeometry(1, 1));
  const droneMaterial = make('drone', glow(pal.hazard, 1), glow(pal.hazard, 2.2));
  const ringGeometry = geo(new TorusGeometry(1.3, 0.09, 6, 24));
  const ringMaterial = make('lamp', hot, hot, 0.9);
  const panelGeometry = geo(new BoxGeometry(1, 1, 1));
  const discGeometry = geo(new CircleGeometry(1, 24));
  const columnGeometry = geo(new CylinderGeometry(0.72, 1, 1, ctx.tier.columnSegments, 1, true));
  columnGeometry.translate(0, 0.5, 0);

  const frame = makeFrame();
  const basis = new Matrix4();
  const scaleM = new Matrix4();
  const turnM = new Matrix4();
  const p = new Vector3();
  const updaters: ((time: number, dt: number) => void)[] = [];
  let meshes = 0;

  const fixed = (mesh: Mesh, order = 0): Mesh => {
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = order;
    group.add(mesh);
    meshes++;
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
        ring.matrix.multiply(scaleM.makeRotationX(Math.PI / 2 + 0.25 * Math.sin(time * 2))).multiply(turnM.makeRotationZ(time * 2));
      }
      // 'cross' traffic announces itself before it appears; a ping-pong sweeper just pulses
      const untilNext = (1 - fract(time / f.period + f.phase)) * f.period;
      const warn = f.motion === 'cross' ? active || untilNext < WARN_TIME : true;
      const lit = lampLit(warn, time, f.motion === 'cross' ? 14 : 5, reduced());
      for (const lamp of lamps) lamp.material = lit ? lampWarn : lampOff;
    });
  };

  const addGate = (f: GateRuntime): void => {
    track.frameAt(f.ribbon, f.s, frame);
    const half = frame.halfWidth;
    const sides = [-1, 1] as const;
    const fields = sides.map(() => make('field', hazard, glow(pal.hazard, 2.6), 0, [half - 0.25, GATE_HEIGHT]));
    const panels = sides.map((side, i) => {
      const panel = fixed(new Mesh(panelGeometry, fields[i]!), 4);
      place(panel, f.ribbon, f.s, (side * half) / 2, GATE_HEIGHT / 2, 0, half - 0.25, GATE_HEIGHT, 1);
      return panel;
    });
    const lamps = sides.map((side) => {
      const lamp = fixed(new Mesh(lampGeometry, lampOff));
      place(lamp, f.ribbon, f.s, (side * half) / 2, GATE_HEIGHT + 1.5, -0.75, 1.8, 1.8, 1.8);
      return lamp;
    });
    const raised = [0, 0];
    updaters.push((time, dt) => {
      const blocked = gateBlockedSide(f, time);
      const swapping = gateTimeToSwap(f, time) < WARN_TIME;
      const dark = swapping && !reduced() && Math.sin(time * 14) > 0;
      sides.forEach((side, i) => {
        const isBlocked = side === blocked;
        raised[i] = damp(raised[i]!, isBlocked ? 1 : 0, 14, dt > 0 ? dt : 1);
        const k = raised[i]!;
        panels[i]!.visible = k > 0.02;
        fields[i]!.uniforms.uLevel!.value = k;
        lamps[i]!.material = dark ? lampOff : isBlocked ? lampWarn : lampGo;
      });
    });
  };

  const addGeyser = (f: GeyserRuntime): void => {
    const ventMaterial = make('vent', hazard, hot, 0);
    const columnMaterial = make('column', hazard, hot, 0, [1, 2]);
    const disc = fixed(new Mesh(discGeometry, ventMaterial), 2);
    place(disc, f.ribbon, f.s, f.d, 0.06, 0, f.radius, f.radius, f.radius);
    disc.matrix.multiply(scaleM.makeRotationX(-Math.PI / 2));
    const column = fixed(new Mesh(columnGeometry, columnMaterial), 5);
    updaters.push((time) => {
      const level = ventLevel(f, time);
      ventMaterial.uniforms.uLevel!.value = level;
      // idle: a low heat haze; warning: it climbs; eruption: the jet
      let height = 1.6 + 1.6 * Math.min(1, level);
      let strength = 0.16 + 0.3 * Math.min(1, level);
      if (level > 1) {
        const t = fract(time / f.period + f.phase) * f.period;
        const k = (t - (f.period - GEYSER_ERUPT_TIME)) / GEYSER_ERUPT_TIME;
        height = 4 + 8 * Math.sin(Math.min(1, k * 1.6) * Math.PI * 0.5);
        strength = 1.25;
      }
      columnMaterial.uniforms.uLevel!.value = strength;
      (columnMaterial.uniforms.uSize!.value as [number, number])[1] = height;
      place(column, f.ribbon, f.s, f.d, 0, 0, f.radius * 0.8, height, f.radius * 0.8);
    });
  };

  for (const f of track.features) {
    if (f.type === 'sweeper') addSweeper(f);
    else if (f.type === 'gate') addGate(f);
    else if (f.type === 'geyser') addGeyser(f);
  }

  return {
    group,
    meshes,
    update(time, dt) {
      for (const fn of updaters) fn(time, dt);
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
