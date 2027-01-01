/**
 * The shader toolkit of Glowmoss Canyon: one time uniform shared by every material, and a small
 * family of materials built from the same chunks (wind sway, bioluminescent pulse, rim light,
 * distance haze towards the horizon colour).
 *
 *  - `solid`    lit rock, land and bark: hemisphere + sun, strata on steep faces, glowing moss
 *               veins on flat ground, wet highlights near the water line
 *  - `glow`     unlit plants and lamps (colour × 1.7 blooms): breathing, veins, twinkles, blinks
 *  - `crystal`  glow + fresnel edge, inner pulse and a glint that moves with the camera
 *  - `creature` glow + per-instance motion (hopping grazers, circling fliers, rising jellies)
 *  - `fall` / `river`  procedural water
 *  - `vapour`   additive cards and cones: fog, steam, light shafts, breath; never writes depth
 *  - `motes`    fireflies, spores, pollen and (on Low) halo sprites, animated in the vertex shader
 *  - `sky`      planet with banded rotation and a shadow across its rings, moons, a meteor
 *
 * Per-vertex `aFx` = (wind weight in metres, pulse code). Pulse codes: 0 none, (0..1] breathing,
 * 2.x a vein of light travelling up (x = height along the stem), 3.x twinkle, 4.x blink.
 * Every shader has a cheaper path behind `#define LOW`.
 */
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
  type Camera,
  type IUniform,
  type Material,
} from 'three';
import { PALETTES } from '../../core/palette';
import { C } from './kit';

/** The time uniform wraps here; every frequency in the shaders is a whole number of turns per wrap. */
export const TIME_WRAP = 1000;

const COMMON = /* glsl */ `
// W(f): an angular frequency that closes exactly at the time wrap. S(f): a scroll speed that does.
#define W(f) (floor((f) * 159.1549 + 0.5) * 0.006283185)
#define S(f) (floor((f) * 1000.0 + 0.5) * 0.001)
uniform highp float uTime;
uniform vec3 uHaze;
uniform float uHazeK;
float h21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

const BODY_VERTEX = /* glsl */ `
${COMMON}
attribute vec2 aFx;
#ifdef ANIM
attribute vec4 aAnim;
#endif
varying vec3 vCol;
varying vec3 vN;
varying vec3 vWp;
varying float vGlow;
varying float vHaze;
varying float vMoss;
#include <common>
#include <fog_pars_vertex>
void main() {
  vec3 p = position;
  vec3 n = normal;
  mat4 wm = modelMatrix;
  highp float phase = 0.0;
  #ifdef USE_INSTANCING
  wm = modelMatrix * instanceMatrix;
  phase = wm[3].x * 0.37 + wm[3].z * 0.51;
  #endif
  highp float t = uTime;
  vec3 lift = vec3(0.0);
  float fade = 1.0;
  #ifdef ANIM
  highp float ph = aAnim.y;
  if (aAnim.x < 0.5) {
    // grazers: hop on the spot, and bound away (local +X points away from the road) when the camera is near
    float near = 1.0 - smoothstep(9.0, 30.0, distance(wm[3].xyz, cameraPosition));
    highp float hop = abs(sin(t * W(aAnim.w) + ph));
    float air = hop * aAnim.z * (0.35 + 1.2 * near);
    p.y *= 1.0 - 0.16 * (1.0 - hop);
    lift = normalize(wm[1].xyz) * air + normalize(wm[0].xyz) * near * 4.0;
  } else if (aAnim.x < 1.5) {
    // fliers: a loose circle round the flock's centre, wings beating
    highp float a = t * W(aAnim.w) + ph;
    float ca = cos(a);
    float sa = sin(a);
    p.y += abs(p.x) * aFx.x * sin(t * W(9.0) + ph * 3.0);
    p = vec3(p.x * ca - p.z * sa, p.y, p.x * sa + p.z * ca);
    n = vec3(n.x * ca - n.z * sa, n.y, n.x * sa + n.z * ca);
    lift = vec3(-sa * aAnim.z, sin(a * 2.0 + ph) * aAnim.z * 0.18, ca * aAnim.z);
  } else if (aAnim.x < 2.5) {
    // jelly balloons: drift up, swelling and shrinking, and fade in and out at the ends of the climb
    highp float f = fract(t * S(aAnim.w) + ph);
    float beat = sin(t * W(2.4) + ph * 9.0);
    p.xz *= 1.0 + 0.14 * beat * (1.0 - aFx.x);
    p.y *= 1.0 - 0.1 * beat;
    lift = vec3(sin(t * W(0.5) + ph * 5.0) * 1.5, f * aAnim.z, 0.0);
    fade = sin(3.14159 * f);
  } else {
    // trumpet flowers: closed buds far away, they open as the camera comes by
    float near = 1.0 - smoothstep(14.0, 44.0, distance(wm[3].xyz, cameraPosition));
    float open = 0.3 + 0.9 * near + 0.06 * sin(t * W(1.3) + ph);
    p.xz *= mix(1.0, open, aFx.x);
    fade = 0.6 + 0.5 * near;
  }
  #endif
  vec4 wp = wm * vec4(p, 1.0);
  wp.xyz += lift;
  vec3 origin = wp.xyz;
  #ifdef USE_INSTANCING
  origin = wm[3].xyz;
  #endif
  #ifndef ANIM
  float w = aFx.x * length(wm[1].xyz);
  if (w > 0.0) {
    // a gust front that travels across the land, plus a quicker flutter of each plant's own
    highp float g = sin(dot(wp.xz, vec2(0.09, 0.06)) - t * W(1.3) + phase);
    highp float f = sin(t * W(2.9) + phase * 1.7 + wp.y * 0.35 + wp.x * 0.2);
    wp.xyz += vec3(0.55 * g + 0.2 * f, -0.12 * g * g, 0.4 * g - 0.2 * f) * w;
  }
  #endif
  float code = aFx.y;
  float mode = floor(code + 0.001);
  float r = code - mode;
  highp float ph2 = phase + dot(floor(origin.xz * 0.25), vec2(1.7, 2.3));
  float glow = 1.0;
  #ifndef SOLID
  float br = sin(t * W(1.4) + ph2);
  if (mode < 1.5) {
    glow += min(code, 1.0) * 0.3 * br;
  } else if (mode < 2.5) {
    #ifdef LOW
    glow += 0.3 * br;
    #else
    glow += 0.2 * br + 1.5 * smoothstep(0.72, 1.0, fract(r - t * S(0.31) + ph2 * 0.16));
    #endif
  } else if (mode < 3.5) {
    glow *= 0.5 + 1.0 * smoothstep(0.2, 1.0, sin(t * W(2.3) + r * 50.0 + ph2));
  } else {
    highp float b = fract(t * S(0.17) + r * 7.0);
    glow *= smoothstep(0.0, 0.02, b) * (1.0 - smoothstep(0.95, 0.97, b));
  }
  #ifndef LOW
  // a ring of light that runs out from where the karts are, through every plant it meets
  highp float ring = fract(t * S(0.23));
  float d = distance(origin.xz, cameraPosition.xz);
  glow += min(code, 1.0) * 0.55 * exp(-pow((d - ring * 95.0) * 0.11, 2.0)) * (1.0 - ring);
  #endif
  #endif
  vGlow = glow * fade;
  vMoss = code;
  vec3 c = vec3(1.0);
  #ifdef USE_COLOR
  c = color.rgb;
  #endif
  #ifdef USE_INSTANCING_COLOR
  c *= instanceColor;
  #endif
  vCol = c;
  vN = normalize(mat3(wm) * n);
  vWp = wp.xyz;
  float dist = distance(wp.xyz, cameraPosition);
  vHaze = (1.0 - exp(-dist * dist * uHazeK)) * 0.5;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const GLOW_FRAGMENT = /* glsl */ `
${COMMON}
varying vec3 vCol;
varying vec3 vN;
varying vec3 vWp;
varying float vGlow;
varying float vHaze;
#include <common>
#include <fog_pars_fragment>
void main() {
  vec3 col = vCol * vGlow;
  #ifndef LOW
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vWp);
  float facing = abs(dot(N, V));
  #ifdef CRYSTAL
  // bright edges, and a glint that jumps from facet to facet as the camera moves
  float fres = pow(1.0 - facing, 2.0);
  vec3 R = reflect(-V, N * sign(dot(N, V)));
  float glint = pow(max(dot(R, normalize(vec3(0.35, 0.75, -0.55))), 0.0), 28.0);
  col += (vCol * 0.9 + 0.25) * fres * 0.9 + vec3(1.8, 2.0, 2.2) * glint;
  #else
  // a rim of the shape's own colour lifts it off whatever glows behind it
  col += (vCol * 0.55 + uHaze * 0.25) * pow(1.0 - facing, 2.5);
  #endif
  #endif
  col = mix(col, uHaze, vHaze);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const SOLID_FRAGMENT = /* glsl */ `
${COMMON}
uniform vec3 uSkyLight;
uniform vec3 uGroundLight;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform vec3 uMoss;
uniform float uWaterY;
varying vec3 vCol;
varying vec3 vN;
varying vec3 vWp;
varying float vHaze;
varying float vMoss;
#include <common>
#include <fog_pars_fragment>
void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWp);
  vec3 albedo = vCol;
  float steep = 1.0 - smoothstep(0.35, 0.75, abs(N.y));
  // strata: the canyon walls are layered rock, each bed a little lighter or darker
  #ifdef LOW
  float bed = sin(vWp.y * 1.7);
  #else
  float bed = sin(vWp.y * 1.7 + vnoise(vWp.xz * 0.06) * 5.0) + 0.4 * sin(vWp.y * 5.3 + vWp.x * 0.11);
  #endif
  albedo *= 1.0 + steep * (0.3 * bed + 0.12 * step(0.55, bed));
  albedo = mix(albedo, albedo.brg * 1.1, steep * 0.22 * step(0.0, sin(vWp.y * 0.55 + 1.0)));
  vec3 light = mix(uGroundLight, uSkyLight, N.y * 0.5 + 0.5) + uSun * max(dot(N, uSunDir), 0.0);
  vec3 col = albedo * light;
  // glowmoss: veins of light over the flat ground, with a slow tide running through them
  if (vMoss > 0.5) {
    float flatness = smoothstep(0.55, 0.9, N.y);
    float m = vnoise(vWp.xz * 0.19);
    float veins = 1.0 - smoothstep(0.0, 0.07, abs(m - 0.5));
    #ifndef LOW
    float speck = step(0.93, h21(floor(vWp.xz * 1.3)));
    veins += speck * (0.4 + 0.6 * sin(uTime * W(2.1) + vWp.x * 3.1 + vWp.z * 1.7)) * smoothstep(0.35, 0.6, m);
    float patches = smoothstep(0.62, 0.8, vnoise(vWp.xz * 0.045 + 7.0));
    col += uMoss * 0.1 * patches * flatness;
    #endif
    float tide = 0.65 + 0.35 * sin(uTime * W(0.9) - (vWp.x + vWp.z) * 0.07);
    col += uMoss * veins * flatness * tide * 0.55;
  }
  #ifndef LOW
  // seams of crystal in the rock: thin beds that glow, and breathe slowly
  float seam = smoothstep(0.985, 1.0, sin(vWp.y * 0.85 + vnoise(vWp.xz * 0.05) * 6.0));
  col += vec3(0.6, 0.25, 0.85) * seam * steep * (0.4 + 0.25 * sin(uTime * W(0.8) + vWp.x * 0.05));
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  col += uHaze * rim * 0.3;
  // wet rock close to the water line catches the sky
  float wet = 1.0 - smoothstep(uWaterY + 1.0, uWaterY + 7.0, vWp.y);
  col += uSkyLight * wet * pow(max(dot(reflect(-V, N), uSunDir), 0.0), 12.0) * 0.8;
  #endif
  col = mix(col, uHaze, vHaze);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const UV_VERTEX = /* glsl */ `
${COMMON}
attribute vec2 aFx;
varying vec2 vUv;
varying vec3 vCol;
varying vec3 vWp;
varying vec3 vN;
varying vec2 vFx;
varying float vHaze;
#include <common>
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vCol = vec3(1.0);
  #ifdef USE_COLOR
  vCol = color.rgb;
  #endif
  vFx = aFx;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWp = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  float dist = distance(wp.xyz, cameraPosition);
  vHaze = (1.0 - exp(-dist * dist * uHazeK)) * 0.5;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

// vCol = (height along the fall 0..1, opacity, unused); uv in metres across / metres down
const FALL_FRAGMENT = /* glsl */ `
${COMMON}
varying vec2 vUv;
varying vec3 vCol;
varying float vHaze;
#include <common>
#include <fog_pars_fragment>
void main() {
  highp float fallT = uTime;
  float streak = vnoise(vec2(vUv.x * 2.6, vUv.y * 0.22 + fallT * S(1.9)));
  #ifndef LOW
  streak = streak * 0.65 + 0.35 * vnoise(vec2(vUv.x * 6.5, vUv.y * 0.6 + fallT * S(3.1)));
  #endif
  float k = smoothstep(0.38, 0.8, streak);
  // kept under 1.0: a fall is a big surface and must not feed the bloom; only the foam does
  vec3 col = mix(vec3(0.05, 0.3, 0.38), vec3(0.4, 0.72, 0.74), k);
  float h = vCol.r;
  // foam: the lip where it breaks over the edge and the foot where it lands
  float foam = smoothstep(0.86, 1.0, h + 0.1 * streak) + smoothstep(0.2, 0.0, h - 0.12 * streak);
  col = mix(col, vec3(0.92, 1.04, 1.0), clamp(foam, 0.0, 1.0));
  float alpha = (0.5 + 0.5 * k + foam) * vCol.g;
  col = mix(col, uHaze, vHaze);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

// uv = (metres across, metres along the flow)
const RIVER_FRAGMENT = /* glsl */ `
${COMMON}
varying vec2 vUv;
varying vec3 vWp;
varying float vHaze;
#include <common>
#include <fog_pars_fragment>
void main() {
  highp float t = uTime;
  vec2 q = vec2(vUv.x * 0.11, vUv.y * 0.035 - t * S(0.09));
  float flow = vnoise(q + vec2(0.0, vnoise(q * 2.3) * 0.4));
  float current = smoothstep(0.45, 0.75, flow);
  vec3 col = mix(vec3(0.01, 0.12, 0.16), vec3(0.25, 1.0, 0.9), current * current);
  #ifndef LOW
  // ripples spreading from a few fixed spots, and sparkles that come and go
  vec2 cell = floor(vUv * 0.07);
  vec2 centre = (cell + 0.3 + 0.4 * vec2(h21(cell), h21(cell + 7.0))) / 0.07;
  float rd = distance(vUv, centre);
  col += vec3(0.3, 0.9, 0.8) * 0.25 * smoothstep(0.75, 1.0, sin(rd * 1.6 - t * W(2.4))) * exp(-rd * 0.16);
  float sp = h21(floor(vUv * 1.1));
  col += vec3(1.6, 1.9, 1.8) * step(0.985, sp) * smoothstep(0.6, 1.0, sin(t * W(3.1) + sp * 90.0));
  #endif
  col = mix(col, uHaze, vHaze);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

// vCol = tint × strength; vFx = (0 flat card | 1 volume seen through its sides, phase); uv: soft mask
const VAPOUR_FRAGMENT = /* glsl */ `
${COMMON}
varying vec2 vUv;
varying vec3 vCol;
varying vec3 vWp;
varying vec3 vN;
varying vec2 vFx;
void main() {
  highp float t = uTime;
  float mask = sin(3.14159 * clamp(vUv.x, 0.0, 1.0)) * smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
  vec3 V = cameraPosition - vWp;
  float dist = length(V);
  float facing = abs(dot(normalize(vN), V / dist));
  mask *= mix(1.0, facing * facing, vFx.x);
  #ifdef LOW
  float n = 0.8;
  #else
  float n = 0.45 + 0.8 * vnoise(vec2(vWp.x + vWp.z, vWp.y) * 0.16 + vec2(vFx.y, -t * S(0.21) * (0.3 + vFx.x)));
  #endif
  // never a wall of light across the whole screen: cards thin out as the camera drives into them
  mask *= smoothstep(3.0, 16.0, dist);
  gl_FragColor = vec4(vCol * mask * n, 1.0);
  #include <colorspace_fragment>
}`;

const MOTES_VERTEX = /* glsl */ `
${COMMON}
uniform float uPx;
attribute vec4 aMote;
varying vec3 vCol;
void main() {
  highp float t = uTime;
  float ph = aMote.x;
  float f = aMote.y;
  vec3 p = position;
  float tw = 1.0;
  if (aMote.w < 0.5) {
    // fireflies and pollen: wander round their own spot
    p += vec3(sin(t * W(f) + ph), 0.5 * sin(t * W(f * 1.7) + ph * 1.3), cos(t * W(f * 0.8) + ph * 2.1)) * 1.5;
    tw = 0.55 + 0.45 * sin(t * W(2.6) + ph * 7.0);
  } else if (aMote.w < 1.5) {
    // spores and seed clouds: drift with the wind and wrap round
    p.x += (fract(t * S(f * 0.02) + ph * 0.159) - 0.5) * 90.0;
    p.y += sin(t * W(0.4) + ph) * 2.0;
    tw = 0.7 + 0.3 * sin(t * W(1.1) + ph * 5.0);
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float size = aMote.z * uPx * projectionMatrix[1][1] / max(0.1, -mv.z);
  float dist = -mv.z;
  float haze = exp(-dist * dist * uHazeK * 2.0);
  // a sprite smaller than a pixel would flicker: hold it at one and dim it instead
  vCol = color.rgb * tw * haze * min(1.0, size * size);
  gl_PointSize = clamp(size, 1.0, 96.0);
}`;

const MOTES_FRAGMENT = /* glsl */ `
varying vec3 vCol;
void main() {
  float a = max(0.0, 1.0 - length(gl_PointCoord - 0.5) * 2.0);
  gl_FragColor = vec4(vCol * a * a, 1.0);
  #include <colorspace_fragment>
}`;

// aFx.x: 0 moon, 1 planet, 2 rings, 3 meteor. Positions are relative to the camera.
const SKY_VERTEX = /* glsl */ `
${COMMON}
attribute vec2 aFx;
varying vec3 vCol;
varying vec3 vP;
varying float vKind;
void main() {
  vCol = color.rgb;
  vKind = aFx.x;
  vec3 p = position;
  if (aFx.x > 2.5) {
    // the meteor: crosses a stretch of sky in the first part of every cycle, then is gone
    highp float f = fract(uTime * S(0.09));
    p += vec3(-260.0, -120.0, 90.0) * (f * 7.0) ;
    vCol *= (1.0 - smoothstep(0.1, 0.14, f)) * smoothstep(0.0, 0.02, f);
  }
  vP = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const SKY_FRAGMENT = /* glsl */ `
${COMMON}
uniform vec3 uPlanet;
uniform float uPlanetR;
uniform vec3 uSunDir;
varying vec3 vCol;
varying vec3 vP;
varying float vKind;
void main() {
  vec3 col = vCol;
  if (vKind > 0.5 && vKind < 1.5) {
    // cloud bands that creep round the planet, and a soft terminator
    vec3 q = (vP - uPlanet) / uPlanetR;
    float lat = q.y * 0.9 + q.x * 0.42;
    #ifdef LOW
    float band = sin(lat * 14.0);
    #else
    float band = sin(lat * 14.0 + 2.5 * vnoise(vec2(q.x * 2.0 + q.z * 2.0 + uTime * S(0.02), lat * 6.0)));
    #endif
    col *= 0.78 + 0.3 * band;
    col *= 0.45 + 0.75 * smoothstep(-0.5, 0.6, dot(q, uSunDir));
  } else if (vKind > 1.5 && vKind < 2.5) {
    // the planet's shadow falls across the far side of its rings; gaps and grooves in the rings
    vec3 q = vP - uPlanet;
    float along = dot(q, uSunDir);
    float off = length(q - uSunDir * along);
    float shadow = smoothstep(uPlanetR * 0.92, uPlanetR * 1.08, off) + step(0.0, along);
    float rr = length(q) / uPlanetR;
    col *= 0.25 + 0.75 * clamp(shadow, 0.0, 1.0);
    col *= 0.75 + 0.35 * sin(rr * 55.0) * sin(rr * 17.0);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export interface ShaderKit {
  readonly solid: ShaderMaterial;
  readonly glow: ShaderMaterial;
  readonly crystal: ShaderMaterial;
  readonly creature: ShaderMaterial;
  readonly fall: ShaderMaterial;
  readonly river: ShaderMaterial;
  readonly vapour: ShaderMaterial;
  readonly motes: ShaderMaterial;
  readonly sky: ShaderMaterial;
  readonly all: readonly Material[];
  /** The one clock of the world (seconds, wrapped). */
  readonly time: IUniform<number>;
  /** Half the drawing buffer's height in pixels: sizes the point sprites. */
  readonly pixels: IUniform<number>;
  readonly waterY: IUniform<number>;
  readonly planet: IUniform<Vector3>;
  readonly planetRadius: IUniform<number>;
  update(time: number, camera: Camera): void;
  dispose(): void;
}

function linear(hex: number, gain = 1): Vector3 {
  const c = new Color(hex);
  return new Vector3(c.r * gain, c.g * gain, c.b * gain);
}

export function createShaderKit(low: boolean, horizon: number): ShaderKit {
  const pal = PALETTES.alien;
  const time: IUniform<number> = { value: 0 };
  const pixels: IUniform<number> = { value: 360 };
  const waterY: IUniform<number> = { value: -1e4 };
  const planet: IUniform<Vector3> = { value: new Vector3() };
  const planetRadius: IUniform<number> = { value: 1 };
  const sunDir = new Vector3(pal.sunDir[0], pal.sunDir[1], pal.sunDir[2]).normalize();
  const shared = {
    uTime: time,
    uHaze: { value: linear(horizon, 0.55) },
    uHazeK: { value: 0.0042 * 0.0042 },
    uSunDir: { value: sunDir },
  };
  const defines = (extra: Record<string, string> = {}): Record<string, string> =>
    low ? { LOW: '', ...extra } : extra;
  const fogged = (): Record<string, IUniform> => ({ ...UniformsUtils.clone(UniformsLib.fog), ...shared });

  const body = (fragment: string, extra: Record<string, string>, toneMapped: boolean): ShaderMaterial =>
    new ShaderMaterial({
      vertexShader: BODY_VERTEX,
      fragmentShader: fragment,
      uniforms: {
        ...fogged(),
        // light as the race scene's lamps give it to a Lambert surface (intensity / pi)
        uSkyLight: { value: linear(pal.hemiSky, pal.hemiIntensity / Math.PI) },
        uGroundLight: { value: linear(pal.hemiGround, pal.hemiIntensity / Math.PI) },
        uSun: { value: linear(pal.sun, pal.sunIntensity / Math.PI) },
        uMoss: { value: linear(C.mossGlow, 1.25) },
        uWaterY: waterY,
      },
      defines: defines(extra),
      vertexColors: true,
      fog: true,
      side: DoubleSide,
      toneMapped,
    });
  const solid = body(SOLID_FRAGMENT, { SOLID: '' }, true);
  const glow = body(GLOW_FRAGMENT, {}, false);
  const crystal = body(GLOW_FRAGMENT, { CRYSTAL: '' }, false);
  const creature = body(GLOW_FRAGMENT, { ANIM: '' }, false);

  const fall = new ShaderMaterial({
    vertexShader: UV_VERTEX,
    fragmentShader: FALL_FRAGMENT,
    uniforms: fogged(),
    defines: defines(),
    vertexColors: true,
    fog: true,
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const river = new ShaderMaterial({
    vertexShader: UV_VERTEX,
    fragmentShader: RIVER_FRAGMENT,
    uniforms: fogged(),
    defines: defines(),
    fog: true,
    toneMapped: false,
  });
  const vapour = new ShaderMaterial({
    vertexShader: UV_VERTEX.replace('#include <fog_pars_vertex>', '').replace('#include <fog_vertex>', ''),
    fragmentShader: VAPOUR_FRAGMENT,
    uniforms: { ...shared },
    defines: defines(),
    vertexColors: true,
    side: DoubleSide,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const motes = new ShaderMaterial({
    vertexShader: MOTES_VERTEX,
    fragmentShader: MOTES_FRAGMENT,
    uniforms: { ...shared, uPx: pixels },
    defines: defines(),
    vertexColors: true,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const sky = new ShaderMaterial({
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    uniforms: { ...shared, uPlanet: planet, uPlanetR: planetRadius },
    defines: defines(),
    vertexColors: true,
    side: DoubleSide,
    toneMapped: false,
  });
  const all: Material[] = [solid, glow, crystal, creature, fall, river, vapour, motes, sky];
  return {
    solid,
    glow,
    crystal,
    creature,
    fall,
    river,
    vapour,
    motes,
    sky,
    all,
    time,
    pixels,
    waterY,
    planet,
    planetRadius,
    update(t: number): void {
      time.value = ((t % TIME_WRAP) + TIME_WRAP) % TIME_WRAP;
    },
    dispose(): void {
      for (const m of all) m.dispose();
    },
  };
}

/** Scratch for reading the drawing buffer size without allocating. */
export const bufferSize = new Vector2();
