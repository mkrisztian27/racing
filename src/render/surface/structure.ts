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
import { TUNNEL_SHADE } from '../track/ribbonGeometry';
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
uniform vec3 uWall;
uniform vec3 uTunnel;
uniform vec3 uGlowL;
uniform vec3 uGlowR;
uniform float uHemiK;
uniform float uSunK;
uniform highp float uTime;
uniform float uMotion;
varying vec3 vCol;
varying vec4 vQuad;
varying vec3 vViewPos;
varying vec3 vNormalV;
#include <common>
#include <fog_pars_fragment>
${GLSL_COMMON}

void main() {
  vec3 N = normalize(vNormalV);
  if (!gl_FrontFacing) N = -N;
  // the scene's hemisphere and sun, aimed along the camera's up
  vec3 light = mix(uHemiGround, uHemiSky, 0.5 + 0.5 * N.y) * uHemiK + uSun * (uSunK * max(dot(N, uSunView), 0.0));
  vec3 base = vCol;
  vec3 emit = vec3(0.0);
  vec2 q = vQuad.xy;
  vec2 qw = fwidth(q) + 0.0005;
  vec2 qe = 0.5 - abs(q - 0.5);
  float hasQuad = step(0.001, qw.x + qw.y);
  float detail = (1.0 - smoothstep(0.1, 0.45, max(qw.x, qw.y))) * hasQuad;
  float isWall = 1.0 - step(0.02, distance(vCol, uWall));
  float isTunnel = 1.0 - step(0.02, distance(vCol, uTunnel));
  // up the face: the builder writes v from the foot of a wall to its top (ribbonGeometry.ts, facing),
  // so this holds on a wall seen from any side, the far side of the ring included
  float vv = q.y;
  vec3 glow = mix(uGlowL, uGlowR, 0.5);

  // every quad is a panel: a dark joint at both ends
  float joint = line(qe.x, 0.018 + 0.03 * isTunnel, qw.x);
  base *= 1.0 - 0.55 * joint * detail;
#if SURF_TIER >= 1
  // an inset plate with a lighter frame
  float plate = smoothstep(0.05, 0.05 + qw.x, qe.x) * smoothstep(0.12, 0.12 + qw.y, qe.y);
  base *= mix(1.0, 0.72 + 0.28 * (1.0 - plate) + 0.10 * plate * vv, detail * (isWall + isTunnel));
  // the neon cap lights the top of the wall
  emit += glow * isWall * vv * vv * 0.22 * hasQuad;
  // a light slit along the wall, and light strips along the tunnel that streak past
  float slit = line(abs(vv - 0.42), 0.035, qw.y) * isWall + line(abs(vv - 0.5), 0.02, qw.y) * isTunnel;
  float run = 0.55;
  #if SURF_TIER >= 2
    run = 0.3 + 1.1 * tail(fract(q.x - uTime * 1.5)) * mix(0.4, 1.0, uMotion);
  #endif
  emit += glow * slit * run * detail * smoothstep(0.04, 0.10, qe.x);
  // a sheen at grazing angles so pillars and gantries read as solid, polished things
  float rim = 1.0 - abs(dot(N, normalize(-vViewPos)));
  emit += uHemiSky * rim * rim * rim * 0.10;
#endif

  // the lit surface stays under the bloom threshold; only the light on it may pass
  gl_FragColor = vec4(min(min(base * light * RECIPROCAL_PI, vec3(0.95)) + emit, vec3(2.5)), 1.0);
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
  // (flat: exactly as faint as the plain additive glass this replaces)
  float a = uOpacity * 0.6;
#if SURF_TIER >= 1
  vec3 V = normalize(-vViewPos);
  vec3 N = normalize(cross(dFdx(vViewPos), dFdy(vViewPos)));
  float fres = 1.0 - abs(dot(N, V));
  // a highlight that slides over the panes as the camera moves, and one that sweeps by itself
  vec3 dl = reflect(-V, N) - uSunView;
  float spec = exp(-(dl.x * dl.x * 22.0 + dl.y * dl.y * 22.0));
  vec2 q = vQuad.xy;
  float hasQuad = step(0.00001, fwidth(q.x) + fwidth(q.y));
  float sweep = tail(fract(q.x * 0.5 + q.y * 0.5 - uTime * 0.35)) * hasQuad;
  float frame = line(0.5 - abs(q.y - 0.5), 0.03, fwidth(q.y) + 0.0005) * hasQuad;
  a = uOpacity * 0.6 + 0.08 * fres * fres + 0.10 * spec + 0.03 * sweep + 0.07 * frame;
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
        uWall: lin(pal.wall),
        uTunnel: lin(pal.tunnel, TUNNEL_SHADE),
        uGlowL: ctx.color(pal.glowL),
        uGlowR: ctx.color(pal.glowR),
        uHemiK: { value: pal.hemiIntensity },
        uSunK: { value: pal.sunIntensity },
        uTime: ctx.time,
        uMotion: ctx.motion,
      },
      defines,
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
      uniforms: { ...fog(), uKerb: lin(pal.kerb, GLOW_GAIN), uTime: ctx.time, uMotion: ctx.motion },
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
      uniforms: { ...fog(), uSunView: ctx.sunView, uTime: ctx.time, uOpacity: { value: 0.09 } },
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
