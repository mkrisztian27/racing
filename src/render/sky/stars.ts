/** Twinkling star points on top of the painted sky: one draw call, animated in the vertex shader. */
import { AdditiveBlending, BufferAttribute, BufferGeometry, Points, ShaderMaterial, type IUniform, type Texture } from 'three';
import { SKY_ORDER, type SkyTheme } from './config';
import { SKY_ART } from './glsl';
import { makeRandom } from './random';

export interface StarData {
  /** Unit directions. */
  positions: Float32Array;
  /** Linear RGB, already multiplied by the star's brightness. Only "hero" stars exceed 1. */
  colors: Float32Array;
  /** size in pixels at 540p, twinkle phase 0..1, twinkle cycles per wrap (even whole number), spike 0/1. */
  params: Float32Array;
  heroes: number;
}

const TINTS: readonly (readonly [number, number, number])[] = [
  [0.62, 0.76, 1.0],
  [0.8, 0.88, 1.0],
  [1.0, 1.0, 1.0],
  [1.0, 0.95, 0.82],
  [1.0, 0.8, 0.55],
  [1.0, 0.62, 0.5],
  [0.6, 1.0, 0.92],
];

/** Fraction of stars that are large and brighter than 1 (they bloom on High). */
export const HERO_FRACTION = 0.04;

/** True when a direction is clear of a disc of angular `radius` (with a margin) around `centre`. */
function apart(x: number, y: number, z: number, centre: readonly [number, number, number], radius: number): boolean {
  return x * centre[0] + y * centre[1] + z * centre[2] < Math.cos(radius * 1.35);
}

export function makeStars(theme: SkyTheme, count: number, seed: number): StarData {
  const random = makeRandom(seed ^ 0x57a25);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const params = new Float32Array(count * 4);
  const pole = SKY_ART.galaxyPole;
  let heroes = 0;
  for (let i = 0; i < count; i++) {
    let x = 0;
    let y = 1;
    let z = 0;
    // a bounded number of tries keeps this loop finite whatever the generator does
    for (let attempt = 0; attempt < 24; attempt++) {
      y = random() * 2 - 1;
      const a = random() * Math.PI * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
      const keep = random();
      if (theme === 'megacity') {
        // sparse, and only high up where the city's haze thins; never in front of a moon
        if (y > 0.2 && keep < (y - 0.2) * 1.6 + 0.15 && apart(x, y, z, SKY_ART.megacityMoon, SKY_ART.megacityMoonRadius) && apart(x, y, z, SKY_ART.megacityMoon2, SKY_ART.megacityMoon2Radius)) break;
      } else if (theme === 'alien') {
        if (y > 0.04 && apart(x, y, z, SKY_ART.alienMoon, SKY_ART.alienMoonRadius)) break;
      } else {
        // crowd towards the plane of the galaxy
        const lat = x * pole[0] + y * pole[1] + z * pole[2];
        if (keep < 0.3 + 0.7 * Math.exp(-(lat * lat) / 0.06)) break;
      }
    }
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    const hero = random() < HERO_FRACTION;
    if (hero) heroes++;
    const u = random();
    let brightness = hero ? 1.25 + 0.75 * random() : 0.22 + 0.68 * u * u;
    let size = hero ? 6 + 4 * random() : 2 + 2.6 * u;
    if (theme === 'alien') {
      // soft and a little larger
      size *= 1.25;
      if (!hero) brightness *= 0.8;
      brightness *= Math.min(1, 0.25 + y * 2.2);
    } else if (theme === 'megacity') {
      if (!hero) brightness *= 0.85;
    } else if (theme === 'menu') {
      if (!hero) brightness *= 0.85;
    }
    const tint = TINTS[Math.floor(random() * TINTS.length)]!;
    // mostly white with a tint, so the colours read as stars and not as confetti
    const sat = 0.35 + 0.65 * random();
    colors[i * 3] = (1 + (tint[0] - 1) * sat) * brightness;
    colors[i * 3 + 1] = (1 + (tint[1] - 1) * sat) * brightness;
    colors[i * 3 + 2] = (1 + (tint[2] - 1) * sat) * brightness;
    params[i * 4] = size;
    params[i * 4 + 1] = random();
    params[i * 4 + 2] = 2 * Math.round(130 + 330 * random()); // 0.26–0.92 twinkles a second
    params[i * 4 + 3] = hero ? 1 : 0;
  }
  return { positions, colors, params, heroes };
}

export interface StarLayer {
  points: Points;
  uniforms: { uPhase: IUniform<number>; uScale: IUniform<number>; uTwinkle: IUniform<number>; uRate: IUniform<number> };
  count: number;
  dispose(): void;
}

export function createStars(theme: SkyTheme, count: number, seed: number, spikes: boolean, mask: Texture | null): StarLayer {
  const data = makeStars(theme, count, seed);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(data.positions, 3));
  geometry.setAttribute('aColor', new BufferAttribute(data.colors, 3));
  geometry.setAttribute('aStar', new BufferAttribute(data.params, 4));
  const uniforms = {
    uPhase: { value: 0 },
    uScale: { value: 1 },
    uTwinkle: { value: 0.45 },
    uRate: { value: 1 },
    uSky: { value: mask },
  };
  const material = new ShaderMaterial({
    uniforms,
    defines: { ...(spikes ? { STAR_SPIKES: 1 } : {}), ...(mask ? { STAR_MASK: 1 } : {}) },
    vertexShader: /* glsl */ `
      in vec3 aColor;
      in vec4 aStar;
      uniform highp float uPhase;
      uniform float uScale;
      uniform float uTwinkle;
      uniform float uRate;
      #ifdef STAR_MASK
      uniform samplerCube uSky;
      #endif
      out vec3 vColor;
      out float vSpike;
      void main() {
        vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position * 100.0, 1.0);
        gl_Position = p.xyww;
        highp float turn = fract(uPhase * aStar.z * uRate + aStar.y);
        float tw = 1.0 + uTwinkle * sin(6.2831853 * turn);
        vColor = aColor * tw;
        #ifdef STAR_MASK
        // clouds painted in front of this star dim it
        vColor *= 1.0 - 0.95 * textureLod(uSky, position, 0.0).a;
        #endif
        vSpike = aStar.w;
        gl_PointSize = max(2.0, aStar.x * uScale * (0.88 + 0.12 * tw));
      }`,
    fragmentShader: /* glsl */ `
      in vec3 vColor;
      in float vSpike;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(q, q);
        float a = exp(-r2 * 5.5);
        #ifdef STAR_SPIKES
        vec2 k = abs(q);
        float edge = max(0.0, 1.0 - max(k.x, k.y));
        a += vSpike * 0.6 * edge * (exp(-k.y * 22.0 - k.x * 2.0) + exp(-k.x * 22.0 - k.y * 2.0));
        #else
        a *= 1.0 + 0.0 * vSpike;
        #endif
        gl_FragColor = vec4(vColor * a, 1.0);
        #include <colorspace_fragment>
      }`,
    // additive but not "transparent": drawn with the dome before the world, so nothing in the
    // world (or a colleague's planet) is ever behind a star
    blending: AdditiveBlending,
    transparent: false,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  material.name = `sky-stars-${theme}`;
  const points = new Points(geometry, material);
  points.name = 'sky-stars';
  points.renderOrder = SKY_ORDER.stars;
  points.frustumCulled = false;
  return {
    points,
    uniforms,
    count,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
