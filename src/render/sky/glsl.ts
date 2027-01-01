/**
 * Shader source shared by the sky: the noise used to paint the cube map once at load, the
 * paintings themselves, and the cheap pieces (aurora slices, moons) the live dome shader reuses.
 * Everything is compiled as GLSL ES 3.00. Colours are written as sRGB hex and converted here.
 */
import { Color } from 'three';
import { ALL_SKY_PARTS, type SkyParts, type SkyTheme } from './config';

const scratch = new Color();

/** An sRGB hex colour as a linear GLSL vec3 literal. */
export function lin(hex: number, gain = 1): string {
  scratch.setHex(hex);
  return `vec3(${(scratch.r * gain).toFixed(5)}, ${(scratch.g * gain).toFixed(5)}, ${(scratch.b * gain).toFixed(5)})`;
}

/** A unit direction from an azimuth (0 = -Z, positive to the right) and an elevation, in degrees. */
export function direction(azimuthDeg: number, elevationDeg: number): [number, number, number] {
  const a = (azimuthDeg * Math.PI) / 180;
  const e = (elevationDeg * Math.PI) / 180;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}

function unit(v: readonly [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** The unit vector nearest to `v` that is perpendicular to the unit vector `pole`. */
function inPlane(v: readonly [number, number, number], pole: readonly [number, number, number]): [number, number, number] {
  const d = v[0] * pole[0] + v[1] * pole[1] + v[2] * pole[2];
  return unit([v[0] - d * pole[0], v[1] - d * pole[1], v[2] - d * pole[2]]);
}

export function vec3(v: readonly [number, number, number]): string {
  return `vec3(${v[0].toFixed(5)}, ${v[1].toFixed(5)}, ${v[2].toFixed(5)})`;
}

/** Where the painted and the live parts of each sky agree to put things. */
export const SKY_ART = {
  megacityMoon: direction(20, 19),
  megacityMoonRadius: 0.1,
  megacityMoon2: direction(-36, 33),
  megacityMoon2Radius: 0.03,
  alienMoon: direction(-30, 29),
  alienMoonRadius: 0.045,
  alienDusk: direction(38, 0),
  orbitalSun: direction(-33, 24),
  /** The pole of the galaxy's plane and the direction of its bright core. */
  galaxyPole: unit([0.342, 0.814, 0.469]),
  galaxyCore: inPlane([0.5736, 0.1504, -0.8052], unit([0.342, 0.814, 0.469])),
};

// ---- noise for the one-off painting (far too heavy to run every frame) ----------------------------

export const PAINT_NOISE = /* glsl */ `
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash13(i), hash13(i + vec3(1.0, 0.0, 0.0)), f.x), mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x), mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = p * 2.02 + vec3(17.1, 3.7, 9.2);
    a *= 0.5;
  }
  return s / 0.96875;
}
float fbm3(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 3; i++) {
    s += a * vnoise(p);
    p = p * 2.02 + vec3(17.1, 3.7, 9.2);
    a *= 0.5;
  }
  return s / 0.875;
}
// Round dots where the unit sphere cuts through a grid of cells, each holding at most one star.
vec2 starCells(vec3 d, float scale, float density) {
  vec3 p = d * scale;
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 r = hash33(i);
  vec3 o = 0.3 + 0.4 * hash33(i + 19.19);
  float on = step(1.0 - density, r.x);
  float dist = length(f - o);
  return vec2(on * (0.2 + 0.8 * r.y * r.y) * smoothstep(0.17, 0.02, dist), r.z);
}
// The same on a flat plane: lamps of a city seen from above.
vec2 lampCells(vec2 p, float density) {
  vec2 i = floor(p);
  vec3 r = hash33(vec3(i, 3.7));
  vec2 o = 0.25 + 0.5 * hash33(vec3(i, 11.3)).xy;
  return vec2(step(1.0 - density, r.x) * (0.25 + 0.75 * r.y) * smoothstep(0.13, 0.02, length(fract(p) - o)), r.z);
}
vec3 starTint(float t) {
  return mix(mix(vec3(0.62, 0.75, 1.0), vec3(1.0, 0.97, 0.92), smoothstep(0.0, 0.55, t)), vec3(1.0, 0.72, 0.5), smoothstep(0.7, 1.0, t));
}
`;

// ---- pieces shared by the painting and the live dome ---------------------------------------------

/**
 * Aurora as curtains hanging round the sky: each has a wavy lower hem (slow noise along the
 * compass direction), fades upwards, and is combed into vertical rays by fine noise. Two texture
 * taps per curtain, AURORA_CURTAINS of them. Needs `uniform sampler2D uNoise`.
 */
export const AURORA = /* glsl */ `
vec3 curtain(vec3 d, vec2 ring, float base, float freq, vec2 offset, vec2 scroll) {
  vec4 w = texture(uNoise, ring * freq + offset + scroll);
  float hem = base + 0.24 * (w.r - 0.5) + 0.12 * (w.a - 0.5);
  float t = d.y - hem;
  if (t < 0.0) return vec3(0.0);
  float rays = texture(uNoise, ring * (freq * 4.6) + offset * 3.0 + vec2(w.g * 0.22, w.r * 0.1) - scroll * 2.0).b;
  rays = 0.3 + 0.7 * smoothstep(0.2, 0.8, rays);
  float gaps = smoothstep(0.3, 0.55, w.g);
  float body = smoothstep(0.0, 0.03, t) * (exp(-t * 4.6) * 0.72 + exp(-t * 16.0) * 0.5);
  float edge = smoothstep(0.0, 0.008, t) * exp(-t * 38.0);
  vec3 tint = mix(${lin(0x2dffa0)}, ${lin(0xa850ff)}, smoothstep(0.06, 0.42, t));
  return (tint * (body * rays * 0.72) + ${lin(0x9dffd0)} * (edge * 0.6)) * gaps;
}
vec3 aurora(vec3 d, vec4 scroll) {
  vec2 ring = d.xz * inversesqrt(dot(d.xz, d.xz) + 1e-4);
  vec3 sum = curtain(d, ring, 0.2, 0.43, vec2(0.13, 0.71), scroll.xy);
  #if AURORA_CURTAINS >= 2
  sum += curtain(d, ring, 0.36, 0.35, vec2(0.57, 0.19), scroll.yx * vec2(-1.0, 1.0)) * 0.8;
  #endif
  #if AURORA_CURTAINS >= 3
  sum += curtain(d, ring, 0.1, 0.55, vec2(0.83, 0.44), scroll.xy * -1.0) * 0.7;
  #endif
  // the rays meet overhead: let them fade before they do
  return sum * (1.0 - smoothstep(0.62, 0.93, d.y));
}
`;

/**
 * A moon: a shaded ball with a lit limb, seas from the noise texture and a soft halo.
 * `occlusion` (0..1) is how much cloud is in front. Needs `uniform sampler2D uNoise`.
 */
export const MOON = /* glsl */ `
vec3 moon(vec3 col, vec3 d, vec3 centre, float radius, vec3 tint, vec3 light, float occlusion) {
  float c = dot(d, centre);
  if (c < 0.5) return col;
  vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), centre));
  vec3 upward = cross(centre, side);
  vec2 uv = vec2(dot(d, side), dot(d, upward)) / radius;
  float x = length(uv);
  // the wide haze fades out before the early return above, so that edge never shows
  float halo = exp(-max(x - 1.0, 0.0) * 1.5) * 0.3 + exp(-x * 0.45) * 0.1 * smoothstep(0.5, 0.8, c);
  col += tint * halo * (1.0 - 0.55 * occlusion);
  if (x < 1.06) {
    float z = sqrt(max(0.0, 1.0 - x * x));
    float lit = smoothstep(-0.4, 0.45, dot(vec3(uv, z), light));
    float seas = texture(uNoise, uv * 0.085 + centre.xz).a;
    float craters = texture(uNoise, uv * 0.3 + centre.zx).r;
    float albedo = mix(0.6, 1.0, smoothstep(0.3, 0.62, seas)) * (0.9 + 0.2 * craters);
    vec3 surface = tint * albedo * (0.5 + 0.42 * sqrt(z)) * mix(0.22, 1.0, lit);
    // the sunlit limb is the one part allowed to glow
    surface += tint * 0.6 * lit * lit * smoothstep(0.8, 1.0, x);
    float disc = 1.0 - smoothstep(0.97, 1.03, x);
    // thick cloud hides the ball completely (its halo still glows through); thin cloud veils it
    col = mix(col, surface, disc * (1.0 - 0.92 * smoothstep(0.2, 0.75, occlusion)));
  }
  return col;
}
`;

// ---- the paintings --------------------------------------------------------------------------------

const MEGACITY_PAINT = /* glsl */ `
vec3 paint(vec3 d, out float mask) {
  float h = d.y;
  float e = max(h, 0.0);
  vec3 col = mix(HORIZON, ${lin(0x3a1770)}, smoothstep(0.0, 0.26, e));
  col = mix(col, ${lin(0x0d1346)}, smoothstep(0.1, 0.5, e));
  col = mix(col, ${lin(0x03051c)}, smoothstep(0.4, 1.0, e));
  // the city's light: brighter over some districts than others
  vec2 ring = normalize(d.xz + vec2(1e-5));
  float district = fbm(vec3(ring * 1.5, 0.3) + uSeed);
  float district2 = fbm(vec3(ring * 2.1, 7.1) + uSeed);
  float rise = smoothstep(-0.01, 0.06, h);
  col += ${lin(0xff3fc0)} * exp(-e * 9.0) * (0.1 + 0.62 * smoothstep(0.3, 0.72, district)) * rise;
  col += ${lin(0x3f8cff)} * exp(-e * 14.0) * 0.4 * smoothstep(0.5, 0.78, district2) * rise;
  col += ${lin(0xff8a5a)} * exp(-e * 26.0) * 0.28 * smoothstep(0.45, 0.8, district) * rise;
  // a few faint stars the haze lets through
  vec2 s1 = starCells(d, 70.0 * uStarScale, 0.07);
  col += starTint(s1.y) * s1.x * smoothstep(0.25, 0.7, e) * 0.4 * uStarGain;
  // clouds lit from below
  vec2 p = d.xz / (e + 0.1);
  vec3 cp = vec3(p * 0.62, 1.3) + uSeed;
  float warp = fbm(cp * 2.1 + 4.0);
  float n = fbm(cp + vec3(warp * 0.7, warp * 0.45, 0.0));
  // the clouds part round the big moon, so it is never lost behind the painting
  float c = smoothstep(0.47, 0.68, n);
  #ifdef PART_MOONS
  c *= 1.0 - 0.9 * smoothstep(0.93, 0.995, dot(d, MEGACITY_MOON));
  #endif
  // thinner overhead, where the flat projection would show them hugely magnified
  float fade = smoothstep(0.0, 0.08, h) * (1.0 - 0.75 * smoothstep(0.4, 0.95, e));
  float light = exp(-e * 3.0);
  float body = smoothstep(0.55, 0.8, n);
  vec3 cloud = mix(${lin(0x141238)}, ${lin(0x54287e)}, light * 0.8 + 0.12);
  cloud = mix(cloud, ${lin(0xd84f9c)}, (1.0 - body) * light * 0.85);
  cloud += ${lin(0xff9ad0)} * 0.25 * light * smoothstep(0.47, 0.52, n) * (1.0 - smoothstep(0.52, 0.6, n));
  col = mix(col, cloud, c * fade * 0.92);
  // thin high streaks
  float cirrus = fbm(vec3(p.x * 0.25, p.y * 1.1, 8.0) + uSeed);
  float cs = smoothstep(0.55, 0.8, cirrus) * smoothstep(0.12, 0.3, e) * 0.35;
  col = mix(col, ${lin(0x4a3a9a)}, cs * (1.0 - c));
  mask = clamp(c * fade + cs * 0.5, 0.0, 1.0);
  #ifdef PART_SKYLINE
  // the far skyline: three rows of towers standing in the haze, a few windows lit
  float az = atan(d.x, -d.z) / 6.2831853 + 0.5;
  for (int r = 0; r < 3; r++) {
    float row = float(r);
    float cx = az * (72.0 + 54.0 * row);
    float id = floor(cx) + row * 37.0;
    float fx = fract(cx);
    float downtown = smoothstep(0.32, 0.7, fbm3(vec3(ring * 2.4, row * 3.0) + uSeed));
    float rnd = hash13(vec3(id, 1.7, uSeed.x));
    float top = (0.008 + 0.12 * rnd * rnd * downtown + 0.014 * rnd) * (1.0 - 0.26 * row);
    float width = 0.4 + 0.5 * hash13(vec3(id, 9.1, 2.0));
    float tower = step(abs(fx - 0.5), width * 0.5) * (1.0 - smoothstep(top - 0.0012, top, h)) * step(0.0, h);
    vec3 wall = mix(HORIZON * 0.95, ${lin(0x120a30)}, 0.3 + 0.3 * row);
    float lit = step(0.87, hash13(vec3(id, floor(h * 430.0), floor(fx * 7.0)))) * step(abs(fract(fx * 7.0) - 0.5), 0.3);
    vec3 lamp = mix(${lin(0xffc27a)}, ${lin(0x7fe6ff)}, step(0.6, hash13(vec3(id, 4.0, 4.0))));
    wall += lamp * lit * 0.34 * smoothstep(0.0, 0.01, h);
    // a beacon on the tallest ones
    wall += ${lin(0xff4f6a)} * step(0.06, top) * smoothstep(top - 0.004, top - 0.001, h) * step(abs(fx - 0.5), 0.06) * 0.9;
    col = mix(col, wall, tower);
    mask *= 1.0 - tower;
  }
  #endif
  if (h < 0.0) {
    // below the horizon: the haze thickens into the dark between the buildings
    float depth = -h;
    col = mix(HORIZON, ${lin(0x120930)}, smoothstep(0.0, 0.4, depth));
    #ifdef PART_GROUND
    // the city seen from above, street lights thinning into the distance
    vec2 g = d.xz / (depth + 0.03);
    // lamps thin out with distance, and straight below they would be magnified into discs
    float far = exp(-length(g) * 0.11) * (1.0 - smoothstep(0.16, 0.5, depth));
    vec2 l1 = lampCells(g * 3.0 + uSeed.xy, 0.6);
    vec2 l2 = lampCells(g * 7.0 + uSeed.yz, 0.55);
    vec3 lampCol = mix(${lin(0xff5fc8)}, ${lin(0x6ad8ff)}, step(0.55, l1.y));
    float blocks = smoothstep(0.35, 0.65, fbm3(vec3(g * 0.35, 5.0) + uSeed));
    col += (lampCol * l1.x * 0.6 + ${lin(0xffc27a)} * l2.x * 0.4) * far * (0.25 + 0.75 * blocks) * smoothstep(0.01, 0.07, depth);
    col += ${lin(0xb03aa0)} * 0.1 * blocks * far * smoothstep(0.0, 0.1, depth);
    #endif
    mask = 0.0;
  }
  return col;
}
`;

const ORBITAL_PAINT = /* glsl */ `
vec3 paint(vec3 d, out float mask) {
  vec3 col = HORIZON;
  // nebulae: noise bent by noise, twice
  vec3 q = d * 1.55 + uSeed;
  vec3 w = vec3(fbm(q), fbm(q + vec3(5.2, 1.3, 8.1)), fbm(q + vec3(2.7, 9.4, 3.3)));
  vec3 w2 = vec3(fbm(q + 2.6 * w + vec3(1.7, 9.2, 0.0)), fbm(q + 2.6 * w + vec3(8.3, 2.8, 4.0)), fbm(q + 2.6 * w + vec3(3.1, 5.7, 6.6)));
  float n = fbm(q + 2.0 * w2);
  float region = smoothstep(0.5, 0.72, fbm3(d * 0.85 + uSeed.zxy));
  float region2 = smoothstep(0.52, 0.74, fbm3(d * 0.95 + uSeed.yzx + 4.0));
  float teal = smoothstep(0.4, 0.74, n) * region * NEBULA;
  float violet = smoothstep(0.38, 0.72, fbm(q * 1.25 + 2.2 * w + 11.0)) * region2 * NEBULA;
  float thread = 1.0 - abs(2.0 * fbm(q * 2.1 + 2.5 * w2) - 1.0);
  thread = thread * thread * thread;
  col += NEBULA_A * teal * (0.1 + 0.42 * thread);
  col += NEBULA_B * violet * (0.12 + 0.34 * thread);
  col += NEBULA_MIX * teal * violet * 0.55;
  col += NEBULA_VEIL * 0.035 * (region + region2) * w.x;
  // dark dust in front of the glow
  float dust = smoothstep(0.5, 0.75, fbm(q * 2.4 + 3.0 * w + 21.0));
  col *= 1.0 - 0.55 * dust * clamp(teal + violet, 0.0, 1.0);
  // the galaxy seen edge-on
  float lat = dot(d, GALAXY_POLE) + 0.07 * (fbm3(d * 2.6 + uSeed) - 0.5);
  float core = max(dot(d, GALAXY_CORE), 0.0);
  float bulge = exp(-(1.0 - core) * 34.0);
  float band = exp(-lat * lat / (2.0 * 0.075 * 0.075 * (1.0 + 2.2 * bulge)));
  float wide = exp(-lat * lat / (2.0 * 0.26 * 0.26));
  float clumps = fbm(d * 6.5 + uSeed.yxz);
  // the core is pale, not amber: dimmed by its dust lanes an amber one reads as a brown smudge
  vec3 bandCol = mix(${lin(0x9db8ff)}, GALAXY_CORE_TINT, clamp(bulge * 1.6, 0.0, 1.0));
  vec3 galaxy = bandCol * (band * (0.13 + 0.5 * clumps * clumps) + wide * 0.03) * (0.55 + 1.0 * bulge);
  float lane = smoothstep(0.42, 0.66, fbm(d * vec3(7.0, 7.0, 7.0) + 2.0 * w + uSeed.zyx)) * exp(-lat * lat / (2.0 * 0.03 * 0.03));
  galaxy *= 1.0 - 0.82 * lane;
  galaxy += ${lin(0xff7a9a)} * 0.07 * band * smoothstep(0.62, 0.8, fbm(d * 11.0 + uSeed));
  col += galaxy * GALAXY;
  // star dust: three sizes, crowded along the band
  float crowd = 0.22 + 0.78 * wide;
  vec2 s1 = starCells(d, 60.0 * uStarScale, 0.55 * crowd);
  vec2 s2 = starCells(d + 0.37, 120.0 * uStarScale, 0.7 * crowd);
  vec2 s3 = starCells(d + 0.71, 230.0 * uStarScale, 0.75 * crowd);
  col += starTint(s1.y) * s1.x * 0.8 * uStarGain + starTint(s2.y) * s2.x * 0.55 * min(1.0, uStarGain + 0.45) + starTint(s3.y) * s3.x * 0.4;
  mask = clamp(teal + violet, 0.0, 1.0);
  return col;
}
`;

const ALIEN_PAINT = /* glsl */ `
vec3 paint(vec3 d, out float mask) {
  float h = d.y;
  float e = max(h, 0.0);
  vec3 col = mix(HORIZON, ${lin(0x1f8f96)}, smoothstep(0.0, 0.1, e));
  col = mix(col, ${lin(0x2a4fa8)}, smoothstep(0.06, 0.36, e));
  col = mix(col, ${lin(0x4a1f96)}, smoothstep(0.24, 0.66, e));
  col = mix(col, ${lin(0x150a40)}, smoothstep(0.55, 1.0, e));
  // the last of the dusk on one side
  vec2 ring = normalize(d.xz + vec2(1e-5));
  float toward = max(dot(ring, normalize(ALIEN_DUSK.xz)), 0.0);
  float rise = smoothstep(-0.01, 0.05, h);
  col += ${lin(0x9dffb8)} * pow(toward, 3.0) * exp(-e * 6.5) * 0.42 * rise;
  col += ${lin(0xffd98a)} * pow(toward, 9.0) * exp(-e * 15.0) * 0.5 * rise;
  col += ${lin(0xff6ad5)} * pow(toward, 2.0) * exp(-abs(e - 0.22) * 7.0) * 0.12;
  // dense soft stars
  vec2 s1 = starCells(d, 55.0 * uStarScale, 0.5);
  vec2 s2 = starCells(d + 0.41, 115.0 * uStarScale, 0.65);
  float starFade = smoothstep(0.08, 0.5, e);
  col += (starTint(s1.y) * s1.x * 0.6 * uStarGain + starTint(s2.y) * s2.x * 0.42 * min(1.0, uStarGain + 0.45)) * starFade;
  // a faint milky river high up
  float across = dot(d, normalize(vec3(0.5, 0.35, 0.8)));
  float river = exp(-across * across * 22.0) * fbm(d * 5.0 + uSeed);
  col += ${lin(0x8f7bff)} * river * 0.16 * starFade;
  // long bars of cloud low in the sky, lit teal below and violet above
  float bars = fbm(vec3(ring * 1.7, h * 11.0) + uSeed);
  float bar = smoothstep(0.5, 0.72, bars) * exp(-e * 5.5) * smoothstep(0.0, 0.05, h);
  col = mix(col, mix(${lin(0x35b0a0)}, ${lin(0x5a2f9f)}, smoothstep(0.02, 0.25, e)), bar * 0.6);
  // a faint green glow where the aurora hangs
  col += ${lin(0x2fe0a0)} * 0.05 * smoothstep(0.05, 0.24, e) * (1.0 - smoothstep(0.4, 0.8, e));
  mask = 1.0;
  #ifdef PART_HILLS
  // far hills fading into the haze
  float ridge = 0.012 + 0.06 * fbm(vec3(ring * 2.1, 3.0) + uSeed);
  float ridge2 = 0.004 + 0.034 * fbm(vec3(ring * 4.3, 9.0) + uSeed);
  float hill = 1.0 - smoothstep(ridge - 0.003, ridge, h);
  float hill2 = 1.0 - smoothstep(ridge2 - 0.002, ridge2, h);
  col = mix(col, mix(HORIZON, ${lin(0x2b6fa0)}, 0.45 + 2.5 * e), hill * 0.8);
  col = mix(col, HORIZON * (0.82 + 2.0 * e), hill2);
  mask *= 1.0 - hill;
  #endif
  if (h < 0.0) {
    // below the horizon: the haze sinks into dark ground
    float depth = -h;
    col = mix(HORIZON, ${lin(0x08262c)}, smoothstep(0.0, 0.4, depth));
    #ifdef PART_GROUND
    // pools of glow
    vec2 g = d.xz / (depth + 0.04);
    float far = exp(-length(g) * 0.16);
    float pools = smoothstep(0.58, 0.8, fbm(vec3(g * 0.9, 2.0) + uSeed));
    float pools2 = smoothstep(0.6, 0.82, fbm(vec3(g * 1.7, 6.0) + uSeed));
    col += (${lin(0x2dffb0)} * pools * 0.22 + ${lin(0x9a4cff)} * pools2 * 0.2) * far * smoothstep(0.01, 0.08, depth);
    #endif
    mask = 0.0;
  }
  return col;
}
`;

const PAINTS: Record<SkyTheme, string> = { megacity: MEGACITY_PAINT, orbital: ORBITAL_PAINT, alien: ALIEN_PAINT, menu: ORBITAL_PAINT };

export const BAKE_VERTEX = /* glsl */ `
out vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** The nebula's two gases, the colour where they overlap and the thin veil between them. */
const NEBULA_COLOURS: Record<'orbital' | 'menu', readonly [number, number, number, number]> = {
  // Halo Station: teal and violet
  orbital: [0x16c8b8, 0x7a35f0, 0xff4fa0, 0x2b4cff],
  // the home screen: magenta and deep blue with amber where they meet, the launch pad's own colours
  menu: [0xe8358f, 0x2f57ff, 0xffa24a, 0x8a3cff],
};

/** The fragment shader that paints one face of a theme's cube map, without the parts left out. */
export function bakeFragment(theme: SkyTheme, horizon: number, parts: SkyParts = ALL_SKY_PARTS): string {
  const nebula = NEBULA_COLOURS[theme === 'menu' ? 'menu' : 'orbital'];
  const defines = [parts.moons ? '#define PART_MOONS' : '', parts.skyline ? '#define PART_SKYLINE' : '', parts.ground ? '#define PART_GROUND' : '', parts.hills ? '#define PART_HILLS' : ''].filter(Boolean).join('\n');
  return /* glsl */ `
${defines}
#define GALAXY_CORE_TINT ${lin(theme === 'menu' ? 0xffe2c0 : 0xe9dcff)}
#define NEBULA_A ${lin(nebula[0])}
#define NEBULA_B ${lin(nebula[1])}
#define NEBULA_MIX ${lin(nebula[2])}
#define NEBULA_VEIL ${lin(nebula[3])}
#define HORIZON ${lin(horizon)}
#define GALAXY_POLE ${vec3(SKY_ART.galaxyPole)}
#define GALAXY_CORE ${vec3(SKY_ART.galaxyCore)}
#define ALIEN_DUSK ${vec3(SKY_ART.alienDusk)}
#define MEGACITY_MOON ${vec3(SKY_ART.megacityMoon)}
#define NEBULA ${theme === 'menu' ? '1.15' : '1.0'}
#define GALAXY 1.0
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform vec3 uSeed;
uniform float uStarScale;
uniform float uStarGain;
uniform sampler2D uNoise;
in vec2 vNdc;
${PAINT_NOISE}
${PAINTS[theme]}
void main() {
  vec3 d = normalize(uFwd + vNdc.x * uRight + vNdc.y * uUp);
  float mask = 0.0;
  vec3 col = paint(d, mask);
  // a little grain hides the steps of an 8-bit gradient in the dark
  float lum = dot(col, vec3(0.3, 0.6, 0.1));
  float grain = hash13(vec3(gl_FragCoord.xy, dot(uFwd, vec3(1.0, 2.0, 3.0)))) - 0.5;
  col += grain * max(0.0004, 2.2 * pow(max(lum, 0.0), 0.545) / 255.0);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), mask);
}
`;
}
