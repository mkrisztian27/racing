/**
 * The small extras, one draw call each: searchlight beams (megacity), lens-flare ghosts and the
 * shooting star (orbital), floating spores (alien). All animated in their vertex shaders.
 */
import { AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, Mesh, Points, ShaderMaterial, Vector3, type IUniform } from 'three';
import { SKY_ORDER } from './config';
import { SKY_ART, vec3 } from './glsl';
import { makeRandom } from './random';

export interface Layer<U> {
  object: Mesh | Points;
  uniforms: U;
  dispose(): void;
}

/**
 * `overWorld` false: part of the sky, drawn additively in the opaque pass straight after the dome
 * so the world always covers it. True: sorted with the transparent things of the world.
 */
function additive(name: string, uniforms: Record<string, IUniform>, vertexShader: string, fragmentShader: string, overWorld: boolean, depthTest = false): ShaderMaterial {
  const material = new ShaderMaterial({ uniforms, vertexShader, fragmentShader, blending: AdditiveBlending, transparent: overWorld, depthTest, depthWrite: false, toneMapped: false, fog: false, side: DoubleSide });
  material.name = name;
  return material;
}

/** `count` quads: corners in `position.xy` (x 0..1 along, y −1..1 across), plus per-quad attributes. */
function quads(count: number, perQuad: Record<string, { size: number; values: (i: number) => number[] }>, centred = false): BufferGeometry {
  const corners = centred ? [-1, -1, 1, -1, 1, 1, -1, 1] : [0, -1, 1, -1, 1, 1, 0, 1];
  const position = new Float32Array(count * 12);
  const index = new Uint16Array(count * 6);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < 4; c++) position.set([corners[c * 2]!, corners[c * 2 + 1]!, 0], i * 12 + c * 3);
    index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  for (const [name, spec] of Object.entries(perQuad)) {
    const data = new Float32Array(count * 4 * spec.size);
    for (let i = 0; i < count; i++) {
      const v = spec.values(i);
      for (let c = 0; c < 4; c++) data.set(v, (i * 4 + c) * spec.size);
    }
    geometry.setAttribute(name, new BufferAttribute(data, spec.size));
  }
  return geometry;
}

// ---- megacity: searchlights far away ------------------------------------------------------------

export interface BeamUniforms {
  uPhase: IUniform<number>;
  uRate: IUniform<number>;
}

export function createBeams(count: number, seed: number): Layer<BeamUniforms> {
  const random = makeRandom(seed ^ 0xbea35);
  const tints = [
    [0.55, 0.9, 1.0],
    [1.0, 0.55, 0.9],
    [0.8, 0.75, 1.0],
  ];
  const beams = Array.from({ length: count }, (_, i) => ({
    azimuth: ((i + 0.25 + 0.5 * random()) / count) * Math.PI * 2,
    sway: 0.25 + 0.3 * random(),
    cycles: 2 * Math.round(12 + 14 * random()), // one sweep every 20–40 s
    phase: random(),
    tint: tints[i % tints.length]!,
    gain: 0.2 + 0.12 * random(),
  }));
  const geometry = quads(count, {
    aBeam: { size: 4, values: (i) => [beams[i]!.azimuth, beams[i]!.sway, beams[i]!.cycles, beams[i]!.phase] },
    aColor: { size: 3, values: (i) => beams[i]!.tint.map((c) => c * beams[i]!.gain) },
  });
  const uniforms: BeamUniforms = { uPhase: { value: 0 }, uRate: { value: 1 } };
  const material = additive(
    'sky-beams',
    uniforms as unknown as Record<string, IUniform>,
    /* glsl */ `
      in vec4 aBeam;
      in vec3 aColor;
      uniform highp float uPhase;
      uniform float uRate;
      out vec2 vUv;
      out vec3 vColor;
      void main() {
        highp float turn = fract(uPhase * aBeam.z * uRate + aBeam.w);
        float lean = aBeam.y * sin(6.2831853 * turn);
        vec3 base = vec3(sin(aBeam.x), 0.0, -cos(aBeam.x));
        vec3 tangent = vec3(cos(aBeam.x), 0.0, sin(aBeam.x));
        vec3 axis = cos(lean) * vec3(0.0, 1.0, 0.0) + sin(lean) * tangent;
        vec3 across = cos(lean) * tangent - sin(lean) * vec3(0.0, 1.0, 0.0);
        float width = 0.004 + 0.034 * position.x;
        vec3 p = base + axis * (position.x * 0.8) + across * (position.y * width);
        vec4 clip = projectionMatrix * vec4(mat3(modelViewMatrix) * p * 100.0, 1.0);
        gl_Position = clip.xyww;
        vUv = position.xy;
        vColor = aColor;
      }`,
    /* glsl */ `
      in vec2 vUv;
      in vec3 vColor;
      void main() {
        float across = 1.0 - abs(vUv.y);
        float along = max(1.0 - vUv.x, 0.0); // never below zero: the square root would poison the pixel
        float a = across * across * along * sqrt(along) * smoothstep(0.0, 0.03, vUv.x);
        gl_FragColor = vec4(vColor * a, 1.0);
        #include <colorspace_fragment>
      }`,
    false,
  );
  const mesh = new Mesh(geometry, material);
  mesh.name = 'sky-beams';
  mesh.renderOrder = SKY_ORDER.beams;
  mesh.frustumCulled = false;
  return { object: mesh, uniforms, dispose: () => (geometry.dispose(), material.dispose()) };
}

// ---- orbital: lens-flare ghosts -----------------------------------------------------------------

export interface FlareUniforms {
  uStrength: IUniform<number>;
}

/**
 * Ghosts sit on the line from the sun through the middle of the screen: `at` 0 is on the sun,
 * 1 the screen centre, 2 the mirror image. `size` is half the height in screen units; kind 0 is a
 * soft disc, 1 a ring, 2 the wide streak through the sun. The first entries are the cheap tier's.
 */
export const FLARE_GHOSTS: readonly { at: number; size: number; kind: number; color: readonly [number, number, number] }[] = [
  { at: 0, size: 0.5, kind: 2, color: [0.5, 0.62, 1.0] },
  { at: 0.42, size: 0.045, kind: 0, color: [0.1, 0.5, 0.45] },
  { at: 1.55, size: 0.075, kind: 0, color: [0.25, 0.2, 0.6] },
  { at: 0.7, size: 0.022, kind: 0, color: [0.6, 0.35, 0.12] },
  { at: 1.28, size: 0.13, kind: 1, color: [0.16, 0.34, 0.5] },
  { at: 1.95, size: 0.22, kind: 1, color: [0.3, 0.14, 0.4] },
  { at: 2.3, size: 0.035, kind: 0, color: [0.5, 0.2, 0.35] },
];

export function createFlares(count: number): Layer<FlareUniforms> {
  const ghosts = FLARE_GHOSTS.slice(0, Math.max(1, Math.min(count, FLARE_GHOSTS.length)));
  const geometry = quads(
    ghosts.length,
    {
      aGhost: { size: 3, values: (i) => [ghosts[i]!.at, ghosts[i]!.size, ghosts[i]!.kind] },
      aColor: { size: 3, values: (i) => [...ghosts[i]!.color] },
    },
    true,
  );
  const uniforms: FlareUniforms = { uStrength: { value: 1 } };
  const material = additive(
    'sky-flares',
    uniforms as unknown as Record<string, IUniform>,
    /* glsl */ `
      in vec3 aGhost;
      in vec3 aColor;
      uniform float uStrength;
      out vec2 vUv;
      out vec3 vColor;
      out float vKind;
      void main() {
        // where the sun is on the screen: view space only, so any camera roll is right
        vec4 sun = projectionMatrix * vec4(mat3(viewMatrix) * ${vec3(SKY_ART.orbitalSun)}, 1.0);
        vec2 s = sun.xy / max(sun.w, 1e-4);
        float reach = max(abs(s.x), abs(s.y));
        float seen = step(0.0, sun.w) * (1.0 - smoothstep(0.95, 1.3, reach)) * uStrength;
        float invAspect = projectionMatrix[0][0] / projectionMatrix[1][1];
        vec2 half_ = aGhost.z > 1.5 ? vec2(aGhost.y, 0.012) : vec2(aGhost.y * invAspect, aGhost.y);
        vec2 centre = s * (1.0 - aGhost.x);
        gl_Position = seen > 0.001 ? vec4(centre + position.xy * half_, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
        vUv = position.xy;
        vKind = aGhost.z;
        vColor = aColor * seen * (0.55 + 0.45 * (1.0 - min(reach, 1.0)));
      }`,
    /* glsl */ `
      in vec2 vUv;
      in vec3 vColor;
      in float vKind;
      void main() {
        float r = length(vUv);
        float a;
        if (vKind > 1.5) {
          float x = 1.0 - abs(vUv.x);
          float y = 1.0 - abs(vUv.y);
          a = x * x * x * x * y * y * 0.4;
        } else if (vKind > 0.5) {
          a = smoothstep(0.35, 0.92, r) * (1.0 - smoothstep(0.92, 1.0, r)) * 0.16 + (1.0 - smoothstep(0.0, 1.0, r)) * 0.03;
        } else {
          a = (1.0 - smoothstep(0.3, 1.0, r)) * (0.1 + 0.16 * r * r);
        }
        gl_FragColor = vec4(vColor * a, 1.0);
        #include <colorspace_fragment>
      }`,
    true,
  );
  const mesh = new Mesh(geometry, material);
  mesh.name = 'sky-flares';
  mesh.renderOrder = 900; // a trick of the lens: over everything
  mesh.frustumCulled = false;
  return { object: mesh, uniforms, dispose: () => (geometry.dispose(), material.dispose()) };
}

// ---- orbital: the odd shooting star -------------------------------------------------------------

export interface ShootingUniforms {
  uFrom: IUniform<Vector3>;
  uAlong: IUniform<Vector3>;
  uProgress: IUniform<number>;
}

export function createShootingStar(): Layer<ShootingUniforms> {
  const geometry = quads(1, {});
  const uniforms: ShootingUniforms = { uFrom: { value: new Vector3(0, 0, -1) }, uAlong: { value: new Vector3(1, 0, 0) }, uProgress: { value: 0 } };
  const material = additive(
    'sky-shooting-star',
    uniforms as unknown as Record<string, IUniform>,
    /* glsl */ `
      uniform vec3 uFrom;
      uniform vec3 uAlong;
      uniform float uProgress;
      out vec2 vUv;
      out float vGain;
      void main() {
        float swell = sin(3.14159265 * uProgress);
        float head = uProgress * 0.42;
        float at = head - (1.0 - position.x) * 0.2 * swell;
        vec3 dir = uFrom * cos(at) + uAlong * sin(at);
        vec3 forward = uAlong * cos(at) - uFrom * sin(at);
        vec3 p = dir + cross(dir, forward) * (position.y * 0.0055);
        vec4 clip = projectionMatrix * vec4(mat3(modelViewMatrix) * p * 100.0, 1.0);
        gl_Position = clip.xyww;
        vUv = position.xy;
        vGain = swell;
      }`,
    /* glsl */ `
      in vec2 vUv;
      in float vGain;
      void main() {
        float across = 1.0 - abs(vUv.y);
        float tail = max(vUv.x, 0.0) * vUv.x * vUv.x;
        float headGlow = smoothstep(0.9, 1.0, vUv.x) * (1.0 - smoothstep(0.985, 1.0, vUv.x));
        float a = across * across * (tail * 0.9 + headGlow * 1.2) * vGain;
        gl_FragColor = vec4(mix(vec3(0.45, 0.7, 1.0), vec3(1.0, 0.98, 0.95), vUv.x * vUv.x) * a * 1.5, 1.0);
        #include <colorspace_fragment>
      }`,
    false,
  );
  const mesh = new Mesh(geometry, material);
  mesh.name = 'sky-shooting-star';
  mesh.renderOrder = SKY_ORDER.beams;
  mesh.frustumCulled = false;
  mesh.visible = false;
  return { object: mesh, uniforms, dispose: () => (geometry.dispose(), material.dispose()) };
}

// ---- alien: spores drifting round the camera ------------------------------------------------------

export interface SporeUniforms {
  uPhase: IUniform<number>;
  uScale: IUniform<number>;
}

/** Half the edge of the box of spores that wraps around the camera, in metres. */
export const SPORE_HALF = 12;

export function createSpores(count: number, seed: number): Layer<SporeUniforms> {
  const random = makeRandom(seed ^ 0x5b02e5);
  const position = new Float32Array(count * 3);
  const spore = new Float32Array(count * 4);
  const color = new Float32Array(count * 3);
  const tints = [
    [0.5, 1.0, 0.55],
    [0.45, 1.0, 0.85],
    [0.8, 0.6, 1.0],
    [1.0, 0.95, 0.6],
  ];
  for (let i = 0; i < count; i++) {
    position.set([(random() * 2 - 1) * SPORE_HALF, (random() * 2 - 1) * SPORE_HALF, (random() * 2 - 1) * SPORE_HALF], i * 3);
    spore.set([random(), 2 * Math.round(20 + 40 * random()), 0.7 + 1.1 * random() * random(), random()], i * 4);
    const tint = tints[Math.floor(random() * tints.length)]!;
    color.set(tint, i * 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('aSpore', new BufferAttribute(spore, 4));
  geometry.setAttribute('aColor', new BufferAttribute(color, 3));
  const uniforms: SporeUniforms = { uPhase: { value: 0 }, uScale: { value: 1 } };
  const material = additive(
    'sky-spores',
    uniforms as unknown as Record<string, IUniform>,
    /* glsl */ `
      in vec4 aSpore;
      in vec3 aColor;
      uniform highp float uPhase;
      uniform float uScale;
      out vec3 vColor;
      const float HALF = ${SPORE_HALF.toFixed(1)};
      void main() {
        highp float turn = fract(uPhase * aSpore.y + aSpore.x);
        float a = 6.2831853 * turn;
        // each spore wanders round a small loop of its own, and the whole field drifts slowly:
        // a whole number of boxes per time wrap, so the wrap is invisible
        vec3 wander = vec3(sin(a), sin(a * 2.0 + aSpore.w * 6.28), cos(a)) * vec3(1.2, 0.7, 1.2);
        highp vec3 p = position + wander + vec3(7.0, 3.0, -5.0) * (2.0 * HALF) * uPhase;
        highp vec3 rel = mod(p - cameraPosition + HALF, 2.0 * HALF) - HALF;
        vec4 mv = viewMatrix * vec4(cameraPosition + rel, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = length(rel);
        float fade = (1.0 - smoothstep(0.6 * HALF, HALF, dist)) * smoothstep(1.0, 3.0, dist);
        float pulse = 0.7 + 0.3 * sin(a * 3.0 + aSpore.w * 40.0);
        vColor = aColor * (fade * pulse);
        gl_PointSize = clamp(aSpore.z * uScale * projectionMatrix[1][1] * 75.0 / max(-mv.z, 0.5), 2.0, 34.0 * uScale);
      }`,
    /* glsl */ `
      in vec3 vColor;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(q, q);
        // a small hot core inside a soft halo
        float a = exp(-r2 * 14.0) * 1.25 + exp(-r2 * 3.5) * 0.28 * (1.0 - r2);
        gl_FragColor = vec4(vColor * max(a, 0.0), 1.0);
        #include <colorspace_fragment>
      }`,
    true,
    true,
  );
  const points = new Points(geometry, material);
  points.name = 'sky-spores';
  points.renderOrder = 5;
  points.frustumCulled = false;
  return { object: points, uniforms, dispose: () => (geometry.dispose(), material.dispose()) };
}
