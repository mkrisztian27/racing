/**
 * A ringed gas giant in the far sky, drawn on one flat card: the sphere, its bands drifting
 * round, the day and night sides, the ring in front of and behind it and the planet's shadow on
 * the ring are all worked out per pixel. Two triangles, one draw call, no texture.
 *
 * It belongs to the sky: it is drawn right after the painted dome with the depth test off and
 * follows the camera, so it has no parallax. Nothing on it is brighter than 1 except the thin
 * sunlit limb, so the glow pass leaves it calm.
 */
import { Color, CustomBlending, Mesh, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, ShaderMaterial, Vector3, type PerspectiveCamera } from 'three';

const VERTEX = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xy * 2.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
varying vec2 vP;
uniform float uTurn;
uniform vec3 uSun;
uniform vec3 uAxis;
uniform vec3 uTintA;
uniform vec3 uTintB;
uniform vec3 uRing;
uniform float uGain;
const float R = 0.42;
float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float bandNoise(float x) {
  float i = floor(x);
  float f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash(i), hash(i + 1.0), f);
}
void main() {
  vec2 p = vP;
  float d2 = dot(p, p);
  vec3 col = vec3(0.0);
  float alpha = 0.0;
  // the ring: a tilted plane through the centre, seen from far away
  vec3 axis = normalize(uAxis);
  float zr = -(axis.x * p.x + axis.y * p.y) / axis.z;
  vec3 q = vec3(p, zr);
  float rr = length(q) / R;
  float ring = smoothstep(1.32, 1.36, rr) * smoothstep(2.28, 2.2, rr);
  float lanes = 0.45 + 0.55 * bandNoise(rr * 11.0) * (0.6 + 0.4 * bandNoise(rr * 37.0));
  lanes *= 1.0 - 0.8 * smoothstep(0.03, 0.0, abs(rr - 1.78));
  // the planet's shadow falls across the ring on the side away from the sun
  float along = dot(q, uSun);
  float off = length(q - uSun * along);
  float shadow = mix(1.0, 0.12, smoothstep(R * 1.02, R * 0.9, off) * step(along, 0.0));
  vec3 ringCol = uRing * lanes * shadow * (0.55 + 0.45 * abs(uSun.z));
  float ringA = ring * lanes * 0.85;
  vec3 ringPre = ringCol * ringA;
  if (d2 < R * R) {
    float zs = sqrt(R * R - d2);
    vec3 n = vec3(p, zs) / R;
    // latitude bands round the tilted axis, each drifting at its own pace
    float lat = dot(n, axis);
    vec3 east = normalize(cross(axis, vec3(0.0, 0.0, 1.0)));
    float lon = atan(dot(n, east), dot(n, cross(east, axis)));
    float belt = bandNoise(lat * 9.0 + 4.0);
    float swirl = sin(lon * 3.0 + uTurn * (1.0 + floor(belt * 3.0)) + lat * 14.0) * 0.5 + 0.5;
    float stripes = bandNoise(lat * 23.0 + swirl * 0.7 + 11.0);
    vec3 surface = mix(uTintA, uTintB, smoothstep(0.25, 0.75, belt * 0.65 + stripes * 0.35));
    surface *= 0.82 + 0.18 * swirl;
    float light = dot(n, uSun);
    float day = smoothstep(-0.12, 0.5, light);
    vec3 lit = surface * (0.05 + 0.95 * day);
    float rim = pow(1.0 - n.z, 3.0);
    lit += vec3(0.45, 0.65, 1.0) * rim * (0.12 + 0.75 * day);
    // soft outline: the disc fades into whatever of the ring is behind it
    float edge = smoothstep(R * R, R * R * 0.93, d2);
    if (zr < zs) {
      col = lit * edge + ringPre * (1.0 - edge);
      alpha = edge + ringA * (1.0 - edge);
    } else {
      col = ringPre + lit * edge * (1.0 - ringA);
      alpha = ringA + edge * (1.0 - ringA);
    }
  } else {
    // a breath of air round the sunlit side
    float halo = exp(-(sqrt(d2) - R) * 26.0) * 0.35 * smoothstep(-0.3, 0.6, dot(normalize(vec3(p, 0.0)), uSun));
    col = ringPre + vec3(0.4, 0.6, 1.0) * halo * (1.0 - ringA);
    alpha = ringA;
  }
  gl_FragColor = vec4(col * uGain, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface Planet {
  readonly mesh: Mesh;
  /** Keeps the card in its place in the sky, facing the camera. `time` turns the bands. */
  update(camera: PerspectiveCamera, time: number): void;
  dispose(): void;
}

/**
 * `direction`: where it hangs in the sky (world space). `size`: the width of its card as seen, in
 * radians; the planet's disc is 0.42 of that, the ring reaches to 0.96.
 */
export function createPlanet(direction: Vector3, size: number, reducedMotion: boolean): Planet {
  const uniforms = {
    uTurn: { value: 0 },
    uSun: { value: new Vector3(-0.55, 0.45, 0.7).normalize() },
    uAxis: { value: new Vector3(0.28, 0.9, 0.34).normalize() },
    uTintA: { value: new Color(0xe8874f).convertSRGBToLinear() },
    uTintB: { value: new Color(0x6a3ab8).convertSRGBToLinear() },
    uRing: { value: new Color(0xbfd6ff).convertSRGBToLinear() },
    uGain: { value: 0.78 },
  };
  const material = new ShaderMaterial({
    name: 'menu-planet',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms,
    toneMapped: false,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    fog: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    premultipliedAlpha: true,
  });
  const geometry = new PlaneGeometry(1, 1);
  const mesh = new Mesh(geometry, material);
  mesh.name = 'menu-planet';
  mesh.frustumCulled = false;
  // after the painted sky and its stars (-20 .. -18), before everything with depth
  mesh.renderOrder = -9;
  const DISTANCE = 900;
  mesh.scale.setScalar(2 * DISTANCE * Math.tan(size / 2));
  const dir = direction.clone().normalize();
  return {
    mesh,
    update(camera, time) {
      mesh.position.copy(camera.position).addScaledVector(dir, DISTANCE);
      mesh.quaternion.copy(camera.quaternion);
      // whole steps of speed per belt (see the shader), so the turn can wrap unseen
      uniforms.uTurn.value = reducedMotion ? 0 : (time * 0.045) % (Math.PI * 2);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
