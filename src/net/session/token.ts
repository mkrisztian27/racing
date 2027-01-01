/**
 * Rejoin tokens (design §18.5): a secret a guest keeps under the room code so that the same link
 * gives the same seat back after a reload, a new tab or a dropped connection.
 */
import { isToken } from '../protocol';

/** The part of Storage we need; tests pass a plain object. */
export interface TokenStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** localStorage when the environment has one that works, else null. */
export function defaultTokenStore(): TokenStore | null {
  try {
    const store = (globalThis as { localStorage?: TokenStore }).localStorage;
    if (!store) return null;
    store.getItem('nd.probe');
    return store;
  } catch {
    // Private modes and sandboxed frames throw on access.
    return null;
  }
}

function randomToken(): string {
  const bytes = new Uint8Array(16);
  const crypto = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (crypto?.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

/** The token for this room, made and stored on first use. Without storage it lasts for the page. */
export function loadToken(store: TokenStore | null, roomCode: string): string {
  const key = `nd.rejoin.${roomCode}`;
  try {
    const saved = store?.getItem(key);
    if (isToken(saved)) return saved;
  } catch {
    // fall through to a fresh token
  }
  const token = randomToken();
  try {
    store?.setItem(key, token);
  } catch {
    // Storage full or blocked: the token still works until the page goes away.
  }
  return token;
}

/**
 * The public player id for a token: a short hash, so that seeing someone's id (it is in every
 * lobby update) does not let anyone claim their seat.
 */
export function playerIdFor(token: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `p${(h >>> 0).toString(16).padStart(8, '0')}`;
}
