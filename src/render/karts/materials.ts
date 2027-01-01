/**
 * The two materials every kart shares, so eight karts cost two shader programs and no state
 * changes beyond the geometry.
 *
 *  - toon: opaque cartoon shading: three soft bands of light, a rim light that lifts the model off
 *    the background and a small hard highlight on glossy parts (`aGloss`: paint, glass, eyes). It
 *    is lit in VIEW space (light from the top right of the screen), not by scene lights: the chase
 *    camera's up follows the track's local frame, so the karts are lit "from above" even on a wall
 *    or a loop, and they look the same on every track. The vertex colours already hold a baked
 *    gradient and contact shadow (builder.ts). `aColor.a` is self-glow (neon strips, lamps): unlit
 *    and brighter than white, so the bloom pass picks it up.
 *  - glow: flames, beams, glass, bubbles, halos. Premultiplied blending, so one material does both
 *    added light (alpha 0) and see-through surfaces (alpha > 0). `aColor.a` in 2..4 marks
 *    glass-like parts that show mostly at grazing angles; 4 and up marks halos, which are brightest
 *    face-on and fade to nothing at their outline.
 */
import {
  CustomBlending,
  DoubleSide,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
} from 'three';
import { NEON_GAIN } from '../track/ribbonGeometry';

const VERTEX = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
#include <fog_pars_vertex>
attribute vec4 aColor;
attribute float aGloss;
varying vec4 vColor;
varying float vGloss;
varying vec3 vNormal;
varying vec3 vToEye;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  vNormal = normalMatrix * objectNormal;
  vToEye = -mvPosition.xyz;
  vColor = aColor;
  vGloss = aGloss;
  #include <fog_vertex>
}
`;

const TOON_FRAGMENT = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
varying vec4 vColor;
varying float vGloss;
varying vec3 vNormal;
varying vec3 vToEye;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vToEye);
  vec3 l = normalize(vec3(0.4, 0.78, 0.5));
  float ndl = dot(n, l);
  // Three soft steps instead of a smooth falloff: shadow, half tone, light, and a bright cap.
  float band = smoothstep(-0.2, -0.04, ndl) * 0.4 + smoothstep(0.24, 0.38, ndl) * 0.3
    + smoothstep(0.74, 0.86, ndl) * 0.14;
  vec3 ambient = mix(vec3(0.27, 0.23, 0.45), vec3(0.46, 0.5, 0.66), n.y * 0.5 + 0.5);
  vec3 lit = vColor.rgb * (ambient + band * vec3(1.0, 0.97, 0.9));
  // Rim light from above and behind, tinted by the sky and a little by the surface itself.
  float fres = pow(1.0 - max(dot(n, v), 0.0), 2.6);
  float rim = smoothstep(0.32, 0.62, fres) * smoothstep(-0.55, 0.25, n.y);
  lit += (vec3(0.42, 0.72, 1.0) * 0.42 + vColor.rgb * 0.5) * rim * (0.55 + 0.5 * vGloss);
  // Glossy parts: a small hard highlight and a faint sheen of sky on what faces up.
  float spec = smoothstep(0.93, 0.955, dot(n, normalize(l + v)));
  lit += (spec * 0.75 + smoothstep(0.3, 0.95, n.y) * 0.07) * smoothstep(0.3, 0.7, vGloss);
  vec3 neon = vColor.rgb * ${NEON_GAIN.toFixed(2)} + 0.05;
  gl_FragColor = vec4(mix(lit, neon, clamp(vColor.a, 0.0, 1.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

const GLOW_FRAGMENT = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
varying vec4 vColor;
varying vec3 vNormal;
varying vec3 vToEye;
void main() {
  float alpha = vColor.a;
  float k = 1.0;
  // Halos are marked by adding 4, glass by adding 2. Test well below: interpolation returns
  // 1.9999 on some pixels.
  if (alpha > 3.5) {
    alpha -= 4.0;
    float facing = abs(dot(normalize(vNormal), normalize(vToEye)));
    k = facing * facing * facing;
  } else if (alpha > 1.5) {
    alpha -= 2.0;
    float facing = abs(dot(normalize(vNormal), normalize(vToEye)));
    // max(): rounding can push the dot product just past 1, and pow() of a negative number is undefined.
    k = 0.05 + 0.95 * pow(max(1.0 - facing, 0.0), 2.2);
  }
  gl_FragColor = vec4(vColor.rgb * k, alpha * k);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #ifdef USE_FOG
    // Added light must fade OUT in fog, not fade to the fog colour.
    #ifdef FOG_EXP2
      float fogKeep = exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      float fogKeep = 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    gl_FragColor *= fogKeep;
  #endif
}
`;

export interface KartMaterials {
  readonly toon: ShaderMaterial;
  readonly glow: ShaderMaterial;
}

export function createKartMaterials(): KartMaterials {
  const toon = new ShaderMaterial({
    name: 'kart-toon',
    vertexShader: VERTEX,
    fragmentShader: TOON_FRAGMENT,
    uniforms: UniformsUtils.clone(UniformsLib.fog),
    fog: true,
    toneMapped: false,
  });
  const glow = new ShaderMaterial({
    name: 'kart-glow',
    vertexShader: VERTEX,
    fragmentShader: GLOW_FRAGMENT,
    uniforms: UniformsUtils.clone(UniformsLib.fog),
    fog: true,
    toneMapped: false,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    premultipliedAlpha: true,
  });
  return { toon, glow };
}
