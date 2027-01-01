/**
 * Item boxes as holographic prisms: one instanced draw call for all of them.
 *
 * The instance matrices are written once (the box's place and frame on the track); the spin, the
 * bob, the pop when a box is taken and the swell when it returns are all done in the vertex shader
 * from the time uniform and one small per-instance attribute:
 *
 *   aBox = (phase 0..1, hue 0..1, shown 0..1, bursting 0/1)
 *
 * The renderer only has to say which boxes are there: update() eases `shown` and uploads the
 * attribute on the frames where something changed.
 */
import { BoxGeometry, BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix3, Matrix4, ShaderMaterial, UniformsLib, UniformsUtils, Vector3 } from 'three';
import { makeFrame, type Frame, type TrackRuntime } from '@/core/track';
import type { SurfaceContext } from './context';
import { GLSL_COMMON } from './glsl';

/** Height of a box's centre above the road. */
export const BOX_HOVER = 1.15;
export const BOX_SIZE = 1.3;
/** Seconds for a box to swell back in, and to pop when taken. */
export const BOX_APPEAR = 0.4;
export const BOX_POP = 0.18;

const BOX_VERTEX = /* glsl */ `
attribute float aPart;
attribute vec4 aBox;
uniform highp float uTime;
uniform mat3 uTilt;
uniform float uHover;
varying vec2 vUv;
varying vec3 vNormalV;
varying vec3 vViewPos;
varying float vPart;
varying float vHue;
varying vec2 vState;
#include <common>
#include <fog_pars_vertex>
#define TAU 6.28318530718
void main() {
  float shown = aBox.z;
  float burst = aBox.w;
  // returning: swell past full size and settle; taken: blow up, then shrink to the ghost that
  // marks the empty place
  float scale = mix(shown * (1.0 + 0.45 * sin(shown * PI)), 0.8 + 0.2 * shown + 0.45 * sin((1.0 - shown) * PI), burst);
  float ang = TAU * fract(uTime * 0.25 + aBox.x);
  float bob = uHover + 0.14 * sin(TAU * (uTime * 0.35 + aBox.x));
  vec4 mvPosition;
  if (aPart < 0.5) {
    float c = cos(ang);
    float s = sin(ang);
    vec3 p = uTilt * position;
    p = vec3(c * p.x + s * p.z, p.y, c * p.z - s * p.x) * scale;
    vec3 n = uTilt * normal;
    n = vec3(c * n.x + s * n.z, n.y, c * n.z - s * n.x);
    mvPosition = modelViewMatrix * instanceMatrix * vec4(p + vec3(0.0, bob, 0.0), 1.0);
    vNormalV = normalMatrix * (mat3(instanceMatrix) * n);
  } else {
    // the glyph card: always square to the camera
    mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, bob, 0.0, 1.0);
    mvPosition.xy += position.xy * scale;
    vNormalV = vec3(0.0, 0.0, 1.0);
  }
  vUv = uv;
  vPart = aPart;
  vHue = aBox.y + uTime * 0.05;
  vState = vec2(shown, burst);
  vViewPos = mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const BOX_FRAGMENT = /* glsl */ `
uniform highp float uTime;
varying vec2 vUv;
varying vec3 vNormalV;
varying vec3 vViewPos;
varying float vPart;
varying float vHue;
varying vec2 vState;
#include <common>
#include <fog_pars_fragment>
${GLSL_COMMON}

void main() {
  vec3 tint = 0.5 + 0.5 * cos(TAU * (vHue + vec3(0.0, 0.33, 0.67)));
  vec3 col;
  float alpha;
  float ghost = 0.0;
  if (vPart < 0.5) {
    vec2 e = 0.5 - abs(vUv - 0.5);
    float ed = min(e.x, e.y);
    float edge = 1.0 - smoothstep(0.025, 0.09, ed);
    float soft = 1.0 - smoothstep(0.0, 0.5, ed);
    float glow = soft * soft * 0.5;
#if SURF_TIER >= 1
    // colours that shift with the angle of view, and scanlines drifting up
    float fres = 1.0 - abs(dot(normalize(vNormalV), normalize(-vViewPos)));
    tint = 0.5 + 0.5 * cos(TAU * (vHue + fres * 0.5 + vUv.y * 0.2 + vec3(0.0, 0.33, 0.67)));
    glow = (glow + fres * fres * 0.9) * (0.76 + 0.24 * sin(gl_FragCoord.y * 1.3 - TAU * uTime * 1.2));
#endif
    // the faces stay under the bloom threshold, front and back together; only the edges glow
    float k = edge * 2.0 + min(glow, 0.45);
    col = tint * k * 1.1 + vec3(edge * edge * 0.3);
    alpha = 0.42 + 0.45 * edge;
    // a taken box leaves a faint outline where it will return
    ghost = edge * 0.3;
  } else {
    // a question mark drawn as a distance field: hook, stem, dot
    vec2 p = vUv - 0.5;
    vec2 h = p - vec2(0.0, 0.13);
    // (in the open quarter of the hook: the distance to the arc's two ends, so the halo has no seam)
    float hook = (h.y >= 0.0 || h.x >= 0.0) ? abs(length(h) - 0.16) - 0.052 : min(length(h + vec2(0.16, 0.0)), length(h + vec2(0.0, 0.16))) - 0.052;
    vec2 st = abs(p - vec2(0.0, -0.09)) - vec2(0.052, 0.075);
    float stem = max(st.x, st.y);
    float dotD = length(p - vec2(0.0, -0.30)) - 0.064;
    float dist = min(min(hook, stem), dotD);
    float w = fwidth(dist) + 0.0005;
    float core = 1.0 - smoothstep(-w, w, dist);
    float halo = exp(-max(dist, 0.0) * 15.0) * (1.0 - smoothstep(0.3, 0.5, length(p)));
    col = vec3(core * 1.9) + tint * halo * 0.9;
    alpha = core * 0.9 + halo * 0.25;
  }
  float fade = mix(smoothstep(0.0, 0.3, vState.x), max(vState.x * vState.x, ghost), vState.y);
  // A box has to be found from 80 m, and must be a coloured prism, not a white blob, at 10 m: its
  // light is held back as it comes close.
  // All there from 7 m on, gone at 3 m, where it would fill the picture.
  float away = -vViewPos.z;
  fade *= smoothstep(3.0, 7.0, away);
  col *= fade * (0.6 + 0.4 * smoothstep(9.0, 34.0, away)) * (1.0 + 0.5 * vState.y * sin((1.0 - vState.x) * PI));
  gl_FragColor = vec4(col, alpha * fade);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/** Rotation that takes model axes (x right, y up, z back) to a track frame. */
export function frameBasis(f: Frame, out: Matrix4): Matrix4 {
  return out.set(f.r.x, f.n.x, -f.t.x, 0, f.r.y, f.n.y, -f.t.y, 0, f.r.z, f.n.z, -f.t.z, 0, 0, 0, 0, 1);
}

/** One box and its glyph card in one geometry; aPart is 0 on the shell and 1 on the card. */
export function createItemBoxGeometry(): BufferGeometry {
  const box = new BoxGeometry(BOX_SIZE, BOX_SIZE, BOX_SIZE);
  const bp = box.getAttribute('position').array as Float32Array;
  const bn = box.getAttribute('normal').array as Float32Array;
  const bu = box.getAttribute('uv').array as Float32Array;
  const bi = box.getIndex()!.array;
  const n = bp.length / 3;
  const positions = new Float32Array((n + 4) * 3);
  const normals = new Float32Array((n + 4) * 3);
  const uvs = new Float32Array((n + 4) * 2);
  const parts = new Float32Array(n + 4);
  positions.set(bp);
  normals.set(bn);
  uvs.set(bu);
  const h = 0.7;
  const corners = [-h, -h, h, -h, h, h, -h, h];
  for (let k = 0; k < 4; k++) {
    positions.set([corners[k * 2]!, corners[k * 2 + 1]!, 0], (n + k) * 3);
    normals.set([0, 0, 1], (n + k) * 3);
    uvs.set([corners[k * 2]! > 0 ? 1 : 0, corners[k * 2 + 1]! > 0 ? 1 : 0], (n + k) * 2);
    parts[n + k] = 1;
  }
  const indices = new Uint16Array(bi.length + 6);
  indices.set(bi);
  indices.set([n, n + 1, n + 2, n, n + 2, n + 3], bi.length);
  box.dispose();
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(positions, 3));
  g.setAttribute('normal', new BufferAttribute(normals, 3));
  g.setAttribute('uv', new BufferAttribute(uvs, 2));
  g.setAttribute('aPart', new BufferAttribute(parts, 1));
  g.setIndex(new BufferAttribute(indices, 1));
  return g;
}

export function createItemBoxMaterial(ctx: SurfaceContext): ShaderMaterial {
  // stand the cube on one corner: tip the diagonal (1,1,1) onto the up axis
  const tilt = new Matrix4().makeRotationAxis(new Vector3(1, 0, -1).normalize(), Math.atan(Math.SQRT2));
  return new ShaderMaterial({
    name: 'surface-item-box',
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), uTime: ctx.clock, uTilt: { value: new Matrix3().setFromMatrix4(tilt) }, uHover: { value: BOX_HOVER } },
    defines: { ...ctx.defines },
    vertexShader: BOX_VERTEX,
    fragmentShader: BOX_FRAGMENT,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: DoubleSide,
    fog: true,
    toneMapped: false,
  });
}

/**
 * Eases one box's `shown` value towards present (1) or taken (0). Returns the new value.
 * Exported for tests: the pop is quick, the return a little slower.
 */
export function stepShown(shown: number, present: boolean, dt: number): number {
  const step = Math.max(0, dt);
  return present ? Math.min(1, shown + step / BOX_APPEAR) : Math.max(0, shown - step / BOX_POP);
}

export interface BoxWorld {
  readonly time: number;
  readonly boxTimers: ArrayLike<number>;
}

export interface SurfaceItemBoxes {
  readonly group: Group;
  /** null on a track without item boxes. */
  readonly mesh: InstancedMesh | null;
  /** A box is there while its respawn timer is zero. */
  update(world: BoxWorld, dt: number): void;
  dispose(): void;
}

export function createSurfaceItemBoxes(track: TrackRuntime, ctx: SurfaceContext): SurfaceItemBoxes {
  const group = new Group();
  group.name = 'itemBoxes';
  const count = track.itemBoxes.length;
  if (count === 0) return { group, mesh: null, update() {}, dispose() {} };

  const geometry = createItemBoxGeometry();
  const material = createItemBoxMaterial(ctx);
  const state = new Float32Array(count * 4);
  const attribute = new InstancedBufferAttribute(state, 4);
  attribute.setUsage(DynamicDrawUsage);
  geometry.setAttribute('aBox', attribute);
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  const frame = makeFrame();
  const m = new Matrix4();
  track.itemBoxes.forEach((box, i) => {
    track.frameAt(box.ribbon, box.s, frame);
    frameBasis(frame, m).setPosition(frame.p.x + frame.r.x * box.d, frame.p.y + frame.r.y * box.d, frame.p.z + frame.r.z * box.d);
    mesh.setMatrixAt(i, m);
    state[i * 4] = (i * 0.37) % 1;
    state[i * 4 + 1] = (i * 0.13) % 1;
    state[i * 4 + 2] = 1;
    state[i * 4 + 3] = 0;
  });
  mesh.instanceMatrix.needsUpdate = true;
  group.add(mesh);

  return {
    group,
    mesh,
    update(world, dt) {
      let dirty = false;
      for (let i = 0; i < count; i++) {
        const present = !((world.boxTimers[i] ?? 0) > 0);
        const o = i * 4 + 2;
        const before = state[o]!;
        const after = stepShown(before, present, dt);
        const burst = present ? 0 : 1;
        if (after !== before || state[o + 1] !== burst) {
          state[o] = after;
          state[o + 1] = burst;
          dirty = true;
        }
      }
      if (dirty) attribute.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
