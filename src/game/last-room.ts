/**
 * The code of a room this device opened and nobody has joined yet. If the page is reloaded before
 * the first friend arrives (a phone does that by itself while the player is in the chat app), the
 * next "Race with friends" opens the same room again, so the link that was already sent works.
 */
import { normalizeRoomCode } from './flow';
import type { StorageLike } from './settings';

const KEY = 'nebula-dash.room.v1';
/** An older room is not opened again: its link is long forgotten. */
const KEEP_MS = 30 * 60_000;

function write(storage: StorageLike | null, text: string): void {
  try {
    storage?.setItem(KEY, text);
  } catch {
    // Not kept: a reload then opens a room with a new code.
  }
}

export function rememberOwnRoom(storage: StorageLike | null, code: string, now = Date.now()): void {
  write(storage, JSON.stringify({ code, at: now }));
}

export function forgetOwnRoom(storage: StorageLike | null): void {
  if (ownRoom(storage) !== null) write(storage, '');
}

export function ownRoom(storage: StorageLike | null, now = Date.now()): string | null {
  try {
    const kept = JSON.parse(storage?.getItem(KEY) || 'null') as { code?: unknown; at?: unknown } | null;
    if (typeof kept?.code !== 'string' || typeof kept.at !== 'number') return null;
    const age = now - kept.at;
    return age >= 0 && age < KEEP_MS ? normalizeRoomCode(kept.code) : null;
  } catch {
    return null;
  }
}
