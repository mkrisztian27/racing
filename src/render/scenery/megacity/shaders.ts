/**
 * The shader toolkit of Neon Heights. Every material of the city is made here and shares one set
 * of uniforms: a wrapped clock, the haze colours and the centre of the monorail ring. Each shader
 * has a cheaper path chosen with `#define LOW`, and extras behind `#define HIGH`.
 *
 * Geometry carries an `aux` attribute of three numbers (see Batch.aux): a random phase, a mode
 * and a parameter. What the mode means depends on the material:
 *
 *   body   0 still · 1 blink in sequence (z = duty) · 2 buzz · 3 pulse ·
 *          10 slide up and down (z = travel, metres) · 11 run round the monorail ring (z = laps
 *          per 1000 s) · 12 sway (z = metres) · 13 hover (z = metres)
 *   glass  x = building seed · y = how many windows are lit (0..1) · z = window style 0/1/2
 *   sign   0 steady swell · 1 blink in sequence · 2 buzz · 3 ticker (z = speed) ·
 *          4 hologram lettering · 5 eye · 6 drink · 7 arrows · 8 hologram backdrop ·
 *          9 a turning fan behind a lit grille
 *   fx     0 halo card (z = size) · 1 beam (u across, v along) · 2 steam card (z = size) ·
 *          3 light pool · 4 horizon glow · 5 searchlight (instanced, z = spread) ·
 *          6 a curtain of drips (z = columns)
 */
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  ShaderMaterial,
  Vector3,
  Vector4,
  type IUniform,
  type Texture,
} from 'three';
import type { Quality } from '@/core/types';

/** The clock wraps here; rates that must not jump at the wrap are whole turns per WRAP seconds. */
export const WRAP = 1000;

export interface Shared {
  uTime: IUniform<number>;
  /** 1 when the player asked for reduced motion: flashes and strobes stay lit. */
  uCalm: IUniform<number>;
  uHazeNear: IUniform<Color>;
  uHazeFar: IUniform<Color>;
  uHazeSky: IUniform<Color>;
  /** x: density per metre, y: height below which the ground haze starts, z: its depth, w: ceiling. */
  uHaze: IUniform<Vector4>;
  /** x, z: the centre of the monorail ring. */
  uRing: IUniform<Vector3>;
}

export function makeShared(fog: number, horizon: number, top: number, floorY: number, roadY: number, reducedMotion?: boolean): Shared {
  const near = new Color(fog);
  const far = new Color(fog).lerp(new Color(horizon), 0.45);
  const sky = new Color(top).lerp(new Color(fog), 0.5);
  const calm = (reducedMotion ?? (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)) ? 1 : 0;
  return {
    uTime: { value: 0 },
    uCalm: { value: calm },
    uHazeNear: { value: near },
    uHazeFar: { value: far },
    uHazeSky: { value: sky },
    uHaze: { value: new Vector4(0.0029, roadY - 14, Math.max(30, roadY - 14 - floorY), 0.88) },
    uRing: { value: new Vector3() },
  };
}

const COMMON = /* glsl */ `
precision highp float;
uniform highp float uTime;
uniform float uCalm;
uniform vec3 uHazeNear;
uniform vec3 uHazeFar;
uniform vec3 uHazeSky;
uniform vec4 uHaze;
#define TAU 6.28318530718
#define TURN 0.00628318530718
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
// distance haze toward the horizon colour, thicker toward the streets below; keep < 1 spares lights
vec3 applyHaze(vec3 c, vec3 world, float dist, float keep) {
  // the first stretch of air is clear: what stands by the road keeps its full contrast
  float f = 1.0 - exp(-max(dist - 55.0, 0.0) * uHaze.x);
  float ground = clamp((uHaze.y - world.y) / uHaze.z, 0.0, 1.0);
  // mist lies below eye level too: the feet of far towers sink into a calm band behind the road's edge
  float low = clamp((cameraPosition.y + 5.0 - world.y) / 55.0, 0.0, 1.0) * smoothstep(60.0, 260.0, dist);
  float g = clamp(f + ground * (0.35 + 0.5 * ground) * smoothstep(15.0, 120.0, dist) + 0.42 * low, 0.0, uHaze.w);
  vec3 tone = mix(uHazeNear, uHazeFar, smoothstep(0.1, 0.75, f) * (1.0 - 0.6 * ground));
  // high up the air is the colour of the night sky, not of the glowing horizon
  float up = clamp((world.y - cameraPosition.y) / max(dist, 1.0) * 2.4, 0.0, 1.0);
  tone = mix(tone, uHazeSky, up);
  return mix(c, tone, g * keep);
}
`;

const MOVE = /* glsl */ `
uniform vec3 uRing;
vec3 animate(vec3 w, vec3 a) {
  if (a.y > 9.5) {
    if (a.y < 10.5) {
      w.y += a.z * (0.5 - 0.5 * cos(uTime * TURN * floor(40.0 + a.x * 30.0) + a.x * 50.0));
    } else if (a.y < 11.5) {
      float t = uTime * TURN * a.z;
      vec2 q = w.xz - uRing.xy;
      float c = cos(t);
      float s = sin(t);
      w.xz = uRing.xy + vec2(c * q.x - s * q.y, s * q.x + c * q.y);
    } else if (a.y < 12.5) {
      float t = uTime * TURN * 320.0 + a.x * 40.0;
      w.xz += a.z * vec2(sin(t), cos(t * 0.75));
    } else {
      float t = uTime * TURN;
      w += a.z * vec3(sin(t * 90.0 + a.x * 30.0), 0.6 * sin(t * 210.0 + a.x * 17.0), cos(t * 70.0 + a.x * 11.0));
    }
  }
  return w;
}
`;

const BODY_VERTEX = /* glsl */ `
${COMMON}
${MOVE}
in vec3 aux;
out vec3 vColor;
out vec3 vWorld;
out vec3 vAux;
void main() {
  vec4 w = vec4(position, 1.0);
  #ifdef USE_INSTANCING
  w = instanceMatrix * w;
  #endif
  w = modelMatrix * w;
  w.xyz = animate(w.xyz, aux);
  vWorld = w.xyz;
  vAux = aux;
  vColor = color;
  #ifdef USE_INSTANCING_COLOR
  vColor *= instanceColor;
  #endif
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const BODY_FRAGMENT = /* glsl */ `
${COMMON}
in vec3 vColor;
in vec3 vWorld;
in vec3 vAux;
void main() {
  vec3 c = vColor;
  float glow = step(1.0, max(c.r, max(c.g, c.b)));
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  if (vAux.y > 0.5 && vAux.y < 3.5) {
    float level = 1.0;
    if (vAux.y < 1.5) level = step(fract(uTime * 1.25 - vAux.x), vAux.z);
    else if (vAux.y < 2.5) {
      float fit = step(0.82, hash21(vec2(floor(uTime * 0.5), vAux.x * 91.0)));
      level = 1.0 - fit * step(0.45, hash21(vec2(floor(uTime * 17.0), vAux.x * 13.0)));
    } else level = 0.5 + 0.5 * sin(uTime * TURN * 240.0 + vAux.x * TAU);
    level = mix(0.14 + 0.86 * level, 1.0, uCalm);
    c *= mix(1.0, level, glow);
  }
  #ifndef LOW
  vec3 V = toCam / dist;
  vec3 N = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  float facing = min(abs(dot(N, V)), 1.0);
  float fres = pow(1.0 - facing, 3.0);
  // a rim in the colour of the sky lifts dark shapes off the dark city
  c += (1.0 - glow) * fres * vec3(0.30, 0.16, 0.55) * 0.55;
  // wet roofs and decks: a sheen that picks up the neon, and rain rings near the camera
  // the derivative normal always faces the eye, so this is a surface seen from above
  float top = smoothstep(0.8, 0.97, N.y) * (1.0 - glow);
  if (top > 0.0) {
    float n = vnoise(vWorld.xz * 0.11);
    vec3 sheen = mix(vec3(0.95, 0.12, 0.75), vec3(0.08, 0.7, 0.95), smoothstep(0.35, 0.65, n));
    float puddle = smoothstep(0.45, 0.8, vnoise(vWorld.xz * 0.37 + 7.0));
    c += top * sheen * (0.035 + 0.11 * puddle) * (0.4 + fres * 3.0);
    float nearby = 1.0 - smoothstep(20.0, 55.0, dist);
    if (nearby > 0.0) {
      vec2 cell = floor(vWorld.xz * 0.9);
      vec2 f = fract(vWorld.xz * 0.9) - 0.5;
      float h = hash21(cell);
      float age = fract(uTime * (0.7 + h) + h * 9.0);
      // only some cells are being rained on at any moment, so the rings never line up in a grid
      float ring = (1.0 - smoothstep(0.0, 0.05, abs(length(f + (h - 0.5) * 0.5) - age * 0.3))) * step(0.45, hash21(cell + floor(uTime * (0.7 + h) + h * 9.0)));
      c += top * nearby * ring * (1.0 - age) * vec3(0.3, 0.45, 0.7) * 0.32 * (1.0 - uCalm * 0.6);
    }
  }
  // tubes have a hot core where they face the eye and their own colour at the edge
  c = mix(c, c * 0.8 + vec3(dot(c, vec3(0.3))) * 0.5, glow * facing * facing * 0.6);
  #endif
  // only lights near the road stay hot: far neon sinks into the haze with the tower that wears it
  float farOff = smoothstep(130.0, 480.0, dist);
  c *= 1.0 - 0.4 * glow * farOff;
  c = applyHaze(c, vWorld, dist, 1.0 - 0.45 * glow * (1.0 - farOff));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}
`;

const GLASS_VERTEX = /* glsl */ `
${COMMON}
in vec3 aux;
out vec3 vColor;
out vec3 vWorld;
// flat: the building's seed feeds hashes, and a seed that wobbles from pixel to pixel turns
// windows near a threshold into static
flat out vec3 vAux;
out vec2 vUv;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vAux = aux;
  vColor = color;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const GLASS_FRAGMENT = /* glsl */ `
${COMMON}
in vec3 vColor;
in vec3 vWorld;
flat in vec3 vAux;
in vec2 vUv;
const vec3 WARM = vec3(1.0, 0.56, 0.16);
const vec3 COLD = vec3(0.2, 0.78, 1.0);
const vec3 PINK = vec3(1.0, 0.2, 0.72);
const vec3 WALL = vec3(0.034, 0.038, 0.16);
const vec3 PANE = vec3(0.008, 0.012, 0.055);
void main() {
  vec2 g = vUv * 16.0;
  if (vAux.z > 1.5) g.y *= 0.34;
  else if (vAux.z > 0.5) g.x *= 0.3;
  vec2 cell = floor(g);
  vec2 f = fract(g);
  float seed = floor(vAux.x * 57.0 * 32.0 + 0.5) / 32.0;
  float h = hash21(cell + seed);
  float rowH = hash21(vec2(cell.y, seed));
  float litFrac = mix(0.08, 0.8, rowH * rowH) * (0.5 + vAux.y);
  // every window has its own hours: it is dealt a new hand every 25 s or so
  float slot = floor(uTime * 0.04 + h * 7.0);
  float on = step(hash21(cell + seed + slot * 7.31), litFrac);
  #ifndef LOW
  float rowOff = step(0.9, hash21(vec2(cell.y + seed, floor(uTime * 0.11 + rowH * 9.0))));
  on *= 1.0 - rowOff * (1.0 - uCalm);
  float tired = step(0.975, h) * step(0.45, hash21(vec2(h * 91.0, floor(uTime * 11.0))));
  on *= 1.0 - 0.85 * tired * (1.0 - uCalm);
  #endif
  vec2 fw = fwidth(g);
  vec2 lo = vec2(0.14, 0.2);
  vec2 hi = vec2(0.86, 0.84);
  vec2 m = smoothstep(lo - fw, lo + fw, f) * (1.0 - smoothstep(hi - fw, hi + fw, f));
  float mask = m.x * m.y;
  // a window smaller than about three pixels is no longer drawn: the wall takes its average light
  float lod = smoothstep(0.1, 0.36, max(fw.x, fw.y));
  float ch = mix(hash21(cell * 1.37 + seed + 5.0), hash21(vec2(cell.y * 3.1, seed + 2.0)), 0.6);
  vec3 tint = ch < 0.5 ? WARM : (ch < 0.86 ? COLD : PINK);
  float level = 0.42 + 0.5 * hash21(cell + seed + 9.0);
  // a few windows matter: they are hot enough to bloom
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  // depth: lit windows dim with distance, and only near ones are ever hot
  float farOff = smoothstep(120.0, 460.0, dist);
  level *= 1.0 + 1.1 * step(0.94, h) * (1.0 - smoothstep(70.0, 170.0, dist));
  level *= 1.0 - 0.5 * farOff;
  vec3 lit = tint * level;
  vec3 V = toCam / dist;
  vec3 pane = PANE;
  float rim = 0.0;
  #ifndef LOW
  vec3 dWx = dFdx(vWorld);
  vec3 dWy = dFdy(vWorld);
  vec3 N = normalize(cross(dWx, dWy));
  float facing = min(abs(dot(N, V)), 1.0);
  rim = pow(1.0 - facing, 3.0);
  #ifdef HIGH
  if (lod < 0.6) {
    // a room behind each pane: the back wall slides against the frame as the eye moves
    vec2 dGx = dFdx(g);
    vec2 dGy = dFdy(g);
    float det = dGx.x * dGy.y - dGy.x * dGx.y;
    det = abs(det) < 1e-9 ? 1e-9 : det;
    vec3 T = (dWx * dGy.y - dWy * dGx.y) / det;
    vec3 B = (dWy * dGx.x - dWx * dGy.x) / det;
    vec2 slide = vec2(dot(V, T) / max(dot(T, T), 1e-6), dot(V, B) / max(dot(B, B), 1e-6)) * (-1.5 / max(facing, 0.3));
    vec2 fi = f + slide;
    vec2 inside = step(vec2(0.1, 0.16), fi) * step(fi, vec2(0.9, 0.88));
    float room = 0.5 + 0.5 * inside.x * inside.y;
    room += 0.5 * smoothstep(0.7, 0.76, fi.y) * step(fi.y, 0.88) * inside.x;
    float thing = step(fi.y, 0.5) * step(abs(fi.x - 0.25 - 0.5 * hash21(cell + 2.0)), 0.13);
    room *= 1.0 - 0.55 * thing;
    lit *= mix(room, 1.0, lod / 0.6);
  }
  #endif
  // rain on glass: columns of reflected neon running down the wall, strongest near the street
  float column = floor(vUv.x * 5.0 + seed);
  float sh = hash11(column * 3.1 + seed);
  float run = vnoise(vec2(column * 5.3, vWorld.y * 0.07 + uTime * 0.03));
  float streak = step(0.6, sh) * smoothstep(0.35, 0.8, run);
  vec3 neon = sh > 0.8 ? vec3(1.0, 0.1, 0.7) : vec3(0.05, 0.7, 1.0);
  pane += neon * streak * 0.16 * (0.4 + 2.5 * rim);
  #endif
  vec3 wall = WALL * vColor;
  vec3 crisp = mix(wall, mix(pane * vColor, lit, on), mask);
  float share = mix(litFrac, 0.3 * (0.5 + vAux.y), clamp(fw.y * 1.2 - 0.4, 0.0, 1.0));
  // far off one building has one colour of light, in bands of a few floors: no confetti
  float bh = hash11(seed * 1.7 + floor(cell.y * 0.25) * 0.37);
  vec3 bandTint = bh < 0.55 ? WARM : (bh < 0.9 ? COLD : PINK);
  vec3 flat_ = mix(wall, mix(pane * vColor, bandTint * 0.62 * (1.0 - 0.5 * farOff), share), 0.46);
  vec3 c = mix(crisp, flat_, lod);
  c += rim * vec3(0.26, 0.12, 0.5) * 0.5;
  c = applyHaze(c, vWorld, dist, 1.0 - 0.35 * on * mask * (1.0 - lod) * (1.0 - farOff));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}
`;

const SIGN_VERTEX = /* glsl */ `
${COMMON}
${MOVE}
in vec3 aux;
out vec3 vColor;
out vec3 vWorld;
out vec3 vAux;
out vec2 vUv;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  // signs hung from something that moves (12 sway, 13 hover) move with it; their own modes are below 10
  w.xyz = animate(w.xyz, vec3(aux.x, aux.y > 19.5 ? aux.y - 10.0 : 0.0, aux.z));
  vWorld = w.xyz;
  vAux = aux;
  vColor = color;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const SIGN_FRAGMENT = /* glsl */ `
${COMMON}
uniform sampler2D uGlyphs;
in vec3 vColor;
in vec3 vWorld;
in vec3 vAux;
in vec2 vUv;
float box(vec2 p, vec2 b) { vec2 d = abs(p) - b; return max(d.x, d.y); }
float line(float d, float w) { return 1.0 - smoothstep(w, w + 0.02, abs(d)); }
void main() {
  float mode = vAux.y > 19.5 ? 0.0 : vAux.y;
  float ph = vAux.x;
  vec2 uv = vUv;
  vec3 c = vColor;
  float a = 0.0;
  float level = 1.0;
  float dist = length(cameraPosition - vWorld);
  if (mode < 3.5) {
    if (mode > 2.5) uv.x += fract(uTime * 0.125 * vAux.z);
    a = texture(uGlyphs, uv).r;
    if (mode < 0.5) {
      level = 0.8 + 0.2 * sin(uTime * TURN * floor(200.0 + ph * 400.0) + ph * TAU);
      level *= 1.0 - 0.45 * step(0.96, hash21(vec2(floor(uTime * 9.0), ph * 57.0))) * (1.0 - uCalm);
    } else if (mode < 1.5) {
      level = mix(0.12 + 0.88 * step(fract(uTime * 1.25 - ph), 0.45), 1.0, uCalm);
    } else if (mode < 2.5) {
      float fit = step(0.7, hash21(vec2(floor(uTime * 0.6), ph * 91.0)));
      level = mix(1.0 - 0.8 * fit * step(0.4, hash21(vec2(floor(uTime * 19.0), ph * 13.0))), 1.0, uCalm);
    }
  } else {
    // holograms: scan lines that climb, slices that slip sideways, a flicker now and then
    float y = vWorld.y;
    float tick = floor(uTime * 8.0);
    float slice = floor(y * 1.3);
    #ifdef LOW
    float slip = 0.0;
    #else
    float fit = step(0.86, hash21(vec2(tick, ph * 31.0)));
    float slip = fit * step(0.55, hash21(vec2(slice, tick))) * (hash21(vec2(slice, tick + 3.0)) - 0.5) * (1.0 - uCalm);
    #endif
    float scan = 0.72 + 0.28 * sin(y * 7.0 - uTime * TURN * 600.0);
    float out_ = step(0.975, hash21(vec2(floor(uTime * 2.5), ph * 77.0))) * (1.0 - uCalm);
    level = scan * (1.0 - 0.85 * out_);
    if (mode < 4.5) {
      uv.x += slip * 0.012;
      a = texture(uGlyphs, uv).r;
      #ifdef HIGH
      float edge = 0.004 + abs(slip) * 0.02;
      float r = texture(uGlyphs, uv + vec2(edge, 0.0)).r;
      float b = texture(uGlyphs, uv - vec2(edge, 0.0)).r;
      c = vec3(c.r * mix(a, r, 0.7), c.g * a, c.b * mix(a, b, 0.7)) + vec3(0.5, 0.0, 0.0) * max(r - a, 0.0) + vec3(0.0, 0.1, 0.6) * max(b - a, 0.0);
      a = 1.0;
      #endif
    } else {
      vec2 p = uv - 0.5;
      p.x += slip * 0.08;
      if (mode < 5.5) {
        // an eye that blinks
        float blink = 1.0 - smoothstep(0.9, 0.97, fract(uTime * 0.31 + ph)) * (1.0 - smoothstep(0.97, 1.0, fract(uTime * 0.31 + ph)));
        float lid = 0.26 * blink * (1.0 - 4.0 * p.x * p.x * 0.9);
        float almond = abs(p.y) - max(lid, 0.012);
        a = line(almond, 0.022) * step(abs(p.x), 0.47);
        vec2 q = p - vec2(0.09 * sin(uTime * TURN * 110.0 + ph * 9.0), 0.0);
        float iris = length(q);
        a += step(almond, 0.0) * (line(iris - 0.13, 0.02) + 1.0 - smoothstep(0.05, 0.07, iris));
      } else if (mode < 6.5) {
        // a drink that fills, then drains
        float fill = abs(fract(uTime * 0.09 + ph) * 2.0 - 1.0);
        float w = 0.2 + 0.1 * (p.y + 0.3);
        float glass = max(abs(p.x) - w, abs(p.y + 0.02) - 0.32);
        a = line(glass, 0.02) * step(p.y, 0.3);
        float surface = -0.32 + 0.58 * fill + 0.012 * sin(p.x * 40.0 + uTime * 5.0);
        a += step(glass, -0.03) * step(p.y, surface) * (0.55 + 0.45 * step(0.5, fract(p.y * 14.0 - uTime * 0.8)));
        a += line(box(p - vec2(0.12, 0.36), vec2(0.012, 0.12)), 0.012);
      } else if (mode < 7.5) {
        // arrows that run
        float run = fract(p.x * 2.5 - uTime * 0.9 * (1.0 - 0.7 * uCalm) + abs(p.y) * 1.6);
        a = smoothstep(0.0, 0.08, run) * (1.0 - smoothstep(0.42, 0.5, run)) * step(abs(p.y), 0.4);
      } else if (mode < 8.5) {
        // backdrop: a faint raster with a frame that draws itself
        a = 0.16 + 0.1 * step(0.5, fract(p.y * 18.0));
        a += 0.5 * line(box(p, vec2(0.47, 0.44)), 0.008);
      } else {
        // a fan turning behind a lit grille
        float r = length(p) * 2.0;
        float turn = atan(p.y, p.x) / TAU + uTime * 0.5 * (1.0 - 0.85 * uCalm) + ph;
        float blade = smoothstep(0.12, 0.3, abs(fract(turn * 5.0) - 0.5));
        a = line(r - 0.9, 0.035) + line(r - 0.74, 0.015) * 0.6;
        a += 0.5 * blade * step(r, 0.72) * smoothstep(0.16, 0.2, r);
        a += 1.0 - smoothstep(0.1, 0.14, r);
        level = 1.0;
      }
      a = min(a, 1.4);
    }
  }
  c *= a * level * (0.24 + 0.76 * exp(-dist * 0.0034));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}
`;

const FX_VERTEX = /* glsl */ `
${COMMON}
in vec3 aux;
out vec3 vColor;
out vec3 vWorld;
out vec3 vAux;
out vec2 vUv;
void main() {
  vec4 w = vec4(position, 1.0);
  vAux = aux;
  vUv = uv;
  #ifdef USE_INSTANCING
  // a ribbon of light from position along normal (a searchlight, a light trail), never seen edge-on
  vec3 base = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
  vec3 axis = (modelMatrix * instanceMatrix * vec4(normal, 0.0)).xyz;
  vec3 p = base + axis * uv.y;
  vec3 side = normalize(cross(axis, cameraPosition - p));
  w = vec4(p + side * (uv.x - 0.5) * length(axis) * aux.z * (0.06 + uv.y), 1.0);
  vAux.y = 1.0;
  #else
  w = modelMatrix * w;
  if (aux.y < 0.5 || (aux.y > 1.5 && aux.y < 2.5)) {
    vec3 toCam = cameraPosition - w.xyz;
    vec2 corner = uv - 0.5;
    if (aux.y < 0.5) {
      vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
      vec3 up = normalize(cross(toCam, right));
      w.xyz += (right * corner.x + up * corner.y) * aux.z;
    } else {
      vec3 right = normalize(vec3(toCam.z, 0.0, -toCam.x));
      float drift = sin(uTime * TURN * 130.0 + aux.x * 20.0) * uv.y * uv.y;
      w.xyz += right * (corner.x * (0.55 + 0.9 * uv.y) + 0.35 * drift) * aux.z;
      w.y += uv.y * aux.z * 2.8;
    }
  }
  #endif
  vWorld = w.xyz;
  vColor = color;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const FX_FRAGMENT = /* glsl */ `
${COMMON}
in vec3 vColor;
in vec3 vWorld;
in vec3 vAux;
in vec2 vUv;
void main() {
  float mode = vAux.y;
  float a = 0.0;
  float dist = length(cameraPosition - vWorld);
  if (mode < 0.5) {
    float r = length(vUv - 0.5) * 2.0;
    a = pow(max(1.0 - r, 0.0), 2.4);
  } else if (mode < 1.5) {
    float across = sin(vUv.x * 3.14159);
    a = across * across * (1.0 - vUv.y) * (1.0 - vUv.y * 0.5);
    #ifndef LOW
    a *= 0.65 + 0.7 * vnoise(vec2(vUv.x * 5.0 + vAux.x * 9.0, vUv.y * 16.0 - uTime * 0.3));
    #endif
    a *= 0.25 + 0.75 * exp(-dist * 0.003);
  } else if (mode < 2.5) {
    vec2 q = vec2(vUv.x * 2.2 + vAux.x * 7.0, vUv.y * 3.2 - uTime * 0.55);
    #ifdef LOW
    float n = vnoise(q);
    #else
    float n = vnoise(q) * 0.62 + vnoise(q * 2.3 + 4.0) * 0.38;
    #endif
    float shape = 1.0 - smoothstep(0.2, 0.5, abs(vUv.x - 0.5));
    a = shape * smoothstep(0.0, 0.1, vUv.y) * (1.0 - vUv.y) * smoothstep(0.28, 0.72, n);
  } else if (mode < 3.5) {
    float r = length(vUv - 0.5) * 2.0;
    a = pow(max(1.0 - r, 0.0), 1.7) * (0.85 + 0.15 * sin(uTime * 2.6 + vAux.x * 20.0));
  } else if (mode > 5.5) {
    // drips off a lintel: short streaks falling in columns, each at its own pace
    float column = floor(vUv.x * vAux.z);
    float hc = hash11(column * 1.3 + vAux.x * 31.0);
    float across = 1.0 - smoothstep(0.05, 0.16, abs(fract(vUv.x * vAux.z) - 0.5));
    float fall = fract(vUv.y * 0.8 + uTime * (0.7 + 0.5 * hc) + hc * 7.0);
    a = across * smoothstep(0.86, 1.0, fall) * step(0.4, hc) * (0.35 + 0.65 * exp(-dist * 0.02));
  } else {
    a = pow(max(1.0 - vUv.y, 0.0), 2.2);
    #ifndef LOW
    a *= 0.8 + 0.3 * vnoise(vec2(vUv.x * 60.0, uTime * 0.03));
    #endif
  }
  gl_FragColor = vec4(vColor * a, 1.0);
  #include <colorspace_fragment>
}
`;

const KOI_VERTEX = /* glsl */ `
${COMMON}
out vec3 vColor;
out vec3 vWorld;
out vec3 vLocal;
void main() {
  vec3 p = position;
  // swim: the body bends in a wave that grows toward the tail (the tail is at -x)
  float tail = clamp(0.5 - p.x * 0.04, 0.0, 1.6);
  p.z += sin(uTime * TURN * 260.0 + p.x * 0.22) * tail * tail * 2.2;
  vec4 w = modelMatrix * vec4(p, 1.0);
  vWorld = w.xyz;
  vLocal = p;
  vColor = color;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const KOI_FRAGMENT = /* glsl */ `
${COMMON}
in vec3 vColor;
in vec3 vWorld;
in vec3 vLocal;
void main() {
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  float scan = 0.5 + 0.5 * sin(vWorld.y * 3.4 - uTime * TURN * 420.0);
  scan = smoothstep(0.25, 0.75, scan);
  float rim = 0.5;
  #ifndef LOW
  vec3 N = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  rim = 1.0 - min(abs(dot(N, toCam / dist)), 1.0);
  rim *= rim;
  #endif
  float flick = 1.0 - 0.5 * step(0.95, hash11(floor(uTime * 9.0))) * (1.0 - uCalm);
  float sweep = smoothstep(0.96, 1.0, sin(vLocal.x * 0.12 - uTime * TURN * 190.0));
  // both sides of the body add up, and it feeds the bloom: keep every term small
  vec3 c = vColor * (0.04 + 0.2 * scan + 0.36 * rim * (0.35 + 0.65 * scan) + 0.25 * sweep) * flick;
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}
`;

export interface CityMaterials {
  shared: Shared;
  /** Opaque vertex-coloured bodies and neon. */
  body: ShaderMaterial;
  /** The same for instanced meshes. */
  glass: ShaderMaterial;
  sign: ShaderMaterial;
  fx: ShaderMaterial;
  koi: ShaderMaterial;
  all: ShaderMaterial[];
}

export function makeMaterials(quality: Quality, shared: Shared, glyphs: Texture): CityMaterials {
  const defines: Record<string, number> = {};
  if (quality === 'low') defines.LOW = 1;
  if (quality === 'high') defines.HIGH = 1;
  const uniforms = shared as unknown as Record<string, IUniform>;
  const opaque = (vertexShader: string, fragmentShader: string, name: string): ShaderMaterial => {
    const m = new ShaderMaterial({
      name,
      defines: { ...defines },
      uniforms: { ...uniforms },
      vertexShader,
      fragmentShader,
      vertexColors: true,
      toneMapped: false,
    });
    return m;
  };
  const light = (vertexShader: string, fragmentShader: string, name: string): ShaderMaterial => {
    const m = opaque(vertexShader, fragmentShader, name);
    m.transparent = true;
    m.blending = AdditiveBlending;
    m.depthWrite = false;
    m.side = DoubleSide;
    return m;
  };
  const body = opaque(BODY_VERTEX, BODY_FRAGMENT, 'megacity-body');
  const glass = opaque(GLASS_VERTEX, GLASS_FRAGMENT, 'megacity-glass');
  const sign = light(SIGN_VERTEX, SIGN_FRAGMENT, 'megacity-sign');
  sign.uniforms.uGlyphs = { value: glyphs };
  const fx = light(FX_VERTEX, FX_FRAGMENT, 'megacity-fx');
  const koi = light(KOI_VERTEX, KOI_FRAGMENT, 'megacity-koi');
  return { shared, body, glass, sign, fx, koi, all: [body, glass, sign, fx, koi] };
}
