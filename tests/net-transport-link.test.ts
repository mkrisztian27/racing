import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Channel, WireData } from '@/core/net';
import { linkDiagnostics } from '@/net/transport';
import { PeerLink, type FastChannel, type Wire } from '@/net/transport/peer-link';

/** One end of a pretend lossy channel. It opens when the test says so. */
class FakeFast implements FastChannel {
  onOpen: (() => void) | null = null;
  onMessage: ((data: unknown) => void) | null = null;
  onClose: (() => void) | null = null;
  other: FakeFast | null = null;
  opened = false;
  queued = 0;
  closeCalls = 0;
  isOpen = (): boolean => this.opened;
  backlog = (): number => this.queued;
  send(data: WireData): void {
    if (!this.opened) throw new Error('not open');
    // Like the real thing: nobody listening at the other end means the message is gone.
    if (this.other?.opened) this.other.onMessage?.(data);
  }
  close(): void {
    this.closeCalls += 1;
    this.opened = false;
  }
  describe() {
    return {
      state: this.opened ? 'open' : 'connecting',
      negotiated: true,
      id: 100,
      ordered: false,
      maxRetransmits: 0,
    };
  }
  openNow(): void {
    this.opened = true;
    this.onOpen?.();
  }
}

/** One end of a pretend connection. Reliable data reaches the other end at once, in order. */
class FakeWire implements Wire {
  onData: ((data: unknown) => void) | null = null;
  onEnd: ((reason: 'remote' | 'failed') => void) | null = null;
  other: FakeWire | null = null;
  fast: FakeFast | null = null;
  canOpenFast = true;
  queued = 0;
  closeCalls = 0;
  failSends = false;
  send(data: WireData): void {
    if (this.failSends) throw new Error('send failed');
    this.other?.onData?.(data);
  }
  backlog = (): number => this.queued;
  openFast(): FastChannel | null {
    if (!this.canOpenFast) return null;
    this.fast = new FakeFast();
    return this.fast;
  }
  close(): void {
    this.closeCalls += 1;
    const other = this.other;
    this.other = null;
    if (other) {
      other.other = null;
      other.onEnd?.('remote');
    }
  }
}

interface End {
  wire: FakeWire;
  link: PeerLink;
  got: Array<[Channel, WireData]>;
  closes: string[];
}

function pair(options: { fastA?: boolean; fastB?: boolean; listen?: boolean } = {}): { a: End; b: End } {
  const wireA = new FakeWire();
  const wireB = new FakeWire();
  wireA.other = wireB;
  wireB.other = wireA;
  wireA.canOpenFast = options.fastA ?? true;
  wireB.canOpenFast = options.fastB ?? true;
  const make = (wire: FakeWire): End => {
    const end: End = { wire, link: new PeerLink('link', wire, { fastChannel: true }), got: [], closes: [] };
    if (options.listen !== false) {
      end.link.onMessage = (channel, data) => end.got.push([channel, data]);
      end.link.onClose = (reason) => end.closes.push(reason);
    }
    return end;
  };
  const a = make(wireA);
  const b = make(wireB);
  if (wireA.fast && wireB.fast) {
    wireA.fast.other = wireB.fast;
    wireB.fast.other = wireA.fast;
  }
  return { a, b };
}

function packet(...values: number[]): ArrayBuffer {
  return new Uint8Array(values).buffer;
}

function readable(got: Array<[Channel, WireData]>): Array<[Channel, string | number[]]> {
  return got.map(([channel, data]) => [channel, typeof data === 'string' ? data : [...new Uint8Array(data)]]);
}

afterEach(() => {
  vi.useRealTimers();
});

describe('a link with a reliable and a lossy channel', () => {
  it('sends fast messages over the reliable channel until the lossy one is open on both ends', () => {
    const { a, b } = pair();
    a.link.send('reliable', 'hello');
    a.link.send('fast', packet(1, 2, 3));
    a.link.send('fast', 'text snapshot');
    a.link.send('reliable', packet(9));
    expect(readable(b.got)).toEqual([
      ['reliable', 'hello'],
      ['fast', [1, 2, 3]],
      ['fast', 'text snapshot'],
      ['reliable', [9]],
    ]);
    const sent = linkDiagnostics(a.link)!;
    expect(sent.fastIsNative).toBe(false);
    expect(sent.sent).toEqual({ reliable: 2, fastNative: 0, fastFallback: 2, dropped: 0 });
    expect(linkDiagnostics(b.link)!.received).toEqual({ reliable: 2, fastNative: 0, fastFallback: 2 });
  });

  it('moves fast messages to the lossy channel once both ends have said they are ready', () => {
    const { a, b } = pair();
    a.wire.fast!.openNow();
    // Only one end is open: sending on the lossy channel now would lose the message.
    expect(linkDiagnostics(a.link)!.fastIsNative).toBe(false);
    expect(linkDiagnostics(b.link)!.fastIsNative).toBe(false);
    a.link.send('fast', packet(1));
    expect(readable(b.got)).toEqual([['fast', [1]]]);

    b.wire.fast!.openNow();
    expect(linkDiagnostics(a.link)!.fastIsNative).toBe(true);
    expect(linkDiagnostics(b.link)!.fastIsNative).toBe(true);
    a.link.send('fast', packet(2));
    b.link.send('fast', 'pong');
    a.link.send('reliable', 'still reliable');
    expect(readable(b.got)).toEqual([
      ['fast', [1]],
      ['fast', [2]],
      ['reliable', 'still reliable'],
    ]);
    expect(readable(a.got)).toEqual([['fast', 'pong']]);
    expect(linkDiagnostics(a.link)!.sent).toEqual({
      reliable: 1,
      fastNative: 1,
      fastFallback: 1,
      dropped: 0,
    });
    expect(linkDiagnostics(b.link)!.received).toEqual({ reliable: 1, fastNative: 1, fastFallback: 1 });
    expect(linkDiagnostics(a.link)!.fastChannel).toEqual({
      state: 'open',
      negotiated: true,
      id: 100,
      ordered: false,
      maxRetransmits: 0,
    });
  });

  it('stays on the reliable channel for good when one end cannot open the lossy one', () => {
    const { a, b } = pair({ fastB: false });
    a.wire.fast!.openNow();
    for (let i = 0; i < 5; i++) {
      a.link.send('fast', packet(i));
      b.link.send('fast', packet(100 + i));
    }
    expect(b.got).toHaveLength(5);
    expect(a.got).toHaveLength(5);
    expect(linkDiagnostics(a.link)!.sent.fastNative).toBe(0);
    expect(linkDiagnostics(b.link)!.sent.fastNative).toBe(0);
    expect(linkDiagnostics(b.link)!.fastChannel).toBeNull();
  });

  it('goes back to the reliable channel when the lossy one closes', () => {
    const { a, b } = pair();
    a.wire.fast!.openNow();
    b.wire.fast!.openNow();
    a.wire.fast!.opened = false;
    a.link.send('fast', packet(7));
    expect(readable(b.got)).toEqual([['fast', [7]]]);
    expect(linkDiagnostics(a.link)!.sent.fastFallback).toBe(1);
  });

  it('drops fast messages, and only those, when the network is not keeping up', () => {
    const { a, b } = pair();
    a.wire.queued = 300 * 1024;
    a.link.send('fast', packet(1));
    a.link.send('reliable', 'must arrive');
    expect(readable(b.got)).toEqual([['reliable', 'must arrive']]);

    a.wire.queued = 0;
    a.wire.fast!.openNow();
    b.wire.fast!.openNow();
    a.wire.fast!.queued = 100 * 1024;
    a.link.send('fast', packet(2));
    a.wire.fast!.queued = 0;
    a.link.send('fast', packet(3));
    expect(readable(b.got)).toEqual([
      ['reliable', 'must arrive'],
      ['fast', [3]],
    ]);
    expect(linkDiagnostics(a.link)!.sent.dropped).toBe(2);
  });

  it('never throws from send, and ignores what is not a message', () => {
    const { a, b } = pair();
    a.wire.failSends = true;
    expect(() => a.link.send('reliable', 'lost')).not.toThrow();
    expect(() => a.link.send('fast', packet(1))).not.toThrow();
    a.wire.failSends = false;
    expect(() => a.link.send('reliable', 42 as unknown as string)).not.toThrow();
    expect(() => a.link.send('other' as Channel, 'x')).not.toThrow();
    a.link.send('fast', new Uint8Array([5, 6]) as unknown as ArrayBuffer);
    expect(readable(b.got)).toEqual([['fast', [5, 6]]]);
  });

  it('ignores junk from the other end', () => {
    const { a, b } = pair();
    a.wire.send(packet(77, 1, 2));
    a.wire.send(new ArrayBuffer(0));
    a.wire.send({ nope: true } as unknown as string);
    expect(b.got).toEqual([]);
    expect(b.link.open).toBe(true);
  });

  it('keeps messages that arrive before anyone listens', () => {
    const { a, b } = pair({ listen: false });
    a.link.send('reliable', 'one');
    a.link.send('fast', 'two');
    const got: Array<[Channel, WireData]> = [];
    b.link.onMessage = (channel, data) => got.push([channel, data]);
    a.link.send('reliable', 'three');
    expect(got).toEqual([
      ['reliable', 'one'],
      ['fast', 'two'],
      ['reliable', 'three'],
    ]);
  });
});

describe('closing a link', () => {
  it('tells each side exactly once, with the reason', () => {
    const { a, b } = pair();
    expect(a.link.open).toBe(true);
    a.link.close();
    a.link.close();
    b.link.close();
    expect(a.link.open).toBe(false);
    expect(b.link.open).toBe(false);
    expect(a.closes).toEqual(['local']);
    expect(b.closes).toEqual(['remote']);
    expect(a.wire.closeCalls).toBe(1);
    expect(a.wire.fast!.closeCalls).toBe(1);
  });

  it('drops what is sent or received afterwards', () => {
    const { a, b } = pair();
    b.link.abort('failed');
    expect(b.closes).toEqual(['failed']);
    expect(() => b.link.send('reliable', 'late')).not.toThrow();
    expect(a.got).toEqual([]);
    expect(a.closes).toEqual(['remote']);
  });

  it('reports a connection that broke', () => {
    const { a } = pair();
    a.wire.onEnd?.('failed');
    a.wire.onEnd?.('remote');
    expect(a.closes).toEqual(['failed']);
  });

  it('still tells an owner who starts listening after the link has closed', async () => {
    const { a, b } = pair({ listen: false });
    a.link.close();
    const closes: string[] = [];
    b.link.onClose = (reason) => closes.push(reason);
    expect(closes).toEqual([]);
    await Promise.resolve();
    expect(closes).toEqual(['remote']);
    b.link.onClose = (reason) => closes.push(`again ${reason}`);
    await Promise.resolve();
    expect(closes).toEqual(['remote']);
  });

  it('lets a queued goodbye leave before cutting the connection', () => {
    vi.useFakeTimers();
    const { a, b } = pair();
    a.link.send('reliable', 'bye');
    a.wire.queued = 12;
    a.link.close();
    // The owner hears at once; the connection stays up while the queue empties.
    expect(a.closes).toEqual(['local']);
    expect(a.wire.closeCalls).toBe(0);
    vi.advanceTimersByTime(40);
    expect(a.wire.closeCalls).toBe(0);
    a.wire.queued = 0;
    vi.advanceTimersByTime(20);
    expect(a.wire.closeCalls).toBe(1);
    expect(b.closes).toEqual(['remote']);
    expect(readable(b.got)).toEqual([['reliable', 'bye']]);
  });

  it('does not wait for ever on a queue that never empties', () => {
    vi.useFakeTimers();
    const { a } = pair();
    a.wire.queued = 12;
    a.link.close();
    vi.advanceTimersByTime(1000);
    expect(a.wire.closeCalls).toBe(1);
  });

  it('runs the clean-up hook once the connection is gone', () => {
    const wire = new FakeWire();
    let released = 0;
    const link = new PeerLink('x', wire, { fastChannel: false, onReleased: () => (released += 1) });
    expect(wire.fast).toBeNull();
    link.close();
    link.abort('failed');
    expect(released).toBe(1);
  });
});
