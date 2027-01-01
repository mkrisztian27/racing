/**
 * Materials for the generated track. The road and the boost pads use small procedural shaders
 * (lane marks, chevrons, rough and low-gravity looks) so no image files are needed and marks stay
 * crisp at any distance.
 */
import { AdditiveBlending, Color, DoubleSide, MeshBasicMaterial, MeshLambertMaterial, ShaderMaterial, UniformsLib, UniformsUtils, type IUniform } from 'three';
import type { ThemePalette } from '../core/palette';

const ROAD_VERTEX = /* glsl */ `
attribute vec4 aRoad;
attribute vec4 aSurf;
varying vec4 vRoad;
varying vec4 vSurf;
#include <common>
#include <fog_pars_vertex>
void main() {
  vRoad = aRoad;
  vSurf = aSurf;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

// aRoad = (d: metres right of the centre line, s: metres along, half-width, left edge line 0/1)
// aSurf = (rough, low gravity, launch, right edge line), each 0 or 1
const ROAD_FRAGMENT = /* glsl */ `
uniform vec3 uRoad;
uniform vec3 uRoadAlt;
uniform vec3 uShoulder;
uniform vec3 uRough;
uniform vec3 uLine;
uniform vec3 uGlowL;
uniform vec3 uGlowR;
uniform vec3 uBoost;
uniform float uTime;
varying vec4 vRoad;
varying vec4 vSurf;
#include <common>
#include <fog_pars_fragment>

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float band(float lo, float hi, float x, float w) {
  return smoothstep(lo - w, lo + w, x) - smoothstep(hi - w, hi + w, x);
}

void main() {
  float d = vRoad.x;
  float s = vRoad.y;
  float hw = vRoad.z;
  float ad = abs(d);
  float wd = fwidth(d) + 0.0005;
  float ws = fwidth(s) + 0.0005;
  // small marks dissolve into the base colour far away instead of shimmering
  float detail = 1.0 - smoothstep(0.35, 1.4, ws);

  float stripe = smoothstep(-ws * 0.4, ws * 0.4, sin(s * 0.3927));
  vec3 col = mix(uRoad, uRoadAlt, stripe);

  float speck = hash21(floor(vec2(d, s) * 1.7));
  float clump = hash21(floor(vec2(d, s) * 0.45));
  vec3 rough = uRough * mix(1.0, 0.55 + 0.5 * speck + 0.4 * clump, detail);
  col = mix(col, rough, vSurf.x);

  float onShoulder = smoothstep(hw - wd, hw + wd, ad);
  float hatch = smoothstep(-0.3, 0.3, sin((s + ad) * 2.1));
  col = mix(col, uShoulder * mix(1.0, 0.8 + 0.45 * hatch, detail), onShoulder);

  // glowing edge lines just inside the road edge, in the colour of that side's neon
  float edge = band(hw - 0.6, hw - 0.22, ad, wd);
  col = mix(col, d < 0.0 ? uGlowL : uGlowR, edge * 0.95 * (d < 0.0 ? vRoad.w : vSurf.w));

  float dash = band(0.0, 3.2, mod(s, 8.0), ws);
  col = mix(col, uLine, (1.0 - smoothstep(0.13 - wd, 0.13 + wd, ad)) * dash * detail * 0.85);

  // direction chevrons every 32 m, apex pointing the way to drive
  float ch = mod(s, 32.0) + ad * 0.8;
  float chev = (band(4.0, 4.55, ch, ws) + band(5.4, 5.95, ch, ws)) * (1.0 - smoothstep(1.7 - wd, 1.7 + wd, ad));
  col = mix(col, uLine, chev * detail * (1.0 - vSurf.x) * 0.4);

  // low gravity: slow waves of light travelling up the road
  float wave = 0.5 + 0.5 * sin(s * 0.8 - uTime * 3.5);
  float cells = 0.5 + 0.5 * sin(d * 2.4) * sin(s * 2.4 + uTime * 1.5);
  col += vSurf.y * (1.0 - onShoulder) * mix(uGlowL, uLine, 0.25 + 0.2 * sin(s * 0.21)) * (0.05 + 0.20 * wave * wave + 0.08 * cells * detail);

  // launch ramp: bright arrows streaming forward across the whole road
  float arrows = step(0.5, fract((s + ad * 0.5) / 3.0 - uTime * 1.6));
  col = mix(col, uBoost, vSurf.z * (1.0 - onShoulder) * (0.25 + 0.55 * arrows));

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const PAD_VERTEX = /* glsl */ `
attribute vec4 aRoad;
varying vec4 vPad;
#include <common>
#include <fog_pars_vertex>
void main() {
  vPad = aRoad;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

// vPad = (across -1..1, metres from the pad's start, pad length)
const PAD_FRAGMENT = /* glsl */ `
uniform vec3 uBoost;
uniform float uTime;
varying vec4 vPad;
#include <common>
#include <fog_pars_fragment>
void main() {
  float x = abs(vPad.x);
  float a = vPad.y;
  float t = fract((a + x * 1.3) / 2.0 - uTime * 2.2);
  float chev = smoothstep(0.42, 0.5, t) * (1.0 - smoothstep(0.9, 0.98, t));
  float border = max(step(0.86, x), max(step(a, 0.22), step(vPad.z - 0.22, a)));
  float pulse = 0.8 + 0.2 * sin(uTime * 7.0);
  vec3 col = mix(mix(vec3(0.01, 0.012, 0.04), uBoost, 0.07), uBoost * 1.8, max(chev * pulse, border));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export interface TrackMaterials {
  road: ShaderMaterial;
  roadBranch: ShaderMaterial;
  body: MeshLambertMaterial;
  neon: MeshBasicMaterial;
  glass: MeshBasicMaterial;
  decal: MeshBasicMaterial;
  pads: ShaderMaterial;
  /** Shared by the road and pad shaders. */
  time: IUniform<number>;
  dispose(): void;
}

export function createTrackMaterials(pal: ThemePalette): TrackMaterials {
  const time: IUniform<number> = { value: 0 };
  const roadUniforms = {
    ...UniformsUtils.clone(UniformsLib.fog),
    uRoad: { value: new Color(pal.road) },
    uRoadAlt: { value: new Color(pal.roadAlt) },
    uShoulder: { value: new Color(pal.shoulder) },
    uRough: { value: new Color(pal.rough) },
    uLine: { value: new Color(pal.line) },
    uGlowL: { value: new Color(pal.glowL) },
    uGlowR: { value: new Color(pal.glowR) },
    uBoost: { value: new Color(pal.boost) },
    uTime: time,
  };
  const road = new ShaderMaterial({ uniforms: roadUniforms, vertexShader: ROAD_VERTEX, fragmentShader: ROAD_FRAGMENT, fog: true });
  // Where a shortcut overlaps the main road the two surfaces are coplanar; pushing the branch
  // back in depth lets the main road win cleanly instead of flickering.
  const roadBranch = new ShaderMaterial({
    uniforms: roadUniforms,
    vertexShader: ROAD_VERTEX,
    fragmentShader: ROAD_FRAGMENT,
    fog: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 2,
  });
  const body = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide });
  const neon = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, toneMapped: false });
  const glass = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, transparent: true, opacity: 0.09, depthWrite: false, blending: AdditiveBlending, toneMapped: false });
  const decal = new MeshBasicMaterial({ vertexColors: true, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const pads = new ShaderMaterial({
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), uBoost: { value: new Color(pal.boost) }, uTime: time },
    vertexShader: PAD_VERTEX,
    fragmentShader: PAD_FRAGMENT,
    fog: true,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const all = [road, roadBranch, body, neon, glass, decal, pads];
  return { road, roadBranch, body, neon, glass, decal, pads, time, dispose: () => all.forEach((m) => m.dispose()) };
}
