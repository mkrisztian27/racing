/**
 * The lit material of the deck and the drones: the karts' cartoon shading (three soft bands of
 * light from the top right of the screen, a rim light, a small hard highlight on glossy parts,
 * `aColor.a` as self-glow) with two changes for a floor seen at a flat angle. The rim light that
 * lifts a kart off its background would turn the whole deck pale, so it is taken off what faces
 * up; and the plating darkens away from the apron, so that what lies behind the menus' text is
 * calm and the racers stand in the light.
 */
import { ShaderMaterial, UniformsLib, UniformsUtils } from 'three';

const VERTEX = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 aColor;
attribute float aGloss;
varying vec4 vColor;
varying float vGloss;
varying vec3 vNormal;
varying float vUpward;
varying vec3 vToEye;
varying float vDepth;
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  vNormal = normalMatrix * normal;
  // the deck is only ever turned about Y, so the model's own Y is "up"
  vUpward = normal.y;
  vToEye = -mvPosition.xyz;
  vColor = aColor;
  vGloss = aGloss;
  vDepth = position.z;
  #include <fog_vertex>
}
`;

const FRAGMENT = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
varying vec4 vColor;
varying float vGloss;
varying vec3 vNormal;
varying float vUpward;
varying vec3 vToEye;
varying float vDepth;
uniform float uFade;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vToEye);
  vec3 l = normalize(vec3(0.4, 0.78, 0.5));
  float ndl = dot(n, l);
  float band = smoothstep(-0.2, -0.04, ndl) * 0.4 + smoothstep(0.24, 0.38, ndl) * 0.3
    + smoothstep(0.74, 0.86, ndl) * 0.14;
  vec3 ambient = mix(vec3(0.27, 0.23, 0.45), vec3(0.46, 0.5, 0.66), n.y * 0.5 + 0.5);
  vec3 lit = vColor.rgb * (ambient + band * vec3(1.0, 0.97, 0.9));
  float floorness = smoothstep(0.8, 0.97, vUpward);
  float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.6);
  float rim = smoothstep(0.32, 0.62, fres) * smoothstep(-0.55, 0.25, n.y) * (1.0 - floorness);
  lit += (vec3(0.42, 0.72, 1.0) * 0.5 + vColor.rgb * 0.55) * rim * (0.6 + 0.5 * vGloss);
  lit *= 1.0 - 0.45 * smoothstep(0.55, 0.9, fres) * smoothstep(0.1, -0.5, n.y);
  vec3 hv = normalize(l + v);
  float spec = smoothstep(0.972, 0.984, dot(n, hv));
  float glossy = smoothstep(0.55, 0.85, vGloss);
  lit += mix(vec3(1.0), vColor.rgb, 0.5) * spec * 0.85 * glossy * (1.0 - floorness);
  // polished plating: a faint sheen of the sky where the eye skims it
  lit += vec3(0.16, 0.1, 0.34) * floorness * fres * (0.25 + 0.75 * glossy);
  // light on the apron, dusk further back
  lit *= mix(1.0, uFade, smoothstep(1.0, -17.0, vDepth));
  vec3 neon = vColor.rgb * 1.7 + 0.05;
  gl_FragColor = vec4(mix(lit, neon, clamp(vColor.a, 0.0, 1.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

/** `fade`: brightness of the lit surfaces at the far end of the deck relative to the apron. */
export function createDeckMaterial(fade = 0.5): ShaderMaterial {
  return new ShaderMaterial({
    name: 'menu-deck',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), uFade: { value: fade } },
    fog: true,
    toneMapped: false,
  });
}
