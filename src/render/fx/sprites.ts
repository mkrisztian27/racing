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
  /** Soft halo that reaches zero before the quad's edge. */
  glow: 0,
  disc: 1,
  /** Tapered capsule: fat head, pointed tail, white core, coloured skin. */
  streak: 2,
  /** Chunky four-point sparkle: white centre, coloured outline. */
  star: 3,
  /** Confetti paper: a rectangle that tumbles, flipping between its light and dark face. */
  square: 4,
  /** Bevelled chevron badge with a glow outline. */
  arrow: 5,
  /** Cut-gem shard: two facets and a bevel. */
  shard: 6,
  /** A fat ring of light. */
  ring: 7,
  smoke: 8,
  /** A fat forked arc along a stretched quad. */
  zap: 9,
  /** Hard-edged two-tone toon cloud. */
  puff: 10,
  /** Teardrop flame along a stretched quad, shaded as a round body: saturated skin, white-hot heart. */
  flame: 11,
  /** Sphere impostor: clear in the middle, bright at the rim, sliding hexagons, one gloss streak. */
  bubble: 12,
  /** A column of light along a stretched quad, with bands climbing it. */
  column: 13,
  /** A low wall of energy with a crackling crest. */
  wall: 14,
  /** A curled paper streamer along a stretched quad. */
  ribbon: 15,
  /** A hair of light along a stretched quad: soft across, fading to nothing at both ends. Wind, embers. */
  wisp: 16,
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
  /** 1 = swells from size0 to size1, then shrinks to nothing (toon puffs) instead of fading. */
  swell: number;
}

// Per-instance layout in the vertex buffer.
const I_STRIDE = 14; // pos 3, axis 3, colour 4, size, shape, add, rotation
// Per-particle layout in the simulation array.
const P_STRIDE = 24;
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
const P_SWELL = 23;

/** A sprite's size is capped at this share of its distance from the camera (see the vertex shader). */
export const NEAR_CAP = 0.2;

const VERTEX = /* glsl */ `
attribute vec3 iPos;
attribute vec3 iAxis;
attribute vec4 iColor;
attribute vec4 iParams;
varying vec2 vUv;
varying vec4 vColor;
varying vec3 vKind;
varying float vFlip;
void main() {
  vec2 corner = position.xy;
  vec4 mv = viewMatrix * vec4(iPos, 1.0);
  vFlip = 1.0;
  float keep = 1.0;
  // Nothing small fills the picture: a sprite is never wider than a share of its distance from
  // the camera (about a fifth of the screen height), so a burst on the player's own kart or a
  // spark flying past the lens stays a spark. Right at the lens it fades out instead.
  float depth = max(-mv.z, 0.0);
  float cap = max(depth, 0.5) * ${NEAR_CAP.toFixed(2)};
  float nearFade = smoothstep(0.7, 1.8, depth);
  if (dot(iAxis, iAxis) > 1e-8) {
    // Stretched: lie along the axis and turn about it to face the camera.
    vec3 axis = (viewMatrix * vec4(iAxis, 0.0)).xyz;
    float width = iParams.x;
    // Sparks and trails only (2 streak, 9 zap): beams, columns and walls keep their world size.
    if (abs(iParams.y - 2.0) < 0.5 || abs(iParams.y - 9.0) < 0.5) {
      width = min(width, cap * 0.5);
      // A spark thrown off a kart carries the kart's speed, and a streak as long as that speed is
      // a needle across the screen: a particle is never longer than a few times its width, nor
      // than a share of its distance. (Streaks drawn for one frame, flagged in w, keep their length.)
      float most = iParams.w > 0.5 ? cap * 8.0 : min(cap, width * 4.5);
      axis *= min(1.0, most / max(length(axis), 1e-4));
    }
    if (abs(iParams.y - 16.0) < 0.5) {
      // A hair of light: two pixels wide at least however far away, never fat, and as long as it
      // was thrown (within reason). It thins out before it reaches the speed bar along the bottom
      // of the screen.
      width = clamp(width, depth * 0.004, cap * 0.14);
      axis *= min(1.0, cap * 5.0 / max(length(axis), 1e-4));
      vec4 mid = projectionMatrix * mv;
      keep = smoothstep(-0.8, -0.62, mid.y / max(mid.w, 1e-4));
    }
    vec3 side = cross(axis, mv.xyz);
    side /= max(length(side), 1e-5);
    mv.xyz += axis * corner.y + side * corner.x * width;
    // A bubble is drawn as its near skin: in front of what it wraps, never cut by it.
    if (abs(iParams.y - 12.0) < 0.5) mv.xyz *= max(0.2, 1.0 - 1.3 / max(length(mv.xyz), 0.1));
  } else {
    float c = cos(iParams.w);
    float s = sin(iParams.w);
    float size = min(iParams.x, cap);
    if (abs(iParams.y - 4.0) < 0.5) {
      // Confetti that drifts right up to the camera must not become a wall of colour; and it
      // tumbles: the paper turns edge-on and shows its other face.
      size = min(size, -mv.z * 0.07);
      float turn = cos(iParams.w * 1.7);
      vFlip = turn;
      corner.x *= 0.22 + 0.78 * abs(turn);
    }
    // The rank badge stays readable however close or far the kart is.
    if (abs(iParams.y - 5.0) < 0.5) size = clamp(size, -mv.z * 0.04, -mv.z * 0.17);
    mv.xy += vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y) * size;
  }
  vUv = position.xy * 2.0;
  vColor = vec4(iColor.rgb, iColor.a * nearFade * keep);
  vKind = iParams.yzw;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uLight;
varying vec2 vUv;
varying vec4 vColor;
varying vec3 vKind;
varying float vFlip;

// Distance to the nearest edge of a hexagon grid (0 on an edge).
float hexEdge(vec2 p) {
  vec2 q = vec2(p.x * 1.1547, p.y + p.x * 0.57735);
  vec2 pi = floor(q);
  vec2 pf = fract(q);
  float v = mod(pi.x + pi.y, 3.0);
  float ca = step(1.0, v);
  float cb = step(2.0, v);
  vec2 ma = step(pf.xy, pf.yx);
  return dot(ma, 1.0 - pf.yx + ca * (pf.x + pf.y - 1.0) + cb * (pf.yx - 2.0 * pf.xy));
}

void main() {
  float shape = vKind.x;
  vec2 p = vUv;
  float r = length(p);
  float a = 0.0;      // how much of the pixel the shape covers
  float core = 0.0;   // > 0 white-hot (glowing styles only), < 0 shaded
  float white = 0.0;  // white whatever the style: highlights, sparkle centres
  float edge = 0.0;   // 0 inside … 1 on the rim: the skin darkens there
  float solid = 0.5;  // share of the coverage that hides what is behind it
  vec3 tint = vColor.rgb;
  if (shape < 0.5) {
    // Halo: gone by 90% of the radius, so the quad's edge never shows.
    float g = max(0.0, 1.0 - r / 0.9);
    a = g * g * (3.0 - 2.0 * g) * 0.8;
    core = g * g * g * 0.35 * (1.0 - uLight);
    solid = mix(0.12, 0.8, uLight);
    // On a pale world a halo is a pool of tinted shade, not a patch of white fog.
    tint = mix(tint, tint * 0.42, uLight);
    a *= mix(1.0, 0.55, uLight);
  } else if (shape < 1.5) {
    a = smoothstep(1.0, 0.9, r);
    core = smoothstep(0.6, 0.1, r);
    edge = smoothstep(0.55, 0.95, r);
  } else if (shape < 2.5) {
    float t = p.y * 0.5 + 0.5;
    float wp = sqrt(max(0.0, 1.0 - p.y * p.y)) * (0.4 + 0.6 * t);
    float x = abs(p.x) / max(wp, 1e-3);
    a = smoothstep(1.0, 0.6, x) * step(0.002, wp);
    core = smoothstep(0.55, 0.12, x);
    edge = smoothstep(0.35, 1.0, x);
  } else if (shape < 3.5) {
    vec2 q = abs(p);
    float d = pow(q.x, 0.62) + pow(q.y, 0.62);
    a = smoothstep(1.0, 0.92, d);
    white = smoothstep(0.62, 0.3, d) * 0.85;
    edge = smoothstep(0.82, 1.0, d);
    solid = 0.85;
  } else if (shape < 4.5) {
    a = step(abs(p.y), 0.6);
    // One face is in the light, the other in shade; a sheen runs across as it turns.
    core = vFlip > 0.0 ? 0.0 : -0.5;
    white = vFlip > 0.0 ? smoothstep(0.5, 0.0, abs(p.y - 0.25 + vFlip * 0.4)) * 0.35 : 0.0;
  } else if (shape < 5.5) {
    // Rank badge: one fat chevron with a lit upper bevel, a shaded lower one, a dark keyline
    // and a glow round it.
    float yc = p.y - (0.3 - abs(p.x) * 0.75);
    float dd = max(abs(yc) - 0.3, abs(p.x) - 0.82);
    float body = smoothstep(0.015, -0.015, dd);
    float key = smoothstep(0.11, 0.08, dd);
    float halo = smoothstep(0.42, 0.1, dd);
    a = max(key, halo * 0.5);
    float upper = smoothstep(-0.02, 0.02, yc - 0.06);
    white = body * upper * 0.55;
    edge = body * (1.0 - smoothstep(-0.16, -0.1, yc)) * 0.9;
    core = -(key - body);
    solid = 0.5 + 0.5 * key;
  } else if (shape < 6.5) {
    float dd = max(abs(p.x) + abs(p.y) * 0.62 - 0.74, abs(p.x) - 0.6);
    a = step(dd, 0.0);
    float facet = step(0.0, p.x * 0.8 + p.y * 0.35);
    white = (1.0 - facet) * 0.4 * step(dd, -0.12);
    edge = max(facet * 0.75, smoothstep(-0.12, -0.11, dd) * 0.35);
    solid = 0.9;
  } else if (shape < 7.5) {
    float d = abs(r - 0.76);
    a = 1.0 - smoothstep(0.15, 0.2, d);
    core = smoothstep(0.12, 0.0, d);
    edge = smoothstep(0.78, 0.96, r);
  } else if (shape < 8.5) {
    a = smoothstep(1.0, 0.45, r);
    core = -0.35 * smoothstep(0.3, -0.5, p.y);
    solid = 1.0;
  } else if (shape < 9.5) {
    // Zap: a fat arc with four kinks and one fork.
    float seg = (p.y * 0.5 + 0.5) * 4.0;
    // The seed is a whole number; rounding it keeps interpolation error out of the hash.
    float i = floor(seg) + floor(vKind.z + 0.5);
    float h0 = fract(i * 0.6180339) - 0.5;
    float h1 = fract((i + 1.0) * 0.6180339) - 0.5;
    float ends = 1.0 - p.y * p.y;
    float cx = mix(h0, h1, fract(seg)) * 1.2 * ends;
    float w = max(0.0, 1.0 - abs(p.x - cx) * 2.4);
    float lean = fract(floor(vKind.z + 0.5) * 0.37) > 0.5 ? 0.8 : -0.8;
    float w2 = max(0.0, 1.0 - abs(p.x - cx - (p.y - 0.05) * lean) * 3.4);
    w2 *= step(0.05, p.y) * (1.0 - smoothstep(0.45, 0.8, p.y));
    w = max(w, w2);
    a = smoothstep(0.0, 0.3, w) * sqrt(max(ends, 0.0));
    core = smoothstep(0.4, 0.8, w);
    edge = 1.0 - smoothstep(0.15, 0.5, w);
    solid = 0.6;
  } else if (shape < 10.5) {
    // Toon puff: a scalloped cloud, lit on top, with a hard-edged shadow underneath.
    float ang = atan(p.y, p.x);
    float lump = 0.84 + 0.1 * sin(ang * 5.0 + vKind.z * 3.0);
    a = smoothstep(lump, lump - 0.05, r);
    float term = p.y + 0.22 + 0.13 * sin(p.x * 6.5 + vKind.z);
    core = term < 0.0 ? -0.34 : 0.0;
    white = smoothstep(0.1, 0.12, term - 0.45 - 0.1 * sin(p.x * 5.0)) * 0.25;
    solid = 1.0;
  } else if (shape < 11.5) {
    // Flame: a teardrop with its round end on the nozzle (y = -1) and its point behind.
    float t = p.y * 0.5 + 0.5;
    float R = pow(max(t, 0.0), 0.4) * (1.0 - t) * 1.95;
    R *= 0.92 + 0.08 * sin(t * 17.0 - uTime * 42.0 + vKind.z);
    float x = abs(p.x) / max(R, 1e-3);
    a = smoothstep(1.0, 0.88, x) * step(0.004, R);
    // The white-hot heart: 40% of the width, and only the front of the flame.
    white = smoothstep(0.44, 0.3, x) * smoothstep(0.62, 0.3, t) * smoothstep(0.0, 0.07, t) * 0.92;
    // A paler sleeve round the heart with bands sliding back along it; the skin stays saturated.
    core = smoothstep(0.8, 0.42, x) * (0.42 + 0.2 * sin(t * 13.0 - uTime * 34.0 + vKind.z));
    edge = smoothstep(0.72, 1.0, x);
    solid = 0.8;
  } else if (shape < 12.5) {
    // Bubble: the near half of a sphere, seen straight on.
    float nz = sqrt(max(0.0, 1.0 - r * r));
    float fres = 1.0 - nz;
    vec2 s = p / (0.6 + nz) * 2.7 + vec2(uTime * 0.11, uTime * 0.07) + vKind.z;
    float line = smoothstep(0.09, 0.03, hexEdge(s));
    a = 0.07 + 0.9 * pow(fres, 1.5) + line * (0.1 + 0.32 * fres);
    // One hard gloss streak top-left, following the curve, and a dot below it.
    vec2 d = p - vec2(-0.46, 0.5);
    vec2 g = vec2(dot(d, vec2(0.735, 0.678)), dot(d, vec2(-0.678, 0.735)));
    float gloss = step(length(g * vec2(3.3, 11.0)), 1.0);
    gloss = max(gloss, step(length(p - vec2(-0.69, 0.16)), 0.055));
    white = max(gloss, line * 0.25);
    a = max(a, gloss * 0.9);
    core = pow(fres, 3.0) * 0.6;
    edge = smoothstep(0.93, 1.0, r) * 0.7;
    a *= smoothstep(1.0, 0.985, r);
    solid = 0.55;
  } else if (shape < 13.5) {
    float t = p.y * 0.5 + 0.5;
    float wp = mix(1.0, 0.5, t);
    float x = abs(p.x) / wp;
    a = smoothstep(1.0, 0.82, x) * smoothstep(0.0, 0.05, t) * smoothstep(1.0, 0.55, t);
    core = smoothstep(0.65, 0.1, x) * (0.6 + 0.4 * sin(t * 11.0 - uTime * 12.0 + vKind.z));
    edge = smoothstep(0.55, 1.0, x) * 0.8;
    solid = 0.45;
  } else if (shape < 14.5) {
    // Energy wall: bright at the road, a crackling crest that turns violet.
    float t = p.y * 0.5 + 0.5;
    float u = p.x * 2.2 + vKind.z * 1.7;
    float jag = abs(fract(u + uTime * 1.6) - 0.5) + abs(fract(u * 2.3 - uTime * 2.1) - 0.5) * 0.6;
    float top = 0.42 + 0.68 * jag;
    a = smoothstep(top, top - 0.1, t) * smoothstep(1.0, 0.8, abs(p.x));
    white = smoothstep(0.55, 0.05, t) * 0.75;
    tint = mix(tint, vec3(0.42, 0.14, 1.0), smoothstep(top - 0.42, top - 0.06, t));
    solid = 0.8;
  } else if (shape < 15.5) {
    // Streamer: a ribbon curling about the quad's axis; the back of each curl is in shade.
    float ph = p.y * 5.0 + vKind.z;
    float x = abs(p.x - 0.55 * sin(ph));
    a = smoothstep(0.42, 0.36, x) * smoothstep(1.0, 0.92, abs(p.y));
    core = cos(ph) > 0.0 ? 0.0 : -0.5;
    white = cos(ph) > 0.6 ? 0.25 : 0.0;
  } else {
    // Wisp: light only, no body. Soft across, and it fades in and out along its length.
    a = smoothstep(1.0, 0.25, abs(p.x)) * smoothstep(1.0, 0.3, abs(p.y));
    core = smoothstep(0.5, 0.0, abs(p.x)) * 0.6;
    solid = 0.0;
  }
  a *= vColor.a;
  float add = vKind.y;
  vec3 col = tint;
  // White-hot centre, saturated skin, darker rim: each sprite is a small lit body, not a smear.
  if (core >= 0.0) col = mix(col, vec3(1.0), core * add * mix(0.45, 0.28, uLight));
  else col *= 1.0 + core;
  col *= 1.0 - edge * mix(0.32, 0.5, uLight);
  col = mix(col, vec3(1.0), white);
  // Just under the glow threshold: one sprite never blooms by itself, a pile of them does a little.
  col = linearToOutputTexel(vec4(col * 0.94, 1.0)).rgb;
  // Two layers in one: the coloured body covers what is behind it ("solid"), the rest of its
  // light is added on top. On a pale world nearly everything covers, so green stays green on
  // white; paint (add = 0) always covers.
  float cover = mix(1.0, mix(solid, max(solid, 0.93), uLight), add);
  gl_FragColor = vec4(col * a, a * cover);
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
      uniforms: { uTime: { value: 0 }, uLight: { value: 0 } },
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

  /**
   * Sets what the shader needs to know about the frame: animation time, and how pale the world
   * is (0 = dark road, 1 = white deck) so glows keep their colour instead of clipping to white.
   */
  setFrame(time: number, light: number): void {
    this.material.uniforms.uTime!.value = time;
    this.material.uniforms.uLight!.value = light;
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
      style.shape === SHAPE.zap
        ? Math.floor(rand() * 40)
        : style.spin !== 0 || style.shape === SHAPE.puff || style.shape === SHAPE.ribbon
          ? rand() * 6.2832
          : 0;
    p[o + P_SPIN] = style.spin * (rand() < 0.5 ? -1 : 1);
    p[o + P_SWELL] = style.swell;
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
      if (p[o + P_SWELL]! > 0.5) {
        // Toon puff: pops up to full size, holds, then shrinks away to nothing. No fading.
        const age = 1 - left;
        const grow = Math.min(1, age / 0.35);
        const shrink = Math.min(1, left / 0.45);
        out[q + 9] = p[o + P_ALPHA]!;
        out[q + 10] =
          (p[o + P_SIZE0]! + (p[o + P_SIZE1]! - p[o + P_SIZE0]!) * grow * (2 - grow)) *
          shrink *
          (2 - shrink);
      } else {
        // Hold full strength, then fade over the last third of the life.
        out[q + 9] = p[o + P_ALPHA]! * Math.min(1, left * 3);
        out[q + 10] = p[o + P_SIZE1]! + (p[o + P_SIZE0]! - p[o + P_SIZE1]!) * left;
      }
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
    // rotation 1: "keep my length" (see the vertex shader)
    this.write(SHAPE.streak, x, y, z, ax, ay, az, width, color, alpha, add, 1);
  }

  /** Any stretched shape (flame, bubble, column, wall …) along a world-space axis, for this frame only. */
  shape(
    shape: number,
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
    seed = 0,
  ): void {
    this.write(shape, x, y, z, ax, ay, az, width, color, alpha, add, seed);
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
