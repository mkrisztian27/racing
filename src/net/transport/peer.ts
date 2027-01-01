/**
 * Rooms over the internet: WebRTC data channels between browsers, introduced by a PeerJS broker.
 *
 * The host registers the room code as its id on the broker; guests ask the broker for that id. After the
 * introduction the browsers talk directly and the broker is only needed for the next guest to join.
 * Measured behaviour this code relies on is written up in docs/research/webrtc.md.
 */
import type { DataConnection, Peer, PeerError, PeerOptions } from 'peerjs';
import { NET } from '@/config';
import {
  TransportError,
  type HostPort,
  type Link,
  type Transport,
  type TransportErrorKind,
} from '@/core/net';
import { generationSuffix, normalizeRoomCode, randomRoomCode } from './codes';
import { PeerLink } from './peer-link';
import { PeerHostPort } from './peer-room';
import { wireFor } from './peer-wire';

export interface PeerTransportOptions {
  /** false = never open the lossy channel; 'fast' messages always use the reliable one. For tests. */
  fastChannel?: boolean;
  /** Broker and ICE settings; the NET block of config.ts unless given. */
  net?: typeof NET;
}

type PeerClass = typeof Peer;
type AnyPeerError = PeerError<string>;

const FRESH_CODE_ATTEMPTS = 5;
/** The broker answers in under a second when it is reachable at all. */
const BROKER_OPEN_TIMEOUT_MS = 10_000;

/** Long enough for the file on a weak phone connection, short enough that "Opening a room…" ends. */
const LOAD_TIMEOUT_MS = 10_000;

/**
 * join() has come to an answer by now, whatever stage it is in. A little less than the session gives a
 * try (welcomeTimeoutMs), because only this side knows what was missing: the service, the host or a path.
 */
export const JOIN_LIMIT_MS = 7500;
/** A host that is awake answers within this long; an answer older than this should have led to a connection. */
const ANSWER_MS = 2500;
/** No stage of a join is given less than this. */
const LEAST_STAGE_MS = 500;

let peerJs: Promise<typeof import('peerjs')> | null = null;

/** The browser itself says there is no network (it is never wrong about that, only about the opposite). */
function deviceOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** PeerJS is loaded on first use, so someone who only plays alone never downloads it. */
async function loadPeerJs(limitMs = LOAD_TIMEOUT_MS): Promise<PeerClass> {
  const loading = (peerJs ??= import('peerjs'));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooSlow = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new TransportError(
            deviceOffline() ? 'offline' : 'signaling',
            'The multiplayer code took too long to load.',
          ),
        ),
      limitMs,
    );
  });
  try {
    return (await Promise.race([loading, tooSlow])).Peer;
  } catch (error) {
    if (peerJs === loading) peerJs = null; // let the next attempt try the download again
    if (error instanceof TransportError) throw error;
    // Online and the file is not there: the site has been updated since this page was opened, and
    // the file this page asks for is gone. Only a reload helps.
    throw new TransportError(
      deviceOffline() ? 'offline' : 'load-failed',
      'The multiplayer code could not be loaded.',
    );
  } finally {
    clearTimeout(timer);
  }
}

/** What a broker-level PeerJS error means for someone trying to open or join a room. */
export function errorKindFor(peerErrorType: string): TransportErrorKind {
  switch (peerErrorType) {
    case 'peer-unavailable':
      return 'room-not-found';
    case 'browser-incompatible':
      return 'unsupported';
    case 'webrtc':
      return 'unreachable';
    case 'unavailable-id':
      return 'closed';
    default:
      // network, server-error, socket-error, socket-closed, ssl-unavailable, invalid-id, invalid-key, disconnected
      return 'signaling';
  }
}

function toTransportError(error: AnyPeerError): TransportError {
  const kind = errorKindFor(error.type);
  // The matchmaking service cannot be reached and the device says why.
  return new TransportError(
    kind === 'signaling' && deviceOffline() ? 'offline' : kind,
    error.message || String(error.type),
  );
}

function peerOptions(net: typeof NET): PeerOptions {
  const options: PeerOptions = { debug: 0 };
  if (net.broker) Object.assign(options, net.broker);
  // PeerJS replaces its whole default RTC configuration when given one, so pass it only when ours differs.
  if (net.iceServers) options.config = { iceServers: net.iceServers };
  return options;
}

class PeerTransport implements Transport {
  private readonly net: typeof NET;
  private readonly fastChannel: boolean;
  private readonly peers = new Set<Peer>();
  private readonly rooms = new Set<PeerHostPort>();
  private readonly guestLinks = new Set<PeerLink>();
  private listening = false;

  constructor(options: PeerTransportOptions) {
    this.net = options.net ?? NET;
    this.fastChannel = options.fastChannel ?? true;
  }

  async host(roomCode?: string, generation?: number): Promise<HostPort> {
    const wanted = roomCode === undefined ? null : normalizeRoomCode(roomCode);
    if (roomCode !== undefined && !wanted) {
      throw new TransportError('closed', 'That is not a room code.');
    }
    const PeerCtor = await loadPeerJs();
    const attempts = wanted ? 1 : FRESH_CODE_ATTEMPTS;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const code = wanted ?? randomRoomCode();
      const suffix = wanted ? generationSuffix(generation) : '';
      const peer = await this.openPeer(PeerCtor, this.net.roomIdPrefix + code + suffix);
      if (peer === 'taken') continue;
      const room: PeerHostPort = new PeerHostPort(code, peer, this.fastChannel, (gone) => {
        this.rooms.delete(room);
        this.destroy(gone);
      });
      this.rooms.add(room);
      return room;
    }
    throw new TransportError(
      'closed',
      wanted ? 'The room code is in use by another device.' : 'No free room code was found.',
    );
  }

  async join(roomCode: string, generation?: number): Promise<Link> {
    const code = normalizeRoomCode(roomCode);
    if (!code) throw new TransportError('room-not-found', 'That is not a room code.');
    const until = Date.now() + JOIN_LIMIT_MS;
    const left = (): number => Math.min(JOIN_LIMIT_MS, Math.max(LEAST_STAGE_MS, until - Date.now()));
    const PeerCtor = await loadPeerJs(left());
    const peer = await this.openPeer(PeerCtor, null, left());
    if (peer === 'taken')
      throw new TransportError('signaling', 'The matchmaking service refused the connection.');
    try {
      const conn = await this.connect(peer, this.net.roomIdPrefix + code + generationSuffix(generation), left());
      const link: PeerLink = new PeerLink(conn.connectionId, wireFor(conn), {
        fastChannel: this.fastChannel,
        // One broker registration per join: nothing else uses it once the link is gone.
        onReleased: () => {
          this.guestLinks.delete(link);
          this.destroy(peer);
        },
      });
      this.guestLinks.add(link);
      return link;
    } catch (error) {
      this.destroy(peer);
      throw error;
    }
  }

  /** Registers with the broker. Resolves to 'taken' when the wanted id belongs to someone else. */
  private openPeer(
    PeerCtor: PeerClass,
    id: string | null,
    limitMs = BROKER_OPEN_TIMEOUT_MS,
  ): Promise<Peer | 'taken'> {
    this.listenForPageHide();
    return new Promise((resolve, reject) => {
      let peer: Peer;
      try {
        const options = peerOptions(this.net);
        peer = id === null ? new PeerCtor(options) : new PeerCtor(id, options);
      } catch (error) {
        reject(new TransportError('signaling', String(error)));
        return;
      }
      this.peers.add(peer);
      const settle = (finish: () => void): void => {
        clearTimeout(timer);
        peer.off('open', onOpen);
        peer.off('error', onError);
        finish();
      };
      const onOpen = (): void => settle(() => resolve(peer));
      const onError = (error: AnyPeerError): void =>
        settle(() => {
          this.destroy(peer);
          if (error.type === 'unavailable-id') resolve('taken');
          else reject(toTransportError(error));
        });
      const timer = setTimeout(
        () =>
          settle(() => {
            this.destroy(peer);
            reject(new TransportError('signaling', 'The matchmaking service did not answer.'));
          }),
        limitMs,
      );
      peer.on('open', onOpen);
      peer.on('error', onError);
    });
  }

  /** Opens the reliable connection to a room. */
  private connect(peer: Peer, hostId: string, limitMs: number): Promise<DataConnection> {
    return new Promise((resolve, reject) => {
      const conn = peer.connect(hostId, { reliable: true, serialization: 'raw' }) as
        DataConnection | undefined;
      if (!conn) {
        reject(new TransportError('signaling', 'The matchmaking service is not connected.'));
        return;
      }
      const pc = conn.peerConnection as RTCPeerConnection | null;
      const unreachable = (): TransportError =>
        new TransportError('unreachable', 'A direct connection to the room could not be made.');
      const startedAt = Date.now();
      /** When the host's answer arrived: from then on it is the networks that have to find a path. */
      let answeredAt = 0;
      const onSignal = (): void => {
        if (!answeredAt && pc?.remoteDescription) answeredAt = Date.now();
      };
      /** Time is up: who is to blame? */
      const verdict = (): TransportError => {
        const t = Date.now();
        if (answeredAt && t - answeredAt >= ANSWER_MS) return unreachable();
        // The introduction itself took nearly all the time: that says nothing about the host.
        if (!answeredAt && t - startedAt < ANSWER_MS)
          return new TransportError('signaling', 'The matchmaking service was too slow.');
        return new TransportError('timeout', 'The host did not answer.');
      };
      const settle = (finish: () => void): void => {
        clearTimeout(timer);
        pc?.removeEventListener('signalingstatechange', onSignal);
        peer.off('error', onPeerError);
        conn.off('open', onOpen);
        conn.off('error', onConnEnd);
        conn.off('close', onConnEnd);
        pc?.removeEventListener('connectionstatechange', onState);
        finish();
      };
      const onOpen = (): void => settle(() => resolve(conn));
      // 'peer-unavailable' is the broker saying that nobody holds the room's id (after about 5 s).
      const onPeerError = (error: AnyPeerError): void => settle(() => reject(toTransportError(error)));
      const onConnEnd = (): void => settle(() => reject(unreachable()));
      const onState = (): void => {
        if (pc?.connectionState === 'failed') settle(() => reject(unreachable()));
      };
      const timer = setTimeout(() => settle(() => reject(verdict())), limitMs);
      peer.on('error', onPeerError);
      conn.on('open', onOpen);
      conn.on('error', onConnEnd);
      conn.on('close', onConnEnd);
      pc?.addEventListener('connectionstatechange', onState);
      pc?.addEventListener('signalingstatechange', onSignal);
    });
  }

  private destroy(peer: Peer): void {
    this.peers.delete(peer);
    try {
      if (!peer.destroyed) peer.destroy();
    } catch {
      // A peer that cannot be destroyed is already unusable.
    }
  }

  /**
   * A page that is closed, reloaded or navigated away says goodbye: destroying the peer makes the other
   * side see the close within milliseconds instead of waiting for a timeout.
   */
  private listenForPageHide(): void {
    if (this.listening || typeof addEventListener !== 'function') return;
    this.listening = true;
    addEventListener('pagehide', () => {
      for (const room of this.rooms) room.abort();
      this.rooms.clear();
      for (const link of [...this.guestLinks]) link.abort('pagehide');
      for (const peer of [...this.peers]) this.destroy(peer);
    });
  }
}

export function createPeerTransport(options: PeerTransportOptions = {}): Transport {
  return new PeerTransport(options);
}
