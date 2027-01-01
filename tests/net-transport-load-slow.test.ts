/** A request for the multiplayer code that never answers must not leave "Opening a room…" up for ever. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TransportError } from '@/core/net';
import { createPeerTransport } from '@/net/transport/peer';

vi.mock('peerjs', () => new Promise(() => {}));

describe('the multiplayer code never arrives', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('opening a room gives up after a bounded wait', async () => {
    let outcome: unknown = 'pending';
    createPeerTransport()
      .host()
      .then(
        () => (outcome = 'opened'),
        (error: unknown) => (outcome = error),
      );
    await vi.advanceTimersByTimeAsync(9_000);
    expect(outcome).toBe('pending');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(outcome).toBeInstanceOf(TransportError);
    expect((outcome as TransportError).kind).toBe('signaling');
  });
});
