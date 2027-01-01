/**
 * One draw call for everything small that glows: a fixed pool of particles plus "immediate"
 * sprites that are re-submitted every frame (entity glows, markers, trails' heads).
 *
 * Instanced camera-facing quads rather than GL points: points are clipped when their centre leaves
 * the screen and are capped at a small size on some phones, and a quad can also be stretched along
 * a world-space axis, which is what sparks, trails and beams need.
 *
 * Blending is premultiplied (ONE, ONE_MINUS_SRC_ALPHA) with a per-sprite "add" factor, so glowing
 * additive sparks and opaque confetti share the same material and the same draw call.
 */
import {
  CustomBlending,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';
import type { Rgb } from './palette';
import { rand } from './random';

export const SHAPE = {
  glow: 0,
  disc: 1,
  streak: 2,
  star: 3,
  square: 4,
  arrow: 5,
  shard: 6,
  ring: 7,
  smoke: 8,
  /** A jagged line along a stretched quad: electric arcs. */
  zap: 9,
  /** A soft-edged puff with a lit top, for cartoon dust and smoke. */
  puff: 10,
} as const;

/** How a kind of particle looks and moves. Styles are constants: spawning never allocates. */
export interface ParticleStyle {
  shape: number;
  /** 1 = additive glow, 0 = opaque paint (confetti, dust). */
  add: number;
  /** Seconds, varied by ±lifeVar (a fraction). */
  life: number;
  lifeVar: number;
  /** Size in metres at birth and at death. */
  size0: number;
  size1: number;
  alpha: number;
  /** Velocity lost per second (1/s). */
  drag: number;
  /** Acceleration along the emitter's DOWN direction, m/s². Negative floats upward. */
  gravity: number;
  /** Streak length = speed × stretch, metres. 0 = a camera-facing billboard. */
  stretch: number;
  /** Billboard spin, rad/s (random sign). */
  spin: number;
}

// Per-instance layout in the vertex buffer.
const I_STRIDE = 14; // pos 3, axis 3, colour 4, size, shape, add, rotation
// Per-particle layout in the simulation array.
const P_STRIDE = 23;
const P_POS = 0;
const P_VEL = 3;
const P_ACC = 6;
const P_LIFE = 9;
const P_MAXLIFE = 10;
const P_SIZE0 = 11;
const P_SIZE1 = 12;
const P_COLOR = 13;
const P_ALPHA = 16;
const P_SHAPE = 17;
const P_ADD = 18;
const P_DRAG = 19;
const P_STRETCH = 20;
const P_ROT = 21;
const P_SPIN = 22;

const VERTEX = /* glsl */ `
attribute vec3 iPos;
attribute vec3 iAxis;
attribute vec4 iColor;
attribute vec4 iParams;
varying vec2 vUv;
varying vec4 vColor;
varying vec3 vKind;
void main() {
  vec2 corner = position.xy;
  vec4 mv = viewMatrix * vec4(iPos, 1.0);
  if (dot(iAxis, iAxis) > 1e-8) {
    // Stretched: lie along the axis and turn about it to face the camera.
    vec3 axis = (viewMatrix * vec4(iAxis, 0.0)).xyz;
    vec3 side = cross(axis, mv.xyz);
    side /= max(length(side), 1e-5);
    mv.xyz += axis * corner.y + side * corner.x * iParams.x;
  } else {
    float c = cos(iParams.w);
    float s = sin(iParams.w);
    float size = iParams.x;
    // Confetti that drifts right up to the camera must not become a wall of colour.
    if (abs(iParams.y - 4.0) < 0.5) size = min(size, -mv.z * 0.07);
    // The rank badge stays small however close the kart is to the camera.
    if (abs(iParams.y - 5.0) < 0.5) size = min(size, -mv.z * 0.06);
    mv.xy += vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y) * size;
  }
  vUv = corner * 2.0;
  vColor = iColor;
  vKind = iParams.yzw;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
varying vec2 vUv;
varying vec4 vColor;
varying vec3 vKind;
void main() {
  float shape = vKind.x;
  float r = length(vUv);
  float a;
  float core = 0.0;
  if (shape < 0.5) {
    float g = max(0.0, 1.0 - r);
    a = g * sqrt(g);
    core = g * g * g;
  } else if (shape < 1.5) {
    a = smoothstep(1.0, 0.82, r);
    core = smoothstep(0.7, 0.1, r);
  } else if (shape < 2.5) {
    float w = max(0.0, 1.0 - abs(vUv.x));
    float l = max(0.0, 1.0 - vUv.y * vUv.y);
    a = w * l;
    core = smoothstep(0.6, 1.0, w) * l;
  } else if (shape < 3.5) {
    float ang = atan(vUv.x, vUv.y);
    float valley = abs(fract(ang * 0.7957747 + 0.5) - 0.5) * 2.0;
    float edge = mix(1.0, 0.42, valley);
    a = smoothstep(edge, edge - 0.1, r);
    core = smoothstep(0.5, 0.0, r) * 0.6;
  } else if (shape < 4.5) {
    a = 1.0;
  } else if (shape < 5.5) {
    // Rank badge: two stacked chevrons, with a dark keyline so it reads on any background.
    float y = vUv.y * 1.15;
    float c1 = abs(abs(vUv.x) * 0.95 + y - 0.55);
    float c2 = abs(abs(vUv.x) * 0.95 + y + 0.25);
    float d = min(c1, c2);
    float inside = step(abs(vUv.x), 0.8);
    a = smoothstep(0.34, 0.26, d) * inside;
    core = -1.0 + smoothstep(0.24, 0.16, d);
  } else if (shape < 6.5) {
    a = step(abs(vUv.x), (0.5 - vUv.y * 0.5) * 0.8);
  } else if (shape < 7.5) {
    a = 1.0 - smoothstep(0.0, 0.14, abs(r - 0.8));
    core = a * 0.4;
  } else if (shape < 8.5) {
    a = smoothstep(1.0, 0.25, r);
  } else if (shape < 9.5) {
    // Zap: five random kinks between the two ends of the quad.
    float seg = (vUv.y * 0.5 + 0.5) * 5.0;
    // The seed is a whole number; rounding it keeps interpolation error out of the hash.
    float i = floor(seg) + floor(vKind.z + 0.5);
    float h0 = fract(i * 0.6180339) - 0.5;
    float h1 = fract((i + 1.0) * 0.6180339) - 0.5;
    float ends = 1.0 - vUv.y * vUv.y;
    float cx = mix(h0, h1, fract(seg)) * 1.4 * ends;
    float w = max(0.0, 1.0 - abs(vUv.x - cx) * 4.0);
    a = w * sqrt(ends);
    core = smoothstep(0.45, 0.9, w);
  } else {
    // Puff: a round cloud, paler on top and shaded underneath.
    a = smoothstep(1.0, 0.3, r);
    core = -0.3 * smoothstep(0.5, -0.6, vUv.y);
  }
  a *= vColor.a;
  // White-hot centre, coloured fringe: the cheap half of a neon look. A negative core darkens
  // instead (keylines, the shaded side of a puff).
  vec3 col = core >= 0.0
    ? mix(vColor.rgb, vec3(1.0), core * vKind.y * 0.65)
    : vColor.rgb * (1.0 + core * 0.8);
  col = linearToOutputTexel(vec4(col, 1.0)).rgb;
  // Even a fully additive sprite covers a fifth of what is behind it: against a pale wall or a
  // bright sky pure addition would clip to white and vanish.
  gl_FragColor = vec4(col * a, a * (1.0 - vKind.y * 0.8));
}
`;

export class SpriteBatch {
  readonly mesh: Mesh;
  readonly particleCapacity: number;
  readonly capacity: number;

  private readonly particles: Float32Array;
  private readonly instances: Float32Array;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly geometry: InstancedBufferGeometry;
  private readonly material: ShaderMaterial;
  private cursor = 0;
  private written = 0;
  private alive = 0;
  // "Down" for the particles being spawned right now; set by the emitter from the local frame.
  private downX = 0;
  private downY = 0;
  private downZ = 0;

  constructor(particleCapacity: number, immediateCapacity: number) {
    this.particleCapacity = particleCapacity;
    this.capacity = particleCapacity + immediateCapacity;
    this.particles = new Float32Array(particleCapacity * P_STRIDE);
    this.instances = new Float32Array(this.capacity * I_STRIDE);

    const quad = new PlaneGeometry(1, 1);
    this.geometry = new InstancedBufferGeometry();
    this.geometry.setIndex(quad.getIndex());
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    this.buffer = new InstancedInterleavedBuffer(this.instances, I_STRIDE);
    this.buffer.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('iPos', new InterleavedBufferAttribute(this.buffer, 3, 0));
    this.geometry.setAttribute('iAxis', new InterleavedBufferAttribute(this.buffer, 3, 3));
    this.geometry.setAttribute('iColor', new InterleavedBufferAttribute(this.buffer, 4, 6));
    this.geometry.setAttribute('iParams', new InterleavedBufferAttribute(this.buffer, 4, 10));
    this.geometry.instanceCount = 0;

    this.material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: OneFactor,
      blendDstAlpha: OneMinusSrcAlphaFactor,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    // Instances live anywhere in the world; the quad's own bounds mean nothing.
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    this.mesh.visible = false;
    this.mesh.name = 'fx-sprites';
  }

  /** Particles alive after the last step(). */
  get aliveCount(): number {
    return this.alive;
  }

  /** Instances submitted for the current frame (particles + immediate sprites). */
  get drawnCount(): number {
    return this.written;
  }

  /**
   * Sets which way particles spawned from now on fall: pass the local UP (kart.up or the track
   * frame's normal). Gravity is never assumed to point along world -Y.
   */
  setUp(x: number, y: number, z: number): void {
    this.downX = -x;
    this.downY = -y;
    this.downZ = -z;
  }

  /** Adds a particle. When the pool is full the oldest slot is reused. */
  spawn(
    style: ParticleStyle,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: Rgb,
    scale = 1,
  ): void {
    const p = this.particles;
    const o = this.cursor * P_STRIDE;
    this.cursor = (this.cursor + 1) % this.particleCapacity;
    p[o + P_POS] = x;
    p[o + P_POS + 1] = y;
    p[o + P_POS + 2] = z;
    p[o + P_VEL] = vx;
    p[o + P_VEL + 1] = vy;
    p[o + P_VEL + 2] = vz;
    p[o + P_ACC] = this.downX * style.gravity;
    p[o + P_ACC + 1] = this.downY * style.gravity;
    p[o + P_ACC + 2] = this.downZ * style.gravity;
    const life = style.life * (1 + style.lifeVar * (rand() * 2 - 1));
    p[o + P_LIFE] = life;
    p[o + P_MAXLIFE] = life;
    p[o + P_SIZE0] = style.size0 * scale;
    p[o + P_SIZE1] = style.size1 * scale;
    p[o + P_COLOR] = color.r;
    p[o + P_COLOR + 1] = color.g;
    p[o + P_COLOR + 2] = color.b;
    p[o + P_ALPHA] = style.alpha;
    p[o + P_SHAPE] = style.shape;
    p[o + P_ADD] = style.add;
    p[o + P_DRAG] = style.drag;
    p[o + P_STRETCH] = style.stretch;
    // Arcs use the slot as a whole-number seed for their kinks.
    p[o + P_ROT] =
      style.shape === SHAPE.zap ? Math.floor(rand() * 40) : style.spin !== 0 ? rand() * 6.2832 : 0;
    p[o + P_SPIN] = style.spin * (rand() < 0.5 ? -1 : 1);
  }

  /**
   * Starts a frame: advances every particle by dt and writes the live ones to the vertex buffer.
   * Immediate sprites added afterwards are appended; call finish() once they are all in.
   */
  step(dt: number): void {
    const p = this.particles;
    const out = this.instances;
    let n = 0;
    for (let i = 0; i < this.particleCapacity; i++) {
      const o = i * P_STRIDE;
      let life = p[o + P_LIFE]!;
      if (life <= 0) continue;
      life -= dt;
      p[o + P_LIFE] = life;
      if (life <= 0) continue;

      const keep = Math.max(0, 1 - p[o + P_DRAG]! * dt);
      const vx = (p[o + P_VEL]! + p[o + P_ACC]! * dt) * keep;
      const vy = (p[o + P_VEL + 1]! + p[o + P_ACC + 1]! * dt) * keep;
      const vz = (p[o + P_VEL + 2]! + p[o + P_ACC + 2]! * dt) * keep;
      p[o + P_VEL] = vx;
      p[o + P_VEL + 1] = vy;
      p[o + P_VEL + 2] = vz;
      const x = (p[o + P_POS] = p[o + P_POS]! + vx * dt);
      const y = (p[o + P_POS + 1] = p[o + P_POS + 1]! + vy * dt);
      const z = (p[o + P_POS + 2] = p[o + P_POS + 2]! + vz * dt);
      const rot = (p[o + P_ROT] = p[o + P_ROT]! + p[o + P_SPIN]! * dt);

      const left = life / p[o + P_MAXLIFE]!;
      const q = n * I_STRIDE;
      out[q] = x;
      out[q + 1] = y;
      out[q + 2] = z;
      const stretch = p[o + P_STRETCH]!;
      out[q + 3] = vx * stretch;
      out[q + 4] = vy * stretch;
      out[q + 5] = vz * stretch;
      out[q + 6] = p[o + P_COLOR]!;
      out[q + 7] = p[o + P_COLOR + 1]!;
      out[q + 8] = p[o + P_COLOR + 2]!;
      // Hold full strength, then fade over the last third of the life.
      out[q + 9] = p[o + P_ALPHA]! * Math.min(1, left * 3);
      out[q + 10] = p[o + P_SIZE1]! + (p[o + P_SIZE0]! - p[o + P_SIZE1]!) * left;
      out[q + 11] = p[o + P_SHAPE]!;
      out[q + 12] = p[o + P_ADD]!;
      out[q + 13] = rot;
      n++;
    }
    this.alive = n;
    this.written = n;
  }

  /** A camera-facing sprite for this frame only. */
  sprite(
    shape: number,
    x: number,
    y: number,
    z: number,
    size: number,
    color: Rgb,
    alpha: number,
    add = 1,
    rotation = 0,
  ): void {
    this.write(shape, x, y, z, 0, 0, 0, size, color, alpha, add, rotation);
  }

  /** A sprite stretched along a world-space axis (its full length), for this frame only. */
  streak(
    x: number,
    y: number,
    z: number,
    ax: number,
    ay: number,
    az: number,
    width: number,
    color: Rgb,
    alpha: number,
    add = 1,
  ): void {
    this.write(SHAPE.streak, x, y, z, ax, ay, az, width, color, alpha, add, 0);
  }

  /** A jagged electric arc along a world-space axis (its full length); `seed` picks its kinks. */
  zap(
    x: number,
    y: number,
    z: number,
    ax: number,
    ay: number,
    az: number,
    width: number,
    color: Rgb,
    alpha: number,
    seed: number,
  ): void {
    this.write(SHAPE.zap, x, y, z, ax, ay, az, width, color, alpha, 1, seed);
  }

  private write(
    shape: number,
    x: number,
    y: number,
    z: number,
    ax: number,
    ay: number,
    az: number,
    size: number,
    color: Rgb,
    alpha: number,
    add: number,
    rotation: number,
  ): void {
    if (this.written >= this.capacity) return;
    const out = this.instances;
    const q = this.written++ * I_STRIDE;
    out[q] = x;
    out[q + 1] = y;
    out[q + 2] = z;
    out[q + 3] = ax;
    out[q + 4] = ay;
    out[q + 5] = az;
    out[q + 6] = color.r;
    out[q + 7] = color.g;
    out[q + 8] = color.b;
    out[q + 9] = alpha;
    out[q + 10] = size;
    out[q + 11] = shape;
    out[q + 12] = add;
    out[q + 13] = rotation;
  }

  /** Ends a frame: uploads only what was written. */
  finish(): void {
    this.geometry.instanceCount = this.written;
    this.mesh.visible = this.written > 0;
    if (this.written > 0) {
      this.buffer.clearUpdateRanges();
      this.buffer.addUpdateRange(0, this.written * I_STRIDE);
      this.buffer.needsUpdate = true;
    }
  }

  /** Kills every particle (race restart). */
  clear(): void {
    this.particles.fill(0);
    this.alive = 0;
    this.written = 0;
    this.finish();
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
