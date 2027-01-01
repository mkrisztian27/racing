/**
 * Boost pads: layered chevrons racing forward with a white-hot leading edge, an energy shimmer and
 * a bright frame. Drop-in for the pad material of track/materials.ts: same attribute
 * aRoad = (across -1..1, metres from the pad's start, pad length), same uBoost and uTime.
 */
import { ShaderMaterial, UniformsLib, UniformsUtils } from 'three';
import type { SurfaceContext } from './context';
import { GLSL_COMMON } from './glsl';

const PAD_VERTEX = /* glsl */ `
attribute vec4 aRoad;
varying vec4 vPad;
varying float vDist;
#include <common>
#include <fog_pars_vertex>
void main() {
  vPad = aRoad;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vDist = -mvPosition.z;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

export const PAD_FRAGMENT = /* glsl */ `
uniform vec3 uBoost;
uniform highp float uTime;
uniform float uMotion;
uniform sampler2D uNoise;
varying vec4 vPad;
varying float vDist;
#include <common>
#include <fog_pars_fragment>
${GLSL_COMMON}

void main() {
  float x = abs(vPad.x);
  float a = vPad.y;
  float wx = fwidth(vPad.x) + 0.0005;
  float wa = fwidth(a) + 0.0005;
  float nearBy = 1.0 - smoothstep(0.25, 0.9, wa);
  // big chevrons: a band with a soft tail and a hot leading edge
  float p = fract((a + x * 1.3) / 2.4 - uTime * 2.0);
  float aw = wa / 2.4;
  float chev = smoothstep(0.5 - aw, 0.5 + aw, p) * (1.0 - smoothstep(1.0 - aw - 0.03, 1.0, p));
  float ramp = clamp(p * 2.0 - 1.0, 0.0, 1.0);
  float lead = smoothstep(0.86, 0.98, p) * nearBy;
  // far away the chevrons melt into one bright slab
  float glowK = mix(0.85, chev * (0.22 + 0.55 * ramp * ramp + 0.75 * lead), nearBy);
  float frame = max(smoothstep(0.84 - wx, 0.84 + wx, x), max(1.0 - smoothstep(0.24 - wa, 0.24 + wa, a), smoothstep(vPad.z - 0.24 - wa, vPad.z - 0.24 + wa, a))) * nearBy;
  float inner = x * x * x;
  float energy = 0.0;
#if SURF_TIER >= 1
  // a second, finer layer running faster, and an energy shimmer through the whole pad
  float p2 = fract((a + x * 1.3) / 0.8 - uTime * 2.5);
  float sh = texture(uNoise, vec2(vPad.x * 0.31, a * 0.11 - uTime * 0.9)).r;
  energy = (smoothstep(0.62, 0.9, p2) * (1.0 - smoothstep(0.9, 1.0, p2)) * 0.22 + smoothstep(0.5, 0.8, sh) * 0.2) * nearBy;
#endif
  float pulse = mix(1.0, 0.86 + 0.14 * sin(TAU * uTime * 1.1), uMotion);
  // A pad has to be found from 80 m and must not wash the picture out when it is under the
  // camera: its light is held back as it comes close, down to the frame and the chevron edges.
  float close = 1.0 - smoothstep(7.0, 30.0, vDist);
  vec3 col = mix(vec3(0.01, 0.012, 0.04), uBoost, 0.05 + 0.10 * inner);
  col += uBoost * (glowK * (1.0 - 0.72 * close) + energy * (1.0 - chev) * (1.0 - 0.6 * close) + frame * (1.35 - 0.7 * close)) * pulse;
  col += vec3(1.0) * lead * lead * chev * 0.22 * (1.0 - 0.7 * close);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export function createPadMaterial(ctx: SurfaceContext): ShaderMaterial {
  return new ShaderMaterial({
    name: 'surface-pads',
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), uBoost: ctx.color(ctx.palette.boost), uTime: ctx.time, uMotion: ctx.motion, uNoise: ctx.noise },
    defines: { ...ctx.defines },
    vertexShader: PAD_VERTEX,
    fragmentShader: PAD_FRAGMENT,
    fog: true,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
}
