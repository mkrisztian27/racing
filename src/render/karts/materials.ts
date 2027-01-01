/**
 * The two materials every kart shares, so eight karts cost two shader programs and no state
 * changes beyond the geometry.
 *
 *  - toon: opaque, banded cartoon shading with a rim light. It is lit in VIEW space (light from the
 *    top right of the screen), not by scene lights: the chase camera's up follows the track's local
 *    frame, so the karts are lit "from above" even on a wall or a loop, and they look the same on
 *    every track. `aColor.a` is self-glow (neon strips, eyes, lamps).
 *  - glow: flames, beams, glass, bubbles. Premultiplied blending, so one material does both added
 *    light (alpha 0) and see-through surfaces (alpha > 0). `aColor.a >= 2` marks glass-like parts
 *    that show mostly at grazing angles.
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

const VERTEX = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
#include <fog_pars_vertex>
attribute vec4 aColor;
varying vec4 vColor;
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
  #include <fog_vertex>
}
`;

const TOON_FRAGMENT = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
varying vec4 vColor;
varying vec3 vNormal;
varying vec3 vToEye;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vToEye);
  vec3 l = normalize(vec3(0.35, 0.8, 0.5));
  float ndl = dot(n, l);
  // Two soft steps instead of a smooth falloff: the cartoon look.
  float band = smoothstep(-0.08, 0.06, ndl) * 0.5 + smoothstep(0.42, 0.56, ndl) * 0.3;
  vec3 ambient = mix(vec3(0.20, 0.17, 0.34), vec3(0.40, 0.44, 0.58), n.y * 0.5 + 0.5);
  vec3 lit = vColor.rgb * (ambient + band * vec3(1.0, 0.96, 0.9));
  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0) * smoothstep(-0.4, 0.4, n.y);
  lit += vec3(0.45, 0.75, 1.0) * rim * 0.55;
  lit += smoothstep(0.94, 0.97, dot(n, normalize(l + v))) * 0.22;
  vec3 neon = vColor.rgb * 1.35 + 0.08;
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
  // Glass is marked by adding 2. Test well below 2: interpolation returns 1.9999 on some pixels.
  if (alpha > 1.5) {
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
  });
  const glow = new ShaderMaterial({
    name: 'kart-glow',
    vertexShader: VERTEX,
    fragmentShader: GLOW_FRAGMENT,
    uniforms: UniformsUtils.clone(UniformsLib.fog),
    fog: true,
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
