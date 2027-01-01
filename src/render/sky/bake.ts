/**
 * Paints a theme's sky once into a cube map. The heavy noise (bent, layered, five octaves deep)
 * runs here at load and never again: every frame after that the dome costs one cube-map lookup.
 * RGB is the picture, never brighter than 1 so it stays under the bloom threshold; alpha is a
 * mask for the live layers (megacity: cloud cover, alien: open sky not hidden by hills, orbital: nebula).
 */
import {
  BufferAttribute,
  BufferGeometry,
  LinearFilter,
  Mesh,
  NoBlending,
  OrthographicCamera,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  UnsignedByteType,
  Vector3,
  WebGLCubeRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { SKY_HORIZON, type SkyParts, type SkyTheme } from './config';
import { BAKE_VERTEX, bakeFragment } from './glsl';
import { makeRandom } from './random';

/** The part of the renderer the sky uses; a stub of it is enough for tests. */
export type SkyRenderer = Pick<WebGLRenderer, 'getRenderTarget' | 'getActiveCubeFace' | 'getActiveMipmapLevel' | 'setRenderTarget' | 'render' | 'getDrawingBufferSize' | 'readRenderTargetPixels'>;

/**
 * Cube-map face frames in the order +X −X +Y −Y +Z −Z: [forward, right, up] such that the
 * direction drawn at normalised device coordinates (x, y) is forward + x·right + y·up.
 */
export const CUBE_FACES: readonly (readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]])[] = [
  [[1, 0, 0], [0, 0, -1], [0, -1, 0]],
  [[-1, 0, 0], [0, 0, 1], [0, -1, 0]],
  [[0, 1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, -1, 0], [1, 0, 0], [0, 0, -1]],
  [[0, 0, 1], [1, 0, 0], [0, -1, 0]],
  [[0, 0, -1], [-1, 0, 0], [0, -1, 0]],
];

/** Noise offsets for a seed: the same seed paints the same sky on every device. */
export function seedOffset(seed: number): [number, number, number] {
  const random = makeRandom(seed ^ 0x51a7c0de);
  return [random() * 64 + 3, random() * 64 + 3, random() * 64 + 3];
}

export interface BakeOptions {
  theme: SkyTheme;
  faceSize: number;
  seed: number;
  noise: Texture;
  /** Wait for the GPU to finish so that `ms` is the real cost; otherwise only the submit time. */
  measure: boolean;
  /** The parts to paint; default all of them. */
  parts?: SkyParts;
}

export interface BakedSky {
  target: WebGLCubeRenderTarget;
  /** Milliseconds the first painting took. */
  ms: number;
  /** Paints the six faces again into the same cube map (after a lost WebGL context came back). */
  repaint(): void;
  dispose(): void;
}

export function bakeSky(renderer: SkyRenderer, o: BakeOptions): BakedSky {
  const started = performance.now();
  const target = new WebGLCubeRenderTarget(o.faceSize, {
    type: UnsignedByteType,
    format: RGBAFormat,
    colorSpace: SRGBColorSpace, // 8 bits go much further in the dark when stored sRGB-encoded
    generateMipmaps: false,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: false,
  });
  target.texture.name = `sky-${o.theme}`;

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const material = new ShaderMaterial({
    uniforms: {
      uRight: { value: new Vector3() },
      uUp: { value: new Vector3() },
      uFwd: { value: new Vector3() },
      uSeed: { value: new Vector3(...seedOffset(o.seed)) },
      // painted star dust is sized in texels of the face; the largest dots are dimmed on small
      // faces, and left out on the smallest, where they would be magnified into blobs (the
      // crisp star points on top carry the sky there)
      uStarScale: { value: o.faceSize >= 1024 ? 1 : o.faceSize >= 512 ? 0.7 : 0.55 },
      uStarGain: { value: o.faceSize >= 1024 ? 1 : o.faceSize >= 512 ? 0.7 : 0 },
      uNoise: { value: o.noise },
    },
    vertexShader: BAKE_VERTEX,
    fragmentShader: bakeFragment(o.theme, SKY_HORIZON[o.theme], o.parts),
    depthTest: false,
    depthWrite: false,
    blending: NoBlending,
    toneMapped: false,
    fog: false,
  });
  material.name = `sky-bake-${o.theme}`;
  const quad = new Mesh(geometry, material);
  quad.frustumCulled = false;
  const scene = new Scene();
  scene.add(quad);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  function repaint(): void {
    const before = renderer.getRenderTarget();
    const beforeFace = renderer.getActiveCubeFace();
    const beforeMip = renderer.getActiveMipmapLevel();
    for (let face = 0; face < 6; face++) {
      const [fwd, right, up] = CUBE_FACES[face]!;
      (material.uniforms.uFwd!.value as Vector3).set(fwd[0], fwd[1], fwd[2]);
      (material.uniforms.uRight!.value as Vector3).set(right[0], right[1], right[2]);
      (material.uniforms.uUp!.value as Vector3).set(up[0], up[1], up[2]);
      renderer.setRenderTarget(target, face);
      renderer.render(scene, camera);
    }
    if (o.measure) {
      // reading one pixel back makes the driver finish the painting before the clock stops
      renderer.readRenderTargetPixels(target, 0, 0, 1, 1, new Uint8Array(4), 5);
    }
    renderer.setRenderTarget(before, beforeFace, beforeMip);
  }
  repaint();
  return {
    target,
    ms: performance.now() - started,
    repaint,
    dispose() {
      // the painting program is a few kilobytes: it is kept until now so a lost context can be repainted
      geometry.dispose();
      material.dispose();
      target.dispose();
    },
  };
}
