/**
 * Everything bolted to the road that is part of the merged track meshes: the lit body (walls,
 * tunnel shells, the slab under the road, pillars, gantries), the neon strips and kerbs, the glass
 * tube and the paint. Drop-in replacements for body / neon / glass / decal of track/materials.ts:
 * the same attributes (position, color, and normal on the body), plus one optional attribute,
 * aQuad, the corner coordinates (0..1, 0..1) the mesh builder already stores for every quad.
 *
 * Lighting is done in view space: "up" is the camera's up, exactly where the scene's own lights
 * are aimed, so nothing here ever reads world +Y.
 */
import { AdditiveBlending, DoubleSide, ShaderMaterial, UniformsLib, UniformsUtils, Vector3, type IUniform } from 'three';
import { linear } from '../core/palette';
import { STRIP_HALF, kerbHex } from '../track/ribbonGeometry';
import { GLOW_GAIN, type SurfaceContext } from './context';
import { GLSL_COMMON } from './glsl';

const STRUCT_VERTEX = /* glsl */ `
attribute vec4 aQuad;
varying vec3 vCol;
varying vec4 vQuad;
varying vec3 vViewPos;
varying vec3 vNormalV;
#include <common>
#include <fog_pars_vertex>
void main() {
  vCol = color;
  vQuad = aQuad;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vViewPos = mvPosition.xyz;
  vNormalV = normalMatrix * normal;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const BODY_FRAGMENT = /* glsl */ `
uniform vec3 uHemiSky;
uniform vec3 uHemiGround;
uniform vec3 uSun;
uniform vec3 uSunView;
uniform vec3 uGlowL;
uniform vec3 uGlowR;
uniform vec3 uMoss;
uniform float uHemiK;
uniform float uSunK;
uniform highp float uTime;
uniform float uMotion;
uniform sampler2D uNoise;
varying vec3 vCol;
varying vec4 vQuad;
varying vec3 vViewPos;
varying vec3 vNormalV;
#include <common>
#include <fog_pars_fragment>
${GLSL_COMMON}

// What the quad is part of travels in vQuad.z (QUAD in track/ribbonGeometry.ts), one more number
// about it in vQuad.w. Every part is drawn in the quad's own coordinates (u the way you race, v up
// the face or across the ceiling), so it is the same on the flat and inside the ring.
void main() {
  vec3 N = normalize(vNormalV);
  if (!gl_FrontFacing) N = -N;
  // the scene's hemisphere and sun, aimed along the camera's up
  vec3 light = mix(uHemiGround, uHemiSky, 0.5 + 0.5 * N.y) * uHemiK + uSun * (uSunK * max(dot(N, uSunView), 0.0));
  vec3 base = vCol;
  vec3 emit = vec3(0.0);
  vec2 q = vQuad.xy;
  vec2 qw = fwidth(q) + 0.0005;
  // (u counts on from quad to quad along a tunnel's shell: the joints sit at whole numbers)
  vec2 qe = 0.5 - abs(vec2(fract(q.x), q.y) - 0.5);
  float hasQuad = step(0.001, qw.x + qw.y);
  float detail = (1.0 - smoothstep(0.1, 0.45, max(qw.x, qw.y))) * hasQuad;
  float kind = vQuad.z;
  float isWall = step(0.5, kind) * (1.0 - step(1.5, kind));
  // (a barrier on the right of the road carries a quarter more: it stands under the other neon)
  vec3 capGlow = mix(uGlowL, uGlowR, step(1.12, kind));
  float isShell = step(1.5, kind);
  float isCeiling = step(2.5, kind);
  float isShellWall = isShell - isCeiling;
  float vv = q.y;
  vec3 glow = mix(uGlowL, uGlowR, 0.5);
  // shadow gathered in corners: it scales the light, never what glows
  float ao = 1.0;

  // every quad is a panel: a dark joint at both ends (faint on the barrier, whose real joints
  // come every few spans, and absent in the shell, which has its own tiles)
  float joint = line(qe.x, 0.018, qw.x);
#if SURF_THEME == 2
  // (nothing grown has a panel joint every span)
  joint *= 1.0 - isWall;
#endif
  base *= 1.0 - (0.55 - 0.3 * isWall) * joint * detail * (1.0 - isShell);

  // ---- barrier: segments with a joint and a coupling between them, a cap under the neon, feet --
  float segU = vQuad.w + q.x * 0.25;
  float segE = (0.5 - abs(segU - 0.5)) * 8.0;
  float sw = qw.x * 2.0;
  float gap = 1.0 - smoothstep(0.045, 0.045 + sw, segE);
  float coupling = 1.0 - smoothstep(0.26, 0.26 + sw, segE);
  float footAt = max(1.0 - smoothstep(0.62, 0.62 + sw, segE), 1.0 - smoothstep(0.4, 0.4 + sw, abs(segU - 0.5) * 8.0));
  float foot = footAt * (1.0 - smoothstep(0.2, 0.2 + qw.y, vv));
  float footTop = footAt * line(abs(vv - 0.2), 0.022, qw.y);
  float cap = smoothstep(0.84 - qw.y, 0.84, vv);
  float capShade = line(abs(vv - 0.8), 0.03, qw.y);
  float nearK = 1.0 - smoothstep(0.02, 0.2, sw);
  vec3 barrier = base * (1.0 + 0.4 * coupling * nearK) * (1.0 - 0.8 * gap * nearK);
  barrier = mix(barrier, base * 0.5, foot * nearK);
  barrier *= 1.0 + 0.5 * footTop * nearK + 0.32 * cap - 0.45 * capShade * (1.0 - cap);
  // (a skirt of shadow where the barrier meets the road)
  barrier *= 0.72 + 0.28 * smoothstep(0.0, 0.14, vv);
  // metres along the barrier's segment, in spans: what grows on it wanders on from span to span
  float segM = vQuad.w * 4.0 + q.x;
  float barrierShade = barrier.g / max(base.g, 0.001);
  base = mix(base, barrier, isWall);

  // ---- tunnel shell ---------------------------------------------------------------------------
  float span = abs(vQuad.w);
  float sideR = mix(step(0.0, vQuad.w), step(0.5, vv), isCeiling);
  vec3 sideGlow = mix(uGlowL, uGlowR, sideR);
  // walls: metres above the foot of the face; ceiling: metres to the nearer wall
  float hM = vv * span;
  float hW = qw.y * span;
  float toWall = min(vv, 1.0 - vv) * span;
  // ceiling: metres to the centre line of the nearer light strip (they hang at the quarter points)
  float ds = abs(abs(vv - 0.5) - 0.25) * span;
#if SURF_THEME == 2
  // living rock: bedding planes that wander, an undercut under each ledge, cracks, moss at the
  // foot and on the ledges, and a broken seam of light running through the wall
  float along = q.x * 0.7853981634;
  float across = mix(hM, vv * span, isCeiling);
  // (the barrier reads the same noise in its own coordinates)
  vec2 nc = mix(vec2(segM * 0.23, vv * 0.21), vec2(q.x * 0.25, across * 0.12), isShell);
  #if SURF_TIER >= 1
    vec4 rn = texture(uNoise, nc);
    float bed = across + 0.7 * (rn.r - 0.5) + 0.3 * sin(along) + 0.12 * sin(along * 3.0 + 1.3);
    float strata = 0.5 + 0.5 * sin(bed * 4.4);
  #else
    // no texture: level beds, twice as fine and barely bent, so the rock is banded and never marbled
    vec4 rn = vec4(0.5 + 0.3 * sin(along * 2.0 + across * 0.8), 0.5, 0.5 + 0.4 * sin(along * 5.0 - across * 1.3), 0.5 + 0.4 * sin(along * 3.0 + across * 0.9));
    float bed = across + 0.1 * sin(along) + 0.04 * sin(along * 3.0 + 1.3);
    float strata = 0.5 + 0.5 * sin(bed * 8.8);
  #endif
  float ledge = smoothstep(0.72, 0.96, fract(bed * 0.7));
  vec3 rock = vCol * (0.55 + 0.6 * strata * strata) * (1.0 - 0.5 * ledge) * (0.75 + 0.5 * rn.a);
  vec3 roof = vCol * (0.45 + 0.8 * rn.a) * (0.8 + 0.3 * rn.r);
  rock = mix(rock, roof, isCeiling);
  rock *= 1.0 - 0.6 * (1.0 - smoothstep(0.015, 0.06, rn.g)) * detail;
  float moss = max(1.0 - smoothstep(0.2, 1.2, hM + 1.1 * (rn.r - 0.5)), smoothstep(0.45, 0.7, fract(bed * 0.7)) * (1.0 - ledge) * smoothstep(0.42, 0.58, rn.r));
  moss = mix(moss, smoothstep(0.5, 0.78, rn.r), isCeiling);
  // (soft in the dark upper rock, where hard flecks of it read as confetti)
  rock = mix(rock, uMoss * (0.5 + 0.9 * rn.b), moss * mix(0.75, 0.4, smoothstep(0.3, 0.9, mix(vv, 1.0, isCeiling))));
  float seamAt = span * 0.5 + (0.16 * span + 0.5 * isCeiling) * (sin(along) + 0.45 * sin(along * 3.0 + 1.3)) + 0.9 * (rn.r - 0.5);
  float seamD = abs(across - seamAt);
  float breathe = mix(0.8, 0.62 + 0.38 * sin(TAU * (uTime * 0.2 + q.x * 0.125)), uMotion);
  float broken = smoothstep(0.22, 0.42, rn.a);
  vec3 seamCol = mix(sideGlow, mix(uGlowL, uGlowR, 0.5 + 0.5 * sin(along)), isCeiling);
  // (the rim of a cave mouth is narrow rock: the seam only glints in it, the light there is moss and crystal)
  float seamK = 0.25 + 0.75 * smoothstep(1.6, 2.6, span);
  emit += seamCol * (line(seamD, 0.035, hW) * 0.8 * broken + exp(-seamD * 2.4) * 0.13) * breathe * seamK * isShell * hasQuad;
  // uneven patches of moss that gives its own light, a few metres across, mostly high up where
  // the rock is dark
  #if SURF_TIER >= 1
    float glowPatch = smoothstep(0.6, 0.74, rn.b) * smoothstep(0.4, 0.62, rn.a) * smoothstep(0.2, 0.7, mix(vv, 1.0, isCeiling));
    emit += mix(seamCol, uMoss * 4.0, 0.45) * glowPatch * (0.16 + 0.2 * rn.r) * breathe * isShell * hasQuad;
  #endif
  // the barrier is grown, not built: bark and stone, moss along its top under the light
  vec3 bark = mix(vec3(0.02, 0.046, 0.068), vec3(0.036, 0.105, 0.07), rn.a) * (0.75 + 0.5 * rn.r) * barrierShade;
  float mossTop = smoothstep(0.66, 0.84, vv + 0.3 * (rn.r - 0.5)) * smoothstep(0.3, 0.55, rn.b);
  bark = mix(bark, uMoss * (0.5 + 0.9 * rn.b), mossTop * 0.8);
  base = mix(base, bark, isWall);
  base = mix(base, rock, isShell);
  // the rock darkens to a quarter on its way up, so wall and roof meet in the dark
  ao *= mix(1.0, mix(1.0, 0.25, smoothstep(0.2, 1.0, mix(vv, 1.0, isCeiling))) * (0.8 + 0.2 * smoothstep(0.0, 0.5, mix(hM, 1.0, isCeiling))), isShell);
#else
  // a built tunnel: tiled walls over a dark skirting, a band of light in the wall at kart height,
  // and a lid whose light strips sit in recesses
  vec2 tc = vec2(q.x * TILE_ALONG, max(hM - 0.86, 0.0) / TILE_UP);
  vec2 tf = 0.5 - abs(fract(tc) - 0.5);
  vec2 tw = vec2(qw.x * TILE_ALONG, hW / TILE_UP);
  float grout = max(line(tf.x, 0.03, tw.x), line(tf.y, 0.04, tw.y));
  float tone = mod(floor(tc.x) + floor(tc.y), 2.0);
  float glaze = smoothstep(0.1, 0.5, fract(tc.y)) * (1.0 - smoothstep(0.15, 0.6, max(tw.x, tw.y)));
  vec3 tiles = vCol * (0.8 + 0.16 * tone + 0.12 * glaze) * (1.0 - 0.55 * grout * detail);
  float skirt = 1.0 - smoothstep(0.5, 0.5 + hW, hM);
  float bead = line(abs(hM - 0.86), 0.03, hW);
  float lightBand = band(0.58, 0.78, hM, hW);
  vec3 shellWall = mix(tiles, vCol * 0.36, max(skirt, 1.0 - smoothstep(0.86, 0.86 + hW, hM)));
  shellWall *= 1.0 + 0.35 * bead;
  float run = 0.78;
  #if SURF_TIER >= 2
    run = 0.62 + 0.4 * tail(fract(q.x - uTime * 1.5)) * uMotion;
  #endif
  // the lid: a recess round each strip, dark at its rim and lit from inside, and panels between
  float recess = 1.0 - smoothstep(RECESS, RECESS + hW, ds);
  float rim = line(abs(ds - RECESS - 0.07), 0.05, hW);
  float seam = line(abs(vv - 0.5) * span, 0.03, hW) + line(qe.x, 0.01, qw.x);
  vec3 lid = vCol * (0.78 - 0.5 * recess + 0.22 * rim) * (1.0 - 0.5 * min(seam, 1.0) * detail * (1.0 - recess));
  base = mix(base, mix(shellWall, lid, isCeiling), isShell);
  emit += sideGlow * lightBand * run * isShellWall * hasQuad;
  // light spilt up the wall from the band, and along the lid from each recess
  emit += sideGlow * isShellWall * 0.09 * exp(-max(hM - 0.78, 0.0) * 0.9) * step(0.78, hM) * hasQuad;
  emit += sideGlow * isCeiling * (0.2 * recess + 0.16 * (1.0 - recess) * exp(-max(ds - RECESS, 0.0) * 1.3)) * hasQuad;
  // shadow in the corners where lid and walls meet, and under the skirting
  float corner = mix(span - hM, toWall, isCeiling);
  ao *= mix(1.0, (0.42 + 0.58 * smoothstep(0.0, 1.5, corner)) * (0.75 + 0.25 * smoothstep(0.0, 0.4, mix(hM, 1.0, isCeiling))), isShell);
#endif

#if SURF_TIER >= 1
  // an inset plate with a lighter frame on the barrier
  #if SURF_THEME == 2
    // the light above soaks into the top of the barrier, and a vein of it wanders along the
    // face, pulsing slowly
    emit += capGlow * isWall * vv * vv * 0.16 * hasQuad;
    float veinAt = 0.5 + 0.1 * sin(TAU * segM * 0.5) + 0.045 * sin(TAU * segM * 1.5 + 1.0);
    float vein = line(abs(vv - veinAt), 0.024, qw.y) * isWall;
    float pulse = mix(0.8, 0.6 + 0.4 * sin(TAU * (uTime * 0.15 - segM * 0.25)), uMotion);
    emit += capGlow * vein * 0.35 * pulse * detail * (1.0 - coupling);
  #else
    float plate = smoothstep(0.05, 0.05 + qw.x, qe.x) * smoothstep(0.24, 0.24 + qw.y, vv) * (1.0 - smoothstep(0.74, 0.74 + qw.y, vv));
    base *= mix(1.0, 0.8 + 0.2 * (1.0 - plate) + 0.08 * plate * vv, detail * isWall);
    // the neon cap lights the top of the barrier
    emit += glow * isWall * vv * vv * 0.22 * hasQuad;
    // a light slit along it
    float slit = line(abs(vv - 0.5), 0.03, qw.y) * isWall;
    float flow = 0.5;
    #if SURF_TIER >= 2
      flow = 0.3 + 1.0 * tail(fract(q.x - uTime * 1.5)) * mix(0.4, 1.0, uMotion);
    #endif
    emit += glow * slit * flow * detail * smoothstep(0.04, 0.10, qe.x) * (1.0 - coupling);
  #endif
  // a sheen at grazing angles so pillars and gantries read as solid, polished things
  float sheen = 1.0 - abs(dot(N, normalize(-vViewPos)));
  emit += uHemiSky * sheen * sheen * sheen * 0.10 * (1.0 - isShell);
#endif

  // the lit surface stays under the bloom threshold; only the light on it may pass
  gl_FragColor = vec4(min(min(base * light * ao * RECIPROCAL_PI, vec3(0.95)) + emit, vec3(2.5)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const NEON_FRAGMENT = /* glsl */ `
uniform vec3 uKerb;
uniform highp float uTime;
uniform float uMotion;
varying vec3 vCol;
varying vec4 vQuad;
#include <common>
#include <fog_pars_fragment>
${GLSL_COMMON}

void main() {
  vec3 c = vCol;
  vec2 q = vQuad.xy;
  float hasQuad = step(0.00001, fwidth(q.x) + fwidth(q.y));
  // warning kerbs throb: the coloured blocks swell while the white ones hold
  float isKerb = 1.0 - step(0.04, distance(vCol, uKerb));
  float throb = 0.5 + 0.5 * sin(TAU * uTime * 1.2);
  c *= mix(1.0, mix(0.85, 0.45 + 0.7 * throb * throb, uMotion), isKerb);
#if SURF_TIER >= 1
  // a hot core down the middle of every strip, and a current running along it
  float core = 1.0 - abs(q.y * 2.0 - 1.0);
  float flow = tail(fract(q.x - uTime * 1.5));
  // (never brighter than the colour the builder wrote: that one is held at the neon luma limit)
  c *= mix(1.0, min(1.0, (0.74 + 0.36 * core * core) * (0.92 + 0.2 * flow * uMotion)), hasQuad * (1.0 - isKerb));
#endif
  // The neon along a barrier is clamped by a dark coupling at every segment joint, so the barrier
  // reads as lengths bolted together; far away the couplings melt into one unbroken ribbon.
  float onBarrier = step(0.5, vQuad.z) * (1.0 - step(1.5, vQuad.z));
  float sw = fwidth(q.x) * 2.0;
  float segE = (0.5 - abs(vQuad.w + q.x * 0.25 - 0.5)) * 8.0;
  float coupling = (1.0 - smoothstep(0.17, 0.17 + sw, segE)) * (1.0 - smoothstep(0.08, 0.3, sw));
  c *= 1.0 - 0.9 * coupling * onBarrier;
  // Close to, the cap is a light fitting and not a band of colour: each of its three faces is a
  // lit lens between dark bezels, brightest down its middle. Far away it is one ribbon again.
  float wy = fwidth(q.y);
  float close = (1.0 - smoothstep(0.015, 0.09, wy)) * onBarrier;
  float lens = 1.0 - abs(q.y * 2.0 - 1.0);
  float bezel = 1.0 - smoothstep(0.1, 0.1 + wy * 2.0, lens);
  c *= mix(1.0, (0.5 + 0.5 * smoothstep(0.2, 0.75, lens)) * (1.0 - 0.8 * bezel), close);
#if SURF_THEME == 2
  // grown light: it swells and thins along the barrier (three swells to a segment)
  c *= 1.0 - 0.2 * onBarrier * (0.5 + 0.5 * sin(TAU * (vQuad.w * 4.0 + q.x) * 0.75));
#endif
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const GLASS_FRAGMENT = /* glsl */ `
uniform vec3 uSunView;
uniform highp float uTime;
uniform float uOpacity;
varying vec3 vCol;
varying vec4 vQuad;
varying vec3 vViewPos;
#include <common>
#include <fog_pars_fragment>
${GLSL_COMMON}

void main() {
  // Clear glass: what is behind it (the stars, the ring) is the picture. The glass itself shows
  // only as the fine seams between its panes, as a tint where a pane is seen edge-on, and as the
  // highlights that slide over it.
  vec2 q = vQuad.xy;
  float hasQuad = step(0.00001, fwidth(q.x) + fwidth(q.y));
  float seam = line(0.5 - abs(q.y - 0.5), 0.012, fwidth(q.y) + 0.0005) * hasQuad;
  float a = uOpacity + 0.05 * seam;
#if SURF_TIER >= 1
  vec3 V = normalize(-vViewPos);
  vec3 N = normalize(cross(dFdx(vViewPos), dFdy(vViewPos)));
  float fres = 1.0 - abs(dot(N, V));
  fres *= fres;
  fres *= fres;
  vec3 dl = reflect(-V, N) - uSunView;
  float spec = exp(-(dl.x * dl.x * 30.0 + dl.y * dl.y * 30.0));
  float sweep = tail(fract(q.x * 0.5 + q.y * 0.5 - uTime * 0.35)) * hasQuad;
  a += 0.085 * fres + 0.10 * spec + 0.012 * sweep;
#endif
  gl_FragColor = vec4(vCol * a * 1.7, 1.0);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const DECAL_FRAGMENT = /* glsl */ `
uniform highp float uTime;
varying vec3 vCol;
#include <common>
#include <fog_pars_fragment>
${GLSL_COMMON}

void main() {
  // paint projected by light: a slow shimmer and faint scanlines
  float k = 0.92 + 0.14 * sin(TAU * uTime * 0.4);
#if SURF_TIER >= 1
  k *= 0.9 + 0.1 * sin(gl_FragCoord.y * 1.57);
#endif
  gl_FragColor = vec4(vCol * k, 1.0);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export interface StructureMaterials {
  body: ShaderMaterial;
  neon: ShaderMaterial;
  glass: ShaderMaterial;
  decal: ShaderMaterial;
}

function withQuadDefault(m: ShaderMaterial): ShaderMaterial {
  // Without aQuad every panel effect switches itself off and the material is plain shaded colour.
  Object.assign(m.defaultAttributeValues as Record<string, number[]>, { aQuad: [0.5, 0.5, 0, 0] });
  return m;
}

export function createStructureMaterials(ctx: SurfaceContext): StructureMaterials {
  const pal = ctx.palette;
  const fog = (): Record<string, IUniform> => UniformsUtils.clone(UniformsLib.fog);
  const lin = (hex: number, gain = 1): IUniform<Vector3> => ({ value: new Vector3(...linear(hex, gain)) });
  const defines = { ...ctx.defines };

  const body = withQuadDefault(
    new ShaderMaterial({
      name: 'surface-body',
      uniforms: {
        ...fog(),
        uHemiSky: ctx.color(pal.hemiSky),
        uHemiGround: ctx.color(pal.hemiGround),
        uSun: ctx.color(pal.sun),
        uSunView: ctx.sunView,
        uGlowL: ctx.color(pal.glowL),
        uGlowR: ctx.color(pal.glowR),
        uMoss: ctx.color(pal.shoulder),
        uHemiK: { value: pal.hemiIntensity },
        uSunK: { value: pal.sunIntensity },
        uTime: ctx.time,
        uMotion: ctx.motion,
        uNoise: ctx.noise,
      },
      // megacity: glazed tiles a metre long; the station: plates the length of a span
      defines: { ...defines, TILE_ALONG: ctx.theme === 'megacity' ? '2.0' : '1.0', TILE_UP: ctx.theme === 'megacity' ? '0.8' : '1.3', RECESS: (STRIP_HALF + 0.3).toFixed(2) },
      vertexShader: STRUCT_VERTEX,
      fragmentShader: BODY_FRAGMENT,
      vertexColors: true,
      side: DoubleSide,
      fog: true,
    }),
  );
  const neon = withQuadDefault(
    new ShaderMaterial({
      name: 'surface-neon',
      uniforms: { ...fog(), uKerb: lin(kerbHex(pal), GLOW_GAIN), uTime: ctx.time, uMotion: ctx.motion },
      defines,
      vertexShader: STRUCT_VERTEX,
      fragmentShader: NEON_FRAGMENT,
      vertexColors: true,
      side: DoubleSide,
      fog: true,
      toneMapped: false,
    }),
  );
  const glass = withQuadDefault(
    new ShaderMaterial({
      name: 'surface-glass',
      uniforms: { ...fog(), uSunView: ctx.sunView, uTime: ctx.time, uOpacity: { value: 0.012 } },
      defines,
      vertexShader: STRUCT_VERTEX,
      fragmentShader: GLASS_FRAGMENT,
      vertexColors: true,
      side: DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: true,
      toneMapped: false,
    }),
  );
  const decal = withQuadDefault(
    new ShaderMaterial({
      name: 'surface-decal',
      uniforms: { ...fog(), uTime: ctx.time },
      defines,
      vertexShader: STRUCT_VERTEX,
      fragmentShader: DECAL_FRAGMENT,
      vertexColors: true,
      fog: true,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  return { body, neon, glass, decal };
}
