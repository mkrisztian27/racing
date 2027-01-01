/**
 * What travels on the reliable channel of a peer link.
 *
 * The reliable channel carries three things: the game's reliable messages, 'fast' messages that have to
 * travel here because the lossy channel is not (or not yet) usable, and one control message. Reliable
 * strings (the common case: JSON) go out untouched; everything else is a binary frame whose first byte says
 * what it is.
 */
import type { Channel, WireData } from '@/core/net';

const TAG_RELIABLE_BYTES = 0;
const TAG_FAST_BYTES = 1;
const TAG_FAST_TEXT = 2;
const TAG_FAST_READY = 3;

export type Frame =
  | { kind: 'data'; channel: Channel; data: WireData }
  /** The sender's end of the lossy channel is open and listening. */
  | { kind: 'fast-ready' };

function tagged(tag: number, body: Uint8Array): ArrayBuffer {
  const frame = new Uint8Array(body.byteLength + 1);
  frame[0] = tag;
  frame.set(body, 1);
  return frame.buffer;
}

/** Wraps one message for the reliable channel. */
export function encodeFrame(channel: Channel, data: WireData): WireData {
  if (typeof data === 'string') {
    return channel === 'reliable' ? data : tagged(TAG_FAST_TEXT, new TextEncoder().encode(data));
  }
  return tagged(channel === 'reliable' ? TAG_RELIABLE_BYTES : TAG_FAST_BYTES, new Uint8Array(data));
}

export function encodeFastReady(): ArrayBuffer {
  return tagged(TAG_FAST_READY, new Uint8Array(0));
}

/** Reads what arrived on the reliable channel. Returns null for anything that is not a frame. */
export function decodeFrame(raw: unknown): Frame | null {
  if (typeof raw === 'string') return { kind: 'data', channel: 'reliable', data: raw };
  if (!(raw instanceof ArrayBuffer) || raw.byteLength < 1) return null;
  const tag = new Uint8Array(raw, 0, 1)[0];
  switch (tag) {
    case TAG_RELIABLE_BYTES:
      return { kind: 'data', channel: 'reliable', data: raw.slice(1) };
    case TAG_FAST_BYTES:
      return { kind: 'data', channel: 'fast', data: raw.slice(1) };
    case TAG_FAST_TEXT:
      return { kind: 'data', channel: 'fast', data: new TextDecoder().decode(new Uint8Array(raw, 1)) };
    case TAG_FAST_READY:
      return raw.byteLength === 1 ? { kind: 'fast-ready' } : null;
    default:
      return null;
  }
}
