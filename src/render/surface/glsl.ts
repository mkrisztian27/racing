/** GLSL shared by the surface shaders. */

export const GLSL_COMMON = /* glsl */ `
#define TAU 6.28318530718

// 1 between lo and hi, antialiased over w on both sides
float band(float lo, float hi, float x, float w) {
  return smoothstep(lo - w, lo + w, x) - smoothstep(hi - w, hi + w, x);
}

// a line of half-width hw around dist = 0 that fades out (instead of shimmering) once it is
// thinner than the pixel footprint w
float line(float dist, float hw, float w) {
  return (1.0 - smoothstep(hw - w, hw + w, dist)) * clamp(2.0 * hw / w, 0.0, 1.0);
}

// a pulse with a sharp head and a fading tail: x is the phase 0..1, the head sits at 1
float tail(float x) {
  x *= x;
  return x * x;
}
`;

/** A hexagon grid: xy = position inside the cell, zw = cell id. Cell width 1. */
export const GLSL_HEX = /* glsl */ `
vec4 hexCell(vec2 p) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec4 c = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
  vec4 h = vec4(p - c.xy * s, p - (c.zw + 0.5) * s);
  return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, c.xy) : vec4(h.zw, c.zw + 0.5);
}
// 0 in the centre of a cell, 0.5 on its border
float hexDist(vec2 p) {
  p = abs(p);
  return max(dot(p, vec2(0.5, 0.8660254)), p.x);
}
float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
`;
