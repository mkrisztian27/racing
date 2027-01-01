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
 *    glass-like parts that show mostly at grazing angles; 4..6 marks halos, which are brightest
 *    face-on and fade to nothing at their outline; 6..8 flames, the same but fuller; 8 and up the
 *    shield's force field: only a rim of light and a honeycomb that drifts upward with `uTime`.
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
varying vec3 vLocal;
void main() {
  vLocal = position;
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
uniform float uFade;
void main() {
  // A rival between the camera and the player's kart is thinned out pixel by pixel (no blending,
  // so it costs nothing and works on the tier without buffers).
  if (uFade < 0.999) {
    float screen = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
    if (screen >= uFade) discard;
  }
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
  float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.6);
  float rim = smoothstep(0.32, 0.62, fres) * smoothstep(-0.55, 0.25, n.y);
  lit += (vec3(0.42, 0.72, 1.0) * 0.5 + vColor.rgb * 0.55) * rim * (0.6 + 0.5 * vGloss);
  // A thin dark edge on what faces down and away: it keeps the outline against a bright road.
  lit *= 1.0 - 0.45 * smoothstep(0.55, 0.9, fres) * smoothstep(0.1, -0.5, n.y);
  // Paint never reaches the glow threshold: scaled back as a whole, so it keeps its hue. A kart
  // whose lit side fed the glow pass washed out to white at a distance, and a pilot's colour is
  // how a rival is told apart forty metres away.
  lit *= min(1.0, 0.93 / max(max(lit.r, lit.g), max(lit.b, 1e-3)));
  // Glossy parts: a small crisp streak of light, tinted by the paint, and a faint sheen of sky on
  // what faces up.
  vec3 hv = normalize(l + v);
  float spec = smoothstep(0.972, 0.984, dot(n, hv));
  float glossy = smoothstep(0.55, 0.85, vGloss);
  lit += mix(vec3(1.0), vColor.rgb, 0.5) * spec * 0.55 * glossy;
  lit += smoothstep(0.3, 0.95, n.y) * 0.06 * glossy;
  // A little under the world's neon gain: the kart is always close, so its strips cover many pixels,
  // and at full gain their glow (and the streaks on High) reached past the kart on both sides.
  vec3 neon = vColor.rgb * ${(NEON_GAIN * 0.78).toFixed(2)} + 0.04;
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
varying vec3 vLocal;
uniform float uTime;
uniform float uFade;
// Distance to the nearest edge of a honeycomb of unit cells: 0 on an edge, 0.5 in a cell's middle.
float comb(vec2 p) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec4 c = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
  vec4 h = vec4(p - c.xy * s, p - (c.zw + 0.5) * s);
  vec2 q = abs(dot(h.xy, h.xy) < dot(h.zw, h.zw) ? h.xy : h.zw);
  return 0.5 - max(dot(q, s * 0.5), q.x);
}
void main() {
  float alpha = vColor.a;
  float k = 1.0;
  vec3 tint = vColor.rgb;
  // Halos are marked by adding 4, glass by adding 2, flames 6, force fields 8. Test well below:
  // interpolation returns 1.9999 on some pixels.
  if (alpha > 7.5) {
    alpha -= 8.0;
    float facing = abs(dot(normalize(vNormal), normalize(vToEye)));
    float edge = pow(max(1.0 - facing, 0.0), 4.0);
    // Sixteen cells round the bubble, drifting upward.
    vec2 cell = vec2(atan(vLocal.x, vLocal.z) * 2.5464791, vLocal.y * 7.0 - uTime * 0.6);
    float line = smoothstep(0.07, 0.015, comb(cell));
    k = edge * 1.1 + line * (0.035 + 0.35 * edge);
    tint = mix(tint, vec3(1.0), edge * 0.4);
  } else if (alpha > 5.5) {
    alpha -= 6.0;
    float facing = abs(dot(normalize(vNormal), normalize(vToEye)));
    k = facing * facing;
  } else if (alpha > 3.5) {
    alpha -= 4.0;
    float facing = abs(dot(normalize(vNormal), normalize(vToEye)));
    k = facing * facing * facing;
  } else if (alpha > 1.5) {
    alpha -= 2.0;
    float facing = abs(dot(normalize(vNormal), normalize(vToEye)));
    // max(): rounding can push the dot product just past 1, and pow() of a negative number is undefined.
    k = 0.05 + 0.95 * pow(max(1.0 - facing, 0.0), 2.2);
  }
  gl_FragColor = vec4(tint * k, alpha * k) * uFade;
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
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), uFade: { value: 1 } },
    fog: true,
    toneMapped: false,
  });
  const glow = new ShaderMaterial({
    name: 'kart-glow',
    vertexShader: VERTEX,
    fragmentShader: GLOW_FRAGMENT,
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), uTime: { value: 0 }, uFade: { value: 1 } },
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
