/**
 * Shaders for the moving hazards. The shapes, the instancing and the placement belong to the
 * track renderer (track/hazards.ts); this file gives them their surfaces:
 *
 *   lamp    a bulb, brightest where it faces the viewer; colour and level come per instance
 *   model   the sweeper shapes: their baked vertex colours, with the glowing parts breathing
 *   field   a force field of hexagon cells in a gate's frame: solid when shut, and the cells
 *           switch off one by one as it opens
 *   vent    a geyser's mouth on the road: embers when idle, rings racing outward as it builds
 *   column  the jet above a vent: a wavering haze when idle, a roaring streaked jet when it erupts
 *
 * Every material is drawn instanced. What differs per instance travels in one attribute, aState
 * (its meaning is given with each shader), so all gates share one draw call, all vents another.
 * The pure helpers decide from race time (core/hazards.ts) what is shown, so it is exactly what
 * the simulation collides with.
 */
import { AdditiveBlending, DoubleSide, ShaderMaterial, UniformsLib, UniformsUtils, Vector3, type IUniform } from 'three';
import { GEYSER_ERUPT_TIME, geyserPhase } from '@/core/hazards';
import type { GeyserRuntime } from '@/core/track';
import type { SurfaceContext } from './context';
import { GLSL_COMMON, GLSL_HEX } from './glsl';

/** Seconds of warning the lamps give before a sweeper crosses or a gate swaps. */
export const WARN_TIME = 1.5;

const VERTEX = /* glsl */ `
attribute vec4 aState;
varying vec2 vUv;
varying vec3 vNormalV;
varying vec3 vViewPos;
varying vec3 vCol;
varying vec4 vState;
#include <common>
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vState = aState;
  vCol = vec3(1.0);
#ifdef USE_COLOR
  vCol = color;
#endif
#ifdef USE_INSTANCING_COLOR
  vCol *= instanceColor;
#endif
  mat4 toView = modelViewMatrix;
#ifdef USE_INSTANCING
  toView = toView * instanceMatrix;
#endif
  vec4 mvPosition = toView * vec4(position, 1.0);
  vViewPos = mvPosition.xyz;
  vNormalV = mat3(toView) * normal;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const HEAD = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uColor2;
uniform highp float uTime;
uniform float uMotion;
uniform sampler2D uNoise;
varying vec2 vUv;
varying vec3 vNormalV;
varying vec3 vViewPos;
varying vec3 vCol;
varying vec4 vState;
#include <common>
#include <fog_pars_fragment>
${GLSL_COMMON}
`;

const TAIL = /* glsl */ `
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

// A lamp: the instance colour is the light (dark when off).
const LAMP_FRAGMENT = /* glsl */ `${HEAD}
void main() {
  vec3 col = vCol;
#if SURF_TIER >= 1
  float ndv = abs(dot(normalize(vNormalV), normalize(-vViewPos)));
  col *= 0.6 + 0.7 * ndv * ndv;
#endif
  gl_FragColor = vec4(col, 1.0);
${TAIL}`;

// A sweeper: shading is baked into the vertex colours; whatever was written brighter than 1
// (windows, rotors, warning bands) breathes slowly, so a hazard never sits still in the picture.
const MODEL_FRAGMENT = /* glsl */ `${HEAD}
void main() {
  vec3 col = vCol;
  float glowing = smoothstep(0.95, 1.15, max(col.r, max(col.g, col.b)));
  float breath = 0.5 + 0.5 * sin(TAU * uTime * 0.9);
  col *= mix(1.0, mix(1.0, 0.8 + 0.34 * breath * breath, uMotion), glowing);
  gl_FragColor = vec4(col, 1.0);
${TAIL}`;

// A force field in a gate's frame. aState = (level: 1 shut and solid .. 0 gone, width, height, seed).
const FIELD_FRAGMENT = /* glsl */ `${HEAD}${GLSL_HEX}
void main() {
  float level = vState.x;
  vec2 size = vState.yz;
  vec2 p = (vUv - 0.5) * size;
  vec2 hp = p / 0.62;
  hp.y += 1.7320508 * fract(uTime * 0.2);
  vec4 hx = hexCell(hp);
  float hd = hexDist(hx.xy);
  float rnd = hash21(hx.zw + vState.w);
  // opening: the cells go out one by one
  float alive = smoothstep(rnd * 0.75, rnd * 0.75 + 0.25, level);
  float wire = smoothstep(0.36, 0.47, hd);
  float glowCell = 0.5;
#if SURF_TIER >= 1
  glowCell = 0.3 + 0.6 * tail(0.5 + 0.5 * sin(TAU * (rnd + uTime * 0.45)));
#endif
  // the frame of the field hums
  vec2 bd = (0.5 - abs(vUv - 0.5)) * size;
  float border = (1.0 - smoothstep(0.0, 0.2, min(bd.x, bd.y))) * smoothstep(0.0, 0.3, level);
  float hum = mix(1.0, 0.8 + 0.2 * sin(TAU * (uTime * 2.0 + p.y * 0.8)), uMotion);
  vec3 col = uColor * ((wire * 1.3 + 0.35 + glowCell * 0.75) * alive + border * 2.0 * hum);
  float alpha = max((0.62 + 0.3 * wire) * alive, border);
  gl_FragColor = vec4(min(col, vec3(2.5)), alpha);
${TAIL}`;

// A geyser's mouth. aState.x = level: 0 idle, rising to 1 through the warning, above 1 erupting.
const VENT_FRAGMENT = /* glsl */ `${HEAD}
void main() {
  float level = vState.x;
  vec2 c = vUv - 0.5;
  float r = length(c) * 2.0;
  float heat = (1.0 - r) * (1.0 - r);
  float rings = tail(fract(r * 1.5 - uTime * 1.4)) * (1.0 - r);
  float n = 1.0;
#if SURF_TIER >= 1
  n = 0.6 + 0.8 * texture(uNoise, c * 0.9 + vec2(uTime * 0.11, uTime * 0.07)).r;
#endif
  float k = heat * (0.3 + 1.1 * level) + rings * min(level, 1.0) * 1.3;
  vec3 col = mix(uColor, uColor2, clamp(heat * level, 0.0, 1.0)) * k * n * smoothstep(1.0, 0.9, r);
  gl_FragColor = vec4(min(col, vec3(2.5)), 1.0);
${TAIL}`;

// The jet above a vent. aState = (strength, height in metres).
const COLUMN_FRAGMENT = /* glsl */ `${HEAD}
void main() {
  float strength = vState.x;
  float streak = 0.7;
#if SURF_TIER >= 1
  float ndv = abs(dot(normalize(vNormalV), normalize(-vViewPos)));
  streak = smoothstep(0.3, 0.75, texture(uNoise, vec2(vUv.x * 2.0, vUv.y * vState.y * 0.09 - uTime * 1.3)).r);
  streak = 0.25 + 0.75 * streak + 0.5 * smoothstep(0.55, 0.8, texture(uNoise, vec2(vUv.x * 3.0 + 0.5, vUv.y * vState.y * 0.21 - uTime * 2.1)).r);
  streak *= 0.45 + 0.55 * ndv;
  vec3 tint = mix(uColor, uColor2, ndv * ndv * min(strength, 1.0));
#else
  vec3 tint = mix(uColor, uColor2, 0.4 * min(strength, 1.0));
#endif
  float rise = (1.0 - vUv.y) * (1.0 - vUv.y) * smoothstep(0.0, 0.06, vUv.y);
  gl_FragColor = vec4(min(tint * streak * rise * strength * 1.5, vec3(2.5)), 1.0);
${TAIL}`;

/**
 * Whether a warning lamp is lit at this moment. With reduced motion there is no strobe: the lamp
 * simply stays on for as long as the warning lasts.
 */
export function lampLit(warn: boolean, time: number, hz: number, reducedMotion: boolean): boolean {
  if (!warn) return false;
  if (reducedMotion) return true;
  return Math.sin(time * hz) > 0;
}

function fract(x: number): number {
  return x - Math.floor(x);
}

/** Strength of a geyser vent's glow: 0 idle, rising to 1 through the warning, above 1 while erupting. */
export function ventLevel(f: GeyserRuntime, time: number): number {
  const phase = geyserPhase(f, time);
  if (phase === 0) return 0;
  if (phase === 2) return 1.6;
  const t = fract(time / f.period + f.phase) * f.period;
  return Math.min(1, Math.max(0, (t - (f.period - GEYSER_ERUPT_TIME - f.warn)) / f.warn));
}

export type HazardSurface = 'lamp' | 'model' | 'field' | 'vent' | 'column';

const FRAGMENTS: Record<HazardSurface, string> = { lamp: LAMP_FRAGMENT, model: MODEL_FRAGMENT, field: FIELD_FRAGMENT, vent: VENT_FRAGMENT, column: COLUMN_FRAGMENT };

/**
 * One material for a kind of hazard surface, to be drawn instanced. They read the clock that
 * always runs: what a hazard does over time is information, also with reduced motion (which
 * removes only the hum and the breathing).
 */
export function createHazardMaterial(ctx: SurfaceContext, kind: HazardSurface): ShaderMaterial {
  const pal = ctx.palette;
  const tint = (hex: number): IUniform<Vector3> => {
    const c = ctx.color(hex).value;
    return { value: new Vector3(c.r, c.g, c.b) };
  };
  const glowing = kind === 'vent' || kind === 'column';
  const m = new ShaderMaterial({
    name: `surface-${kind}`,
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), uColor: tint(pal.hazard), uColor2: tint(pal.line), uTime: ctx.clock, uMotion: ctx.motion, uNoise: ctx.noise },
    defines: { ...ctx.defines },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENTS[kind],
    fog: true,
    toneMapped: false,
    vertexColors: kind === 'model',
    transparent: kind === 'field' || glowing,
    depthWrite: !(kind === 'field' || glowing),
    polygonOffset: kind === 'vent',
    polygonOffsetFactor: kind === 'vent' ? -4 : 0,
    polygonOffsetUnits: kind === 'vent' ? -4 : 0,
  });
  if (glowing) {
    m.blending = AdditiveBlending;
    m.side = DoubleSide;
  }
  Object.assign(m.defaultAttributeValues as Record<string, number[]>, { aState: [1, 1, 1, 0] });
  return m;
}
