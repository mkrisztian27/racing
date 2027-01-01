/**
 * The multiplayer code is a separate file that is fetched on first use. A tab that was left open
 * across a new release asks for a file that no longer exists: that is not "could not connect",
 * it is "reload the page", and no amount of trying again can help.
 */
import { describe, expect, it, vi } from 'vitest';
import { TransportError } from '@/core/net';
import { createPeerTransport } from '@/net/transport/peer';

vi.mock('peerjs', () => {
  throw new TypeError('Failed to fetch dynamically imported module');
});

async function kindOf(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    return error instanceof TransportError ? error.kind : `not a TransportError: ${String(error)}`;
  }
  return 'no error';
}

describe('the multiplayer code cannot be fetched', () => {
  it('opening a room fails with its own kind, not as a network problem', async () => {
    expect(await kindOf(createPeerTransport().host())).toBe('load-failed');
  });

  it('joining a room fails the same way', async () => {
    expect(await kindOf(createPeerTransport().join('ABCDE'))).toBe('load-failed');
  });

  it('a device that says it is offline is told that instead', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    try {
      expect(await kindOf(createPeerTransport().host())).toBe('offline');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
