import { PerspectiveCamera, Scene, WebGLRenderTarget, type RawShaderMaterial, type Vector4, type WebGLRenderer } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GRADES } from './config';
import { createPostPipeline, type PostOptions } from './pipeline';
import { BRIGHT_FRAGMENT, COMPOSITE_FRAGMENT, DOWN_FRAGMENT, FULLSCREEN_VERTEX, OVERLAY_FRAGMENT, STREAK_FRAGMENT, UP_FRAGMENT } from './shaders';

interface Draw {
  target: WebGLRenderTarget | null;
  scene: Scene;
  material: RawShaderMaterial | undefined;
  autoClear: boolean;
}

/** Just enough of a WebGLRenderer for the pipeline to run without a GPU: it records what is drawn where. */
function fakeRenderer(caps: { hdr?: boolean; alpha?: boolean } = {}) {
  const listeners = new Map<string, Set<() => void>>();
  const draws: Draw[] = [];
  let target: WebGLRenderTarget | null = null;
  const state = { lost: false };
  const renderer = {
    autoClear: true,
    domElement: {
      addEventListener: (type: string, fn: () => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: () => void) => void listeners.get(type)?.delete(fn),
    },
    extensions: { has: (name: string) => (caps.hdr ?? true) && name === 'EXT_color_buffer_float' },
    getContext: () => ({ isContextLost: () => state.lost, getContextAttributes: () => ({ alpha: caps.alpha ?? false }) }),
    setRenderTarget: (t: WebGLRenderTarget | null) => {
      target = t;
    },
    render(scene: Scene) {
      const first = scene.children[0] as { material?: RawShaderMaterial } | undefined;
      draws.push({ target, scene, material: first?.material, autoClear: renderer.autoClear });
    },
  };
  return {
    renderer: renderer as unknown as WebGLRenderer,
    raw: renderer,
    draws,
    state,
    listenerCount: (type: string) => listeners.get(type)?.size ?? 0,
    emit: (type: string) => listeners.get(type)?.forEach((fn) => fn()),
  };
}

const scene = new Scene();
const camera = new PerspectiveCamera();
const base: PostOptions = { quality: 'high', width: 1280, height: 720, pixelRatio: 1 };

afterEach(() => vi.restoreAllMocks());

describe('post pipeline', () => {
  it('Low draws the scene straight to the screen, then one overlay quad', () => {
    const fake = fakeRenderer();
    const post = createPostPipeline(fake.renderer, { ...base, quality: 'low' });
    post.render(scene, camera, 1 / 60);
    expect(post.passes).toBe(1);
    expect(post.info).toMatchObject({ chain: false, targets: 0 });
    expect(fake.draws.map((d) => d.target)).toEqual([null, null]);
    expect(fake.draws[0]!.scene).toBe(scene);
    // the overlay must not clear the picture it is drawn over
    expect(fake.draws[1]!.autoClear).toBe(false);
    expect(fake.raw.autoClear).toBe(true);
    post.dispose();
  });

  it('Low without the overlay is the scene and nothing else', () => {
    const fake = fakeRenderer();
    const post = createPostPipeline(fake.renderer, { ...base, quality: 'low', lowOverlay: false });
    post.render(scene, camera, 1 / 60);
    expect(post.passes).toBe(0);
    expect(fake.draws).toHaveLength(1);
    post.dispose();
  });

  it('Medium: six passes, four buffers, the last pass goes to the screen', () => {
    const fake = fakeRenderer();
    const post = createPostPipeline(fake.renderer, { ...base, quality: 'medium' });
    post.render(scene, camera, 1 / 60);
    expect(post.passes).toBe(6);
    expect(post.info).toMatchObject({ chain: true, hdr: true, targets: 4, samples: 0 });
    expect(fake.draws).toHaveLength(7);
    expect(fake.draws[0]!.scene).toBe(scene);
    expect(fake.draws[0]!.target).toBeInstanceOf(WebGLRenderTarget);
    expect(fake.draws[0]!.target!.samples).toBe(0);
    expect(fake.draws.at(-1)!.target).toBeNull();
    // bright, down, down, up, up, composite: sizes go down then back up
    expect(fake.draws.slice(1, 6).map((d) => d.target!.width)).toEqual([320, 160, 80, 160, 320]);
    expect(post.passes).toBe(post.info.layout.passes);
    post.dispose();
  });

  it('High: twelve passes, a multisampled scene buffer and two streak buffers', () => {
    const fake = fakeRenderer();
    const post = createPostPipeline(fake.renderer, base);
    post.render(scene, camera, 1 / 60);
    expect(post.passes).toBe(12);
    expect(post.info).toMatchObject({ targets: 8, samples: 4 });
    expect(fake.draws[0]!.target!.samples).toBe(4);
    expect(fake.draws[0]!.target!.depthBuffer).toBe(true);
    expect(fake.draws.slice(1).map((d) => d.target?.width ?? 0)).toEqual([640, 320, 160, 80, 40, 160, 160, 80, 160, 320, 640, 0]);
    expect(fake.raw.autoClear).toBe(true);
    post.dispose();
  });

  it('does not rebuild or resize anything when the size did not change', () => {
    const fake = fakeRenderer();
    const post = createPostPipeline(fake.renderer, base);
    post.render(scene, camera, 1 / 60);
    const setSize = vi.spyOn(WebGLRenderTarget.prototype, 'setSize');
    for (let i = 0; i < 5; i++) {
      post.setSize(1280, 720, 1);
      post.render(scene, camera, 1 / 60);
    }
    expect(setSize).not.toHaveBeenCalled();
    expect(post.info.builds).toBe(1);
    // a different CSS size that gives the same drawing buffer is not a change either
    post.setSize(640, 360, 2);
    expect(setSize).not.toHaveBeenCalled();
    post.dispose();
  });

  it('resizes the same buffers in place when the pixel ratio changes', () => {
    const fake = fakeRenderer();
    const post = createPostPipeline(fake.renderer, base);
    post.render(scene, camera, 1 / 60);
    const sceneTarget = fake.draws[0]!.target!;
    post.setSize(1280, 720, 0.75);
    fake.draws.length = 0;
    post.render(scene, camera, 1 / 60);
    expect(post.info.builds).toBe(1);
    expect(fake.draws[0]!.target).toBe(sceneTarget);
    expect([sceneTarget.width, sceneTarget.height]).toEqual([960, 540]);
    expect(fake.draws[1]!.target!.width).toBe(480);
    const bright = fake.draws[1]!.material!;
    expect(bright.uniforms.uTexel!.value.x).toBeCloseTo(1 / 960, 9);
    // hidden canvas: the last good size is kept
    post.setSize(0, 0, 1);
    expect(post.info.layout.screen).toEqual({ width: 960, height: 540 });
    post.dispose();
  });

  it('switches tier live and frees what the old tier used', () => {
    const fake = fakeRenderer();
    const dispose = vi.spyOn(WebGLRenderTarget.prototype, 'dispose');
    const post = createPostPipeline(fake.renderer, base);
    post.render(scene, camera, 1 / 60);
    post.setQuality('medium');
    post.render(scene, camera, 1 / 60);
    expect(dispose).toHaveBeenCalledTimes(8);
    expect(post.passes).toBe(6);
    post.setQuality('low');
    post.render(scene, camera, 1 / 60);
    expect(dispose).toHaveBeenCalledTimes(12);
    expect(post.info.targets).toBe(0);
    post.dispose();
  });

  it('dispose frees every buffer and material and stops listening', () => {
    const fake = fakeRenderer();
    const post = createPostPipeline(fake.renderer, base);
    post.render(scene, camera, 1 / 60);
    const materials = new Set(fake.draws.slice(1).map((d) => d.material!));
    expect(materials.size).toBe(5);
    const freed = new Set<unknown>();
    for (const m of materials) m.addEventListener('dispose', () => freed.add(m));
    const dispose = vi.spyOn(WebGLRenderTarget.prototype, 'dispose');
    expect(fake.listenerCount('webglcontextrestored')).toBe(1);
    post.dispose();
    post.dispose();
    expect(dispose).toHaveBeenCalledTimes(8);
    expect(freed.size).toBe(5);
    expect(fake.listenerCount('webglcontextrestored')).toBe(0);
    expect(post.info.targets).toBe(0);
    fake.draws.length = 0;
    post.render(scene, camera, 1 / 60);
    expect(fake.draws).toHaveLength(0);
  });

  it('draws nothing while the context is lost and rebuilds everything when it is back', () => {
    const fake = fakeRenderer();
    const post = createPostPipeline(fake.renderer, base);
    post.render(scene, camera, 1 / 60);
    const old = fake.draws[0]!.target;
    fake.state.lost = true;
    fake.draws.length = 0;
    post.render(scene, camera, 1 / 60);
    expect(post.passes).toBe(0);
    expect(fake.draws).toHaveLength(0);
    fake.state.lost = false;
    const dispose = vi.spyOn(WebGLRenderTarget.prototype, 'dispose');
    fake.emit('webglcontextrestored');
    post.render(scene, camera, 1 / 60);
    expect(post.passes).toBe(12);
    expect(post.info.builds).toBe(2);
    expect(fake.draws[0]!.target).not.toBe(old);
    // the dead buffers belong to the old context: they are dropped, not deleted through the new one
    expect(dispose).not.toHaveBeenCalled();
    post.dispose();
    expect(dispose).toHaveBeenCalledTimes(8);
  });

  it('falls back to 8-bit buffers where half float cannot be rendered to', () => {
    const fake = fakeRenderer({ hdr: false });
    const post = createPostPipeline(fake.renderer, { ...base, quality: 'medium' });
    post.render(scene, camera, 1 / 60);
    expect(post.info.hdr).toBe(false);
    expect(post.passes).toBe(6);
    // nothing is brighter than 1 in such a buffer, so the bright pass starts lower
    expect(fake.draws[1]!.material!.uniforms.uKnee!.value.x).toBeLessThan(1);
    post.dispose();
  });

  it('feeds the composite the state, the theme and the canvas alpha', () => {
    const fake = fakeRenderer({ alpha: true });
    const post = createPostPipeline(fake.renderer, { ...base, theme: 'alien' });
    post.setState({ boost: 1, warp: 1 });
    post.snap();
    post.render(scene, camera, 0);
    const composite = fake.draws.at(-1)!.material!;
    expect(composite.defines).toMatchObject({ BLUR_TAPS: 8 });
    expect(composite.defines).toHaveProperty('KEEP_ALPHA');
    expect(composite.defines).toHaveProperty('STREAKS');
    const motion = composite.uniforms.uMotion!.value as Vector4;
    expect(motion.x).toBeGreaterThan(0);
    expect(motion.w).toBe(1);
    expect(composite.uniforms.uExposure!.value).toBe(1.15);
    expect((composite.uniforms.uBloom!.value as Vector4).w).toBe(GRADES.alien.bloomSaturation);
    expect(composite.uniforms.uAspect!.value).toBeCloseTo(16 / 9, 6);

    post.setTheme('megacity');
    post.setReducedMotion(true);
    post.render(scene, camera, 0);
    expect(motion.x).toBe(0);
    expect(motion.y).toBe(0);
    expect(motion.w).toBe(0);
    expect((composite.uniforms.uBloom!.value as Vector4).w).toBe(GRADES.megacity.bloomSaturation);
    post.dispose();
  });

  it('as the game builds it: no speed lines of its own, two samples on a desktop Medium, the game\'s exposure', () => {
    const fake = fakeRenderer();
    const post = createPostPipeline(fake.renderer, { ...base, quality: 'medium', speedLines: false, samples: { medium: 2 }, exposure: 1.15, theme: 'menu' });
    post.setState({ boost: 1 });
    post.snap();
    post.render(scene, camera, 0);
    const composite = fake.draws.at(-1)!.material!;
    expect(composite.defines).not.toHaveProperty('SPEED_LINES');
    expect(composite.defines).toMatchObject({ BLUR_TAPS: 4 });
    expect(post.info.samples).toBe(2);
    // the boost is still there as blur; only the lines are left to the effects module
    expect((composite.uniforms.uMotion!.value as Vector4).x).toBeGreaterThan(0);
    // High keeps its own four samples, and a hit pulse fades by itself
    post.setQuality('high');
    post.pulse('hit');
    post.render(scene, camera, 0);
    expect(post.info.samples).toBe(4);
    const high = fake.draws.at(-1)!.material!;
    expect(high.defines).not.toHaveProperty('SPEED_LINES');
    expect((high.uniforms.uPunch!.value as Vector4).x).toBeGreaterThan(0.3);
    for (let i = 0; i < 120; i++) post.render(scene, camera, 1 / 30);
    expect((high.uniforms.uPunch!.value as Vector4).x).toBe(0);
    // the flash is never pulsed by the game and stays dark
    expect((high.uniforms.uPunch!.value as Vector4).y).toBe(0);
    post.dispose();
  });

  it('a tier change rebuilds the chain once, on the next frame, and a resize after it is in place', () => {
    const fake = fakeRenderer();
    const post = createPostPipeline(fake.renderer, { ...base, quality: 'medium' });
    post.render(scene, camera, 1 / 60);
    const builds = post.info.builds;
    post.setQuality('medium'); // nothing changed: nothing happens
    post.render(scene, camera, 1 / 60);
    expect(post.info.builds).toBe(builds);
    post.setQuality('low');
    post.setSize(1280, 720, 0.75);
    post.render(scene, camera, 1 / 60);
    expect(post.info.builds).toBe(builds + 1);
    expect(post.info.chain).toBe(false);
    expect(post.passes).toBe(1);
    // the dynamic resolution of Low moves the scale all the time: no buffers, so nothing to do
    for (const ratio of [0.7, 0.65, 0.6, 0.65]) {
      post.setSize(1280, 720, ratio);
      post.render(scene, camera, 1 / 60);
    }
    expect(post.info.builds).toBe(builds + 1);
    post.dispose();
  });

  it('allocates no uniform objects from frame to frame', () => {
    const fake = fakeRenderer();
    const post = createPostPipeline(fake.renderer, base);
    post.render(scene, camera, 1 / 60);
    const composite = fake.draws.at(-1)!.material!;
    const before = Object.values(composite.uniforms).map((u) => u.value as unknown);
    post.setState({ boost: 1 });
    for (let i = 0; i < 10; i++) post.render(scene, camera, 1 / 60);
    const after = Object.values(composite.uniforms).map((u) => u.value as unknown);
    after.forEach((value, i) => {
      if (typeof value === 'object' && value !== null) expect(value).toBe(before[i]);
    });
    post.dispose();
  });
});

describe('shader sources', () => {
  const sources = { FULLSCREEN_VERTEX, BRIGHT_FRAGMENT, DOWN_FRAGMENT, UP_FRAGMENT, STREAK_FRAGMENT, COMPOSITE_FRAGMENT, OVERLAY_FRAGMENT };

  it('declare their precision, balance their braces and conditionals, and have no unbounded loops', () => {
    for (const [name, source] of Object.entries(sources)) {
      expect(source, name).toContain('precision highp float;');
      expect(source.split('{').length, name).toBe(source.split('}').length);
      expect((source.match(/#if/g) ?? []).length, name).toBe((source.match(/#endif/g) ?? []).length);
      expect(source, name).not.toMatch(/while\s*\(/);
      expect(source, name).not.toContain('gl_FragColor');
    }
  });

  it('the composite tone maps exactly once and dithers last', () => {
    expect(COMPOSITE_FRAGMENT.match(/neutralToneMap\(col/g)).toHaveLength(1);
    const dither = COMPOSITE_FRAGMENT.lastIndexOf('/ 255.0');
    expect(dither).toBeGreaterThan(COMPOSITE_FRAGMENT.lastIndexOf('uVignette.a'));
    expect(COMPOSITE_FRAGMENT.indexOf('outColor = ', dither)).toBeGreaterThan(dither);
  });
});
