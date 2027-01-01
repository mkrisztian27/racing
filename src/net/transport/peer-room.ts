/**
 * The host's side of a room on the PeerJS broker: takes guests in, and keeps the broker registration alive.
 */
import type { DataConnection, Peer } from 'peerjs';
import { MAX_PLAYERS, TransportError, type HostPort, type Link, type TransportErrorKind } from '@/core/net';
import { PeerLink } from './peer-link';
import { wireFor } from './peer-wire';

/** A guest whose connection has not opened by now is let go . */
export const CONNECT_TIMEOUT_MS = 15_000;
/** Waits before each try to get the broker back; the last one repeats for as long as the room lives. */
const BROKER_RETRY_DELAYS_MS = [250, 1000, 2000, 4000, 8000];
/** After this many tries in a row the host is told that friends cannot join right now. */
const BROKER_WARN_AFTER = 4;
/** One try is abandoned after this long without an answer. */
const BROKER_RETRY_TIMEOUT_MS = 8000;
/** Links a room holds at once. More than the seats: a returning player's old link lingers for a few seconds. */
const MAX_LINKS_PER_ROOM = MAX_PLAYERS * 3;
/** close() on a room lets each link send its queued goodbye before the connections are cut. */
const ROOM_CLOSE_GRACE_MS = 350;
/**
 * A page that was hidden for this long may hold a broker connection that is dead without knowing it: the
 * phone cut it, and no message about that will ever come. Such a connection is replaced.
 */
const STALE_AFTER_MS = 5000;
/** First a moment for what the browser kept for us (friends who knocked meanwhile), if it is alive after all. */
const STALE_LOOK_MS = 700;
/** Someone did knock: their connection is being made, so the replacing waits this long. */
const STALE_BUSY_MS = 4000;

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
  onRestored: (() => void) | null = null;
  private retry = 0;
  /** The wait before the next try... */
  private waitTimer: ReturnType<typeof setTimeout> | null = null;
  /** ...and the limit on a try that is under way. Two timers: a try that fails by itself must start the next wait. */
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private warned = false;
  private hiddenAt: number | null = null;
  private knockedAt = -Infinity;
  private triedAt = -Infinity;
  private staleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly onWake = (event?: { type?: string }): void => {
    const page = (globalThis as { document?: { visibilityState?: string } }).document;
    if (page?.visibilityState === 'hidden') {
      this.hiddenAt ??= Date.now();
    } else {
      const away = this.hiddenAt === null ? 0 : Date.now() - this.hiddenAt;
      this.hiddenAt = null;
      if (away >= STALE_AFTER_MS) this.retry = 0; // the quick tries first again
      // 'online': the device changed networks, and connections made over the old one are gone.
      if (away >= STALE_AFTER_MS || event?.type === 'online') this.replaceStale(STALE_LOOK_MS);
    }
    this.wake();
  };

  constructor(roomCode: string, peer: Peer, fastChannel: boolean, forget: (peer: Peer) => void) {
    this.roomCode = roomCode;
    this.peer = peer;
    this.fastChannel = fastChannel;
    this.forget = forget;
    peer.on('connection', (conn) => {
      this.knockedAt = Date.now();
      this.accept(conn);
    });
    peer.on('open', () => {
      this.retry = 0;
      this.clearRetryTimer();
      if (this.warned) {
        this.warned = false;
        this.onRestored?.();
      }
    });
    // A device that was offline or asleep tries again the moment it is back, not at the next slot.
    const page = globalThis as { addEventListener?: (type: string, fn: (event?: { type?: string }) => void) => void };
    page.addEventListener?.('online', this.onWake);
    page.addEventListener?.('visibilitychange', this.onWake);
    page.addEventListener?.('pageshow', this.onWake);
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

  /** The device may have its network back: try the broker now if the room is cut off from it. */
  wake(): void {
    if (this.closed || this.failed || this.peer.destroyed || !this.peer.disconnected) return;
    this.retryBroker(true);
  }

  /**
   * Gives the broker a new connection in place of one that may be dead. The broker knows us by our token and
   * hands the room's id over to the new connection, also when it still believes in the old one; what friends
   * send in between it keeps for us. Players who are in do not notice.
   */
  private replaceStale(afterMs: number, again = true): void {
    if (this.closed || this.failed || this.peer.disconnected || this.peer.destroyed) return;
    if (this.staleTimer !== null) clearTimeout(this.staleTimer);
    const since = Date.now();
    this.staleTimer = setTimeout(() => {
      this.staleTimer = null;
      if (this.closed || this.failed || this.peer.disconnected || this.peer.destroyed) return;
      // A try that has only just begun is no old connection.
      if (!this.peer.open && Date.now() - this.triedAt < 3000) return;
      if (again && this.knockedAt >= since) return this.replaceStale(STALE_BUSY_MS, false);
      this.retry = 0;
      this.peer.disconnect(); // raises 'disconnected', which plans the next try...
      this.wake(); // ...and this makes it now
    }, afterMs);
  }

  private unlisten(): void {
    const page = globalThis as { removeEventListener?: (type: string, fn: (event?: { type?: string }) => void) => void };
    page.removeEventListener?.('online', this.onWake);
    page.removeEventListener?.('visibilitychange', this.onWake);
    page.removeEventListener?.('pageshow', this.onWake);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.unlisten();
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
    this.unlisten();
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

  /**
   * The broker is gone: try to get it back, again and again, for as long as the room lives.
   * Players who are in do not need it, but nobody can join or rejoin without it.
   */
  private retryBroker(now = false): void {
    if (this.closed || this.failed) return;
    // The try that was under way has ended by itself.
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = null;
    if (this.waitTimer !== null) {
      if (!now) return;
      clearTimeout(this.waitTimer);
    }
    const delay = now ? 0 : BROKER_RETRY_DELAYS_MS[Math.min(this.retry, BROKER_RETRY_DELAYS_MS.length - 1)]!;
    this.waitTimer = setTimeout(() => {
      this.waitTimer = null;
      if (this.closed || this.failed || !this.peer.disconnected) return;
      if (this.peer.destroyed) return this.fail('closed', 'The room was shut down.');
      this.retry += 1;
      this.triedAt = Date.now();
      if (this.retry === BROKER_WARN_AFTER && !this.warned) {
        this.warned = true;
        this.onError?.(new TransportError('signaling', 'The connection to the matchmaking service was lost.'));
      }
      try {
        this.peer.reconnect();
      } catch {
        // Not in a state to try: wait and look again.
        this.retryBroker();
        return;
      }
      // A try that gets no answer at all is cut short; that raises 'disconnected' and the next try.
      this.watchdog = setTimeout(() => {
        this.watchdog = null;
        if (this.closed || this.failed || this.peer.open) return;
        if (this.peer.disconnected) this.retryBroker();
        else this.peer.disconnect();
      }, BROKER_RETRY_TIMEOUT_MS);
    }, delay);
  }

  private clearRetryTimer(): void {
    if (this.waitTimer !== null) clearTimeout(this.waitTimer);
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    if (this.staleTimer !== null) clearTimeout(this.staleTimer);
    this.staleTimer = null;
    this.waitTimer = null;
    this.watchdog = null;
  }

  private fail(kind: TransportErrorKind, message: string): void {
    if (this.closed || this.failed) return;
    this.failed = true;
    this.clearRetryTimer();
    this.onError?.(new TransportError(kind, message));
  }
}
