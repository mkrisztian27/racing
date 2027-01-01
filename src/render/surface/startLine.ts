/**
 * The start line: a grid of light projected on the road over the starting places and, where
 * nothing else spans the road there, a holographic chequered banner under the gantry. One or two
 * small meshes, placed with the track frame like everything else.
 */
import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, ShaderMaterial, UniformsLib, UniformsUtils } from 'three';
import { wrapDelta } from '@/core/math';
import { makeFrame, type TrackRuntime } from '@/core/track';
import type { SurfaceContext } from './context';
import { GLSL_COMMON } from './glsl';

/** The banner hangs between these heights above the road (the gantry beam starts at 7 m). */
export const BANNER_LOW = 4.9;
export const BANNER_HIGH = 6.9;

const BANNER_VERTEX = /* glsl */ `
varying vec2 vUv;
#include <common>
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const BANNER_FRAGMENT = /* glsl */ `
uniform vec3 uLine;
uniform vec3 uGlowL;
uniform vec3 uGlowR;
uniform vec2 uCells;
uniform highp float uTime;
uniform float uMotion;
varying vec2 vUv;
#include <common>
#include <fog_pars_fragment>
${GLSL_COMMON}

void main() {
  vec2 uv = vUv;
  uv.y += 0.035 * sin(TAU * (uv.x * 2.0 - uTime * 0.3));
  vec2 c = uv * uCells;
  vec2 cw = fwidth(c) + 0.0005;
  vec2 sq = smoothstep(-cw, cw, sin(c * PI)) * 2.0 - 1.0;
  float chk = 0.5 + 0.5 * sq.x * sq.y;
  vec3 tint = mix(uGlowL, uGlowR, uv.x);
  float k = 1.0;
#if SURF_TIER >= 1
  k = 0.8 + 0.2 * sin(gl_FragCoord.y * 1.5 - TAU * uTime * 0.9);
  k *= 1.0 + 0.9 * tail(fract(uv.x - uTime * 0.22));
  k *= mix(1.0, 0.93 + 0.07 * sin(TAU * uTime * 2.0), uMotion);
#endif
  float fade = smoothstep(0.0, 0.1, vUv.y) * smoothstep(0.0, 0.04, 1.0 - vUv.y) * smoothstep(0.0, 0.02, vUv.x) * smoothstep(0.0, 0.02, 1.0 - vUv.x);
  float rim = 1.0 - smoothstep(0.0, 0.12, min(vUv.y, 1.0 - vUv.y));
  vec3 col = (mix(uLine, tint, 0.25) * chk * 0.8 + tint * (0.25 + 0.7 * rim)) * k * fade;
  gl_FragColor = vec4(col, (0.16 + 0.38 * chk) * fade);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const GRID_VERTEX = /* glsl */ `
attribute vec4 aGrid;
varying vec4 vGrid;
#include <common>
#include <fog_pars_vertex>
void main() {
  vGrid = aGrid;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

// vGrid = (d, metres behind the line, half-width, length of the grid)
const GRID_FRAGMENT = /* glsl */ `
uniform vec3 uGlowL;
uniform vec3 uGlowR;
uniform highp float uTime;
varying vec4 vGrid;
#include <common>
#include <fog_pars_fragment>
${GLSL_COMMON}

void main() {
  float d = vGrid.x;
  float a = vGrid.y;
  float wd = fwidth(d) + 0.0005;
  float wa = fwidth(a) + 0.0005;
  float lines = max(line(abs(fract(d * 0.5) - 0.5) * 2.0, 0.05, wd), line(abs(fract(a * 0.5) - 0.5) * 2.0, 0.05, wa));
  float fade = (1.0 - smoothstep(vGrid.w * 0.55, vGrid.w, a)) * (1.0 - smoothstep(vGrid.z - 1.2, vGrid.z - 0.7, abs(d))) * (1.0 - smoothstep(0.6, 2.0, wa));
  // a wave of light rolling towards the line
  float sweep = tail(1.0 - fract(a / 18.0 + uTime * 0.45));
  vec3 tint = mix(uGlowL, uGlowR, 0.5 + 0.5 * d / max(vGrid.z, 1.0));
  gl_FragColor = vec4(tint * (lines * (0.13 + 0.45 * sweep) + 0.05 * sweep) * fade, 0.0);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export interface StartLine {
  readonly group: Group;
  dispose(): void;
}

/** How far behind the line the projected grid reaches: past the last starting place. */
export function gridLength(track: TrackRuntime): number {
  const length = track.ribbons[0]?.length ?? 0;
  let reach = 12;
  for (const slot of track.grid) reach = Math.max(reach, wrapDelta(track.startS - slot.s, length || 1) + 5);
  return Math.min(90, reach);
}

export interface StartLineOptions {
  /**
   * Hang the chequered banner over the line. Off by default: every world's scenery builds its own
   * arch or gantry over the start, and a banner would hang in the middle of it.
   */
  banner?: boolean;
}

export function createStartLine(track: TrackRuntime, ctx: SurfaceContext, options: StartLineOptions = {}): StartLine {
  const group = new Group();
  group.name = 'startLine';
  const withBanner = options.banner === true;
  const pal = ctx.palette;
  const f = track.frameAt(0, track.startS, makeFrame());
  const at = (d: number, h: number): [number, number, number] => [f.p.x + f.r.x * d + f.n.x * h, f.p.y + f.r.y * d + f.n.y * h, f.p.z + f.r.z * d + f.n.z * h];

  // banner
  const left = -(f.halfWidth + f.shoulderL + 1.2);
  const right = f.halfWidth + f.shoulderR + 1.2;
  const banner = new BufferGeometry();
  banner.setAttribute('position', new BufferAttribute(new Float32Array([...at(left, BANNER_LOW), ...at(right, BANNER_LOW), ...at(right, BANNER_HIGH), ...at(left, BANNER_HIGH)]), 3));
  banner.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  banner.setIndex([0, 1, 2, 0, 2, 3]);
  const rows = 4;
  const cells = Math.max(8, Math.round(((right - left) / (BANNER_HIGH - BANNER_LOW)) * rows));
  const fog = () => UniformsUtils.clone(UniformsLib.fog);
  const bannerMaterial = new ShaderMaterial({
    name: 'surface-banner',
    uniforms: { ...fog(), uLine: ctx.color(pal.line), uGlowL: ctx.color(pal.glowL), uGlowR: ctx.color(pal.glowR), uCells: { value: [cells, rows] }, uTime: ctx.time, uMotion: ctx.motion },
    defines: { ...ctx.defines },
    vertexShader: BANNER_VERTEX,
    fragmentShader: BANNER_FRAGMENT,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: DoubleSide,
    fog: true,
    toneMapped: false,
  });
  const bannerMesh = new Mesh(banner, bannerMaterial);
  bannerMesh.matrixAutoUpdate = false;
  bannerMesh.renderOrder = 7;

  // projected grid: a strip that follows the road back from the line
  const length = gridLength(track);
  const steps = Math.max(1, Math.ceil(length / 2));
  const positions = new Float32Array((steps + 1) * 2 * 3);
  const grid = new Float32Array((steps + 1) * 2 * 4);
  const indices: number[] = [];
  const g = makeFrame();
  for (let k = 0; k <= steps; k++) {
    const a = (k / steps) * length;
    track.frameAt(0, track.startS - a, g);
    const hw = g.halfWidth;
    for (let side = 0; side < 2; side++) {
      const d = side === 0 ? -hw : hw;
      const o = k * 2 + side;
      positions.set([g.p.x + g.r.x * d + g.n.x * 0.07, g.p.y + g.r.y * d + g.n.y * 0.07, g.p.z + g.r.z * d + g.n.z * 0.07], o * 3);
      grid.set([d, a, hw, length], o * 4);
    }
    if (k < steps) indices.push(k * 2, k * 2 + 1, k * 2 + 3, k * 2, k * 2 + 3, k * 2 + 2);
  }
  const gridGeometry = new BufferGeometry();
  gridGeometry.setAttribute('position', new BufferAttribute(positions, 3));
  gridGeometry.setAttribute('aGrid', new BufferAttribute(grid, 4));
  gridGeometry.setIndex(indices);
  const gridMaterial = new ShaderMaterial({
    name: 'surface-start-grid',
    uniforms: { ...fog(), uGlowL: ctx.color(pal.glowL), uGlowR: ctx.color(pal.glowR), uTime: ctx.time },
    defines: { ...ctx.defines },
    vertexShader: GRID_VERTEX,
    fragmentShader: GRID_FRAGMENT,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: DoubleSide,
    fog: true,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const gridMesh = new Mesh(gridGeometry, gridMaterial);
  gridMesh.matrixAutoUpdate = false;
  gridMesh.renderOrder = 1;
  group.add(gridMesh);
  if (withBanner) group.add(bannerMesh);

  return {
    group,
    dispose() {
      banner.dispose();
      bannerMaterial.dispose();
      gridGeometry.dispose();
      gridMaterial.dispose();
    },
  };
}
