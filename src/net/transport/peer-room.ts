/**
 * The host's side of a room on the PeerJS broker: takes guests in, and keeps the broker registration alive.
 */
import type { DataConnection, Peer } from 'peerjs';
import { MAX_PLAYERS, TransportError, type HostPort, type Link, type TransportErrorKind } from '@/core/net';
import { PeerLink } from './peer-link';
import { wireFor } from './peer-wire';

/** A guest whose connection has not opened by now is let go (also used by join()). */
export const CONNECT_TIMEOUT_MS = 15_000;
/** Waits before each try to get the broker back. When they are used up the room is reported as closed to new guests. */
const BROKER_RETRY_DELAYS_MS = [250, 1000, 2000, 4000, 8000, 8000];
/** One try is abandoned after this long without an answer. */
const BROKER_RETRY_TIMEOUT_MS = 8000;
/** Links a room holds at once. More than the seats: a returning player's old link lingers for a few seconds. */
const MAX_LINKS_PER_ROOM = MAX_PLAYERS * 3;
/** close() on a room lets each link send its queued goodbye before the connections are cut. */
const ROOM_CLOSE_GRACE_MS = 350;

export class PeerHostPort implements HostPort {
  readonly roomCode: string;
  onError: ((error: TransportError) => void) | null = null;
  private readonly peer: Peer;
  private readonly fastChannel: boolean;
  private readonly forget: (peer: Peer) => void;
  private readonly links = new Set<PeerLink>();
  private guestHandler: ((link: Link) => void) | null = null;
  private waitingGuests: Link[] = [];
  private closed = false;
  /** The room can no longer take guests; links that exist live on. */
  private failed = false;
  private retry = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(roomCode: string, peer: Peer, fastChannel: boolean, forget: (peer: Peer) => void) {
    this.roomCode = roomCode;
    this.peer = peer;
    this.fastChannel = fastChannel;
    this.forget = forget;
    peer.on('connection', (conn) => this.accept(conn));
    peer.on('open', () => {
      this.retry = 0;
      this.clearRetryTimer();
    });
    // The broker socket dropped (or a retry failed). Guests that are already in do not need it.
    peer.on('disconnected', () => this.retryBroker());
    peer.on('error', (error) => {
      // Someone else holds the code now: retrying cannot help. Other errors are followed by 'disconnected'.
      if (error.type === 'unavailable-id')
        this.fail('closed', 'The room code was taken over by another device.');
    });
    peer.on('close', () => this.fail('closed', 'The room was shut down.'));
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
    if (this.closed) return;
    this.closed = true;
    this.clearRetryTimer();
    for (const link of [...this.links]) link.close();
    this.waitingGuests = [];
    // Leaving the broker frees the code at once; the connections get a moment to deliver their goodbyes.
    if (!this.peer.disconnected) this.peer.disconnect();
    setTimeout(() => this.forget(this.peer), ROOM_CLOSE_GRACE_MS);
  }

  /** This page is going away: no time for goodbyes. */
  abort(): void {
    this.closed = true;
    this.clearRetryTimer();
    for (const link of [...this.links]) link.abort('pagehide');
  }

  private accept(conn: DataConnection): void {
    // Only connections made by this game's join(): ordered, guaranteed, raw strings and bytes.
    const ours = conn.serialization === 'raw' && conn.reliable;
    if (!ours || this.closed || this.links.size >= MAX_LINKS_PER_ROOM) {
      conn.close();
      return;
    }
    const giveUp = setTimeout(() => conn.close(), CONNECT_TIMEOUT_MS);
    conn.on('close', () => clearTimeout(giveUp));
    conn.on('error', () => {
      clearTimeout(giveUp);
      conn.close();
    });
    conn.on('open', () => {
      clearTimeout(giveUp);
      if (this.closed) {
        conn.close();
        return;
      }
      const link: PeerLink = new PeerLink(conn.connectionId, wireFor(conn), {
        fastChannel: this.fastChannel,
        onReleased: () => this.links.delete(link),
      });
      this.links.add(link);
      if (this.guestHandler) this.guestHandler(link);
      else this.waitingGuests.push(link);
    });
  }

  private retryBroker(): void {
    if (this.closed || this.failed || this.retryTimer !== null) return;
    const delay = BROKER_RETRY_DELAYS_MS[this.retry];
    if (delay === undefined) {
      this.fail('signaling', 'The connection to the matchmaking service was lost.');
      return;
    }
    this.retry += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.closed || this.failed || this.peer.destroyed || !this.peer.disconnected) return;
      try {
        this.peer.reconnect();
      } catch {
        this.fail('signaling', 'The connection to the matchmaking service was lost.');
        return;
      }
      // A try that gets no answer at all is cut short; that raises 'disconnected' and the next try.
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        if (!this.peer.open && !this.peer.disconnected) this.peer.disconnect();
      }, BROKER_RETRY_TIMEOUT_MS);
    }, delay);
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private fail(kind: TransportErrorKind, message: string): void {
    if (this.closed || this.failed) return;
    this.failed = true;
    this.clearRetryTimer();
    this.onError?.(new TransportError(kind, message));
  }
}
