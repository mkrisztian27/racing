/**
 * GLSL ES 3.00 sources of the screen-effects chain. Every pass draws one triangle that covers the
 * screen. Variants are chosen with #define (see the `defines` of each material in pipeline.ts):
 *   BLUR_TAPS n     composite: scene fetches of the radial blur / colour split loop (0: no loop)
 *   IDLE_CA         composite: a faint colour split at the edges at all times
 *   SPEED_LINES     composite: cartoon speed lines while boosting
 *   STREAKS         composite: add the anamorphic streak buffer
 *   KEEP_ALPHA      composite: the canvas is transparent, pass the scene's alpha through
 *   UP_TAPS 4|8     upsample: diagonal box or full tent
 *
 * Everything is highp: the buffers hold HDR values whose squares overflow mediump, and the dither
 * and the noise need the bits. Time arrives already wrapped (state.ts, TIME_WRAP).
 */

export const FULLSCREEN_VERTEX = /* glsl */ `
precision highp float;
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/**
 * Bright pass. Each of four bilinear fetches (together a 4x4 block of the scene) is thresholded
 * on its own with a soft knee, so a neon line one pixel wide still feeds the glow, then averaged
 * with weights that stop a single very bright pixel from flickering as it moves.
 */
export const BRIGHT_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform vec2 uTexel;
// x: threshold, y: knee half-width, z: brightest value let through, w: gain
uniform vec4 uKnee;
in vec2 vUv;
out vec4 outColor;

vec3 bright(vec2 uv) {
  vec3 c = clamp(texture(tScene, uv).rgb, 0.0, uKnee.z);
  float peak = max(c.r, max(c.g, c.b));
  float soft = clamp(peak - uKnee.x + uKnee.y, 0.0, 2.0 * uKnee.y);
  soft = soft * soft / (4.0 * uKnee.y + 1e-4);
  return c * (uKnee.w * max(soft, peak - uKnee.x) / max(peak, 1e-4));
}

void main() {
  vec3 a = bright(vUv + uTexel * vec2(-1.0, -1.0));
  vec3 b = bright(vUv + uTexel * vec2(1.0, -1.0));
  vec3 c = bright(vUv + uTexel * vec2(-1.0, 1.0));
  vec3 d = bright(vUv + uTexel * vec2(1.0, 1.0));
  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
  float wa = 1.0 / (1.0 + dot(a, LUMA));
  float wb = 1.0 / (1.0 + dot(b, LUMA));
  float wc = 1.0 / (1.0 + dot(c, LUMA));
  float wd = 1.0 / (1.0 + dot(d, LUMA));
  outColor = vec4((a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd), 1.0);
}`;

/** Dual-filter downsample: the centre and four diagonal fetches, five in all. */
export const DOWN_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D tSource;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 sum = texture(tSource, vUv).rgb * 4.0;
  sum += texture(tSource, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  sum += texture(tSource, vUv + uTexel * vec2(1.0, -1.0)).rgb;
  sum += texture(tSource, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  sum += texture(tSource, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  outColor = vec4(sum * 0.125, 1.0);
}`;

/**
 * Tent upsample of the smaller level, blended over the level it is drawn into as
 * result = up * mix + level * (1 - mix)  (blending: ONE, SRC_ALPHA), so no extra buffer is needed.
 */
export const UP_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D tSource;
uniform vec2 uTexel;
uniform float uMix;
in vec2 vUv;
out vec4 outColor;
void main() {
#if UP_TAPS == 8
  vec3 sum = texture(tSource, vUv + uTexel * vec2(-1.0, 0.0)).rgb;
  sum += texture(tSource, vUv + uTexel * vec2(1.0, 0.0)).rgb;
  sum += texture(tSource, vUv + uTexel * vec2(0.0, -1.0)).rgb;
  sum += texture(tSource, vUv + uTexel * vec2(0.0, 1.0)).rgb;
  sum += texture(tSource, vUv + uTexel * vec2(-0.5, -0.5)).rgb * 2.0;
  sum += texture(tSource, vUv + uTexel * vec2(0.5, -0.5)).rgb * 2.0;
  sum += texture(tSource, vUv + uTexel * vec2(-0.5, 0.5)).rgb * 2.0;
  sum += texture(tSource, vUv + uTexel * vec2(0.5, 0.5)).rgb * 2.0;
  sum *= 1.0 / 12.0;
#else
  vec3 sum = texture(tSource, vUv + uTexel * vec2(-0.75, -0.75)).rgb;
  sum += texture(tSource, vUv + uTexel * vec2(0.75, -0.75)).rgb;
  sum += texture(tSource, vUv + uTexel * vec2(-0.75, 0.75)).rgb;
  sum += texture(tSource, vUv + uTexel * vec2(0.75, 0.75)).rgb;
  sum *= 0.25;
#endif
  outColor = vec4(sum * uMix, 1.0 - uMix);
}`;

/**
 * Anamorphic streak: nine fetches along a horizontal line with weights that fall off from the
 * middle. Run twice with a longer step the second time, the two make one long pointed streak.
 */
export const STREAK_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D tSource;
// uv distance between fetches (x only)
uniform float uStep;
// x, y: only light between these two brightnesses and above is let in (first run); z: gain
uniform vec3 uGate;
in vec2 vUv;
out vec4 outColor;

vec3 gate(vec2 uv) {
  vec3 c = texture(tSource, uv).rgb;
  float peak = max(c.r, max(c.g, c.b));
  return c * smoothstep(uGate.x, uGate.y, peak);
}

void main() {
  vec3 sum = gate(vUv) * 0.2;
  sum += (gate(vUv + vec2(uStep, 0.0)) + gate(vUv - vec2(uStep, 0.0))) * 0.152;
  sum += (gate(vUv + vec2(2.0 * uStep, 0.0)) + gate(vUv - vec2(2.0 * uStep, 0.0))) * 0.112;
  sum += (gate(vUv + vec2(3.0 * uStep, 0.0)) + gate(vUv - vec2(3.0 * uStep, 0.0))) * 0.08;
  sum += (gate(vUv + vec2(4.0 * uStep, 0.0)) + gate(vUv - vec2(4.0 * uStep, 0.0))) * 0.056;
  outColor = vec4(sum * uGate.z, 1.0);
}`;

/** Shared by the composite and the overlay. */
const COMMON = /* glsl */ `
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

// Interleaved gradient noise: an ordered pattern with no visible structure at one pixel per cell.
float ign(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}

float hash1(float n) {
  return fract(sin(mod(n, 6283.0) * 12.9898) * 43758.5453);
}
`;

/**
 * The one full-resolution pass: radial blur and colour split, bloom and streaks, hit / flash /
 * warp, tone mapping (the same curve as Three.js NeutralToneMapping, so a picture drawn through
 * the chain matches one drawn straight to the screen), grade, vignette, sRGB and dither.
 */
export const COMPOSITE_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tBloom;
#ifdef STREAKS
uniform sampler2D tStreak;
uniform vec3 uStreakTint;
#endif
uniform float uAspect;
uniform float uTime;
uniform vec2 uJitter;
uniform float uExposure;
// x: blur length, y: colour split, z: speed lines, w: radial stretch
uniform vec4 uMotion;
// x: loss of colour, y: flash, z: tunnel, w: extra glow
uniform vec4 uPunch;
// rgb: bloom tint times intensity, a: bloom saturation
uniform vec4 uBloom;
uniform vec3 uShadows;
uniform vec3 uHighlights;
// x: contrast, y: saturation, z: gamma, w: strength of the whole grade
uniform vec4 uGrade;
// rgb: colour the corners fade to (display), a: strength
uniform vec4 uVignette;
uniform vec3 uLineColor;
in vec2 vUv;
out vec4 outColor;
${COMMON}
vec3 neutralToneMap(vec3 color) {
  const float startCompression = 0.8 - 0.04;
  const float desaturation = 0.15;
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < startCompression) return color;
  float d = 1.0 - startCompression;
  float newPeak = 1.0 - d * d / (peak + d - startCompression);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}

vec3 toDisplay(vec3 c) {
  return mix(c * 12.92, pow(c, vec3(1.0 / 2.4)) * 1.055 - 0.055, step(vec3(0.0031308), c));
}

void main() {
  vec2 p = vUv - 0.5;
  // q: the same with square units (one unit is the screen height); view space, so it is right
  // whichever way the road is turned.
  vec2 q = vec2(p.x * uAspect, p.y);
  float r2 = dot(q, q);
  // 0 across the middle of the screen, 1 towards the corners
  float edge = smoothstep(0.03, 0.5, r2);

  vec2 uv = vUv;
  vec3 col;
#if BLUR_TAPS > 0
  // warp: the picture is pulled outwards, more the further from the middle
  uv = 0.5 + p * (1.0 - uMotion.w * 0.16 * min(r2, 1.0));
  vec2 pr = uv - 0.5;
  // the blur starts further out than the other edge effects: the road ahead stays sharp
  float len = uMotion.x * smoothstep(0.1, 0.8, r2);
  float split = uMotion.y * edge;
  #ifdef IDLE_CA
  split += 0.0016 * edge;
  #endif
  if (len + split > 2e-4) {
    // One loop does both jobs: the fetches walk towards the middle of the screen (blur) and each
    // one is weighted towards red, green or blue according to how far it walked (colour split).
    float tint = split / (split + 0.35 * len + 1e-5);
    float n = ign(gl_FragCoord.xy + uJitter);
    vec3 acc = vec3(0.0);
    vec3 weight = vec3(0.0);
    for (int i = 0; i < BLUR_TAPS; i++) {
      float t = (float(i) + n) / float(BLUR_TAPS);
      vec3 w = mix(vec3(1.0), vec3(1.0 - t, 1.0 - abs(2.0 * t - 1.0), t), tint);
      acc += texture(tScene, 0.5 + pr * (1.0 - len * t - split * (t - 0.5) * 2.0)).rgb * w;
      weight += w;
    }
    col = acc / weight;
  } else {
    col = texture(tScene, uv).rgb;
  }
#else
  col = texture(tScene, uv).rgb;
#endif
#ifdef KEEP_ALPHA
  float alpha = clamp(texture(tScene, uv).a, 0.0, 1.0);
#else
  float alpha = 1.0;
#endif
  col = max(col, 0.0);

  // glow: wide, soft, a little more colourful than the light that made it
  vec3 bloom = texture(tBloom, uv).rgb;
  bloom = max(mix(vec3(dot(bloom, LUMA)), bloom, uBloom.a), 0.0);
  // a hit lights the kart up white for a moment as it is: the glow steps back while the colour is drained
  float glowGain = (1.0 + 0.5 * uPunch.w) * (1.0 - 0.45 * uPunch.x);
  col += bloom * uBloom.rgb * glowGain;
#ifdef STREAKS
  col += texture(tStreak, uv).rgb * uStreakTint * glowGain;
#endif

#ifdef SPEED_LINES
  if (uMotion.z > 0.004) {
    // thin bright needles that start near the screen edge and point at the middle
    float cell = atan(q.y, q.x) * (128.0 / 6.2831853);
    float id = floor(cell);
    float across = fract(cell);
    float tick = floor(uTime * 14.0);
    float lit = step(0.84, hash1(id * 7.31 + tick * 13.7));
    float start = mix(0.28, 0.62, hash1(id * 3.17 + tick * 5.3));
    float needle = smoothstep(0.2, 0.5, across) * smoothstep(0.8, 0.5, across);
    col += uLineColor * (lit * needle * smoothstep(start, start + 0.3, r2) * uMotion.z * 0.75);
  }
#endif

  // hit: colour drains out and the picture hardens for a moment
  float grey = dot(col, LUMA);
  col = mix(col, vec3(grey) * vec3(1.06, 0.97, 0.95), uPunch.x);
  col *= 1.0 - 0.35 * uPunch.x * edge;

  // warp: a tunnel, cold light at the rim, the middle brighter
  float tunnel = uPunch.z;
  col *= mix(vec3(1.0), vec3(0.5, 0.75, 1.7), tunnel * edge);
  col *= 1.0 + tunnel * (0.3 * (1.0 - edge) - 0.75 * smoothstep(0.3, 1.1, r2));

  // flash: added as light before tone mapping, so it rolls off and fades like light; only the
  // very peak is a full white-out
  float flash = uPunch.y * uPunch.y;
  col = mix(col, vec3(1.0), flash * flash) + flash * 0.9;

  col = clamp(neutralToneMap(col * uExposure), 0.0, 1.0);
  vec3 plain = toDisplay(col);

  // grade: split toning by brightness, saturation, then gamma and an S-curve on display values
  float l = dot(col, LUMA);
  vec3 g = col * mix(uShadows, uHighlights, smoothstep(0.0, 0.55, sqrt(l)));
  g = clamp(mix(vec3(dot(g, LUMA)), g, uGrade.y), 0.0, 1.0);
  vec3 e = pow(toDisplay(g), vec3(uGrade.z));
  e = mix(e, e * e * (3.0 - 2.0 * e), uGrade.x);
  e = mix(plain, e, uGrade.w);

  e = mix(e, uVignette.rgb, uVignette.a * smoothstep(0.12, 1.25, r2));

  // dither: half a step of noise each way, so a slow sky gradient never shows its 8-bit steps
  e += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
  outColor = vec4(e, alpha);
}`;

/**
 * Low without a chain: one blended quad over the finished picture. No texture is read, so the
 * cost is a few instructions per pixel. Blending: ONE, ONE_MINUS_SRC_ALPHA.
 */
export const OVERLAY_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uAspect;
// rgb: colour the corners fade to (display), a: strength
uniform vec4 uVignette;
// x: boost glow at the rim, y: flash, z: tunnel, w: hit
uniform vec4 uPunch;
uniform vec3 uLineColor;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 q = vec2((vUv.x - 0.5) * uAspect, vUv.y - 0.5);
  float r2 = dot(q, q);
  float edge = smoothstep(0.03, 0.5, r2);
  float veil = uVignette.a * smoothstep(0.12, 1.25, r2);
  veil = veil + (1.0 - veil) * uPunch.z * 0.75 * smoothstep(0.3, 1.1, r2);
  veil = veil + (1.0 - veil) * uPunch.w * 0.4 * edge;
  vec3 color = uVignette.rgb * veil;
  color += uLineColor * (smoothstep(0.35, 1.1, r2) * 0.14 * uPunch.x);
  color += vec3(0.15, 0.3, 0.7) * (edge * 0.5 * uPunch.z);
  float flash = uPunch.y * uPunch.y * 0.9;
  outColor = vec4(mix(color, vec3(1.0), flash), mix(veil, 1.0, flash));
}`;
