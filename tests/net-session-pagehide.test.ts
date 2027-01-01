/**
 * A page that goes away over real connections. The transport hears `pagehide` before the session
 * does (it registered first) and cuts every connection; whatever the session wants to say must be
 * said before the cut. Here: real links over pretend wires, and a pretend transport that does on
 * `pagehide` exactly what the PeerJS transport does.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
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

afterEach(() => vi.unstubAllGlobals());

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

  /** The page's own events, sent by hand. */
  function withPage(): (type: string, event?: object) => void {
    const listeners: Record<string, ((event: object) => void)[]> = {};
    vi.stubGlobal('addEventListener', (type: string, fn: () => void) => (listeners[type] ??= []).push(fn));
    vi.stubGlobal('removeEventListener', (type: string, fn: () => void) => {
      listeners[type] = (listeners[type] ?? []).filter((x) => x !== fn);
    });
    return (type, event = {}) => {
      for (const fn of [...(listeners[type] ?? [])]) fn({ type, ...event });
    };
  }

  it('a host whose page comes back from the back-forward cache is told that the room is closed', async () => {
    const page = withPage();
    const { host } = await room();
    const closed: string[] = [];
    host.handlers = { closed: (reason, message) => closed.push(`${reason}: ${message}`) };
    page('pageshow', { persisted: false }); // the ordinary first showing
    page('pagehide');
    await settle();
    expect(closed).toEqual([]);
    page('pageshow', { persisted: true });
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatch(/^host-left: Your room closed when you left the page/);
    page('pageshow', { persisted: true });
    expect(closed).toHaveLength(1);
  });

  it('a host who left the room hears nothing more of it', async () => {
    const page = withPage();
    const { host } = await room();
    const closed: string[] = [];
    host.handlers = { closed: (reason) => closed.push(reason) };
    host.leave();
    page('pageshow', { persisted: true });
    expect(closed).toEqual(['left']);
  });

  it('a guest whose page comes back from the back-forward cache knocks again and is back in', async () => {
    const page = withPage();
    const { net, host, guests } = await room();
    net.guestLinks[0]!.abort('pagehide');
    await settle();
    const knocks = net.guestLinks.length;
    page('pageshow', { persisted: true });
    await settle();
    // (Ann and Bo share this pretend page, so both knock.)
    expect(net.guestLinks.length).toBe(knocks + 2);
    expect(guests[0]!.session.status.state).toBe('online');
    expect(host.room.players.map((p) => p.name)).toContain('Ann');
  });
});

describe('errors thrown by the game while a message is handled', () => {
  it('are reported once, and the connection lives on', async () => {
    const net = network();
    const problems: string[] = [];
    const host = await createHostSession(
      net.transport,
      createTestAuthority('TESTS'),
      { name: 'Hosty', pilot: 'pix' },
      { seed: 5 },
    );
    const session = await createGuestSession(
      net.transport,
      'TESTS',
      { name: 'Ann', pilot: 'pix' },
      { storage: memoryStore(), onProblem: (text) => problems.push(text) },
    );
    const bug = new Error('a screen tripped');
    session.handlers = {
      room: () => {
        throw bug;
      },
    };
    host.setSettings({ speed: 'hyper' });
    host.update();
    await settle();
    host.setSettings({ speed: 'cruise' });
    host.update();
    await settle();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/message from the host: Error: a screen tripped/);
    expect(session.status.state).toBe('online');
    expect(session.room.settings.speed).toBe('cruise');
  });
});
