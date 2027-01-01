/**
 * The shader toolkit of Halo Station. Every material of this world is made here and shares ONE
 * clock (`Fx.time`, wrapped every 1000 s so single precision holds; every rate in the shaders is
 * a multiple of 0.001 cycles a second, which makes the wrap seamless), the same distance haze and
 * the same rim light. Each shader has a cheaper path behind `#define LOW`, and a calm path behind
 * `#define CALM` (reduced motion: the gentle idles stay, flashes and strobes go).
 */
import { AdditiveBlending, BackSide, DoubleSide, Matrix3, MeshLambertMaterial, ShaderMaterial, Vector3, type IUniform } from 'three';
import type { Quality } from '@/core/types';

export const TIME_WRAP = 1000;

export interface Fx {
  /** Seconds, wrapped at TIME_WRAP. Advanced once a frame by the scenery's update(). */
  readonly time: IUniform<number>;
  readonly quality: Quality;
  readonly calm: boolean;
  /** Direction towards the sun, world space. */
  readonly sun: Vector3;
}

const defines = (fx: Fx): string => `${fx.quality === 'low' ? '#define LOW\n' : ''}${fx.quality === 'high' ? '#define HIGH\n' : ''}${fx.calm ? '#define CALM\n' : ''}`;

/** Shared GLSL: hashes, value noise, haze. */
const COMMON = /* glsl */ `
#define TAU 6.2831853
const vec3 HAZE_COLOR = vec3(0.010, 0.026, 0.070);
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
/** Far things sink into the blue of the horizon, so they sit behind near things. */
vec3 haze(vec3 c, float dist, float most) { return mix(c, HAZE_COLOR, (1.0 - exp(-dist * 0.0042)) * most); }
`;

/** Rigid movement in the vertex shader; see Motion in geo.ts. Kind 5 turns a card to the camera. */
const MOTION = /* glsl */ `
attribute vec3 mPivot;
attribute vec4 mAxis;
attribute vec3 mRate;
vec3 turnAbout(vec3 p, vec3 axis, float a) { float c = cos(a); float s = sin(a); return p * c + cross(axis, p) * s + axis * dot(axis, p) * (1.0 - c); }
float moveAngle() {
  float ph = uTime * mRate.x + mRate.y;
  return mAxis.w > 1.5 ? mRate.z * sin(TAU * ph) : TAU * fract(ph);
}
vec3 movePoint(vec3 p) {
  float kind = mAxis.w;
  float ph = uTime * mRate.x + mRate.y;
  if (kind > 4.5 || kind < 0.5) return p;
  if (kind > 3.5) return p + mAxis.xyz * (mRate.z * fract(ph));
  if (kind > 2.5) return p + mAxis.xyz * (mRate.z * sin(TAU * ph));
  return mPivot + turnAbout(p - mPivot, mAxis.xyz, moveAngle());
}
vec3 moveNormal(vec3 n) {
  float kind = mAxis.w;
  if (kind > 2.5 || kind < 0.5) return n;
  return turnAbout(n, mAxis.xyz, moveAngle());
}
`;

/**
 * The painted, lit surfaces: the scene's own lights (they follow the camera's up, like the road's)
 * plus panel lines and darkened edges worked out from where a point lies on its plate, a cool rim
 * light and the haze.
 */
export function litMaterial(fx: Fx, moving: boolean): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = fx.time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n#define TAU 6.2831853\nattribute vec4 aux;\nvarying vec4 vAux;\nuniform highp float uTime;\n${moving ? MOTION : ''}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${moving ? 'objectNormal = moveNormal(objectNormal);' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${moving ? 'transformed = movePoint(transformed);' : ''}\nvAux = aux;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${defines(fx)}${COMMON}\nvarying vec4 vAux;`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        if (vAux.z > 0.0) {
          // metres to the nearest edge of the plate: a dark seam, a light bevel and soft shading inward
          vec2 toEdge = min(vAux.xy, vAux.zw - vAux.xy);
          float e = min(toEdge.x, toEdge.y);
          float s = clamp(min(vAux.z, vAux.w) * 0.3, 0.02, 1.0);
          float px = fwidth(e) + 0.0001;
          float keep = clamp(0.09 * s / px, 0.0, 1.0);
          float seam = 1.0 - (1.0 - smoothstep(0.035 * s, 0.035 * s + px, e)) * keep;
          float soft = mix(0.78, 1.0, smoothstep(0.0, 0.8 * s, e));
          float bevel = smoothstep(0.16 * s, 0.1 * s, e) * smoothstep(0.03 * s, 0.07 * s, e) * keep;
          float shadeK = soft * mix(0.5, 1.0, seam) + bevel * 0.16;
          #ifndef LOW
            // big plates are divided into panels of about 2.6 m, each a slightly different tone
            vec2 cells = max(vec2(1.0), floor(vAux.zw / 2.6 + 0.5));
            vec2 g = vAux.xy / vAux.zw * cells;
            vec2 f = fract(g);
            vec2 dm = min(f, 1.0 - f) * vAux.zw / cells;
            float d2 = min(dm.x, dm.y);
            float px2 = fwidth(d2) + 0.0001;
            float keep2 = clamp(0.06 / px2, 0.0, 1.0) * step(1.5, cells.x * cells.y);
            shadeK *= 1.0 - (1.0 - smoothstep(0.02, 0.02 + px2, d2)) * keep2 * 0.42;
            shadeK *= 0.93 + 0.14 * hash21(floor(g) + floor(vAux.zw * 3.0)) * step(1.5, cells.x * cells.y);
          #endif
          diffuseColor.rgb *= shadeK;
        }`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
          float dist = length(vViewPosition);
          #ifndef LOW
            float fres = 1.0 - abs(dot(normalize(vViewPosition), normal));
            outgoingLight += vec3(0.20, 0.42, 0.85) * (fres * fres * fres) * (0.25 + diffuseColor.rgb) * 0.55;
          #endif
          outgoingLight = haze(outgoingLight, dist, 0.72);
        }
        #include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => `halo-lit-${fx.quality}-${fx.calm}-${moving}`;
  return m;
}

const GLOW_VERTEX = /* glsl */ `
attribute vec4 aux;
uniform highp float uTime;
varying vec3 vColor;
varying vec2 vUv;
varying vec4 vFx;
varying float vDist;
void main() {
  vColor = color;
  vUv = uv;
  vFx = aux;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDist = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;

/**
 * Everything that glows and is solid: neon lines, lamps, windows, screens. The effect number in
 * `aux.x` picks the animation; the other three values are its parameters.
 *   0 steady          1 chase (uv.x = place in the run, y = speed)      2 blink (y = rate, z = phase, w = lit share)
 *   3 warning strobe (y = rate, z = phase)     4 window band (uv in metres; y, z = pane size, w = seed)
 *   5 data screen (y = columns, z = rows, w = seed)   6 flow along uv.x (y = wavelength, z = rate, w = rest level)
 *   7 radiator heat (z = phase)      8 welding arc (y = share of the time it burns, z = phase)
 */
export function glowMaterial(fx: Fx): ShaderMaterial {
  return new ShaderMaterial({
    name: 'halo-glow',
    uniforms: { uTime: fx.time },
    vertexColors: true,
    side: DoubleSide,
    toneMapped: false,
    vertexShader: GLOW_VERTEX,
    fragmentShader: /* glsl */ `
${defines(fx)}
uniform highp float uTime;
varying vec3 vColor;
varying vec2 vUv;
varying vec4 vFx;
varying float vDist;
${COMMON}
void main() {
  vec3 c = vColor;
  float k = 1.0;
  float kind = vFx.x;
  if (kind < 0.5) {
  } else if (kind < 1.5) {
    k = 0.16 + 0.84 * exp(-(1.0 - fract(vUv.x + uTime * 0.55 * vFx.y)) * 7.0);
  } else if (kind < 2.5) {
    float ph = fract(uTime * vFx.y + vFx.z);
    k = 0.14 + 0.86 * smoothstep(0.0, 0.06, ph) * smoothstep(vFx.w + 0.12, vFx.w, ph);
  } else if (kind < 3.5) {
    #ifdef CALM
      k = 0.55;
    #else
      // two quick swells, then a rest at a dark-glass glow: the lamp never drops to black
      float ph = fract(uTime * vFx.y + vFx.z);
      float beat = smoothstep(0.0, 0.03, ph) * smoothstep(0.12, 0.05, ph) + smoothstep(0.15, 0.18, ph) * smoothstep(0.3, 0.2, ph);
      k = 0.3 + 1.3 * beat;
    #endif
  } else if (kind < 4.5) {
    vec2 g = vUv / vFx.yz;
    vec2 id = floor(g);
    vec2 f = fract(g);
    // (the seed is rounded: a varying is never exactly flat, and a hash magnifies the difference)
    float seed = floor(vFx.w * 64.0 + 0.5);
    float h = hash21(id + seed);
    float lit = step(0.34, h);
    #ifndef LOW
      // a few rooms switch their light now and then
      if (h > 0.78) lit = step(0.5, hash21(id + seed + floor(uTime * 0.125 + floor(h * 8.0)) * 3.0));
    #endif
    float pane = smoothstep(0.06, 0.12, f.x) * smoothstep(0.94, 0.88, f.x) * smoothstep(0.12, 0.2, f.y) * smoothstep(0.88, 0.8, f.y);
    vec3 tint = mix(vec3(1.0, 0.82, 0.55), vec3(0.55, 0.88, 1.0), step(0.68, fract(h * 7.3)));
    c *= tint;
    k = 0.05 + lit * pane * (0.5 + 0.55 * fract(h * 3.1));
  } else if (kind < 5.5) {
    float row = floor(vUv.y * vFx.z);
    float seed = floor(vFx.w * 8.0 + 0.5);
    float speed = (1.0 + floor(hash11(row + seed * 5.0) * 4.0)) * 0.2;
    #ifdef LOW
      float x = vUv.x * vFx.y + floor(uTime * speed * 2.0) * 0.5;
    #else
      float x = vUv.x * vFx.y + uTime * speed;
    #endif
    float on = step(0.42, hash21(vec2(floor(x), row) + seed));
    float fy = fract(vUv.y * vFx.z);
    float bar = smoothstep(0.12, 0.22, fy) * smoothstep(0.88, 0.78, fy);
    float gap = smoothstep(0.04, 0.12, fract(x));
    k = (0.1 + 0.9 * on * bar * gap) * (0.82 + 0.18 * sin(TAU * (vUv.y * vFx.z * 0.5 - uTime * 0.5)));
  } else if (kind < 6.5) {
    float p = 0.5 + 0.5 * sin(TAU * (vUv.x / vFx.y - uTime * vFx.z));
    p *= p; p *= p;
    k = vFx.w + (1.45 - vFx.w) * p * p;
  } else if (kind < 7.5) {
    k = 0.6 + 0.28 * sin(TAU * (uTime * 0.11 + vFx.z)) + 0.12 * sin(TAU * (uTime * 0.7 + vUv.y * 1.5 + vFx.z * 3.0));
  } else {
    float burn = step(fract(uTime * 0.25 + vFx.z), vFx.y);
    #ifdef CALM
      k = burn * 0.6;
    #else
      k = burn * (0.25 + 1.7 * hash11(floor(uTime * 30.0) + vFx.z * 91.0));
    #endif
  }
  gl_FragColor = vec4(haze(c * k, vDist, 0.35), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,
  });
}

/**
 * Light you can see through, added on top of the picture and never written to depth: force fields,
 * holograms, glass, beacon cones, plumes, steam, sparks, halo cards. Effects (aux.x):
 *   0 soft round card (y = blink rate, z = phase, w = flicker)     1 force field (uv in metres; y = cell size, z = flash rate, w = phase)
 *   2 hologram (y: 0 plain, 1 arrows running along +v, 2 blocks; z = scan lines)     3 beacon cone (uv.x from the lamp outward)
 *   4 plume (uv.x from the nozzle; y = shock diamonds)     5 steam jet (y = rate, z = phase)     6 glass (fresnel and a moving streak; y = 1 for a shell seen from inside: clear face-on)
 *   7 spark (fades as it travels)     8 corona (rays that turn slowly)     9 running dashes along uv.x (y = wavelength, z = rate)
 */
export function fxMaterial(fx: Fx): ShaderMaterial {
  return new ShaderMaterial({
    name: 'halo-fx',
    uniforms: { uTime: fx.time },
    vertexColors: true,
    side: DoubleSide,
    toneMapped: false,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader: /* glsl */ `
#define TAU 6.2831853
attribute vec4 aux;
uniform highp float uTime;
varying vec3 vColor;
varying vec2 vUv;
varying vec4 vFx;
varying float vDist;
varying float vFres;
varying float vFrac;
${MOTION}
void main() {
  vColor = color;
  vUv = uv;
  vFx = aux;
  vFrac = mAxis.w > 3.5 && mAxis.w < 4.5 ? fract(uTime * mRate.x + mRate.y) : 0.0;
  vec4 mv;
  if (mAxis.w > 4.5) {
    // a card that always faces the camera: the pivot is its middle, the texture coordinate its corner
    mv = modelViewMatrix * vec4(mPivot, 1.0);
    mv.xy += (uv - 0.5) * mRate.z;
    vFres = 0.0;
  } else {
    mv = modelViewMatrix * vec4(movePoint(position), 1.0);
    vec3 n = normalize(normalMatrix * moveNormal(normal));
    vFres = 1.0 - abs(dot(n, normalize(mv.xyz)));
  }
  vDist = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`,
    fragmentShader: /* glsl */ `
${defines(fx)}
uniform highp float uTime;
varying vec3 vColor;
varying vec2 vUv;
varying vec4 vFx;
varying float vDist;
varying float vFres;
varying float vFrac;
${COMMON}
void main() {
  float k = 1.0;
  float kind = vFx.x;
  vec3 c = vColor;
  if (kind < 0.5) {
    float r = length(vUv - 0.5) * 2.0;
    k = max(0.0, 1.0 - r);
    k *= k;
    if (vFx.y > 0.0) {
      float ph = fract(uTime * vFx.y + vFx.z);
      k *= 0.15 + 0.85 * smoothstep(0.0, 0.06, ph) * smoothstep(0.5, 0.3, ph);
    }
    #ifndef CALM
      if (vFx.w > 0.0) k *= step(fract(uTime * 0.25 + vFx.z), vFx.w) * (0.3 + 1.2 * hash11(floor(uTime * 30.0) + vFx.z * 91.0));
    #else
      if (vFx.w > 0.0) k *= step(fract(uTime * 0.25 + vFx.z), vFx.w) * 0.6;
    #endif
  } else if (kind < 1.5) {
    vec2 p = vUv / vFx.y;
    const vec2 R = vec2(1.0, 1.7320508);
    vec2 a = mod(p, R) - R * 0.5;
    vec2 b = mod(p - R * 0.5, R) - R * 0.5;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    vec2 id = p - gv;
    float edge = 0.5 - max(abs(gv.x), dot(abs(gv), vec2(0.5, 0.8660254)));
    float line = smoothstep(0.07, 0.0, edge);
    float ripple = 0.5 + 0.5 * sin(TAU * (id.x * 0.11 + id.y * 0.05 - uTime * 0.4));
    ripple *= ripple; ripple *= ripple;
    #ifdef CALM
      float flash = 0.0;
    #else
      float fp = fract(uTime * vFx.z + vFx.w);
      float flash = max(0.0, 1.0 - fp * 5.0);
      flash *= flash;
    #endif
    k = 0.07 + line * (0.3 + ripple * 0.75) + ripple * 0.1 + vFres * vFres * 0.45 + flash * (0.22 + line * 0.7);
    #ifndef LOW
      k += 0.08 * hash21(id) * (0.5 + 0.5 * sin(TAU * (uTime * 0.2 + hash21(id + 3.0))));
    #endif
  } else if (kind < 2.5) {
    float scan = 0.6 + 0.4 * step(0.5, fract(vUv.y * vFx.z - uTime * 0.25));
    float shape = 1.0;
    if (vFx.y > 1.5) {
      vec2 g = floor(vUv * vec2(vFx.z * 0.5, vFx.z * 0.25));
      shape = 0.25 + 0.75 * step(0.45, hash21(g + 2.0));
    } else if (vFx.y > 0.5) {
      float ch = fract(vUv.y * 2.0 - uTime * 0.8 + abs(vUv.x - 0.5) * 1.2);
      shape = 0.12 + smoothstep(0.45, 0.5, ch) * smoothstep(0.8, 0.75, ch);
    }
    float fade = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x) * smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.94, vUv.y);
    k = scan * shape * fade;
    #ifndef CALM
      k *= 0.86 + 0.14 * hash11(floor(uTime * 20.0));
    #endif
  } else if (kind < 3.5) {
    float across = smoothstep(0.0, 0.5, vUv.y) * smoothstep(1.0, 0.5, vUv.y);
    float along = 1.0 - vUv.x;
    k = along * along * across * 0.55;
  } else if (kind < 4.5) {
    float across = 1.0 - abs(vUv.y - 0.5) * 2.0;
    float along = 1.0 - vUv.x;
    k = along * sqrt(along) * across * (0.55 + 0.45 * abs(sin(vUv.x * vFx.y * 3.14159 - uTime * TAU * 2.0)));
  } else if (kind < 5.5) {
    float cycle = fract(uTime * vFx.y + vFx.z);
    float across = 1.0 - abs(vUv.y - 0.5) * 2.0;
    float front = cycle * 2.4;
    float puff = smoothstep(0.0, 0.06, cycle) * smoothstep(0.62, 0.3, cycle) * smoothstep(front, front - 0.35, vUv.x) * (1.0 - vUv.x);
    #ifdef LOW
      float body = 0.75;
    #else
      float body = 0.35 + 0.65 * vnoise(vUv * vec2(7.0, 3.0) - vec2(uTime * 2.0, 0.0));
    #endif
    // the vapour freezes: glitter hangs where the puff has been
    float ice = step(0.975, hash21(floor(vUv * vec2(46.0, 16.0)) + floor(uTime * 5.0) * 0.61)) * smoothstep(0.12, 0.4, cycle) * smoothstep(1.0, 0.65, cycle) * step(vUv.x, front);
    k = puff * body * across * 0.8 + ice * across * 1.6;
  } else if (kind < 6.5) {
    // clear when looked through, a tint only where the glass is seen edge-on, and one thin
    // highlight sliding along it (the facets of the shell must not show, so the flat-shaded
    // fresnel term stays small and the streak, which follows the surface, carries the look)
    float streak = 0.5 + 0.5 * sin(TAU * (vUv.x * 0.7 + vUv.y * 0.35 - uTime * 0.08));
    streak *= streak; streak *= streak; streak *= streak; streak *= streak;
    #ifndef LOW
      streak *= streak;
    #endif
    float edge = vFres * vFres;
    k = vFx.y > 0.5 ? edge * edge * 0.32 + streak * (0.1 + 0.3 * vFres) : 0.04 + edge * vFres * 0.8 + streak * (0.12 + 0.5 * vFres);
  } else if (kind < 7.5) {
    float r = length(vUv - 0.5) * 2.0;
    float fade = 1.0 - vFrac;
    k = max(0.0, 1.0 - r) * fade * fade * 2.0;
  } else if (kind < 8.5) {
    vec2 q = vUv - 0.5;
    float r = length(q) * 2.0;
    float ang = atan(q.y, q.x) / TAU;
    float rays = vnoise(vec2(ang * 24.0 + uTime * 0.05, 1.5)) * 0.6 + vnoise(vec2(ang * 56.0 - uTime * 0.08, 7.5)) * 0.4;
    float fall = max(0.0, 1.0 - r);
    k = fall * fall * (0.35 + 1.3 * rays * rays) * (0.9 + 0.1 * sin(TAU * uTime * 0.25));
  } else {
    float p = 0.5 + 0.5 * sin(TAU * (vUv.x / vFx.y - uTime * vFx.z));
    p *= p; p *= p;
    k = (0.18 + 0.9 * p * p) * (1.0 - abs(vUv.y - 0.5) * 2.0);
  }
  gl_FragColor = vec4(c * k * (1.0 - (1.0 - exp(-vDist * 0.0042)) * 0.4), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,
  });
}

const NOISE3 = /* glsl */ `
float hash31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise3(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1.0, 0.0, 0.0)), f.x), mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x), mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float a = 0.5; float s = 0.0;
  for (int i = 0; i < OCTAVES; i++) { s += a * noise3(p); p = p * 2.03 + vec3(7.1, 3.3, 1.7); a *= 0.5; }
  return s;
}
vec3 turnY(vec3 p, float a) { float c = cos(a); float s = sin(a); return vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c); }
`;

const BODY_VERTEX = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

/**
 * The planet: oceans, land and ice from a few octaves of noise, two cloud layers that drift at
 * different speeds, a day and a night side with a soft warm terminator, city lights and storm
 * lightning in the dark, an aurora round the pole and an atmosphere that brightens towards the
 * sun. `frame` turns a world direction into the planet's own (its y axis is the pole).
 */
export function planetMaterial(fx: Fx, centre: Vector3, frame: Matrix3): ShaderMaterial {
  return new ShaderMaterial({
    name: 'halo-planet',
    uniforms: { uTime: fx.time, uSun: { value: fx.sun }, uCentre: { value: centre }, uFrame: { value: frame } },
    toneMapped: false,
    vertexShader: BODY_VERTEX,
    fragmentShader: /* glsl */ `
${defines(fx)}
#ifdef LOW
  #define OCTAVES 3
#else
  #define OCTAVES 5
#endif
precision highp float;
uniform highp float uTime;
uniform vec3 uSun;
uniform vec3 uCentre;
uniform mat3 uFrame;
varying vec3 vWorld;
varying vec3 vNormalW;
${COMMON}
${NOISE3}
void main() {
  vec3 nw = normalize(vWorld - uCentre);
  vec3 n = uFrame * nw;
  float turn = uTime * TAU * 0.001;
  vec3 p = turnY(n, turn);
  float h = fbm(p * 3.1 + 11.0) * 0.78 + noise3(p * 14.0) * 0.14 + noise3(p * 31.0) * 0.08;
  vec3 col = mix(vec3(0.010, 0.060, 0.330), vec3(0.016, 0.170, 0.560), smoothstep(0.36, 0.46, h));
  col = mix(col, vec3(0.05, 0.47, 0.70), smoothstep(0.455, 0.49, h));
  float land = smoothstep(0.49, 0.505, h);
  vec3 lc = mix(vec3(0.035, 0.33, 0.15), vec3(0.17, 0.50, 0.13), smoothstep(0.53, 0.59, h));
  lc = mix(lc, vec3(0.58, 0.46, 0.17), smoothstep(0.6, 0.66, h));
  col = mix(col, lc, land);
  col = mix(col, vec3(0.80, 0.90, 1.0), smoothstep(0.80, 0.86, abs(n.y) + (h - 0.5) * 0.35));

  // two cloud layers, streaked along the latitude lines, turning at their own speeds
  vec3 c1p = turnY(n, turn * 3.0);
  float c1 = fbm(vec3(c1p.x * 4.0, c1p.y * 10.0, c1p.z * 4.0) + 3.0) + 0.05 * sin(n.y * 21.0);
  c1 = smoothstep(0.55, 0.68, c1);
  #ifdef LOW
    float cloud = c1;
  #else
    vec3 c2p = turnY(n, -turn * 2.0);
    float c2 = smoothstep(0.58, 0.7, fbm(vec3(c2p.x * 8.0, c2p.y * 17.0, c2p.z * 8.0) + 9.0));
    // the high layer throws a little shadow on the low one
    float cloud = max(c1 * (1.0 - 0.25 * c2), c2 * 0.8);
  #endif

  float d = dot(nw, uSun);
  float day = smoothstep(-0.14, 0.26, d);
  vec3 surf = mix(col, vec3(0.80, 0.86, 0.95), cloud * 0.9) * (0.03 + day * (0.42 + 0.5 * max(d, 0.0)));
  // the terminator: a warm band where the sun is low
  surf += vec3(0.95, 0.36, 0.10) * smoothstep(-0.16, -0.02, d) * smoothstep(0.26, 0.04, d) * (0.1 + 0.14 * cloud);

  float night = 1.0 - day;
  vec2 cg = vec2(atan(p.z, p.x), asin(clamp(p.y, -1.0, 1.0))) * 44.0;
  float town = step(0.8, hash21(floor(cg))) * land * smoothstep(0.42, 0.56, noise3(p * 7.0 + 5.0));
  surf += vec3(1.0, 0.70, 0.30) * town * smoothstep(0.48, 0.12, length(fract(cg) - 0.5)) * night * (1.0 - cloud) * 1.5;
  #ifndef CALM
    vec2 sg = cg * 0.11;
    float bolt = step(0.94, hash21(floor(sg) + floor(uTime * 3.0) * 1.7));
    surf += vec3(0.55, 0.72, 1.0) * bolt * cloud * night * smoothstep(0.7, 0.15, length(fract(sg) - 0.5)) * 0.9;
  #endif

  // aurora: a wavering ring round the pole, brightest in the dark
  float lon = atan(n.z, n.x);
  float ring = abs(n.y) - 0.93 - 0.012 * sin(lon * 7.0 + uTime * TAU * 0.02);
  float aurora = smoothstep(0.035, 0.0, abs(ring)) * (0.55 + 0.45 * sin(lon * 31.0 - uTime * TAU * 0.05));
  surf += vec3(0.12, 1.0, 0.55) * aurora * (0.18 + 0.82 * night) * 0.9;

  // atmosphere: thicker towards the limb, lit by the sun
  vec3 v = normalize(cameraPosition - vWorld);
  float fres = 1.0 - max(dot(nw, v), 0.0);
  fres *= fres * sqrt(fres);
  surf += mix(vec3(0.10, 0.30, 0.95), vec3(0.40, 0.68, 1.0), day) * fres * (0.06 + 0.85 * smoothstep(-0.3, 0.4, d));
  gl_FragColor = vec4(surf, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,
  });
}

/** The glow of the atmosphere beyond the planet's limb: a shell seen from inside out, added on. */
export function atmosphereMaterial(fx: Fx, centre: Vector3, radius: number, shell: number): ShaderMaterial {
  return new ShaderMaterial({
    name: 'halo-atmosphere',
    uniforms: { uSun: { value: fx.sun }, uCentre: { value: centre }, uRadii: { value: new Vector3(radius, shell, 0) } },
    toneMapped: false,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: BackSide,
    vertexShader: BODY_VERTEX,
    fragmentShader: /* glsl */ `
precision highp float;
uniform vec3 uSun;
uniform vec3 uCentre;
uniform vec3 uRadii;
varying vec3 vWorld;
void main() {
  // how close the line of sight passes to the surface decides how much air it looks through
  vec3 ray = normalize(vWorld - cameraPosition);
  vec3 toCentre = uCentre - cameraPosition;
  vec3 nearest = toCentre - ray * dot(toCentre, ray);
  float t = clamp((length(nearest) - uRadii.x) / (uRadii.y - uRadii.x), 0.0, 1.0);
  float k = (1.0 - t);
  k *= k * k;
  float d = dot(-normalize(nearest), uSun);
  float lit = smoothstep(-0.35, 0.35, d);
  vec3 c = mix(vec3(0.9, 0.35, 0.12), vec3(0.25, 0.55, 1.0), smoothstep(-0.1, 0.3, d));
  gl_FragColor = vec4(c * k * (0.05 + 1.25 * lit), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,
  });
}

/** The moon: grey seas, craters with a lit lip, a rim towards the sun. */
export function moonMaterial(fx: Fx): ShaderMaterial {
  return new ShaderMaterial({
    name: 'halo-moon',
    uniforms: { uSun: { value: fx.sun } },
    toneMapped: false,
    vertexShader: /* glsl */ `
varying vec3 vObj;
varying vec3 vNormalW;
varying vec3 vWorld;
void main() {
  vObj = normalize(position);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`,
    fragmentShader: /* glsl */ `
${defines(fx)}
#define OCTAVES 3
precision highp float;
uniform vec3 uSun;
varying vec3 vObj;
varying vec3 vNormalW;
varying vec3 vWorld;
${NOISE3}
float crater(vec3 p, float scale) {
  vec3 g = p * scale;
  vec3 c = floor(g) + 0.5 + (vec3(hash31(floor(g)), hash31(floor(g) + 7.0), hash31(floor(g) + 13.0)) - 0.5) * 0.4;
  float r = 0.16 + 0.2 * hash31(floor(g) + 23.0);
  float d = length(g - c) / r;
  // a dark bowl with a bright lip
  return smoothstep(1.0, 0.75, d) * -0.22 + smoothstep(0.18, 0.0, abs(d - 1.0)) * 0.2;
}
void main() {
  vec3 p = normalize(vObj);
  vec3 n = normalize(vNormalW);
  float sea = smoothstep(0.5, 0.56, fbm(p * 2.2 + 4.0));
  float tone = mix(0.62, 0.42, sea) + crater(p, 3.0) + crater(p + 3.7, 6.5) * 0.7;
  #ifndef LOW
    tone += crater(p + 9.1, 13.0) * 0.45;
  #endif
  float d = dot(n, uSun);
  float light = 0.03 + 0.97 * smoothstep(-0.08, 0.5, d);
  vec3 v = normalize(cameraPosition - vWorld);
  float fres = 1.0 - max(dot(n, v), 0.0);
  vec3 col = vec3(0.70, 0.76, 0.90) * tone * light + vec3(0.35, 0.5, 0.8) * fres * fres * fres * smoothstep(-0.2, 0.3, d) * 0.5;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,
  });
}

/**
 * Ships, drones and satellites (instanced): paint lit by the sun whichever way the hull turns,
 * a rim light, running lights that blink and engine plumes with shock diamonds. Per vertex,
 * `aux` = (kind, -, phase): 0 paint, 1 steady light, 2 blinking light, 3 plume (uv.y runs from the
 * nozzle to the tip). Per instance,
 * `iThrust` = (plume length 0..1, phase).
 */
export function shipMaterial(fx: Fx): ShaderMaterial {
  return new ShaderMaterial({
    name: 'halo-ship',
    uniforms: { uTime: fx.time, uSun: { value: fx.sun } },
    vertexColors: true,
    toneMapped: false,
    side: DoubleSide,
    vertexShader: /* glsl */ `
attribute vec4 aux;
attribute vec2 iThrust;
uniform highp float uTime;
varying vec3 vColor;
varying vec3 vAux;
varying vec3 vNormalW;
varying vec3 vView;
varying float vPhase;
void main() {
  vec3 p = position;
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
    m = m * instanceMatrix;
  #endif
  vec4 w = m * vec4(p, 1.0);
  vColor = color;
  vAux = vec3(aux.x, uv.y, iThrust.x);
  vPhase = aux.z + iThrust.y;
  vNormalW = normalize(mat3(m) * normal);
  vView = cameraPosition - w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`,
    fragmentShader: /* glsl */ `
${defines(fx)}
precision highp float;
uniform highp float uTime;
uniform vec3 uSun;
varying vec3 vColor;
varying vec3 vAux;
varying vec3 vNormalW;
varying vec3 vView;
varying float vPhase;
${COMMON}
void main() {
  vec3 col;
  float dist = length(vView);
  if (vAux.x < 0.5) {
    vec3 n = normalize(vNormalW);
    if (!gl_FrontFacing) n = -n;
    float d = dot(n, uSun);
    float fres = 1.0 - abs(dot(n, vView / dist));
    col = vColor * (0.2 + 0.95 * max(d, 0.0) + 0.12 * max(-d, 0.0)) + vec3(0.2, 0.45, 0.9) * fres * fres * fres * 0.4;
    col = mix(col, HAZE_COLOR, (1.0 - exp(-dist * 0.0016)) * 0.6);
  } else if (vAux.x < 1.5) {
    col = vColor;
  } else if (vAux.x < 2.5) {
    float ph = fract(uTime * 0.8 + vPhase);
    col = vColor * (0.12 + 1.2 * smoothstep(0.0, 0.05, ph) * smoothstep(0.3, 0.18, ph));
  } else {
    float along = 1.0 - vAux.y;
    float k = along * sqrt(along) * (0.6 + 0.4 * abs(sin(vAux.y * 9.0 - uTime * TAU * 2.0))) * vAux.z;
    #ifndef CALM
      k *= 0.9 + 0.1 * hash11(floor(uTime * 24.0) + vPhase * 31.0);
    #endif
    if (k < 0.05) discard;
    col = mix(vColor, vec3(1.0), k * k * 0.6) * k * 1.6;
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,
  });
}

/**
 * Specks that catch the sun: ice crystals and frozen vapour near the breach, dust further out.
 * `aux` = (phase, twinkle rate, size in metres, drift in metres); `drift` is the way each one wanders.
 */
export function glitterMaterial(fx: Fx): ShaderMaterial {
  return new ShaderMaterial({
    name: 'halo-glitter',
    uniforms: { uTime: fx.time, uScale: { value: 500 } },
    vertexColors: true,
    toneMapped: false,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader: /* glsl */ `
#define TAU 6.2831853
attribute vec4 aux;
attribute vec3 drift;
uniform highp float uTime;
uniform float uScale;
varying vec3 vColor;
void main() {
  vec3 p = position + drift * (aux.w * sin(TAU * (uTime * 0.02 + aux.x)));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float tw = 0.5 + 0.5 * sin(TAU * (uTime * aux.y + aux.x));
  tw *= tw; tw *= tw;
  vColor = color * (0.18 + 1.5 * tw * tw);
  gl_PointSize = clamp(aux.z * uScale / max(1.0, -mv.z), 1.0, 7.0);
  gl_Position = projectionMatrix * mv;
}
`,
    fragmentShader: /* glsl */ `
varying vec3 vColor;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  // a four-pointed glint
  float k = max(0.0, 1.0 - (abs(q.x) + abs(q.y)) * 2.0);
  gl_FragColor = vec4(vColor * k * k, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,
  });
}
