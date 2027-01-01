/**
 * The full-screen layer: boost vignette and speed lines, warp tunnel streaks, and the brief flash
 * of a comet impact. One quad drawn straight in clip space, and only while something is showing.
 */
import { AdditiveBlending, Color, Mesh, PlaneGeometry, ShaderMaterial, Vector4 } from 'three';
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
varying vec2 vUv;

float hash(float n) {
  return fract(sin(n * 127.1) * 43758.5453);
}

// Streaks that fly outward from the centre of the screen. "cells" = how many around the circle.
float streaks(vec2 p, float cells, float speed, float reach) {
  float r = length(p);
  float turn = atan(p.y, p.x) * 0.1591549 + 0.5;
  float cell = floor(turn * cells);
  float h = hash(cell);
  float h2 = hash(cell + 71.0);
  float across = 1.0 - abs(fract(turn * cells) - 0.5) * 2.0;
  float head = reach + fract(h2 + uTime * speed * (0.7 + h)) * 1.3;
  float along = smoothstep(head - 0.5, head, r) * (1.0 - smoothstep(head, head + 0.03, r));
  return step(0.45, h) * smoothstep(0.55, 1.0, across) * along;
}

void main() {
  vec2 p = vUv;
  p.x *= uAspect;
  float r = length(p) / length(vec2(uAspect, 1.0));
  float edge = smoothstep(0.5, 1.05, r);
  // Strengths are applied after the output transform, so 0.3 means "30% brighter on screen".
  vec3 tint = linearToOutputTexel(vec4(uTint, 1.0)).rgb;
  vec3 pale = mix(tint, vec3(1.0), 0.6);
  vec3 col = tint * edge * edge * uVignette * 0.38;
  if (uLines > 0.003) {
    float s = streaks(p, 90.0, 1.7, 0.5) + streaks(p * 1.17, 64.0, 2.3, 0.6) * 0.6;
    col += pale * s * uLines * 0.6 * smoothstep(0.3, 0.85, r);
  }
  if (uWarp > 0.003) {
    float s = streaks(p, 56.0, 2.6, 0.15) + streaks(p * 1.31, 80.0, 3.4, 0.25) * 0.7;
    col += pale * s * uWarp * 0.7 * smoothstep(0.1, 0.6, r);
    col += tint * edge * uWarp * 0.3;
  }
  col += linearToOutputTexel(vec4(uFlash.rgb, 1.0)).rgb * uFlash.a;
  gl_FragColor = vec4(col, 1.0);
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
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: AdditiveBlending,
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
