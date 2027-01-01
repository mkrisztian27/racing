/**
 * The dome: a box around the camera that shows the painted cube map and adds the cheap live
 * layers on top (scrolling clouds and lightning, aurora and mist, the sun's glare, the moons).
 * The vertex shader drops the camera's translation, so the sky is infinitely far away whatever
 * the camera does, and it is defined by direction alone: it never asks which way is up.
 */
import { BackSide, BoxGeometry, Mesh, ShaderMaterial, Vector4, type IUniform, type Texture } from 'three';
import { ALL_SKY_PARTS, SKY_HORIZON, SKY_ORDER, type SkyParts, type SkyTheme, type SkyTier } from './config';
import { AURORA, lin, MOON, SKY_ART, vec3 } from './glsl';

export interface DomeUniforms {
  uSky: IUniform<Texture>;
  uNoise: IUniform<Texture>;
  /** Two scroll offsets (0..1) for the noise texture. */
  uScroll: IUniform<Vector4>;
  /** megacity: lightning direction and intensity. orbital: sun gain in x. */
  uEvent: IUniform<Vector4>;
  /** Brightness of the whole dome (1: as painted). */
  uGain: IUniform<number>;
}

const VERTEX = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position * 100.0, 1.0);
  gl_Position = p.xyww;
}
`;

const HEAD = /* glsl */ `
uniform samplerCube uSky;
uniform sampler2D uNoise;
uniform vec4 uScroll;
uniform vec4 uEvent;
uniform float uGain;
in vec3 vDir;
`;

const TAIL = /* glsl */ `
  gl_FragColor = vec4(col * uGain, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const MEGACITY = /* glsl */ `
${HEAD}
${MOON}
void main() {
  vec3 d = normalize(vDir);
  vec4 s = texture(uSky, d);
  vec3 col = s.rgb;
  float e = max(d.y, 0.0);
  // a second, drifting layer of cloud from the shared noise texture
  vec2 p = d.xz / (e + 0.1);
  float n = texture(uNoise, p * 0.042 + uScroll.xy).a;
  #if CLOUD_TAPS >= 2
  n = n * 0.68 + texture(uNoise, p * 0.1 + uScroll.zw).r * 0.32;
  #endif
  #if CLOUD_TAPS >= 3
  n += (texture(uNoise, p * 0.23 - uScroll.zw * 2.0).a - 0.5) * 0.14;
  #endif
  float fade = smoothstep(0.02, 0.15, d.y) * (1.0 - 0.6 * smoothstep(0.4, 0.95, e));
  float c = smoothstep(0.5, 0.76, n) * fade;
  float cover = clamp(s.a + c * 0.8, 0.0, 1.0);
  #ifdef PART_MOONS
  if (d.y > 0.0) {
    // the drifting layer only veils the moons lightly; the painted clouds hide them
    float veil = clamp(s.a + c * 0.3, 0.0, 1.0);
    col = moon(col, d, ${vec3(SKY_ART.megacityMoon)}, ${SKY_ART.megacityMoonRadius.toFixed(4)}, ${lin(0xffd9ec)}, normalize(vec3(-0.55, 0.45, 0.7)), veil);
    col = moon(col, d, ${vec3(SKY_ART.megacityMoon2)}, ${SKY_ART.megacityMoon2Radius.toFixed(4)}, ${lin(0x9fe8ff)}, normalize(vec3(0.6, 0.3, 0.74)), veil);
  }
  #endif
  float light = exp(-e * 3.0);
  vec3 cloud = mix(${lin(0x17133c)}, ${lin(0x5a2a84)}, light);
  cloud += ${lin(0xe0569f)} * light * 0.7 * (1.0 - smoothstep(0.5, 0.68, n));
  col = mix(col, cloud, c * 0.78);
  // distant lightning inside the clouds: a soft patch, brightest where the cloud is thick
  float f = max(dot(d, uEvent.xyz), 0.0);
  f *= f; f *= f; f *= f; f *= f;
  col += ${lin(0xc9b8ff)} * (uEvent.w * f * (0.12 + 0.88 * cover));
${TAIL}`;

const ORBITAL = /* glsl */ `
${HEAD}
void main() {
  vec3 d = normalize(vDir);
  vec3 col = texture(uSky, d).rgb;
  #ifdef PART_SUN
  float c = dot(d, SUN);
  if (c > 0.0) {
    float c2 = c * c;
    // powers of the cosine by repeated squaring: wide veil, halo, tight glare
    float c8 = c2 * c2; c8 *= c8;
    float c64 = c8 * c8; c64 *= c64; c64 *= c64;
    float c256 = c64 * c64; c256 *= c256;
    float c2k = c256 * c256; c2k *= c2k; c2k *= c2k;
    float glow = c8 * 0.03 + c64 * 0.1 + c256 * 0.45 + c2k * 1.6;
    #ifdef SPIKES
    vec3 su = normalize(cross(SUN, vec3(0.31, 0.93, 0.2)));
    vec3 sv = cross(SUN, su);
    vec2 uv = vec2(dot(d, su), dot(d, sv));
    vec2 k = abs(uv);
    vec2 g = abs(vec2(uv.x + uv.y, uv.x - uv.y)) * 0.7071;
    glow += 0.9 * (exp(-k.y * 170.0 - k.x * 7.0) + exp(-k.x * 170.0 - k.y * 9.0));
    glow += 0.35 * (exp(-g.y * 210.0 - g.x * 14.0) + exp(-g.x * 210.0 - g.y * 14.0));
    #endif
    float core = smoothstep(SUN_COS * 0.99997, SUN_COS * 1.00002, c);
    col += ${lin(0xffe9c4)} * glow * uEvent.x + vec3(1.0, 0.96, 0.88) * (core * 6.0 * uEvent.x);
  }
  #endif
${TAIL}`;

const ALIEN = /* glsl */ `
${HEAD}
${MOON}
${AURORA}
void main() {
  vec3 d = normalize(vDir);
  vec4 s = texture(uSky, d);
  vec3 col = s.rgb;
  if (d.y > 0.0) {
    #ifdef PART_MOONS
    col = moon(col, d, ${vec3(SKY_ART.alienMoon)}, ${SKY_ART.alienMoonRadius.toFixed(4)}, ${lin(0xd9fff0)}, normalize(vec3(0.62, 0.25, 0.74)), 0.0);
    #endif
    col += aurora(d, uScroll) * s.a;
  }
  // thin mist drifting along the horizon
  vec2 ring = d.xz * inversesqrt(dot(d.xz, d.xz) + 1e-4);
  vec2 muv = ring * 0.5 + vec2(d.y * 1.7, d.y * -0.9) + uScroll.zw;
  float m = texture(uNoise, muv).a;
  #if CLOUD_TAPS >= 2
  m = m * 0.62 + 0.38 * texture(uNoise, muv * 2.3 - uScroll.zw * 1.5).r;
  #endif
  float band = smoothstep(0.0, 0.025, d.y) * exp(-d.y * 11.0);
  col = mix(col, ${lin(0x7fe8d2)}, band * smoothstep(0.38, 0.8, m) * 0.5);
${TAIL}`;

const FRAGMENTS: Record<SkyTheme, string> = { megacity: MEGACITY, orbital: ORBITAL, alien: ALIEN, menu: ORBITAL };

export interface Dome {
  mesh: Mesh;
  uniforms: DomeUniforms;
  dispose(): void;
}

export function createDome(theme: SkyTheme, tier: SkyTier, sky: Texture, noise: Texture, parts: SkyParts = ALL_SKY_PARTS): Dome {
  const uniforms: DomeUniforms = {
    uSky: { value: sky },
    uNoise: { value: noise },
    uScroll: { value: new Vector4() },
    uEvent: { value: new Vector4(1, 0, 0, 0) },
    uGain: { value: 1 },
  };
  const sunRadius = theme === 'menu' ? 0.016 : 0.021;
  const defines: Record<string, string | number> = {
    CLOUD_TAPS: tier.cloudTaps,
    AURORA_CURTAINS: tier.auroraCurtains,
    SUN: vec3(SKY_ART.orbitalSun),
    SUN_COS: Math.cos(sunRadius).toFixed(7),
    HORIZON: lin(SKY_HORIZON[theme]),
  };
  if (tier.spikes) defines.SPIKES = 1;
  if (parts.moons) defines.PART_MOONS = 1;
  if (parts.sun) defines.PART_SUN = 1;
  const geometry = new BoxGeometry(2, 2, 2);
  const material = new ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, IUniform>,
    defines,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENTS[theme],
    side: BackSide,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  material.name = `sky-dome-${theme}`;
  const mesh = new Mesh(geometry, material);
  mesh.name = 'sky-dome';
  mesh.renderOrder = SKY_ORDER.dome;
  mesh.frustumCulled = false;
  return {
    mesh,
    uniforms,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
