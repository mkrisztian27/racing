/**
 * A small seeded generator for effect scatter. Effects are purely visual, so they may not touch
 * the simulation's rng; a seed (rather than Math.random) keeps screenshots repeatable.
 */
let state = 0x9e3779b9;

export function seedFx(seed: number): void {
  state = seed >>> 0 || 1;
}

/** Uniform in [0, 1). */
export function rand(): number {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Uniform in [-1, 1). */
export function randSigned(): number {
  return rand() * 2 - 1;
}

export function randRange(lo: number, hi: number): number {
  return lo + (hi - lo) * rand();
}
