import { afterEach, describe, expect, it } from 'vitest';
import { TransportError, type Channel, type HostPort, type Link, type WireData } from '@/core/net';
import { createLocalTransport, isRoomCode, linkDiagnostics } from '@/net/transport';

// Node has BroadcastChannel too, so the tab-to-tab transport runs here exactly as in a browser.

const ports: HostPort[] = [];
const links: Link[] = [];

async function openRoom(code?: string): Promise<{ port: HostPort; guests: Link[] }> {
  const port = await createLocalTransport().host(code);
  ports.push(port);
  const guests: Link[] = [];
  port.onGuest = (link) => {
    guests.push(link);
    links.push(link);
  };
  return { port, guests };
}

async function joinRoom(code: string): Promise<Link> {
  const link = await createLocalTransport().join(code);
  links.push(link);
  return link;
}

function collect(link: Link): Array<[Channel, WireData]> {
  const got: Array<[Channel, WireData]> = [];
  link.onMessage = (channel, data) => got.push([channel, data]);
  return got;
}

async function until(condition: () => boolean, what: string): Promise<void> {
  const giveUpAt = Date.now() + 3000;
  while (!condition()) {
    if (Date.now() > giveUpAt) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

afterEach(() => {
  // An open BroadcastChannel keeps Node alive: close everything a test opened.
  for (const link of links.splice(0)) link.close();
  for (const port of ports.splice(0)) port.close();
});

describe('local transport', () => {
  it('opens a room with a fresh code and connects a guest to it', async () => {
    const { port, guests } = await openRoom();
    expect(isRoomCode(port.roomCode)).toBe(true);
    const guest = await joinRoom(port.roomCode.toLowerCase());
    await until(() => guests.length === 1, 'the host to see the guest');
    expect(guest.open).toBe(true);
    expect(guests[0]!.open).toBe(true);
    expect(guests[0]!.id).toBe(guest.id);
  });

  it('delivers both channels in order, both ways, text and bytes', async () => {
    const { port, guests } = await openRoom();
    const guest = await joinRoom(port.roomCode);
    await until(() => guests.length === 1, 'the host to see the guest');
    const host = guests[0]!;
    const atHost = collect(host);
    const atGuest = collect(guest);
    for (let i = 0; i < 200; i++) {
      guest.send('reliable', `g${i}`);
      guest.send('fast', new Uint32Array([i]).buffer);
      host.send('reliable', `h${i}`);
      host.send('fast', new Uint32Array([1000 + i]).buffer);
    }
    await until(() => atHost.length === 400 && atGuest.length === 400, 'all messages');
    const texts = (got: Array<[Channel, WireData]>): WireData[] =>
      got.filter(([channel]) => channel === 'reliable').map(([, data]) => data);
    const numbers = (got: Array<[Channel, WireData]>): number[] =>
      got
        .filter(([channel]) => channel === 'fast')
        .map(([, data]) => new Uint32Array(data as ArrayBuffer)[0]!);
    expect(texts(atHost)).toEqual(Array.from({ length: 200 }, (_, i) => `g${i}`));
    expect(texts(atGuest)).toEqual(Array.from({ length: 200 }, (_, i) => `h${i}`));
    expect(numbers(atHost)).toEqual(Array.from({ length: 200 }, (_, i) => i));
    expect(numbers(atGuest)).toEqual(Array.from({ length: 200 }, (_, i) => 1000 + i));
    expect(linkDiagnostics(guest)).toMatchObject({
      transport: 'local',
      fastIsNative: false,
      fastChannel: null,
    });
    expect(linkDiagnostics(host)!.received).toEqual({ reliable: 200, fastNative: 0, fastFallback: 200 });
  });

  it('keeps two guests apart', async () => {
    const { port, guests } = await openRoom();
    const one = await joinRoom(port.roomCode);
    const two = await joinRoom(port.roomCode);
    await until(() => guests.length === 2, 'both guests');
    const atOne = collect(one);
    const atTwo = collect(two);
    const hostSideOfOne = guests.find((link) => link.id === one.id)!;
    hostSideOfOne.send('reliable', 'only for one');
    await until(() => atOne.length === 1, 'the message');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(atTwo).toEqual([]);
  });

  it('closes the other end, once, after delivering what was sent before', async () => {
    const { port, guests } = await openRoom();
    const guest = await joinRoom(port.roomCode);
    await until(() => guests.length === 1, 'the host to see the guest');
    const host = guests[0]!;
    const atHost = collect(host);
    const hostCloses: string[] = [];
    const guestCloses: string[] = [];
    host.onClose = (reason) => hostCloses.push(reason);
    guest.onClose = (reason) => guestCloses.push(reason);
    guest.send('reliable', 'bye');
    guest.close();
    guest.close();
    expect(guestCloses).toEqual(['local']);
    await until(() => hostCloses.length > 0, 'the host to see the close');
    expect(atHost).toEqual([['reliable', 'bye']]);
    expect(hostCloses).toEqual(['remote']);
    expect(host.open).toBe(false);
    host.send('reliable', 'into the void');
    host.close();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(hostCloses).toEqual(['remote']);
    expect(guestCloses).toEqual(['local']);
  });

  it('closes every link when the room closes', async () => {
    const { port, guests } = await openRoom();
    const guest = await joinRoom(port.roomCode);
    await until(() => guests.length === 1, 'the host to see the guest');
    const guestCloses: string[] = [];
    const hostCloses: string[] = [];
    guest.onClose = (reason) => guestCloses.push(reason);
    guests[0]!.onClose = (reason) => hostCloses.push(reason);
    port.close();
    await until(() => guestCloses.length > 0, 'the guest to see the close');
    expect(guestCloses).toEqual(['remote']);
    expect(hostCloses).toEqual(['local']);
  });

  it('rejects an unknown room with room-not-found after about a second and a half', async () => {
    const started = Date.now();
    const error = await createLocalTransport()
      .join('QQQQQ')
      .then(
        () => null,
        (reason: unknown) => reason,
      );
    const waited = Date.now() - started;
    expect(error).toBeInstanceOf(TransportError);
    expect((error as TransportError).kind).toBe('room-not-found');
    expect(waited).toBeGreaterThan(1200);
    expect(waited).toBeLessThan(2500);
  });

  it('rejects what is not a room code without waiting', async () => {
    await expect(createLocalTransport().join('nope')).rejects.toMatchObject({ kind: 'room-not-found' });
    await expect(createLocalTransport().host('nope')).rejects.toMatchObject({ kind: 'closed' });
  });

  it('re-opens an exact code, but not one that another host holds', async () => {
    const first = await openRoom('ABCDE');
    expect(first.port.roomCode).toBe('ABCDE');
    await expect(createLocalTransport().host('ABCDE')).rejects.toMatchObject({ kind: 'closed' });
    first.port.close();
    const again = await openRoom('abcde');
    expect(again.port.roomCode).toBe('ABCDE');
    const guest = await joinRoom('ABCDE');
    await until(() => again.guests.length === 1, 'the guest in the re-opened room');
    expect(guest.open).toBe(true);
    expect(first.guests).toEqual([]);
  });

  it('gives a room to exactly one of several tabs that open it at the same moment', async () => {
    for (let round = 0; round < 5; round++) {
      const code = ['AAAA3', 'BBBB3', 'CCCC4', 'DDDD6', 'EEEE6'][round]!;
      const tries = await Promise.allSettled([0, 1, 2].map(() => createLocalTransport().host(code, 1)));
      const won = tries.filter((t) => t.status === 'fulfilled');
      for (const t of won) ports.push((t as PromiseFulfilledResult<HostPort>).value);
      expect(won.length).toBe(1);
      for (const t of tries) {
        if (t.status === 'rejected') expect((t.reason as TransportError).kind).toBe('closed');
      }
    }
  });

  it('keeps the generations of a room apart', async () => {
    const first = await createLocalTransport().host('FFFF7');
    const second = await createLocalTransport().host('FFFF7', 1);
    ports.push(first, second);
    expect(second.roomCode).toBe('FFFF7');
    const seen: string[] = [];
    first.onGuest = (link) => (links.push(link), seen.push('0'));
    second.onGuest = (link) => (links.push(link), seen.push('1'));
    links.push(await createLocalTransport().join('FFFF7', 1));
    await until(() => seen.length === 1, 'the guest to arrive');
    expect(seen).toEqual(['1']);
    links.push(await createLocalTransport().join('FFFF7'));
    await until(() => seen.length === 2, 'the second guest to arrive');
    expect(seen).toEqual(['1', '0']);
  });

  it('hands over guests that arrived before the host started listening', async () => {
    const port = await createLocalTransport().host();
    ports.push(port);
    const guest = await joinRoom(port.roomCode);
    guest.send('reliable', 'early');
    await new Promise((resolve) => setTimeout(resolve, 30));
    const got: WireData[] = [];
    port.onGuest = (link) => {
      links.push(link);
      link.onMessage = (_channel, data) => got.push(data);
    };
    expect(got).toEqual(['early']);
  });
});
