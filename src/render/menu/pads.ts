/**
 * What ties a hovering kart to the deck: a soft shadow under it and a ring of light in its seat's
 * colour, both in one small quad per racer. All of them are one instanced draw call.
 */
import { Color, CustomBlending, InstancedMesh, Matrix4, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, ShaderMaterial } from 'three';

const VERTEX = /* glsl */ `
varying vec2 vUv;
varying vec3 vTint;
void main() {
  vUv = uv * 2.0 - 1.0;
  vTint = instanceColor;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
varying vec2 vUv;
varying vec3 vTint;
uniform float uPulse;
void main() {
  float r = length(vUv);
  float shadow = 0.62 * smoothstep(0.78, 0.18, length(vUv * vec2(1.0, 0.8)));
  // Squared by hand: pow() of a negative number is undefined, and Apple's GPUs answer with no number at all.
  float k = (r - 0.8) / 0.055;
  float ring = exp(-k * k) * (0.8 + 0.2 * uPulse);
  float pool = 0.13 * smoothstep(0.95, 0.1, r);
  gl_FragColor = vec4(vTint * (ring * 1.5 + pool) * (1.0 - shadow * 0.6), shadow);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface Pads {
  readonly mesh: InstancedMesh;
  /** Places pad `index`; `size` is its width in metres. */
  set(index: number, x: number, z: number, size: number, color: string): void;
  setCount(count: number): void;
  update(time: number): void;
  dispose(): void;
}

export function createPads(capacity: number): Pads {
  const uniforms = { uPulse: { value: 0 } };
  const material = new ShaderMaterial({
    name: 'menu-pads',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms,
    toneMapped: false,
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    premultipliedAlpha: true,
  });
  const geometry = new PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new InstancedMesh(geometry, material, capacity);
  mesh.name = 'menu-pads';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  const matrix = new Matrix4();
  const tint = new Color();
  for (let i = 0; i < capacity; i++) mesh.setColorAt(i, tint.set(0xffffff));
  mesh.count = 0;
  return {
    mesh,
    set(index, x, z, size, color) {
      matrix.makeScale(size, 1, size).setPosition(x, 0.105, z);
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, tint.set(color));
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    setCount(count) {
      mesh.count = count;
    },
    update(time) {
      uniforms.uPulse.value = Math.sin(time * 1.6);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
