/**
 * Flat rings drawn ON a surface: shock pulses, comet markers, dust rings, shockwaves. One draw
 * call. Every ring carries its own surface normal, so a ring on the ceiling of a ring station or
 * on a banked wall lies as flat as one on level ground.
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

const I_STRIDE = 16; // centre 3, normal 3, colour 4, radius, inner, dashes, rotation, fill, wobble
const R_STRIDE = 20;
const R_POS = 0;
const R_NORMAL = 3;
const R_LIFE = 6;
const R_MAXLIFE = 7;
const R_RADIUS0 = 8;
const R_RADIUS1 = 9;
const R_WIDTH0 = 10;
const R_WIDTH1 = 11;
const R_COLOR = 12;
const R_ALPHA = 15;
const R_DASHES = 16;
const R_SPIN = 17;
const R_FILL = 18;
const R_WOBBLE = 19;

/** The quad is a little larger than the ring so the outer glow is not clipped. */
const MARGIN = 1.3;

const VERTEX = /* glsl */ `
attribute vec3 iCenter;
attribute vec3 iNormal;
attribute vec4 iColor;
attribute vec4 iParams;
attribute vec2 iFill;
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vParams;
varying vec2 vFill;
void main() {
  vec3 n = normalize(iNormal);
  // Any direction that is not parallel to the normal will do: it only fixes where dashes start.
  vec3 ref = abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 tx = normalize(cross(ref, n));
  vec3 tz = cross(n, tx);
  float reach = iParams.x * ${MARGIN.toFixed(1)} * 2.0;
  // Lifted a hand's width so it does not fight the road for depth.
  vec3 world = iCenter + (tx * position.x + tz * position.y) * reach + n * 0.09;
  vUv = position.xy * 2.0 * ${MARGIN.toFixed(1)};
  vColor = iColor;
  vParams = iParams;
  vFill = iFill;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform float uLight;
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vParams;
varying vec2 vFill;
void main() {
  float r = length(vUv);
  float ang = atan(vUv.y, vUv.x);
  // Wobble: the band ripples in and out round the circle, like a shockwave through jelly.
  r += vFill.y * (sin(ang * 7.0 + vParams.w * 3.0) * 0.6 + sin(ang * 13.0 - vParams.w * 5.0) * 0.4);
  float inner = vParams.y;
  float mid = (1.0 + inner) * 0.5;
  float half_w = max((1.0 - inner) * 0.5, 0.002);
  float dist = abs(r - mid) / half_w;
  float band = 1.0 - smoothstep(0.8, 1.0, dist);
  // A dark keyline hugging the band on both sides: the ring keeps its colour on a white deck.
  float key = (1.0 - smoothstep(1.25, 1.5, dist)) - band;
  float halo = max(0.0, 1.0 - abs(r - mid) / (half_w * 3.0 + 0.04));
  float glow = halo * halo * 0.22 * (1.0 - 0.85 * uLight);
  float dashes = 1.0;
  if (vParams.z > 0.5) {
    float dash = abs(fract((ang + vParams.w) * vParams.z * 0.1591549) - 0.5) * 2.0;
    dashes = smoothstep(0.3, 0.42, dash);
  }
  band *= dashes;
  key *= dashes;
  glow *= dashes;
  float fill = max(vFill.x, 0.0) * (1.0 - smoothstep(inner - 0.05, inner, r));
  // The band is shaded like a tube lying on the road: pale along its crown, deeper at its lips.
  float crown = sqrt(max(0.0, 1.0 - dist * dist));
  // Saturated and under the glow threshold: a ring is a mark on the road, not a lamp.
  vec3 tube = mix(vColor.rgb * 0.55, vColor.rgb * 0.96 + vec3(0.03), crown * crown);
  vec3 col = linearToOutputTexel(vec4(tube, 1.0)).rgb;
  vec3 soft = linearToOutputTexel(vec4(vColor.rgb * 0.9, 1.0)).rgb;
  vec3 dark = linearToOutputTexel(vec4(vColor.rgb * 0.16, 1.0)).rgb;
  float keyA = key * mix(0.3, 0.7, uLight);
  float alpha = vColor.a;
  vec3 rgb = col * band + soft * (glow + fill) + dark * keyA;
  float cover = band * mix(0.6, 0.95, uLight) + fill * mix(0.4, 0.8, uLight) + keyA;
  // A negative fill is a pool of light instead of a ring: brightest in the middle, gone well
  // before the quad's edge. On a pale world it becomes a pool of tinted shade.
  if (vFill.x < 0.0) {
    float pool = max(0.0, 1.0 - r / 0.9);
    float a = -vFill.x * pool * pool;
    rgb = mix(soft, dark * 2.2, uLight) * a;
    cover = a * uLight * 0.7;
  }
  gl_FragColor = vec4(rgb * alpha, min(cover, 1.0) * alpha);
}
`;

export interface RingSample {
  center: [number, number, number];
  normal: [number, number, number];
  radius: number;
}

export class RingBatch {
  readonly mesh: Mesh;
  readonly timedCapacity: number;
  readonly capacity: number;

  private readonly rings: Float32Array;
  private readonly instances: Float32Array;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly geometry: InstancedBufferGeometry;
  private readonly material: ShaderMaterial;
  private cursor = 0;
  private written = 0;
  private alive = 0;

  constructor(timedCapacity: number, immediateCapacity: number) {
    this.timedCapacity = timedCapacity;
    this.capacity = timedCapacity + immediateCapacity;
    this.rings = new Float32Array(timedCapacity * R_STRIDE);
    this.instances = new Float32Array(this.capacity * I_STRIDE);

    const quad = new PlaneGeometry(1, 1);
    this.geometry = new InstancedBufferGeometry();
    this.geometry.setIndex(quad.getIndex());
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    this.buffer = new InstancedInterleavedBuffer(this.instances, I_STRIDE);
    this.buffer.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('iCenter', new InterleavedBufferAttribute(this.buffer, 3, 0));
    this.geometry.setAttribute('iNormal', new InterleavedBufferAttribute(this.buffer, 3, 3));
    this.geometry.setAttribute('iColor', new InterleavedBufferAttribute(this.buffer, 4, 6));
    this.geometry.setAttribute('iParams', new InterleavedBufferAttribute(this.buffer, 4, 10));
    this.geometry.setAttribute('iFill', new InterleavedBufferAttribute(this.buffer, 2, 14));
    this.geometry.instanceCount = 0;

    this.material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uLight: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: OneFactor,
      blendDstAlpha: OneMinusSrcAlphaFactor,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
    this.mesh.name = 'fx-rings';
  }

  get aliveCount(): number {
    return this.alive;
  }

  /** How pale the world is (0 dark road … 1 white deck): rings cover more and glow less on pale ground. */
  setLight(light: number): void {
    this.material.uniforms.uLight!.value = light;
  }

  get drawnCount(): number {
    return this.written;
  }

  /**
   * A ring that grows (or shrinks) from radius r0 to r1 over `life` seconds and fades out.
   * `width` is the band thickness in metres at birth and death; `dashes` 0 = solid.
   */
  spawn(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    r0: number,
    r1: number,
    width0: number,
    width1: number,
    life: number,
    color: Rgb,
    alpha = 1,
    dashes = 0,
    spin = 0,
    fill = 0,
    wobble = 0,
  ): void {
    const a = this.rings;
    const o = this.cursor * R_STRIDE;
    this.cursor = (this.cursor + 1) % this.timedCapacity;
    a[o + R_POS] = x;
    a[o + R_POS + 1] = y;
    a[o + R_POS + 2] = z;
    a[o + R_NORMAL] = nx;
    a[o + R_NORMAL + 1] = ny;
    a[o + R_NORMAL + 2] = nz;
    a[o + R_LIFE] = life;
    a[o + R_MAXLIFE] = life;
    a[o + R_RADIUS0] = r0;
    a[o + R_RADIUS1] = r1;
    a[o + R_WIDTH0] = width0;
    a[o + R_WIDTH1] = width1;
    a[o + R_COLOR] = color.r;
    a[o + R_COLOR + 1] = color.g;
    a[o + R_COLOR + 2] = color.b;
    a[o + R_ALPHA] = alpha;
    a[o + R_DASHES] = dashes;
    a[o + R_SPIN] = spin;
    a[o + R_FILL] = fill;
    a[o + R_WOBBLE] = wobble;
  }

  /** Starts a frame: advances the timed rings and writes the live ones. */
  step(dt: number): void {
    const a = this.rings;
    this.written = 0;
    let n = 0;
    for (let i = 0; i < this.timedCapacity; i++) {
      const o = i * R_STRIDE;
      let life = a[o + R_LIFE]!;
      if (life <= 0) continue;
      life -= dt;
      a[o + R_LIFE] = life;
      if (life <= 0) continue;
      const age = 1 - life / a[o + R_MAXLIFE]!;
      // Ease out: fast at first, settling at the final radius.
      const k = 1 - (1 - age) * (1 - age);
      const radius = a[o + R_RADIUS0]! + (a[o + R_RADIUS1]! - a[o + R_RADIUS0]!) * k;
      const width = a[o + R_WIDTH0]! + (a[o + R_WIDTH1]! - a[o + R_WIDTH0]!) * k;
      this.write(
        a[o + R_POS]!,
        a[o + R_POS + 1]!,
        a[o + R_POS + 2]!,
        a[o + R_NORMAL]!,
        a[o + R_NORMAL + 1]!,
        a[o + R_NORMAL + 2]!,
        radius,
        width,
        a[o + R_COLOR]!,
        a[o + R_COLOR + 1]!,
        a[o + R_COLOR + 2]!,
        a[o + R_ALPHA]! * Math.min(1, (1 - age) * 2.5),
        a[o + R_DASHES]!,
        a[o + R_SPIN]! * age * a[o + R_MAXLIFE]!,
        a[o + R_FILL]! * (1 - age),
        a[o + R_WOBBLE]!,
      );
      n++;
    }
    this.alive = n;
  }

  /** A ring for this frame only (entity markers that follow the simulation exactly). */
  ring(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    radius: number,
    width: number,
    color: Rgb,
    alpha: number,
    dashes = 0,
    rotation = 0,
    fill = 0,
    wobble = 0,
  ): void {
    this.write(
      x,
      y,
      z,
      nx,
      ny,
      nz,
      radius,
      width,
      color.r,
      color.g,
      color.b,
      alpha,
      dashes,
      rotation,
      fill,
      wobble,
    );
  }

  private write(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    radius: number,
    width: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
    dashes: number,
    rotation: number,
    fill: number,
    wobble: number,
  ): void {
    if (this.written >= this.capacity || radius <= 0.001) return;
    const out = this.instances;
    const q = this.written++ * I_STRIDE;
    out[q] = x;
    out[q + 1] = y;
    out[q + 2] = z;
    out[q + 3] = nx;
    out[q + 4] = ny;
    out[q + 5] = nz;
    out[q + 6] = r;
    out[q + 7] = g;
    out[q + 8] = b;
    out[q + 9] = alpha;
    out[q + 10] = radius;
    out[q + 11] = Math.max(0, 1 - width / radius);
    out[q + 12] = dashes;
    out[q + 13] = rotation;
    out[q + 14] = fill;
    // The shader works in units of the radius.
    out[q + 15] = wobble / radius;
  }

  /** Reads back a submitted ring's centre and normal (tests and debugging). */
  peek(index: number): RingSample | null {
    if (index < 0 || index >= this.written) return null;
    const q = index * I_STRIDE;
    const o = this.instances;
    return {
      center: [o[q]!, o[q + 1]!, o[q + 2]!],
      normal: [o[q + 3]!, o[q + 4]!, o[q + 5]!],
      radius: o[q + 10]!,
    };
  }

  finish(): void {
    this.geometry.instanceCount = this.written;
    this.mesh.visible = this.written > 0;
    if (this.written > 0) {
      this.buffer.clearUpdateRanges();
      this.buffer.addUpdateRange(0, this.written * I_STRIDE);
      this.buffer.needsUpdate = true;
    }
  }

  clear(): void {
    this.rings.fill(0);
    this.alive = 0;
    this.written = 0;
    this.finish();
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
