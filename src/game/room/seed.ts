/**
 * Seeds for the room's random choices. Every choice is a pure function of the seeds it is given
 * (room seed, race seed, race number, turn), never of a generator that remembers earlier calls:
 * the same inputs give the same grid and the same draft board no matter what happened before.
 */

/** Folds any number of integers into one 32-bit seed. */
export function mixSeed(...parts: number[]): number {
  let h = 0x811c9dc5;
  for (const part of parts) {
    h = Math.imul(h ^ (part >>> 0), 0x01000193);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
  }
  return h >>> 0;
}

export function hashText(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** A usable seed from whatever the caller passed (NaN and infinities become 0). */
export function cleanSeed(seed: unknown): number {
  return typeof seed === 'number' && Number.isFinite(seed) ? seed : 0;
}
