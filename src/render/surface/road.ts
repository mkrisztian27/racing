/**
 * The road shader: a drop-in replacement for the road material of track/materials.ts. Same
 * attributes (aRoad, aSurf), same uniform names, plus two optional attributes from roadContext.ts
 * (aCtx, aCtx2) that tell it where the walls, the open edges, the corners and the roofs are.
 *
 * Everything is placed in road coordinates (d across, s along) or shaded in view space, so the
 * inside of the ring looks exactly like a flat street.
 */
import { ShaderMaterial, UniformsLib, UniformsUtils, Vector3, type IUniform } from 'three';
import { neon } from '../core/palette';
import { kerbHex } from '../track/ribbonGeometry';
import { GLOW_GAIN, type SurfaceContext } from './context';
import { GLSL_COMMON } from './glsl';

export const ROAD_VERTEX = /* glsl */ `
attribute vec4 aRoad;
attribute vec4 aSurf;
attribute vec4 aCtx;
attribute vec4 aCtx2;
varying vec4 vRoad;
varying vec4 vSurf;
varying vec4 vCtx;
varying vec4 vCtx2;
varying vec3 vViewPos;
varying vec3 vNormalV;
#include <common>
#include <fog_pars_vertex>
void main() {
  vRoad = aRoad;
  vSurf = aSurf;
  vCtx = aCtx;
  vCtx2 = aCtx2;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vViewPos = mvPosition.xyz;
  // zero when the mesh carries no normals: the fragment shader then derives one
  vNormalV = normalMatrix * normal;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

// aRoad = (d: metres right of the centre line, s: metres along, half-width, edge line on the left 0/1)
// aSurf = (rough, low gravity, launch, edge line on the right), each 0 or 1
// aCtx  = (left shoulder width, right shoulder width, wall on the left 0/1, wall on the right 0/1)
// aCtx2 = (corner ahead -1..1, positive = right; roof 0/0.5/1; open edge left 0/1; open edge right 0/1)
export const ROAD_FRAGMENT = /* glsl */ `
uniform vec3 uRoad;
uniform vec3 uRoadAlt;
uniform vec3 uShoulder;
uniform vec3 uRough;
uniform vec3 uLine;
uniform vec3 uGlowL;
uniform vec3 uGlowR;
uniform vec3 uEdgeL;
uniform vec3 uEdgeR;
uniform vec3 uBoost;
uniform vec3 uKerb;
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform vec3 uSun;
uniform vec3 uRoadSun;
uniform highp float uTime;
uniform float uMotion;
uniform sampler2D uNoise;
varying vec4 vRoad;
varying vec4 vSurf;
varying vec4 vCtx;
varying vec4 vCtx2;
varying vec3 vViewPos;
varying vec3 vNormalV;
#include <common>
#include <fog_pars_fragment>
${GLSL_COMMON}

void main() {
  float d = vRoad.x;
  float s = vRoad.y;
  float hw = vRoad.z;
  float ad = abs(d);
  float wd = fwidth(d) + 0.0005;
  float ws = fwidth(s) + 0.0005;
  // small marks dissolve into the base colour far away instead of shimmering
  float detail = 1.0 - smoothstep(0.35, 1.4, ws);
  float mid = 1.0 - smoothstep(0.7, 2.6, ws);
  float side = step(0.0, d);
  vec3 glowSide = mix(uGlowL, uGlowR, side);
  float wallHere = mix(vCtx.z, vCtx.w, side);
  float openHere = mix(vCtx2.z, vCtx2.w, side);
  float toEdge = hw + mix(vCtx.x, vCtx.y, side) - ad;
  float onShoulder = smoothstep(hw - wd, hw + wd, ad);
  float onRoad = 1.0 - onShoulder;
  float rough = vSurf.x;
  float lowg = vSurf.y;
  float launch = vSurf.z;
  float roof = vCtx2.y;
  float open = 1.0 - smoothstep(0.0, 0.5, roof);
  vec2 uv = vec2(d, s);

#if SURF_THEME == 0
  // Asphalt poured in bays of 8 m. The two tones are close and melt into each other over a
  // couple of metres, so wet road never shows a hard step; what marks a bay is its expansion
  // joint, a dark seam with a worn lighter lip. A shortcut carries neither: its bays would be
  // out of step with the road it joins.
  float stripe = 0.5 + (smoothstep(-0.5, 0.5, sin(s * 0.3927)) - 0.5) * 0.14 * (1.0 - ROAD_BRANCH);
  float toJoint = abs(mod(s + 4.0, 8.0) - 4.0);
  float jointSeam = line(toJoint, 0.028, ws) * (1.0 - ROAD_BRANCH);
  float jointLip = line(abs(toJoint - 0.055), 0.016, ws) * (1.0 - ROAD_BRANCH);
#else
  // the two-tone bands that sell speed
  float stripe = smoothstep(-ws * 0.4, ws * 0.4, sin(s * 0.3927));
#endif
  vec3 col = mix(uRoad, uRoadAlt, stripe);
  vec3 emit = vec3(0.0);
  float edgeMask = 1.0;

#if SURF_TIER >= 1
  vec3 V = normalize(-vViewPos);
  vec3 N = dot(vNormalV, vNormalV) > 0.25 ? normalize(vNormalV) : normalize(cross(dFdx(vViewPos), dFdy(vViewPos)));
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fres = 1.0 - ndv;
  fres *= fres;
  fres *= fres;
  float fine = 1.0 - smoothstep(0.08, 0.5, ws);
#endif

#if SURF_THEME == 0
  // ---- megacity: rain-slick asphalt ----------------------------------------------------------
  // lane lines either side of the centre
  float lane = line(abs(ad - hw * 0.5), 0.07, wd) * band(0.0, 2.4, mod(s + 4.0, 8.0), ws) * detail * onRoad;
  #if SURF_TIER >= 1
    vec4 big = texture(uNoise, uv * vec2(0.043, 0.017));
    float puddle = smoothstep(0.40, 0.58, big.r) * (1.0 - rough);
    float grain = texture(uNoise, uv * 0.41).b;
    col *= (0.55 + 0.4 * grain * fine) * mix(1.0, 0.6, puddle);
    float wet = 0.32 + 0.68 * puddle;
    // the sky mirrored at grazing angles: the horizon far away, the dark zenith close by
    vec3 sky = mix(uSkyHorizon, uSkyTop, smoothstep(0.0, 0.45, ndv));
    col = mix(col, sky, fres * wet * open * 0.8);
    // the two neon strips smeared down the wet road
    float smear = texture(uNoise, vec2(d * 0.55, s * 0.013)).r;
    float reach = 0.42 - 0.27 * fres;
    // (clamped: with multisampling d can be extrapolated far outside an edge-on triangle)
    vec3 neonL = uGlowL * exp(-max(d + hw + vCtx.x, 0.0) * reach) * vCtx.z;
    vec3 neonR = uGlowR * exp(-max(hw + vCtx.y - d, 0.0) * reach) * vCtx.w;
    // (with a floor high enough that the pink and the cyan still lie on the road under the kart)
    emit += (neonL + neonR) * wet * (0.3 + 1.4 * smear) * (0.18 + 0.52 * fres);
    // under a roof the ceiling strips are mirrored instead
    float strip = ad - hw * 0.5;
    emit += glowSide * (1.0 - open) * wet * exp(-strip * strip * 1.6) * (0.3 + smear) * 0.45;
    // raindrop rings (with reduced motion they stand still, each caught at its own moment)
    float ringK = 0.075;
    #if SURF_TIER >= 2
      ringK = 0.13;
    #endif
    vec2 rp = uv * 1.9;
    vec2 rc = floor(rp);
    vec4 rh = textureLod(uNoise, (rc + 0.5) / float(NOISE_SIZE), 0.0);
    float rt = fract(rh.b + uTime * 0.8 * uMotion);
    float rr = length(fract(rp) - 0.5 - (vec2(rh.a, rh.g) - 0.5) * 0.35);
    float ring = (1.0 - smoothstep(0.0, 0.07, abs(rr - rt * 0.38))) * (1.0 - rt) * step(0.56, rh.r);
    emit += mix(uSkyHorizon, uLine, 0.5) * ring * fine * open * wet * ringK;
  #else
    // no texture, no view vector: long wet streaks drawn with two sines, darker where the water
    // lies, and the wall neon run down them
    float streak = 0.5 + 0.5 * sin(d * 5.3 + 2.2 * sin(d * 1.7 + s * 0.021) + s * 0.013);
    float lie = 0.5 + 0.5 * sin(s * 0.11 + d * 0.6);
    float wetLow = streak * streak * (0.35 + 0.65 * lie) * detail;
    col *= 0.8 - 0.22 * wetLow;
    vec3 neonLowL = uGlowL * exp(-max(d + hw + vCtx.x, 0.0) * 0.3) * vCtx.z;
    vec3 neonLowR = uGlowR * exp(-max(hw + vCtx.y - d, 0.0) * 0.3) * vCtx.w;
    emit += (neonLowL + neonLowR) * (0.05 + 0.22 * wetLow) * (1.0 - rough);
  #endif
  col = mix(col, uLine * 0.8, lane * 0.5);
  col *= 1.0 - 0.6 * jointSeam * detail * onRoad;
  col += uLine * 0.05 * jointLip * detail * onRoad;

#elif SURF_THEME == 1
  // ---- orbital: brushed deck plates ----------------------------------------------------------
  float pw = max(hw * 0.5, 1.0);
  vec2 pc = vec2(d / pw, s * 0.25);
  vec2 pm = (0.5 - abs(fract(pc) - 0.5)) * vec2(pw, 4.0);
  float seam = max(line(pm.x, 0.04, wd), line(pm.y, 0.04, ws));
  #if SURF_TIER >= 1
    vec4 plate = textureLod(uNoise, (floor(pc) + 0.5) / float(NOISE_SIZE), 0.0);
    float brush = texture(uNoise, vec2(d * 1.3, s * 0.035)).r;
    col *= 0.84 + 0.22 * (plate.b - 0.5) * detail + 0.34 * (brush - 0.5);
    float bevel = max(line(abs(pm.x - 0.1), 0.03, wd), line(abs(pm.y - 0.1), 0.03, ws));
    col += uLine * 0.07 * bevel * detail;
    #if SURF_TIER >= 2
      float rivet = 1.0 - smoothstep(0.05 - wd, 0.05 + wd, length(pm - 0.24));
      col = mix(col, uLine * 0.42, rivet * fine * 0.8);
    #endif
    // a cool streak of sunlight down the brushed metal
    vec3 dl = reflect(-V, N) - uRoadSun;
    float spec = exp(-(dl.x * dl.x * 75.0 + dl.y * dl.y * 2.6));
    emit += uSun * spec * (0.2 + 0.7 * brush) * open * (1.0 - rough) * 0.11;
    col = mix(col, mix(uSkyHorizon, uSkyTop, 0.3) * 1.4, fres * open * 0.35);
  #endif
  col *= 1.0 - 0.55 * seam * detail;
  // hazard striping towards the edges
  float hz = band(hw - 1.75, hw - 0.95, ad, wd) * onRoad;
  float hq = fract((s + ad) * 0.55);
  float diag = smoothstep(0.5 - ws * 0.55, 0.5 + ws * 0.55, hq) * (1.0 - smoothstep(1.0 - ws * 0.55, 1.0, hq));
  // (faint, and not at an open edge: there the danger glow speaks alone)
  col = mix(col, mix(uRoad * 0.35, vec3(1.0, 0.62, 0.08), diag), hz * 0.2 * detail * (1.0 - openHere));
  // the edge line stays one unbroken line (the edge must read at a glance) with brighter beads along it
  edgeMask = mix(1.0, 0.72 + 0.28 * band(0.25, 1.45, mod(s, 2.0), ws), detail);

#else
  // ---- alien: living ground ------------------------------------------------------------------
  vec4 org = texture(uNoise, uv * 0.047);
  float vein = 1.0 - smoothstep(0.015, 0.075, org.g);
  float halo = 1.0 - smoothstep(0.0, 0.45, org.g);
  float beat = 0.5 + 0.5 * sin(TAU * (s * 0.018 + org.r * 1.5 - uTime * 0.18));
  vec3 veinCol = mix(uGlowL, uGlowR, smoothstep(0.42, 0.58, org.r));
  col *= 0.62 + 0.45 * org.a;
  #if SURF_TIER >= 1
    vec4 ms = texture(uNoise, uv * 0.31);
    float moss = smoothstep(0.52, 0.72, ms.r);
    col = mix(col, uShoulder * (0.7 + 0.9 * ms.b), moss * 0.32 * detail);
    // soft patches of light drifting like caustics
    float c1 = texture(uNoise, uv * 0.026 + vec2(uTime * 0.013, uTime * 0.007)).r;
    float c2 = texture(uNoise, uv * 0.031 + vec2(0.37 - uTime * 0.011, 0.61 + uTime * 0.009)).r;
    float caustic = 1.0 - smoothstep(0.0, 0.075, abs(c1 - c2));
    emit += mix(uGlowL, uSkyHorizon, 0.6) * caustic * 0.16 * onRoad;
    col = mix(col, uSkyHorizon * 0.6, fres * 0.45 * open);
    #if SURF_TIER >= 2
      // spores glinting
      vec2 sp = uv * 1.1;
      vec4 sh = textureLod(uNoise, (floor(sp) + 0.5) / float(NOISE_SIZE), 0.0);
      float glint = 1.0 - smoothstep(0.02, 0.09, length(fract(sp) - 0.5 - (vec2(sh.a, sh.g) - 0.5) * 0.6));
      emit += uLine * glint * tail(0.5 + 0.5 * sin(TAU * (sh.b + uTime * 0.31))) * step(0.5, sh.r) * fine * 0.9;
    #endif
  #endif
  emit += veinCol * (vein * (0.04 + 0.15 * beat) + halo * 0.03 * beat) * onRoad * mid;
#endif

  // ---- rough ground: cracked and dim ---------------------------------------------------------
#if SURF_THEME == 2
  vec4 rk = org;
#else
  vec4 rk = texture(uNoise, uv * 0.085);
#endif
  float crack = 1.0 - smoothstep(0.015, 0.085, rk.g);
  vec3 roughCol = uRough * (0.5 + 0.45 * rk.b * detail + 0.35 * rk.a) * (1.0 - 0.85 * crack * (0.35 + 0.65 * detail));
  col = mix(col, roughCol, rough);
  emit *= 1.0 - 0.9 * rough;

  // ---- shoulder ------------------------------------------------------------------------------
  // (off the road must look slower than the road: darker, and broken up)
  float hatch = smoothstep(-0.3, 0.3, sin((s + ad) * 2.1));
#if SURF_THEME == 2
  float clump = smoothstep(0.25, 0.6, org.a);
  vec3 verge = uShoulder * (0.34 + 0.3 * clump * org.b) * (1.0 - 0.5 * (1.0 - smoothstep(0.02, 0.1, org.g)) * detail);
#else
  vec3 verge = uShoulder * mix(0.8, 0.62 + 0.36 * hatch, detail);
#endif
  col = mix(col, verge, onShoulder);
  emit *= 1.0 - 0.8 * onShoulder;

  // ---- light from the walls, danger from the open edges --------------------------------------
  float spill = max(0.0, 1.0 - toEdge / 3.4);
  emit += glowSide * wallHere * spill * spill * 0.34 * (1.0 - 0.5 * rough);
  // (it breathes but never goes out: a warning that is sometimes absent is no warning)
  float danger = max(0.0, 1.0 - toEdge / 3.4);
  float throb = 0.5 + 0.5 * sin(TAU * uTime * 1.2);
  float slash = smoothstep(0.35, 0.5, abs(fract((s - ad) * 0.45) - 0.5));
  emit += uKerb * openHere * danger * (0.25 + 0.75 * danger) * (0.5 + 0.5 * slash * detail) * mix(0.85, 0.62 + 0.55 * throb * throb, uMotion) * (1.0 - 0.75 * launch);

  // ---- edge lines in the colour of that side's neon, flowing forward in pulses ---------------
  // (no line across the mouth of a shortcut; the colours are held at the wall neon's luma limit)
  float edge = band(hw - 0.6, hw - 0.22, ad, wd) * edgeMask * mix(vRoad.w, vSurf.w, side);
  float flow = tail(fract(s / 24.0 - uTime * 0.75));
  col *= 1.0 - 0.95 * edge;
  emit += mix(uEdgeL, uEdgeR, side) * edge * (0.62 + 0.55 * flow);

  // ---- centre dashes -------------------------------------------------------------------------
  float dash = line(ad, 0.13, wd) * band(0.0, 3.2, mod(s, 8.0), ws) * detail;
  // (paint, not light: held under the bloom threshold)
  col = mix(col, uLine * 0.8, dash * 0.8);

  // ---- chevrons: quiet on the straights, bright and in sequence before a corner --------------
  float turn = vCtx2.x;
  float corner = smoothstep(0.12, 0.45, abs(turn));
  float ch = mod(s, 32.0) + ad * 0.8;
  float chevA = (band(4.0, 4.55, ch, ws) + band(5.4, 5.95, ch, ws)) * (1.0 - smoothstep(1.7 - wd, 1.7 + wd, ad));
  // (slim painted arrows on the side the road turns to: paint, never to be taken for a pad or a ramp)
  float cd = abs(d - sign(turn) * hw * 0.3);
  float cch = mod(s, 8.0) + cd * 0.9;
  float chevB = (band(2.6, 3.0, cch, ws) + band(3.8, 4.2, cch, ws)) * (1.0 - smoothstep(hw * 0.26 - wd, hw * 0.26 + wd, cd));
  float seq = tail(fract(s / 24.0 - uTime * 1.25));
  col = mix(col, uLine, chevA * detail * (1.0 - rough) * (1.0 - corner) * 0.42);
  // (in a colour of the world's own, and thin enough that the deck shows through)
  float arrowK = 0.5;
#if SURF_THEME == 0
  vec3 arrowCol = uKerb;
#elif SURF_THEME == 1
  vec3 arrowCol = uGlowR;
#else
  // warm cream-amber on the green ground, with a dark outline: lime paint vanished into the moss
  vec3 arrowCol = vec3(1.0, 0.67, 0.147);
  arrowK = 0.8;
  float chevEdge = (band(2.55, 3.05, cch, ws) + band(3.75, 4.25, cch, ws)) * (1.0 - smoothstep(hw * 0.26 + 0.05 - wd, hw * 0.26 + 0.05 + wd, cd));
  col *= 1.0 - 0.75 * chevEdge * corner * mid * (1.0 - launch);
#endif
  col = mix(col, arrowCol * mix(0.6, 0.42 + 0.45 * seq, uMotion), chevB * corner * mid * (1.0 - 0.7 * rough) * (1.0 - launch) * arrowK);

  // ---- low gravity: light rising, motes adrift -----------------------------------------------
  vec3 lgCol = mix(uGlowL, uGlowR, 0.5 + 0.5 * sin(s * 0.21));
  // (the light climbs out of the two sides of the deck and leaves the middle dark: a sheet of it
  // across the whole road hid the landing it was meant to mark)
  float wave = 0.5 + 0.5 * sin(s * 0.8 - TAU * uTime * 0.55);
  float lgSide = smoothstep(hw * 0.5, hw * 0.98, ad);
  float lg = 0.02 + lgSide * lgSide * (0.1 + 0.22 * wave * wave);
#if SURF_TIER >= 1
  float shimmer = texture(uNoise, vec2(d * 0.21, s * 0.045 - uTime * 0.23)).r;
  lg += 0.2 * smoothstep(0.5, 0.78, shimmer) * (0.15 + 0.85 * lgSide);
  #if SURF_TIER >= 2
    vec2 mp = uv * 0.55 + vec2(uTime * 0.05, uTime * 0.14);
    vec4 mh = textureLod(uNoise, (floor(mp) + 0.5) / float(NOISE_SIZE), 0.0);
    float mote = 1.0 - smoothstep(0.03, 0.12, length(fract(mp) - 0.5 - (vec2(mh.a, mh.g) - 0.5) * 0.5));
    emit += lgCol * mote * mote * lowg * onRoad * fine * step(0.55, mh.b) * 0.5;
  #endif
#endif
  emit += lgCol * lg * lowg * onRoad;

  // ---- launch ramp: a dark deck, a few bold chevrons, two thin lit rails ---------------------
  // One chevron every 9 m and a fifth of that long, so well under a third of the deck is lit;
  // the chevrons are paint (they stay under the bloom threshold) that brightens in sequence up
  // the ramp, and only the rails glow.
  float lp = (s + ad * 0.6) / 9.0;
  float la = fract(lp);
  float aw = ws / 9.0;
  float deckIn = 1.0 - smoothstep(hw * 0.72 - wd, hw * 0.72 + wd, ad);
  float arrow = band(0.1, 0.3, la, aw) * (1.0 - smoothstep(0.03, 0.1, aw));
  arrow = mix(arrow, 0.2, smoothstep(0.05, 0.12, aw)) * deckIn;
  float climb = tail(fract(lp - uTime * 0.9));
  float tread = line(abs(fract(s / 1.5) - 0.5) * 1.5, 0.03, ws) * detail;
  float rail = band(hw * 0.8, hw * 0.8 + 0.11, ad, wd);
  vec3 deck = col * 0.3 * (1.0 - 0.45 * tread) + uBoost * 0.012;
  deck = mix(deck, uBoost * mix(0.5, 0.34 + 0.4 * climb, uMotion), arrow * 0.9);
  col = mix(col, deck, launch * onRoad);
  emit *= 1.0 - 0.75 * launch;
  emit += uBoost * launch * onRoad * rail * (0.75 + 0.45 * climb * uMotion);

  // the surface itself stays under the bloom threshold; only what glows may pass it, and never
  // by a runaway value
  gl_FragColor = vec4(min(min(max(vec3(0.0), col), vec3(0.95)) + max(vec3(0.0), emit), vec3(2.5)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export interface RoadMaterials {
  road: ShaderMaterial;
  /** The same shader pushed back in depth, for shortcuts that overlap the main road. */
  roadBranch: ShaderMaterial;
}

export function roadUniforms(ctx: SurfaceContext): Record<string, IUniform> {
  const pal = ctx.palette;
  // The sun streak needs the light ahead of the camera and low: the palette's sun, mirrored to the front.
  const sun = ctx.sunView.value;
  const roadSun = sun.clone().set(sun.x * 0.6, 0.22, -1).normalize();
  return {
    ...UniformsUtils.clone(UniformsLib.fog),
    uRoad: ctx.color(pal.road),
    uRoadAlt: ctx.color(pal.roadAlt),
    uShoulder: ctx.color(pal.shoulder),
    uRough: ctx.color(pal.rough),
    uLine: ctx.color(pal.line),
    uGlowL: ctx.color(pal.glowL),
    uGlowR: ctx.color(pal.glowR),
    uEdgeL: { value: new Vector3(...neon(pal.glowL, GLOW_GAIN)) },
    uEdgeR: { value: new Vector3(...neon(pal.glowR, GLOW_GAIN)) },
    uBoost: ctx.color(pal.boost),
    uKerb: ctx.color(kerbHex(pal)),
    uSun: ctx.color(pal.sun),
    uSkyTop: ctx.skyTop,
    uSkyHorizon: ctx.skyHorizon,
    uRoadSun: { value: roadSun },
    uTime: ctx.time,
    uMotion: ctx.motion,
    uNoise: ctx.noise,
  };
}

export function createRoadMaterials(ctx: SurfaceContext): RoadMaterials {
  const uniforms = roadUniforms(ctx);
  const make = (branch: boolean): ShaderMaterial => {
    const m = new ShaderMaterial({
      name: branch ? 'surface-road-branch' : 'surface-road',
      uniforms,
      defines: { ...ctx.defines, ROAD_BRANCH: branch ? '1.0' : '0.0' },
      vertexShader: ROAD_VERTEX,
      fragmentShader: ROAD_FRAGMENT,
      fog: true,
      polygonOffset: branch,
      polygonOffsetFactor: branch ? 1 : 0,
      polygonOffsetUnits: branch ? 2 : 0,
    });
    // Without the context attributes: no shoulders known, walls on both sides, no corners, no roof.
    Object.assign(m.defaultAttributeValues as Record<string, number[]>, { aCtx: [0, 0, 1, 1], aCtx2: [0, 0, 0, 0] });
    return m;
  };
  return { road: make(false), roadBranch: make(true) };
}
