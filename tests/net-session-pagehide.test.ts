/**
 * A page that goes away over real connections. The transport hears `pagehide` before the session
 * does (it registered first) and cuts every connection; whatever the session wants to say must be
 * said before the cut. Here: real links over pretend wires, and a pretend transport that does on
 * `pagehide` exactly what the PeerJS transport does.
 */
import { describe, expect, it } from 'vitest';
import type { HostPort, Link, NetSession, Transport, WireData } from '@/core/net';
import { createGuestSession, createHostSession } from '@/net';
import { PeerLink, type Wire } from '@/net/transport/peer-link';
import { createTestAuthority, memoryStore } from './helpers/net';

class FakeWire implements Wire {
  onData: ((data: unknown) => void) | null = null;
  onEnd: ((reason: 'remote' | 'failed') => void) | null = null;
  other: FakeWire | null = null;
  sent: string[] = [];
  send(data: WireData): void {
    const to = this.other;
    if (typeof data === 'string') this.sent.push(data);
    // A moment on the way, in order, like a network.
    if (to) queueMicrotask(() => to.onData?.(data));
  }
  backlog = (): number => 0;
  openFast = (): null => null;
  close(): void {
    const other = this.other;
    this.other = null;
    if (other) {
      other.other = null;
      queueMicrotask(() => other.onEnd?.('remote'));
    }
  }
}

function network() {
  let port: (HostPort & { links: PeerLink[] }) | null = null;
  const guestLinks: PeerLink[] = [];
  const guestWires: FakeWire[] = [];
  const transport: Transport = {
    host: (roomCode) => {
      port = { roomCode: roomCode ?? 'TESTS', onGuest: null, onError: null, links: [], close() {} };
      return Promise.resolve(port);
    },
    join: () => {
      if (!port) return Promise.reject(new Error('no room'));
      const a = new FakeWire();
      const b = new FakeWire();
      a.other = b;
      b.other = a;
      const mine = new PeerLink(`g${guestLinks.length}`, a, { fastChannel: false });
      const theirs = new PeerLink(`h${guestLinks.length}`, b, { fastChannel: false });
      guestLinks.push(mine);
      guestWires.push(a);
      port.links.push(theirs);
      port.onGuest?.(theirs as Link);
      return Promise.resolve(mine as Link);
    },
  };
  return {
    transport,
    guestLinks,
    guestWires,
    /** What the PeerJS transport's own pagehide listener does on the host's page. */
    hostPageHides: () => port?.links.forEach((link) => link.abort('pagehide')),
  };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

async function room(): Promise<{
  net: ReturnType<typeof network>;
  host: NetSession;
  guests: { session: NetSession; closed: string[] }[];
}> {
  const net = network();
  const host = await createHostSession(
    net.transport,
    createTestAuthority('TESTS'),
    { name: 'Hosty', pilot: 'pix' },
    { seed: 5 },
  );
  const guests = [];
  for (const name of ['Ann', 'Bo']) {
    const closed: string[] = [];
    const joining = createGuestSession(
      net.transport,
      'TESTS',
      { name, pilot: 'pix' },
      { seed: 5, storage: memoryStore() },
    );
    await settle();
    const session = await joining;
    session.handlers = { closed: (reason) => closed.push(reason) };
    guests.push({ session, closed });
  }
  await settle();
  return { net, host, guests };
}

describe('a page that goes away, over connections the transport cuts first', () => {
  it('a host still says goodbye to every guest', async () => {
    const { net, host, guests } = await room();
    expect(host.room.players.map((p) => p.name).sort()).toEqual(['Ann', 'Bo', 'Hosty']);
    net.hostPageHides();
    await settle();
    // Told at once that the host left: nobody sits through "Reconnecting…" first.
    expect(guests.map((g) => g.closed)).toEqual([['host-left'], ['host-left']]);
  });

  it('a guest still says goodbye, so the host knows it left and did not just drop out', async () => {
    const { net } = await room();
    const said = (): boolean => net.guestWires[0]!.sent.some((frame) => frame.includes('"t":"bye"'));
    expect(said()).toBe(false);
    net.guestLinks[0]!.abort('pagehide');
    expect(said()).toBe(true);
  });
});
