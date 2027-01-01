/**
 * The full-screen layer: boost vignette and speed lines, warp tunnel streaks, and the brief flash
 * of a comet impact. One quad drawn straight in clip space, and only while something is showing.
 */
import {
  Color,
  CustomBlending,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  ShaderMaterial,
  Vector4,
} from 'three';
import type { Rgb } from './palette';

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform vec4 uFlash;
uniform vec3 uTint;
uniform float uVignette;
uniform float uLines;
uniform float uWarp;
uniform float uTime;
uniform float uAspect;
uniform float uLight;
varying vec2 vUv;

float hash(float n) {
  return fract(sin(n * 127.1) * 43758.5453);
}

// Needles of light flying outward: each is pointed at both ends and has its own length,
// thickness and speed. "cells" = how many around the circle, "reach" = where they start.
float needles(vec2 p, float cells, float speed, float reach, float seed) {
  float r = length(p);
  float turn = atan(p.y, p.x) * 0.1591549 + 0.5;
  float cell = floor(turn * cells);
  float h = hash(cell + seed);
  float h2 = hash(cell + 71.0 + seed);
  float h3 = hash(cell + 13.0 + seed);
  float across = abs(fract(turn * cells) - 0.5) * 2.0;
  // Short and thin: a dash of 8 to 20% of the screen height, a few pixels across.
  float len = 0.08 + 0.12 * h3;
  float head = reach + fract(h2 + uTime * speed * (0.6 + h)) * 1.4;
  float along = (r - head + len) / len;
  float taper = sin(clamp(along, 0.0, 1.0) * 3.14159);
  float width = (0.035 + 0.07 * h) * taper;
  return step(0.62, h) * step(0.0, along) * step(along, 1.0) * smoothstep(width, width * 0.3, across);
}

void main() {
  vec2 p = vUv;
  p.x *= uAspect;
  float r = length(p) / length(vec2(uAspect, 1.0));
  // Lines and tints keep out of the middle of the screen: that is where the road and the kart are.
  float middle = length(vUv);
  float corners = smoothstep(0.62, 1.12, r);
  // Strengths are applied after the output transform, so 0.3 means "30% brighter on screen".
  vec3 tint = linearToOutputTexel(vec4(uTint, 1.0)).rgb;
  // The full-strength hue: a dim orange added to a dark road is brown, a bright one is gold.
  vec3 vivid = tint / max(max(tint.r, tint.g), max(tint.b, 0.001));
  vec3 col = vivid * corners * corners * uVignette * 0.32;
  float lines = 0.0;
  // The outer third of the screen only, measured along both axes: the middle belongs to the road,
  // the kart and the karts ahead.
  float outer = smoothstep(0.64, 0.8, max(abs(vUv.x), abs(vUv.y) * 0.96));
  if (uLines > 0.003) {
    float s = needles(p, 96.0, 1.6, 0.5, 0.0) + needles(p * 1.13, 64.0, 2.2, 0.55, 37.0) * 0.8;
    lines += s * uLines * outer;
  }
  if (uWarp > 0.003) {
    float s = needles(p, 80.0, 2.6, 0.4, 5.0) + needles(p * 1.31, 110.0, 3.4, 0.45, 19.0) * 0.8;
    lines += s * uWarp * smoothstep(0.5, 0.7, max(abs(vUv.x), abs(vUv.y) * 0.96));
    col += vivid * corners * uWarp * 0.2;
  }
  lines = min(lines, 1.0);
  // Each dash is the effect's own colour, never white, and stays under the glow threshold. On a
  // pale world it is a deeper shade of that colour, so it reads against a white deck.
  col += mix(vivid * 0.62, vivid * 0.4, uLight) * lines;
  // However many effects pile up, the layer never adds more than this: the kart stays visible.
  col = min(col, vec3(0.8));
  col += linearToOutputTexel(vec4(uFlash.rgb, 1.0)).rgb * uFlash.a * (0.3 + 0.7 * smoothstep(0.25, 0.9, middle));
  // On a pale world light added to white is invisible: there the dashes cover what is behind
  // them, so they stay the effect's colour.
  gl_FragColor = vec4(col, lines * mix(0.25, 0.95, uLight));
}
`;

export class ScreenOverlay {
  readonly mesh: Mesh;
  private readonly geometry: PlaneGeometry;
  private readonly material: ShaderMaterial;
  private readonly flash = new Vector4(1, 1, 1, 0);
  private readonly tint = new Color(1, 1, 1);
  private flashLife = 0;
  private flashMax = 1;
  private flashPeak = 0;
  private time = 0;

  constructor(private readonly reducedMotion: boolean) {
    this.geometry = new PlaneGeometry(2, 2);
    this.material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uFlash: { value: this.flash },
        uTint: { value: this.tint },
        uVignette: { value: 0 },
        uLines: { value: 0 },
        uWarp: { value: 0 },
        uTime: { value: 0 },
        uAspect: { value: 1 },
        uLight: { value: 0 },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: OneFactor,
      blendDstAlpha: OneMinusSrcAlphaFactor,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1000;
    this.mesh.visible = false;
    this.mesh.name = 'fx-overlay';
  }

  /** Current flash strength, 0..1 (tests and debugging). */
  get flashLevel(): number {
    return this.flash.w;
  }

  get active(): boolean {
    return this.mesh.visible;
  }

  /** How pale the world is (0 dark … 1 white): on pale ground the speed lines cover instead of adding. */
  setLight(light: number): void {
    this.material.uniforms.uLight!.value = light;
  }

  /** A brief full-screen flash. Ignored under reduced motion: flashes are the first thing that setting is for. */
  flashScreen(color: Rgb, strength: number, seconds: number): void {
    if (this.reducedMotion) return;
    this.flash.set(color.r, color.g, color.b, strength);
    this.flashPeak = strength;
    this.flashLife = seconds;
    this.flashMax = seconds;
  }

  /**
   * Sets this frame's continuous layers. `vignette`, `lines` and `warp` are 0..1 strengths;
   * reduced motion keeps the still vignette and drops the moving streaks.
   */
  update(dt: number, aspect: number, tint: Rgb, vignette: number, lines: number, warp: number): void {
    this.time += dt;
    if (this.flashLife > 0) {
      this.flashLife = Math.max(0, this.flashLife - dt);
      const left = this.flashLife / this.flashMax;
      this.flash.w = this.flashPeak * left * left * left;
    } else {
      this.flash.w = 0;
    }
    const u = this.material.uniforms;
    this.tint.setRGB(tint.r, tint.g, tint.b);
    u.uVignette!.value = vignette;
    u.uLines!.value = this.reducedMotion ? 0 : lines;
    u.uWarp!.value = this.reducedMotion ? 0 : warp;
    u.uTime!.value = this.time;
    u.uAspect!.value = aspect;
    this.mesh.visible =
      this.flash.w > 0.003 || vignette > 0.003 || (!this.reducedMotion && (lines > 0.003 || warp > 0.003));
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
