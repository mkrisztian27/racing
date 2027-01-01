/**
 * The renderer behind createRenderer(): owns the WebGL context, the quality tier and dynamic
 * resolution, and shows one scene at a time (the menu pad or a race).
 */
import { NeutralToneMapping, PerspectiveCamera, SRGBColorSpace, WebGLRenderer, WebGLRenderTarget, type Mesh, type Object3D } from 'three';
import type { IWorld, SimEvent } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import type { PilotId } from '@/core/types';
import type { CameraMode, GameRenderer, RendererOptions, RenderStats } from '@/core/view';
import { BASE_FOV } from '../camera/fov';
import type { CameraRig } from '../camera/rig';
import { createPostPipeline, type PostInfo, type PostPipeline, type PostTheme } from '../post';
import { createMenuScene } from './menuScene';
import { QualityGovernor, pixelRatioFor } from './quality';
import { createRaceSceneInSteps, type SceneContent } from './raceScene';

export interface RendererMemory {
  geometries: number;
  textures: number;
  programs: number;
}

/** Switches for the preview pages and the checks; the game passes none. */
export interface RendererDebugOptions {
  /** False forces the screen effects onto their 8-bit buffers, as on a device without half-float render targets. */
  hdr?: boolean;
  /** False draws straight to the screen on every tier, as after a failure to build the effects chain. */
  post?: boolean;
  /** Low: add the small glow chain. Off in the game: Low is where a device has already proved too slow for buffers. */
  lowGlow?: boolean;
}

/** One exposure for the picture, whether it is tone mapped by the screen effects or by the renderer itself (Low). */
const EXPOSURE = 1.15;
/**
 * Without the chain (Low, or a device where it could not be built) there is no colour grade, and
 * the night city in particular comes out pale next to Medium. Lit surfaces, fog and the painted
 * sky follow the renderer's exposure while neon does not, so a lower exposure there gives back
 * most of the grade's contrast for nothing.
 */
const DIRECT_EXPOSURE: Record<PostTheme, number> = { megacity: 0.72, orbital: 0.95, alien: 0.9, menu: 1 };
/** Metres per second at which the speed effects are at full strength: a fast kart's top speed. */
const FULL_SPEED = 30;

/** Milliseconds of compiling in one piece before the page gets a breath, where the browser cannot compile in the background. */
const WARM_SLICE_MS = 12;

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : 0);

/**
 * Hands the page back to the browser for a moment, so timers, input and network messages that
 * came due during a long piece of work are served before the next piece. A message channel is
 * used because timeouts are held back to one a second while the page is hidden.
 */
function breathe(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel === 'undefined') {
      setTimeout(resolve, 0);
      return;
    }
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });
}

function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return coarse || (navigator.maxTouchPoints ?? 0) > 0;
}

export class NebulaRenderer implements GameRenderer {
  private readonly gl: WebGLRenderer;
  private readonly camera = new PerspectiveCamera(BASE_FOV, 1, 0.3, 2000);
  private readonly touch = isTouchDevice();
  private readonly governor: QualityGovernor;
  private options: RendererOptions;
  private content: SceneContent | null = null;
  private post: PostPipeline | null = null;
  /** The effects chain could not be built or drew an error: the game goes on without it. */
  private postFailed = false;
  private race: { world: IWorld; localKart: number } | null = null;
  /** Counts scene changes, so a race that finishes building after the player has left is thrown away. */
  private sceneTicket = 0;
  /** A one-pixel buffer to bind while shaders are compiled for the effects' buffer. */
  private compileTarget: WebGLRenderTarget | null = null;
  private readonly postState = { boost: 0, speed: 0, warp: 0 };
  private mode: CameraMode = 'chase';
  private width = 1;
  private height = 1;
  private pixelRatio = 1;
  private contextLost = false;
  /** How often the graphics were lost so far. */
  private contextsLost = 0;
  private disposed = false;
  private fps = 60;
  private busyMs = 0;
  private drawCalls = 0;
  private triangles = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    options: RendererOptions,
    private readonly debug: RendererDebugOptions = {},
  ) {
    this.options = { ...options };
    this.governor = new QualityGovernor(options.quality, this.touch);
    // MSAA is cheap on desktop GPUs and expensive on phones, where the screen is dense anyway.
    this.gl = new WebGLRenderer({ canvas, antialias: !this.touch, alpha: false, stencil: false, powerPreference: 'high-performance' });
    this.gl.outputColorSpace = SRGBColorSpace;
    this.gl.toneMapping = NeutralToneMapping;
    this.gl.toneMappingExposure = EXPOSURE;
    // The screen effects draw several passes per frame; count them all and reset once per frame ourselves.
    this.gl.info.autoReset = false;
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.resize();
  }

  setOptions(options: Partial<RendererOptions>): void {
    const before = this.options;
    this.options = { ...before, ...options };
    if (this.options.quality !== before.quality) {
      this.governor.setChoice(this.options.quality, this.touch);
      this.applyResolution();
    }
    if (this.content?.rig) this.content.rig.reducedMotion = this.options.reducedMotion;
    this.post?.setReducedMotion(this.options.reducedMotion);
  }

  resize(): void {
    // clientWidth is 0 while the canvas is hidden; keep the last good size then
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w > 0 && h > 0) {
      this.width = w;
      this.height = h;
    }
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.applyResolution();
  }

  showMenu(lineup: { pilot: PilotId; seat: number; name: string }[]): void {
    this.sceneTicket++;
    this.race = null;
    // nothing is measured on the home screen: the tier and scale a race settled on wait for the next one
    this.governor.setMeasuring(false);
    this.setContent(createMenuScene(lineup, this.governor.quality, this.gl, this.options.reducedMotion));
    this.setTheme('menu');
  }

  async loadRace(track: TrackRuntime, world: IWorld, localKart: number): Promise<void> {
    const ticket = ++this.sceneTicket;
    const lost = this.contextsLost;
    // The world is built a part at a time with a breath between the parts: in one piece it holds
    // the page still for seconds on a phone, and the other players' devices take that silence
    // for a lost connection. The scene on screen stays as it is until the new one is whole.
    const content = await createRaceSceneInSteps(
      { track, world, localKart, quality: this.governor.quality, reducedMotion: this.options.reducedMotion, renderer: this.gl },
      breathe,
    );
    if (this.disposed || ticket !== this.sceneTicket) {
      // the player left, or another race was asked for, while this one was being built
      content.dispose();
      return;
    }
    content.rig?.setMode(this.mode);
    this.race = { world, localKart };
    this.setContent(content);
    // Graphics lost and back while the scene was being built: what it painted only once (the sky) is gone.
    if (this.contextsLost !== lost && !this.contextLost) content.restore?.();
    this.setTheme(track.def.theme);
    if (!this.contextLost) {
      // Compile every shader now so the first racing frame does not hitch. Materials have one
      // program for the screen and another for the effects' buffer: with a chain, one frame drawn
      // through it compiles the second kind and the chain's own passes; the first kind is still
      // wanted wherever the tier may fall to Low in the middle of a race.
      content.update(0, 0, this.camera);
      const chain = this.post?.info.chain === true;
      if (!chain || this.governor.auto) {
        await breathe();
        if (this.usable(content)) await this.compileFor(content, false);
      }
      if (chain) {
        await breathe();
        if (this.usable(content)) await this.compileFor(content, true);
        await breathe();
        // one frame through the chain: its own passes, and the first upload of geometry and textures
        if (this.usable(content)) this.draw(content, 0);
      }
    }
    if (this.content === content) this.governor.setMeasuring(true);
  }

  /**
   * Compiles the scene's shaders for the screen or for the effects' buffer (a material has one
   * program for each) without holding the page still: the browser compiles in the background
   * where it can and is only asked whether it has finished. A hidden page compiles at once
   * instead, because its timers are held back and the asking would take minutes.
   */
  private async compileFor(content: SceneContent, buffer: boolean): Promise<void> {
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (!hidden && !this.gl.extensions.has('KHR_parallel_shader_compile')) {
      await this.compileInSlices(content, buffer);
      return;
    }
    const before = this.gl.getRenderTarget();
    let ready: Promise<unknown> | null = null;
    try {
      // which kind of program is built depends only on whether a buffer is bound, not on which
      if (buffer) this.gl.setRenderTarget((this.compileTarget ??= new WebGLRenderTarget(1, 1)));
      else this.gl.setRenderTarget(null);
      if (hidden) this.gl.compile(content.scene, this.camera);
      else ready = this.gl.compileAsync(content.scene, this.camera);
    } finally {
      this.gl.setRenderTarget(before);
    }
    if (ready) await ready;
  }

  /**
   * The same for a browser that cannot say whether a program is ready (Firefox): there the first
   * use of a program waits for its compiler, and all of them together freeze the page for seconds.
   * So the scene is handed over an object at a time, then every program is waited for on its own,
   * with a breath whenever a slice is used up.
   */
  private async compileInSlices(content: SceneContent, buffer: boolean): Promise<void> {
    const objects: Object3D[] = [];
    content.scene.traverse((o) => {
      if ((o as Partial<Mesh>).material) objects.push(o);
    });
    let started = now();
    /** Runs one piece of work after a breath if one is due; false when the scene is no longer wanted. */
    const piece = async (work: () => void): Promise<boolean> => {
      if (now() - started > WARM_SLICE_MS) {
        await breathe();
        started = now();
      }
      if (!this.usable(content)) return false;
      work();
      return true;
    };
    for (const object of objects) {
      const going = await piece(() => {
        const before = this.gl.getRenderTarget();
        try {
          if (buffer) this.gl.setRenderTarget((this.compileTarget ??= new WebGLRenderTarget(1, 1)));
          else this.gl.setRenderTarget(null);
          this.gl.compile(object, this.camera, content.scene);
        } finally {
          this.gl.setRenderTarget(before);
        }
      });
      if (!going) return;
    }
    for (const program of [...(this.gl.info.programs ?? [])]) if (!(await piece(() => void program.getUniforms()))) return;
  }

  /** True while `content` is still the scene on screen and there is a context to draw it with. */
  private usable(content: SceneContent): boolean {
    return !this.disposed && !this.contextLost && this.content === content;
  }

  setCamera(mode: CameraMode): void {
    this.mode = mode;
    this.content?.rig?.setMode(mode);
  }

  handleEvents(events: readonly SimEvent[]): void {
    if (events.length === 0) return;
    this.content?.handleEvents(events);
    // The picture loses its colour for a moment when the local kart is hit. The white flash of a
    // comet and the speed lines belong to the effects module's own overlay.
    const local = this.race?.localKart;
    if (this.post && local !== undefined) {
      for (const ev of events) if (ev.type === 'hit' && ev.kart === local) this.post.pulse('hit');
    }
  }

  render(alpha: number, dt: number): void {
    if (this.disposed || this.contextLost) return;
    if (dt > 0 && dt < 1) this.fps += (1 / dt - this.fps) * 0.05;
    if (this.governor.frame(dt, this.busyMs)) this.applyResolution();
    const content = this.content;
    if (!content) return;
    if (this.canvas.clientWidth > 0 && (this.canvas.clientWidth !== this.width || this.canvas.clientHeight !== this.height)) this.resize();
    const started = now();
    content.update(alpha, dt, this.camera);
    this.gl.info.reset();
    this.draw(content, dt);
    this.drawCalls = this.gl.info.render.calls;
    this.triangles = this.gl.info.render.triangles;
    this.busyMs = now() - started;
  }

  /** Draws the scene through the screen effects, or straight to the screen without them. */
  private draw(content: SceneContent, dt: number): void {
    const post = this.post;
    if (!post) {
      this.gl.render(content.scene, this.camera);
      return;
    }
    const state = this.postState;
    // Boost blur, speed and warp belong to the kart the camera rides behind. The flyover before
    // the start and the orbit behind the results look at the scene from outside: no motion there.
    const rig = content.rig;
    const riding = rig !== null && (rig.mode === 'chase' || rig.mode === 'lookBack' || rig.mode === 'spectate');
    const kart = riding && this.race ? this.race.world.karts[rig.mode === 'spectate' ? rig.targetKart : this.race.localKart] : undefined;
    state.boost = kart && kart.boostT > 0 ? 1 : 0;
    state.warp = kart && kart.warpT > 0 ? 1 : 0;
    state.speed = kart ? Math.min(1, Math.abs(kart.speed) / FULL_SPEED) : 0;
    post.setState(state);
    try {
      post.render(content.scene, this.camera, dt);
    } catch (error) {
      this.dropPost(error);
      this.gl.setRenderTarget(null);
      this.gl.render(content.scene, this.camera);
    }
  }

  /** A new scene: its grade (or, drawn directly, its exposure), and no effect left over from the last one. */
  private setTheme(theme: PostTheme): void {
    // only read when a frame is tone mapped by the renderer itself, that is when it is drawn straight to the screen
    this.gl.toneMappingExposure = EXPOSURE * DIRECT_EXPOSURE[theme];
    this.post?.setTheme(theme);
    this.post?.setState({ boost: 0, speed: 0, warp: 0, hit: 0, flash: 0 });
    this.post?.snap();
  }

  /** The chain failed: say so once and draw without it from now on. */
  private dropPost(error: unknown): void {
    if (!this.postFailed) console.warn('Screen effects are not available on this device; drawing without them.', error);
    this.postFailed = true;
    try {
      this.post?.dispose();
    } catch {
      // nothing more to release
    }
    this.post = null;
  }

  stats(): RenderStats {
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    return { fps: this.fps, drawCalls: this.drawCalls, triangles: this.triangles, quality: this.governor.quality, resolutionScale: this.pixelRatio / dpr };
  }

  /** GPU objects currently alive; returns to its baseline when a scene is disposed. */
  memory(): RendererMemory {
    const { memory, programs } = this.gl.info;
    return { geometries: memory.geometries, textures: memory.textures, programs: programs?.length ?? 0 };
  }

  /** The screen effects as they ran in the last frame (null when the game draws without them). */
  postInfo(): (PostInfo & { passes: number }) | null {
    return this.post ? { ...this.post.info, passes: this.post.passes } : null;
  }

  /** Debug / test helper: plays a screen effect without a race event. */
  postPulse(kind: 'hit' | 'flash', strength?: number): void {
    this.post?.pulse(kind, strength);
  }

  view(): { camera: PerspectiveCamera; rig: CameraRig | null } {
    return { camera: this.camera, rig: this.content?.rig ?? null };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sceneTicket++;
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.setContent(null);
    this.post?.dispose();
    this.post = null;
    this.compileTarget?.dispose();
    this.compileTarget = null;
    this.gl.dispose();
  }

  private setContent(content: SceneContent | null): void {
    this.content?.dispose();
    this.content = content;
    // a new race may start on a different tier than the last one ended on
    this.applyResolution();
  }

  private applyResolution(): void {
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    this.pixelRatio = pixelRatioFor(dpr, this.governor.renderScale);
    this.gl.setPixelRatio(this.pixelRatio);
    this.gl.setSize(this.width, this.height, false);
    if (this.contextLost || this.postFailed || this.debug.post === false) return;
    try {
      this.post ??= createPostPipeline(this.gl, {
        quality: this.governor.quality,
        width: this.width,
        height: this.height,
        pixelRatio: this.pixelRatio,
        theme: 'menu',
        reducedMotion: this.options.reducedMotion,
        exposure: EXPOSURE,
        // speed lines and the white flash are the effects module's, drawn in the scene
        speedLines: false,
        lowGlow: this.debug.lowGlow === true,
        // a desktop on Medium keeps some antialiasing: the canvas's own is lost once the scene goes through a buffer
        samples: this.touch ? undefined : { medium: 2 },
        hdr: this.debug.hdr,
      });
      // Both are no-ops when nothing changed. A new size resizes the buffers in place; a new tier
      // rebuilds the chain on the next frame and touches nothing in the scene.
      this.post.setQuality(this.governor.quality);
      this.post.setSize(this.width, this.height, this.pixelRatio);
    } catch (error) {
      this.dropPost(error);
    }
  }

  private readonly onContextLost = (event: Event): void => {
    // preventDefault tells the browser we want the context back
    event.preventDefault();
    this.contextLost = true;
    this.contextsLost++;
  };

  private readonly onContextRestored = (): void => {
    // Three.js re-uploads geometry, textures and programs lazily. What was painted once into a
    // buffer (the sky) is painted again here; the screen effects listen for this event themselves
    // and build new buffers on the next frame.
    this.contextLost = false;
    this.content?.restore?.();
    this.post?.rebuild();
    this.applyResolution();
  };
}

/** Stands in when WebGL is unavailable, so the rest of the game keeps working without a picture. */
class NullRenderer implements GameRenderer {
  setOptions(): void {}
  resize(): void {}
  showMenu(): void {}
  async loadRace(): Promise<void> {}
  setCamera(): void {}
  handleEvents(): void {}
  render(): void {}
  stats(): RenderStats {
    return { fps: 0, drawCalls: 0, triangles: 0, quality: 'low', resolutionScale: 0 };
  }
  dispose(): void {}
}

export function createNebulaRenderer(canvas: HTMLCanvasElement, options: RendererOptions, debug: RendererDebugOptions = {}): GameRenderer {
  try {
    return new NebulaRenderer(canvas, options, debug);
  } catch (error) {
    console.warn('WebGL is not available; the game will run without 3D graphics.', error);
    return new NullRenderer();
  }
}

/** Debug / test helper: the live camera and the race camera rig (null outside a race or for the fallback). */
export function rendererView(renderer: GameRenderer): { camera: PerspectiveCamera; rig: CameraRig | null } | null {
  return renderer instanceof NebulaRenderer ? renderer.view() : null;
}

/** Debug / test helper: GPU object counts of a renderer made by createRenderer (null for the fallback). */
export function rendererMemory(renderer: GameRenderer): RendererMemory | null {
  return renderer instanceof NebulaRenderer ? renderer.memory() : null;
}

/** Debug / test helper: the screen effects of the last frame (null for the fallback or when the game draws without them). */
export function rendererPost(renderer: GameRenderer): (PostInfo & { passes: number }) | null {
  return renderer instanceof NebulaRenderer ? renderer.postInfo() : null;
}

/** Debug / test helper: plays the hit effect (or the flash) without a race event. */
export function rendererPulse(renderer: GameRenderer, kind: 'hit' | 'flash', strength?: number): void {
  if (renderer instanceof NebulaRenderer) renderer.postPulse(kind, strength);
}
