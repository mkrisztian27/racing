/**
 * Room codes: the five characters a player reads out or taps in a link, and the names derived from them.
 */
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@/core/net';

/** Returns a whole number from 0 up to (not including) `limit`, each equally likely. */
export type RandomIndex = (limit: number) => number;

function secureRandomIndex(limit: number): number {
  // Bytes at or above the largest multiple of `limit` are thrown away, so no character is favoured.
  const ceiling = 256 - (256 % limit);
  const byte = new Uint8Array(1);
  do {
    crypto.getRandomValues(byte);
  } while (byte[0]! >= ceiling);
  return byte[0]! % limit;
}

/** A fresh room code. Pass `randomIndex` to make it predictable in tests. */
export function randomRoomCode(randomIndex: RandomIndex = secureRandomIndex): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[randomIndex(ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

export function isRoomCode(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== ROOM_CODE_LENGTH) return false;
  for (const character of value) {
    if (!ROOM_CODE_ALPHABET.includes(character)) return false;
  }
  return true;
}

/**
 * Tidies what a person typed or what arrived in a link (`ab3-k7` → `AB3K7`): case, spaces and dashes are
 * forgiven. Returns null when the result is not a room code.
 */
export function normalizeRoomCode(text: string): string | null {
  if (typeof text !== 'string') return null;
  const code = text.replace(/[\s-]/g, '').toUpperCase();
  return isRoomCode(code) ? code : null;
}

/** A short random name for a link or a request, unique enough within one room. */
export function randomToken(length = 12): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let token = '';
  for (let i = 0; i < length; i++) token += alphabet[secureRandomIndex(alphabet.length)];
  return token;
}

/** The most host handovers a room's address can count (a sanity bound, far beyond any real evening). */
export const MAX_GENERATION = 999;

/**
 * What distinguishes a room's address after `generation` host handovers: nothing for the address in
 * the share link, '-N' after that. Anything that is not a sensible count reads as generation 0.
 */
export function generationSuffix(generation: number | undefined): string {
  if (generation === undefined || !Number.isInteger(generation)) return '';
  return generation > 0 && generation <= MAX_GENERATION ? `-${generation}` : '';
}
