/**
 * The host's registration with the matchmaking service: when it drops, the room keeps trying to
 * get it back for as long as the room lives, and says so while friends cannot join.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Peer } from 'peerjs';
import type { TransportError } from '@/core/net';
import { PeerHostPort } from '@/net/transport/peer-room';

/** Follows the state rules of the real Peer's disconnect() and reconnect(). */
class FakePeer {
  open = true;
  disconnected = false;
  destroyed = false;
  reconnects = 0;
  /** What the next reconnect() does: fail by itself after ms, hang, or succeed after ms. */
  plan: (n: number) => { fail?: number; ok?: number; hang?: true } = () => ({ fail: 50 });
  private handlers = new Map<string, ((arg?: unknown) => void)[]>();

  on(name: string, fn: (arg?: unknown) => void): this {
    const list = this.handlers.get(name) ?? [];
    list.push(fn);
    this.handlers.set(name, list);
    return this;
  }
  emit(name: string, arg?: unknown): void {
    for (const fn of this.handlers.get(name) ?? []) fn(arg);
  }
  disconnect(): void {
    if (this.disconnected) return;
    this.disconnected = true;
    this.open = false;
    this.emit('disconnected');
  }
  reconnect(): void {
    if (this.destroyed) throw new Error('destroyed');
    if (!this.disconnected) throw new Error('not disconnected');
    this.reconnects += 1;
    this.disconnected = false;
    const what = this.plan(this.reconnects);
    if (what.fail !== undefined) {
      setTimeout(() => {
        this.emit('error', { type: 'network' });
        this.disconnect();
      }, what.fail);
    } else if (what.ok !== undefined) {
      setTimeout(() => {
        this.open = true;
        this.emit('open');
      }, what.ok);
    }
  }
  /** The socket to the broker closed under us. */
  drop(): void {
    this.emit('error', { type: 'network' });
    this.disconnect();
  }
}

function room(peer: FakePeer): { port: PeerHostPort; errors: TransportError[]; restored: () => number } {
  const port = new PeerHostPort('ABCDE', peer as unknown as Peer, false, () => {});
  const errors: TransportError[] = [];
  let back = 0;
  port.onError = (e) => errors.push(e);
  port.onRestored = () => back++;
  return { port, errors, restored: () => back };
}

describe('the host keeps its room reachable', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps trying when each attempt fails by itself, and gets the room back', () => {
    const peer = new FakePeer();
    // Two attempts find no network; the third gets through.
    peer.plan = (n) => (n < 3 ? { fail: 50 } : { ok: 100 });
    const { port, errors } = room(peer);
    peer.drop();
    vi.advanceTimersByTime(20_000);
    expect(peer.reconnects).toBe(3);
    expect(peer.open).toBe(true);
    expect(errors).toEqual([]);
    port.close();
  });

  it('never gives up while the network is away, and says that friends cannot join meanwhile', () => {
    const peer = new FakePeer();
    peer.plan = () => ({ fail: 3000 });
    const { port, errors, restored } = room(peer);
    peer.drop();
    vi.advanceTimersByTime(180_000);
    expect(peer.reconnects).toBeGreaterThan(12);
    expect(errors.length).toBe(1);
    expect(errors[0]!.kind).toBe('signaling');
    // The network returns: the next attempt works and the warning is taken back.
    peer.plan = () => ({ ok: 200 });
    vi.advanceTimersByTime(20_000);
    expect(peer.open).toBe(true);
    expect(restored()).toBe(1);
    // A later drop starts over with quick attempts.
    const before = peer.reconnects;
    peer.drop();
    vi.advanceTimersByTime(1000);
    expect(peer.reconnects).toBe(before + 1);
    port.close();
  });

  it('cuts an attempt that hangs and carries on', () => {
    const peer = new FakePeer();
    peer.plan = () => ({ hang: true });
    const { port } = room(peer);
    peer.drop();
    vi.advanceTimersByTime(180_000);
    expect(peer.reconnects).toBeGreaterThan(8);
    port.close();
    const after = peer.reconnects;
    vi.advanceTimersByTime(60_000);
    expect(peer.reconnects).toBe(after);
  });

  it('tries at once when the device comes back online', () => {
    const peer = new FakePeer();
    peer.plan = () => ({ fail: 50 });
    const { port } = room(peer);
    peer.drop();
    vi.advanceTimersByTime(60_000);
    const before = peer.reconnects;
    peer.plan = () => ({ ok: 50 });
    port.wake();
    vi.advanceTimersByTime(100);
    expect(peer.reconnects).toBe(before + 1);
    expect(peer.open).toBe(true);
    port.close();
  });
});
