/**
 * The deck's lights and holograms: one unlit material for everything on the launch deck that
 * glows and moves, so the whole lot is a single draw call. The geometry comes from the karts'
 * builder in its 'glow' mode (colour times brightness in `aColor.rgb`, cover plus the same flags
 * in `aColor.a`: +2 glass, +4 halo, +6 soft), and `aGloss` says how the part is animated:
 *
 *   0   steady
 *   1   breathes slowly                          fraction: phase
 *   2   beacon: a short flash                    fraction: phase
 *   3   running light: lit as the wave passes    fraction: place in the row
 *   4   hologram, chequered flag                 fraction: phase of the flicker
 *   5   hologram, plain
 *   6   light that sweeps the deck from side to side (the part's own X is the place)
 *   7   start light, red: comes on at fraction x 10 seconds into the cycle, out at "go"
 *   8   start light, green: on at "go"
 *   9   neon on the gantry's beam: steady, dimmed on screens where the title lies across it
 *  10   the circuit's walls of light and arches: steady, dimmed where the road runs behind the title
 *
 * With reduced motion the running lights, beacons and the sweep hold still; breathing stays.
 */
import { CustomBlending, DoubleSide, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, UniformsLib, UniformsUtils } from 'three';

export const LIGHT = { steady: 0, breathe: 1, beacon: 2, run: 3, flag: 4, holo: 5, sweep: 6, red: 7, green: 8, beam: 9, road: 10 } as const;

/** Seconds from the first red light to the next first red light. */
export const START_CYCLE = 9;

const VERTEX = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 aColor;
attribute float aGloss;
varying vec4 vColor;
varying float vAnim;
varying vec3 vNormal;
varying vec3 vToEye;
varying vec3 vLocal;
void main() {
  vLocal = position;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  vNormal = normalMatrix * normal;
  vToEye = -mvPosition.xyz;
  vColor = aColor;
  vAnim = aGloss;
  #include <fog_vertex>
}
`;

const FRAGMENT = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
varying vec4 vColor;
varying float vAnim;
varying vec3 vNormal;
varying vec3 vToEye;
varying vec3 vLocal;
uniform float uTime;
uniform float uCalm;
uniform float uCycle;
uniform float uBeam;
uniform float uRoad;
void main() {
  float alpha = vColor.a;
  float k = 1.0;
  // the builder's flags; tested well below the step because interpolation returns 1.9999 on some pixels
  if (alpha > 5.5) {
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
    k = 0.05 + 0.95 * pow(max(1.0 - facing, 0.0), 2.2);
  }
  float mode = floor(vAnim + 0.01);
  float part = vAnim - mode;
  float move = 1.0 - uCalm;
  if (mode < 0.5) {
    // steady
  } else if (mode < 1.5) {
    k *= 0.78 + 0.22 * sin((uTime * 0.22 + part) * 6.2832);
  } else if (mode < 2.5) {
    float flash = pow(max(sin((uTime * 0.335 + part) * 6.2832), 0.0), 14.0);
    k *= mix(0.55, 0.12 + 0.88 * flash, move);
  } else if (mode < 3.5) {
    float wave = fract(uTime * 0.55 - part);
    k *= mix(0.5, 0.16 + 0.84 * smoothstep(0.72, 0.98, wave), move);
  } else if (mode < 5.5) {
    // holograms: fine scan lines crawling upward, a slow roll of brightness, now and then a flicker
    float lines = 0.72 + 0.28 * sin(vLocal.y * 42.0 - uTime * 5.0265 * move);
    float roll = 0.8 + 0.2 * sin(vLocal.y * 1.7 + uTime * 0.8796);
    float flick = 1.0 - 0.25 * move * step(0.93, fract(sin(floor(uTime * 9.0) * 12.9898 + part * 78.233) * 43758.5453));
    k *= lines * roll * flick;
    if (mode < 4.5) {
      // the chequered flag, sliding sideways
      vec2 cell = floor(vec2(vLocal.x * 0.8 + uTime * 0.35 * move, vLocal.y * 0.8));
      k *= 0.22 + 0.78 * mod(cell.x + cell.y, 2.0);
    }
  } else if (mode < 6.5) {
    float at = mix(-22.0, 22.0, fract(uTime * 0.07 + part));
    float d = (vLocal.x + vLocal.z * 0.45 - at) / 2.4;
    k *= move * exp(-d * d);
  } else if (mode < 7.5) {
    float on = step(part * 10.0, uCycle) * step(uCycle, ${(6.2).toFixed(1)});
    k *= mix(step(part, 0.35), on, move) * 0.95 + 0.05;
  } else if (mode < 8.5) {
    float on = step(${(6.2).toFixed(1)}, uCycle) * step(uCycle, 8.4);
    k *= mix(0.0, on, move) * 0.95 + 0.05;
  } else if (mode < 9.5) {
    k *= uBeam;
  } else {
    k *= uRoad;
  }
  gl_FragColor = vec4(vColor.rgb * k, clamp(alpha, 0.0, 1.0) * min(k, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #ifdef USE_FOG
    // added light fades OUT in fog, it does not fade to the fog's colour
    gl_FragColor *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  #endif
}
`;

export interface DeckLights {
  readonly material: ShaderMaterial;
  /** `time` in seconds; the material wraps what it needs by itself. */
  update(time: number): void;
  /** Brightness of the neon on the gantry's beam, 0..1. */
  setBeam(level: number): void;
  /** Brightness of the circuit's walls of light and arches, 0..1. */
  setRoad(level: number): void;
}

export function createDeckLights(reducedMotion: boolean): DeckLights {
  const uniforms = {
    ...UniformsUtils.clone(UniformsLib.fog),
    uTime: { value: 0 },
    uCalm: { value: reducedMotion ? 1 : 0 },
    uCycle: { value: 0 },
    uBeam: { value: 1 },
    uRoad: { value: 1 },
  };
  const material = new ShaderMaterial({
    name: 'menu-lights',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms,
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
  return {
    material,
    update(time) {
      // every rate in the shader is a whole number of turns in 2000 s, so the clock wraps unseen
      uniforms.uTime.value = time % 2000;
      uniforms.uCycle.value = time % START_CYCLE;
    },
    setBeam(level) {
      uniforms.uBeam.value = level;
    },
    setRoad(level) {
      uniforms.uRoad.value = level;
    },
  };
}
