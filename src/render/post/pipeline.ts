/**
 * The screen-effects chain: the scene goes into a linear HDR buffer, its bright parts are blurred
 * through a small pyramid (dual-filter down, tent up), and one composite pass adds the glow, the
 * motion effects, tone mapping, the world's colour grade, vignette and dither. On Low nothing
 * off-screen exists: the scene is drawn straight to the screen and one blended quad goes on top.
 *
 * Nothing here allocates per frame; buffers are rebuilt only when their size, the tier or the
 * WebGL context changes.
 */
import {
  AddEquation,
  BufferGeometry,
  ClampToEdgeWrapping,
  CustomBlending,
  Float32BufferAttribute,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  RawShaderMaterial,
  RGBAFormat,
  Scene,
  SRGBColorSpace,
  SrcAlphaFactor,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Camera,
  type IUniform,
  type Texture,
  type WebGLRenderer,
} from 'three';
import type { Quality } from '@/core/types';
import { GRADES, layoutChain, planFor, type ChainLayout, type PlanOptions, type PostTheme, type Size, type TierPlan } from './config';
import { BRIGHT_FRAGMENT, COMPOSITE_FRAGMENT, DOWN_FRAGMENT, FULLSCREEN_VERTEX, OVERLAY_FRAGMENT, STREAK_FRAGMENT, UP_FRAGMENT } from './shaders';
import { PostAnimator, type PostState } from './state';

export interface PostOptions extends PlanOptions {
  quality: Quality;
  /** CSS pixels. */
  width: number;
  height: number;
  /** Device pixels per CSS pixel actually rendered (device ratio times the resolution scale). */
  pixelRatio: number;
  theme?: PostTheme;
  reducedMotion?: boolean;
  /** The renderer's toneMappingExposure. Default 1.15, what the game uses. */
  exposure?: number;
  /** 0..1: how much of the world's colour grade is applied. Default 1. */
  grade?: number;
  /** False forces the 8-bit buffers even where half float is available (for testing the fallback). */
  hdr?: boolean;
}

export interface PostInfo {
  /** Whether the scene goes through off-screen buffers on this tier. */
  chain: boolean;
  /** Whether those buffers are half float (false: the 8-bit fallback). */
  hdr: boolean;
  samples: number;
  layout: ChainLayout;
  /** Render targets currently allocated. */
  targets: number;
  /** Times the targets were (re)built since the pipeline was made. */
  builds: number;
}

export interface PostPipeline {
  /** Draws the scene to the screen, through the chain or directly when the tier has none. */
  render(scene: Scene, camera: Camera, dt: number): void;
  /** CSS pixels and the effective pixel ratio. Cheap when nothing changed. */
  setSize(width: number, height: number, pixelRatio: number): void;
  setQuality(quality: Quality): void;
  setTheme(theme: PostTheme): void;
  setReducedMotion(on: boolean): void;
  /** Targets; the pipeline eases towards them itself. */
  setState(state: Partial<PostState>): void;
  /** A one-shot hit or flash: jumps up now and fades by itself. */
  pulse(kind: 'hit' | 'flash', strength?: number): void;
  /** Jumps every eased value to its target (still pictures, scene changes). */
  snap(): void;
  /** Throws the buffers away and builds them again (the pipeline does this itself after a lost context). */
  rebuild(): void;
  /** Full-screen passes drawn in the last frame. */
  readonly passes: number;
  readonly info: PostInfo;
  dispose(): void;
}

/** Above 1.0 only neon is left (it is drawn at about 1.7); the knee lets the glow start softly. */
const BLOOM_THRESHOLD = 1.0;
const BLOOM_KNEE = 0.22;
/** In 8-bit buffers nothing is brighter than 1, so the bright pass starts lower and makes up for the lost range. */
const LDR_THRESHOLD = 0.8;
const LDR_KNEE = 0.1;
const LDR_GAIN = 3.5;

function makeMaterial(fragmentShader: string, uniforms: Record<string, IUniform>, defines: Record<string, string | number> = {}): RawShaderMaterial {
  return new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader,
    uniforms,
    defines,
    depthTest: false,
    depthWrite: false,
    blending: NoBlending,
    toneMapped: false,
  });
}

function setTexel(v: Vector2, size: Size): void {
  v.set(1 / size.width, 1 / size.height);
}

class Pipeline implements PostPipeline {
  passes = 0;

  private readonly animator = new PostAnimator();
  private readonly quadScene = new Scene();
  private readonly quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadGeometry = new BufferGeometry();
  private readonly quad: Mesh<BufferGeometry, RawShaderMaterial>;

  private quality: Quality;
  private theme: PostTheme;
  private plan: TierPlan;
  private layout: ChainLayout;
  private readonly planOptions: PlanOptions;
  private readonly exposure: number;
  private readonly gradeStrength: number;
  private readonly wantHdr: boolean;
  private hdr = false;
  private keepAlpha = false;
  private width: number;
  private height: number;
  private pixelRatio: number;

  private sceneTarget: WebGLRenderTarget | null = null;
  private bloomTargets: WebGLRenderTarget[] = [];
  private streakTargets: WebGLRenderTarget[] = [];
  private materials: RawShaderMaterial[] = [];
  private bright: RawShaderMaterial | null = null;
  private down: RawShaderMaterial | null = null;
  private up: RawShaderMaterial | null = null;
  private streak: RawShaderMaterial | null = null;
  private composite: RawShaderMaterial | null = null;
  private overlay: RawShaderMaterial | null = null;

  private builds = 0;
  private stale = true;
  private disposed = false;
  private jitter = 0;

  constructor(
    private readonly renderer: WebGLRenderer,
    options: PostOptions,
  ) {
    this.quality = options.quality;
    this.theme = options.theme ?? 'menu';
    this.planOptions = { lowGlow: options.lowGlow, lowOverlay: options.lowOverlay, samples: options.samples, speedLines: options.speedLines };
    this.exposure = options.exposure ?? 1.15;
    this.gradeStrength = options.grade ?? 1;
    this.wantHdr = options.hdr ?? true;
    this.width = options.width;
    this.height = options.height;
    this.pixelRatio = options.pixelRatio;
    this.animator.reducedMotion = options.reducedMotion ?? false;
    this.plan = planFor(this.quality, this.planOptions);
    this.layout = layoutChain(this.plan, this.width, this.height, this.pixelRatio);

    // one triangle that covers the screen: no diagonal seam, no overdraw along it
    this.quadGeometry.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new Mesh(this.quadGeometry, makeMaterial(OVERLAY_FRAGMENT, {}));
    this.quad.material.dispose();
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    // nothing in the quad scene ever moves
    this.quadScene.matrixAutoUpdate = false;
    this.quadScene.matrixWorldAutoUpdate = false;
    this.quad.matrixAutoUpdate = false;

    renderer.domElement?.addEventListener?.('webglcontextrestored', this.onRestored);
  }

  get info(): PostInfo {
    return {
      chain: this.plan.chain,
      hdr: this.hdr,
      samples: this.plan.chain ? this.plan.samples : 0,
      layout: this.layout,
      targets: (this.sceneTarget ? 1 : 0) + this.bloomTargets.length + this.streakTargets.length,
      builds: this.builds,
    };
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    if (!(width > 0) || !(height > 0)) return; // a hidden canvas: keep the last good size
    if (width === this.width && height === this.height && pixelRatio === this.pixelRatio) return;
    this.width = width;
    this.height = height;
    this.pixelRatio = pixelRatio;
    const layout = layoutChain(this.plan, width, height, pixelRatio);
    const before = this.layout;
    this.layout = layout;
    // a different CSS size with the same drawing buffer changes nothing on the GPU
    if (layout.screen.width === before.screen.width && layout.screen.height === before.screen.height) return;
    if (this.stale) return;
    if (layout.bloom.length !== before.bloom.length || (layout.streak === null) !== (before.streak === null)) {
      this.stale = true;
      return;
    }
    this.resizeTargets();
  }

  setQuality(quality: Quality): void {
    if (quality === this.quality) return;
    this.quality = quality;
    this.plan = planFor(quality, this.planOptions);
    this.layout = layoutChain(this.plan, this.width, this.height, this.pixelRatio);
    this.stale = true;
  }

  setTheme(theme: PostTheme): void {
    this.theme = theme;
  }

  setReducedMotion(on: boolean): void {
    this.animator.reducedMotion = on;
  }

  setState(state: Partial<PostState>): void {
    this.animator.setTargets(state);
  }

  pulse(kind: 'hit' | 'flash', strength = 1): void {
    this.animator.pulse(kind, strength);
  }

  snap(): void {
    this.animator.snap();
  }

  rebuild(): void {
    this.stale = true;
  }

  render(scene: Scene, camera: Camera, dt: number): void {
    this.passes = 0;
    if (this.disposed) return;
    this.animator.update(dt);
    const renderer = this.renderer;
    if (renderer.getContext().isContextLost()) return;
    if (this.stale) this.build();

    if (!this.plan.chain || !this.sceneTarget) {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      if (this.overlay) this.drawOverlay();
      return;
    }

    const autoClear = renderer.autoClear;
    renderer.setRenderTarget(this.sceneTarget);
    renderer.render(scene, camera);
    renderer.autoClear = false;

    const bloom = this.bloomTargets;
    const sizes = this.layout.bloom;
    const bright = this.bright!;
    bright.uniforms.tScene!.value = this.sceneTarget.texture;
    this.pass(bright, bloom[0]!);

    const down = this.down!;
    for (let i = 1; i < bloom.length; i++) {
      down.uniforms.tSource!.value = bloom[i - 1]!.texture;
      setTexel(down.uniforms.uTexel!.value as Vector2, sizes[i - 1]!);
      this.pass(down, bloom[i]!);
    }

    const streak = this.streak;
    if (streak && this.streakTargets.length === 2) {
      // from the second level, before the upsample chain writes over it
      const texel = 1 / this.layout.streak!.width;
      const gate = streak.uniforms.uGate!.value as Vector3;
      streak.uniforms.tSource!.value = bloom[1]!.texture;
      streak.uniforms.uStep!.value = texel * 1.6;
      gate.set(0.05, 0.55, 1.6);
      this.pass(streak, this.streakTargets[0]!);
      streak.uniforms.tSource!.value = this.streakTargets[0]!.texture;
      streak.uniforms.uStep!.value = texel * 6.5;
      gate.set(-1, 0, 1);
      this.pass(streak, this.streakTargets[1]!);
    }

    const up = this.up!;
    up.uniforms.uMix!.value = GRADES[this.theme].bloomSpread;
    for (let i = bloom.length - 1; i >= 1; i--) {
      up.uniforms.tSource!.value = bloom[i]!.texture;
      setTexel(up.uniforms.uTexel!.value as Vector2, sizes[i]!);
      this.pass(up, bloom[i - 1]!);
    }

    const composite = this.composite!;
    this.updateComposite(composite);
    this.pass(composite, null);
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderer.domElement?.removeEventListener?.('webglcontextrestored', this.onRestored);
    this.release();
    this.quadGeometry.dispose();
  }

  // ---- internals ----------------------------------------------------------------------------------

  private readonly onRestored = (): void => {
    // Every GPU object died with the old context. The old buffers are dropped without dispose():
    // that would ask the new context to delete objects it never made.
    this.sceneTarget = null;
    this.bloomTargets = [];
    this.streakTargets = [];
    this.stale = true;
  };

  private pass(material: RawShaderMaterial, target: WebGLRenderTarget | null): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCamera);
    this.passes++;
  }

  private drawOverlay(): void {
    const overlay = this.overlay!;
    const grade = GRADES[this.theme];
    const drive = this.animator.drive;
    const u = overlay.uniforms;
    u.uAspect!.value = this.layout.screen.width / this.layout.screen.height;
    (u.uVignette!.value as Vector4).set(grade.vignetteTint[0], grade.vignetteTint[1], grade.vignetteTint[2], grade.vignette * 0.85);
    (u.uPunch!.value as Vector4).set(drive.glow, drive.flash, drive.tunnel, drive.desaturate);
    const renderer = this.renderer;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    this.pass(overlay, null);
    renderer.autoClear = autoClear;
  }

  private updateComposite(material: RawShaderMaterial): void {
    const grade = GRADES[this.theme];
    const drive = this.animator.drive;
    const u = material.uniforms;
    u.tScene!.value = this.sceneTarget!.texture;
    u.tBloom!.value = this.bloomTargets[0]!.texture;
    if (u.tStreak) {
      u.tStreak.value = this.streakTargets[1]!.texture;
      (u.uStreakTint!.value as Vector3).set(grade.streakTint[0] * grade.streak, grade.streakTint[1] * grade.streak, grade.streakTint[2] * grade.streak);
    }
    u.uAspect!.value = this.layout.screen.width / this.layout.screen.height;
    u.uTime!.value = this.animator.time;
    // a new noise offset every frame, from a short repeating sequence
    this.jitter = (this.jitter + 1) % 64;
    (u.uJitter!.value as Vector2).set((this.jitter * 5.588238) % 64, (this.jitter * 11.170819) % 64);
    (u.uMotion!.value as Vector4).set(drive.blur, drive.aberration, drive.lines, drive.stretch);
    (u.uPunch!.value as Vector4).set(drive.desaturate, drive.flash, drive.tunnel, drive.glow);
    (u.uBloom!.value as Vector4).set(grade.bloomTint[0] * grade.bloom, grade.bloomTint[1] * grade.bloom, grade.bloomTint[2] * grade.bloom, grade.bloomSaturation);
    (u.uShadows!.value as Vector3).set(grade.shadows[0], grade.shadows[1], grade.shadows[2]);
    (u.uHighlights!.value as Vector3).set(grade.highlights[0], grade.highlights[1], grade.highlights[2]);
    (u.uGrade!.value as Vector4).set(grade.contrast, grade.saturation, grade.gamma, this.gradeStrength);
    (u.uVignette!.value as Vector4).set(grade.vignetteTint[0], grade.vignetteTint[1], grade.vignetteTint[2], grade.vignette);
  }

  private makeTarget(size: Size, depth: boolean, samples: number): WebGLRenderTarget {
    const target = new WebGLRenderTarget(size.width, size.height, {
      type: this.hdr ? HalfFloatType : UnsignedByteType,
      format: RGBAFormat,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      wrapS: ClampToEdgeWrapping,
      wrapT: ClampToEdgeWrapping,
      generateMipmaps: false,
      depthBuffer: depth,
      stencilBuffer: false,
      samples,
    });
    // 8-bit fallback: stored sRGB-encoded (the GPU converts both ways), or dark gradients would band
    if (!this.hdr) target.texture.colorSpace = SRGBColorSpace;
    return target;
  }

  /** Builds materials and buffers for the current tier and size. */
  private build(): void {
    this.release();
    this.stale = false;
    this.builds++;
    const renderer = this.renderer;
    const plan = this.plan;
    const layout = (this.layout = layoutChain(plan, this.width, this.height, this.pixelRatio));
    this.hdr = this.wantHdr && (renderer.extensions.has('EXT_color_buffer_half_float') || renderer.extensions.has('EXT_color_buffer_float'));
    this.keepAlpha = renderer.getContext().getContextAttributes()?.alpha === true;

    if (!plan.chain) {
      if (plan.overlay) {
        this.overlay = makeMaterial(OVERLAY_FRAGMENT, {
          uAspect: { value: 1 },
          uVignette: { value: new Vector4() },
          uPunch: { value: new Vector4() },
          uLineColor: { value: new Vector3(0.55, 0.9, 1.0) },
        });
        this.overlay.blending = CustomBlending;
        this.overlay.blendEquation = AddEquation;
        this.overlay.blendSrc = OneFactor;
        this.overlay.blendDst = OneMinusSrcAlphaFactor;
        this.overlay.blendSrcAlpha = OneFactor;
        this.overlay.blendDstAlpha = OneMinusSrcAlphaFactor;
        this.materials.push(this.overlay);
      }
      return;
    }

    this.sceneTarget = this.makeTarget(layout.screen, true, plan.samples);
    this.bloomTargets = layout.bloom.map((size) => this.makeTarget(size, false, 0));
    if (layout.streak) this.streakTargets = [this.makeTarget(layout.streak, false, 0), this.makeTarget(layout.streak, false, 0)];

    const threshold = this.hdr ? BLOOM_THRESHOLD : LDR_THRESHOLD;
    const knee = this.hdr ? BLOOM_KNEE : LDR_KNEE;
    this.bright = makeMaterial(BRIGHT_FRAGMENT, {
      tScene: { value: null as Texture | null },
      uTexel: { value: new Vector2(1 / layout.screen.width, 1 / layout.screen.height) },
      // nothing counts as brighter than 3: one explosion must not fog the whole screen
      uKnee: { value: new Vector4(threshold, knee, 3, this.hdr ? 1 : LDR_GAIN) },
    });
    this.down = makeMaterial(DOWN_FRAGMENT, { tSource: { value: null as Texture | null }, uTexel: { value: new Vector2() } });
    this.up = makeMaterial(UP_FRAGMENT, { tSource: { value: null as Texture | null }, uTexel: { value: new Vector2() }, uMix: { value: 0.65 } }, { UP_TAPS: plan.upsampleTaps });
    this.up.blending = CustomBlending;
    this.up.blendEquation = AddEquation;
    this.up.blendSrc = OneFactor;
    this.up.blendDst = SrcAlphaFactor;
    this.up.blendSrcAlpha = OneFactor;
    this.up.blendDstAlpha = OneFactor;
    this.materials.push(this.bright, this.down, this.up);

    if (layout.streak) {
      this.streak = makeMaterial(STREAK_FRAGMENT, { tSource: { value: null as Texture | null }, uStep: { value: 0 }, uGate: { value: new Vector3() } });
      this.materials.push(this.streak);
    }

    const defines: Record<string, string | number> = { BLUR_TAPS: plan.blurTaps };
    if (plan.idleAberration) defines.IDLE_CA = '';
    if (plan.speedLines) defines.SPEED_LINES = '';
    if (layout.streak) defines.STREAKS = '';
    if (this.keepAlpha) defines.KEEP_ALPHA = '';
    const uniforms: Record<string, IUniform> = {
      tScene: { value: null as Texture | null },
      tBloom: { value: null as Texture | null },
      uAspect: { value: 1 },
      uTime: { value: 0 },
      uJitter: { value: new Vector2() },
      uExposure: { value: this.exposure },
      uMotion: { value: new Vector4() },
      uPunch: { value: new Vector4() },
      uBloom: { value: new Vector4() },
      uShadows: { value: new Vector3(1, 1, 1) },
      uHighlights: { value: new Vector3(1, 1, 1) },
      uGrade: { value: new Vector4(0, 1, 1, 1) },
      uVignette: { value: new Vector4() },
      uLineColor: { value: new Vector3(0.55, 0.9, 1.0) },
    };
    if (layout.streak) {
      uniforms.tStreak = { value: null as Texture | null };
      uniforms.uStreakTint = { value: new Vector3() };
    }
    this.composite = makeMaterial(COMPOSITE_FRAGMENT, uniforms, defines);
    this.materials.push(this.composite);
  }

  /** Same chain, new sizes: the buffers are resized in place. */
  private resizeTargets(): void {
    const layout = this.layout;
    this.sceneTarget?.setSize(layout.screen.width, layout.screen.height);
    for (let i = 0; i < this.bloomTargets.length; i++) this.bloomTargets[i]!.setSize(layout.bloom[i]!.width, layout.bloom[i]!.height);
    if (layout.streak) for (const target of this.streakTargets) target.setSize(layout.streak.width, layout.streak.height);
    if (this.bright) setTexel(this.bright.uniforms.uTexel!.value as Vector2, layout.screen);
  }

  private release(): void {
    this.sceneTarget?.dispose();
    this.sceneTarget = null;
    for (const target of this.bloomTargets) target.dispose();
    for (const target of this.streakTargets) target.dispose();
    this.bloomTargets = [];
    this.streakTargets = [];
    for (const material of this.materials) material.dispose();
    this.materials = [];
    this.bright = this.down = this.up = this.streak = this.composite = this.overlay = null;
  }
}

export function createPostPipeline(renderer: WebGLRenderer, options: PostOptions): PostPipeline {
  return new Pipeline(renderer, options);
}
