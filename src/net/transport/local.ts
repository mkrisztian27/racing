/**
 * Rooms between tabs (or pages) of one browser, over BroadcastChannel. No network, no broker: for browser
 * tests and for development. It behaves like the peer transport as far as the game can tell, except that
 * nothing is ever lost or reordered, on either channel.
 *
 * A room is a BroadcastChannel named after its code, on which the host answers requests. Every link gets a
 * channel of its own, so that two guests never hear each other.
 */
import {
  TransportError,
  type Channel,
  type HostPort,
  type Link,
  type Transport,
  type WireData,
} from '@/core/net';
import { generationSuffix, normalizeRoomCode, randomRoomCode, randomToken } from './codes';
import { BaseLink, emptyCounters, type CloseReason, type LinkDiagnostics } from './link';

const CHANNEL_PREFIX = 'nebula-dash-local-';
const FRESH_CODE_ATTEMPTS = 5;
/** How long a new host listens for another host already using the code. */
const TAKEN_PROBE_MS = 120;
/** A room that has not answered by now does not exist. */
const JOIN_TIMEOUT_MS = 1500;
const LINK_ID = /^[a-z0-9]{8,32}$/;

/** On the room channel. */
type RoomMessage = { t: 'probe'; n: string } | { t: 'taken'; n: string } | { t: 'join'; link: string };

/** On a link's channel. 'open' is the host accepting the guest. */
type LinkMessage = { t: 'open' } | { t: 'msg'; c: Channel; d: WireData } | { t: 'close' };

function field(message: unknown, name: string): unknown {
  return typeof message === 'object' && message !== null
    ? (message as Record<string, unknown>)[name]
    : undefined;
}

class LocalLink extends BaseLink {
  private readonly channel: BroadcastChannel;
  private readonly onReleased: () => void;
  private readonly counters = emptyCounters();

  constructor(id: string, channel: BroadcastChannel, onReleased: () => void) {
    super(id);
    this.channel = channel;
    this.onReleased = onReleased;
    channel.onmessage = (event) => this.receive(event.data);
  }

  diagnostics(): LinkDiagnostics {
    return {
      transport: 'local',
      fastIsNative: false,
      fastChannel: null,
      sent: { ...this.counters.sent },
      received: { ...this.counters.received },
    };
  }

  protected transmit(channel: Channel, data: WireData): void {
    const message: LinkMessage = { t: 'msg', c: channel, d: data };
    this.channel.postMessage(message);
    if (channel === 'reliable') this.counters.sent.reliable += 1;
    else this.counters.sent.fastFallback += 1;
  }

  protected release(): void {
    try {
      // Whatever was posted before this still arrives, in order, ahead of the goodbye.
      const goodbye: LinkMessage = { t: 'close' };
      this.channel.postMessage(goodbye);
    } finally {
      this.channel.onmessage = null;
      this.channel.close();
      this.onReleased();
    }
  }

  private receive(message: unknown): void {
    const type = field(message, 't');
    if (type === 'close') {
      this.end('remote', false);
    } else if (type === 'msg') {
      const channel = field(message, 'c');
      if (channel !== 'reliable' && channel !== 'fast') return;
      if (channel === 'reliable') this.counters.received.reliable += 1;
      else this.counters.received.fastFallback += 1;
      this.deliver(channel, field(message, 'd'));
    }
  }
}

class LocalHostPort implements HostPort {
  readonly roomCode: string;
  onError: ((error: TransportError) => void) | null = null;
  private readonly room: BroadcastChannel;
  private readonly onClosed: () => void;
  private readonly links = new Set<LocalLink>();
  private guestHandler: ((link: Link) => void) | null = null;
  private waitingGuests: Link[] = [];
  private closed = false;

  /** The room's address: its code, plus the generation after a host handover. */
  private readonly address: string;

  constructor(roomCode: string, address: string, room: BroadcastChannel, onClosed: () => void) {
    this.roomCode = roomCode;
    this.address = address;
    this.room = room;
    this.onClosed = onClosed;
    room.onmessage = (event) => this.answer(event.data);
  }

  get onGuest(): ((link: Link) => void) | null {
    return this.guestHandler;
  }

  set onGuest(handler: ((link: Link) => void) | null) {
    this.guestHandler = handler;
    if (!handler) return;
    const waiting = this.waitingGuests;
    this.waitingGuests = [];
    for (const link of waiting) handler(link);
  }

  close(): void {
    this.shutDown('local');
  }

  shutDown(reason: CloseReason): void {
    if (this.closed) return;
    this.closed = true;
    this.room.onmessage = null;
    this.room.close();
    for (const link of [...this.links]) link.abort(reason);
    this.waitingGuests = [];
    this.onClosed();
  }

  private answer(message: unknown): void {
    const type = field(message, 't');
    if (type === 'probe') {
      const nonce = field(message, 'n');
      if (typeof nonce !== 'string') return;
      const taken: RoomMessage = { t: 'taken', n: nonce };
      this.room.postMessage(taken);
    } else if (type === 'join') {
      const id = field(message, 'link');
      if (typeof id !== 'string' || !LINK_ID.test(id)) return;
      const channel = new BroadcastChannel(linkChannelName(this.address, id));
      const open: LinkMessage = { t: 'open' };
      channel.postMessage(open);
      const link: LocalLink = new LocalLink(id, channel, () => this.links.delete(link));
      this.links.add(link);
      if (this.guestHandler) this.guestHandler(link);
      else this.waitingGuests.push(link);
    }
  }
}

function roomChannelName(code: string): string {
  return CHANNEL_PREFIX + code;
}

function linkChannelName(code: string, linkId: string): string {
  return `${CHANNEL_PREFIX}${code}-${linkId}`;
}

/**
 * Asks on a room's channel whether a host is already there. Two tabs that ask at the same moment
 * (both opening the room again after its host left) hear each other ask: the one with the lower
 * number gets the room, the other is told it is taken.
 */
function roomIsTaken(room: BroadcastChannel): Promise<boolean> {
  return new Promise((resolve) => {
    const nonce = randomToken();
    const timer = setTimeout(() => finish(false), TAKEN_PROBE_MS);
    const finish = (taken: boolean): void => {
      clearTimeout(timer);
      room.onmessage = null;
      resolve(taken);
    };
    room.onmessage = (event) => {
      const type = field(event.data, 't');
      const n = field(event.data, 'n');
      if (type === 'taken' && n === nonce) finish(true);
      if (type !== 'probe' || typeof n !== 'string' || n === nonce) return;
      if (n < nonce) {
        finish(true);
      } else {
        const taken: RoomMessage = { t: 'taken', n };
        room.postMessage(taken);
      }
    };
    const probe: RoomMessage = { t: 'probe', n: nonce };
    room.postMessage(probe);
  });
}

class LocalTransport implements Transport {
  private readonly rooms = new Set<LocalHostPort>();
  private readonly guestLinks = new Set<LocalLink>();
  private listening = false;

  async host(roomCode?: string, generation?: number): Promise<HostPort> {
    this.requireBroadcastChannel();
    const wanted = roomCode === undefined ? null : normalizeRoomCode(roomCode);
    if (roomCode !== undefined && !wanted) throw new TransportError('closed', 'That is not a room code.');
    this.listenForPageHide();
    const attempts = wanted ? 1 : FRESH_CODE_ATTEMPTS;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const code = wanted ?? randomRoomCode();
      const address = code + (wanted ? generationSuffix(generation) : '');
      const room = new BroadcastChannel(roomChannelName(address));
      if (await roomIsTaken(room)) {
        room.close();
        continue;
      }
      const port: LocalHostPort = new LocalHostPort(code, address, room, () => this.rooms.delete(port));
      this.rooms.add(port);
      return port;
    }
    throw new TransportError(
      'closed',
      wanted ? 'The room code is in use by another tab.' : 'No free room code was found.',
    );
  }

  join(roomCode: string, generation?: number): Promise<Link> {
    const bare = normalizeRoomCode(roomCode);
    const code = bare ? bare + generationSuffix(generation) : null;
    if (!code) return Promise.reject(new TransportError('room-not-found', 'That is not a room code.'));
    try {
      this.requireBroadcastChannel();
    } catch (error) {
      return Promise.reject(error);
    }
    this.listenForPageHide();
    return new Promise((resolve, reject) => {
      const id = randomToken();
      // Listen on the link's channel before asking, so the host's answer cannot be missed.
      const channel = new BroadcastChannel(linkChannelName(code, id));
      const room = new BroadcastChannel(roomChannelName(code));
      const timer = setTimeout(() => {
        room.close();
        channel.onmessage = null;
        channel.close();
        reject(new TransportError('room-not-found', 'No room with that code answered.'));
      }, JOIN_TIMEOUT_MS);
      channel.onmessage = (event) => {
        if (field(event.data, 't') !== 'open') return;
        clearTimeout(timer);
        room.close();
        const link: LocalLink = new LocalLink(id, channel, () => this.guestLinks.delete(link));
        this.guestLinks.add(link);
        resolve(link);
      };
      const request: RoomMessage = { t: 'join', link: id };
      room.postMessage(request);
    });
  }

  private requireBroadcastChannel(): void {
    if (typeof BroadcastChannel !== 'function') {
      throw new TransportError('signaling', 'This browser cannot connect tabs to each other.');
    }
  }

  /** A page that goes away closes its rooms and links, so the other tabs see it at once. */
  private listenForPageHide(): void {
    if (this.listening || typeof addEventListener !== 'function') return;
    this.listening = true;
    addEventListener('pagehide', () => {
      for (const room of [...this.rooms]) room.shutDown('pagehide');
      for (const link of [...this.guestLinks]) link.abort('pagehide');
    });
  }
}

export function createLocalTransport(): Transport {
  return new LocalTransport();
}
