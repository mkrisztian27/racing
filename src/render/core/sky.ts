/** Sky: a gradient dome with stars, centred on the camera so it never gets closer. */
import { BackSide, BufferAttribute, BufferGeometry, Color, Group, Mesh, Points, ShaderMaterial, SphereGeometry, type Vector3 } from 'three';

export interface SkyColors {
  top: number;
  horizon: number;
  bottom: number;
  /** 0..1 fraction of the star field to draw. */
  stars: number;
}

export interface Sky {
  readonly group: Group;
  /** Keeps the dome around the camera. */
  follow(position: Vector3): void;
  dispose(): void;
}

const RADIUS = 900;
const STAR_COUNT = 900;

/** Small deterministic generator: the sky must look the same on every device and every run. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function createSky(colors: SkyColors): Sky {
  const group = new Group();
  group.name = 'sky';

  const domeGeometry = new SphereGeometry(RADIUS, 24, 16);
  const domeMaterial = new ShaderMaterial({
    uniforms: { uTop: { value: new Color(colors.top) }, uHorizon: { value: new Color(colors.horizon) }, uBottom: { value: new Color(colors.bottom) } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uBottom;
      varying vec3 vDir;
      void main() {
        float h = normalize(vDir).y;
        // a tight glowing band at the horizon: most of the sky stays dark so neon stands out
        float up = 1.0 - pow(1.0 - clamp(h, 0.0, 1.0), 5.0);
        float down = 1.0 - pow(1.0 - clamp(-h, 0.0, 1.0), 9.0);
        vec3 col = h > 0.0 ? mix(uHorizon, uTop, up) : mix(uHorizon, uBottom, down);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const dome = new Mesh(domeGeometry, domeMaterial);
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  group.add(dome);

  const count = Math.max(0, Math.round(STAR_COUNT * colors.stars));
  const random = lcg(20270101);
  const positions = new Float32Array(count * 3);
  const shades = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    // uniform on the sphere
    const z = random() * 2 - 1;
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(1 - z * z);
    positions.set([Math.cos(a) * r * RADIUS * 0.95, z * RADIUS * 0.95, Math.sin(a) * r * RADIUS * 0.95], i * 3);
    const b = 0.35 + 0.65 * random() ** 2;
    const tint = random();
    shades.set([b * (0.8 + 0.2 * tint), b * 0.9, b * (1 - 0.2 * tint)], i * 3);
  }
  const starGeometry = new BufferGeometry();
  starGeometry.setAttribute('position', new BufferAttribute(positions, 3));
  starGeometry.setAttribute('color', new BufferAttribute(shades, 3));
  const starMaterial = new ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute vec3 color;
      varying vec3 vColor;
      void main() {
        vColor = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = 2.0;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        gl_FragColor = vec4(vColor, 1.0);
        #include <colorspace_fragment>
      }`,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const stars = new Points(starGeometry, starMaterial);
  stars.renderOrder = -9;
  stars.frustumCulled = false;
  if (count > 0) group.add(stars);

  return {
    group,
    follow(position) {
      group.position.copy(position);
    },
    dispose() {
      domeGeometry.dispose();
      domeMaterial.dispose();
      starGeometry.dispose();
      starMaterial.dispose();
    },
  };
}
