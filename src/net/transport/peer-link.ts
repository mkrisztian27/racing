/**
 * A link made of two channels on one connection: an ordered, guaranteed one and a lossy one.
 *
 * 'fast' messages use the lossy channel only once BOTH ends have it open: each end says so on the reliable
 * channel, because a message sent on the lossy channel before the other end listens is silently lost.
 * Until then, and for good if the lossy channel never opens, 'fast' messages travel on the reliable channel.
 * The game keeps working either way; it is only less smooth when the network drops packets.
 *
 * This file knows nothing about PeerJS: peer.ts adapts a PeerJS connection to `Wire`.
 */
import type { Channel, WireData } from '@/core/net';
import { decodeFrame, encodeFastReady, encodeFrame } from './framing';
import { BaseLink, emptyCounters, type LinkDiagnostics } from './link';

/** This end of the lossy channel. */
export interface FastChannel {
  isOpen(): boolean;
  /** Bytes queued and not yet sent. */
  backlog(): number;
  send(data: WireData): void;
  close(): void;
  describe(): NonNullable<LinkDiagnostics['fastChannel']>;
  onOpen: (() => void) | null;
  onMessage: ((data: unknown) => void) | null;
  onClose: (() => void) | null;
}

/** What the link needs from a connection. */
export interface Wire {
  /** Sends on the ordered, guaranteed channel. */
  send(data: WireData): void;
  /** Bytes queued on the reliable channel and not yet sent. */
  backlog(): number;
  /** Opens this end of the lossy channel; null (or a throw) when that is not possible. */
  openFast(): FastChannel | null;
  /** Tears the connection down. Must be safe to call after the connection has already ended. */
  close(): void;
  onData: ((data: unknown) => void) | null;
  /** The connection ended by itself: the other side closed it ('remote') or it broke ('failed'). */
  onEnd: ((reason: 'remote' | 'failed') => void) | null;
}

/**
 * Snapshots are only worth sending fresh. When this much is already queued the network is not keeping up,
 * and a 'fast' message is dropped instead of joining the queue.
 */
const FAST_BACKLOG_LIMIT = 64 * 1024;
const FALLBACK_BACKLOG_LIMIT = 256 * 1024;

/** After close(): how long queued reliable messages (a goodbye) get to leave, and how often to look. */
const DRAIN_LIMIT_MS = 300;
const DRAIN_CHECK_MS = 10;

export class PeerLink extends BaseLink {
  private readonly wire: Wire;
  private readonly onReleased: () => void;
  private fast: FastChannel | null = null;
  private remoteFastReady = false;
  private readonly counters = emptyCounters();

  /** `wire` must already be open. `onReleased` runs once, after the connection has been torn down. */
  constructor(id: string, wire: Wire, options: { fastChannel: boolean; onReleased?: () => void }) {
    super(id);
    this.wire = wire;
    this.onReleased = options.onReleased ?? (() => {});
    wire.onData = (data) => this.receiveReliable(data);
    wire.onEnd = (reason) => this.end(reason, false);
    if (options.fastChannel) this.openFast();
  }

  diagnostics(): LinkDiagnostics {
    return {
      transport: 'peer',
      fastIsNative: this.fastIsNative(),
      fastChannel: this.fast ? this.fast.describe() : null,
      sent: { ...this.counters.sent },
      received: { ...this.counters.received },
    };
  }

  protected transmit(channel: Channel, data: WireData): void {
    const { sent } = this.counters;
    if (channel === 'reliable') {
      this.wire.send(encodeFrame('reliable', data));
      sent.reliable += 1;
      return;
    }
    if (this.fast && this.fastIsNative()) {
      if (this.fast.backlog() > FAST_BACKLOG_LIMIT) {
        sent.dropped += 1;
        return;
      }
      this.fast.send(data);
      sent.fastNative += 1;
      return;
    }
    if (this.wire.backlog() > FALLBACK_BACKLOG_LIMIT) {
      sent.dropped += 1;
      return;
    }
    this.wire.send(encodeFrame('fast', data));
    sent.fastFallback += 1;
  }

  protected release(graceful: boolean): void {
    const finish = (): void => {
      try {
        this.fast?.close();
      } catch {
        // Already gone.
      }
      this.wire.onData = null;
      this.wire.onEnd = null;
      try {
        this.wire.close();
      } finally {
        this.onReleased();
      }
    };
    if (!graceful || this.wire.backlog() === 0) {
      finish();
      return;
    }
    // Tearing the connection down discards what is still queued, so a goodbye sent just before close()
    // would never arrive. Give the queue a moment to empty first.
    const giveUpAt = Date.now() + DRAIN_LIMIT_MS;
    const check = (): void => {
      if (this.wire.backlog() === 0 || Date.now() >= giveUpAt) finish();
      else setTimeout(check, DRAIN_CHECK_MS);
    };
    setTimeout(check, DRAIN_CHECK_MS);
  }

  private fastIsNative(): boolean {
    return this.fast !== null && this.remoteFastReady && this.fast.isOpen();
  }

  private openFast(): void {
    let channel: FastChannel | null = null;
    try {
      channel = this.wire.openFast();
    } catch {
      channel = null;
    }
    if (!channel) return;
    this.fast = channel;
    const announce = (): void => {
      if (!this.open) return;
      try {
        this.wire.send(encodeFastReady());
      } catch {
        // The other end simply keeps using the reliable channel.
      }
    };
    channel.onOpen = announce;
    channel.onMessage = (data) => {
      this.counters.received.fastNative += 1;
      this.deliver('fast', data);
    };
    // A lossy channel that closes on its own takes 'fast' back to the reliable channel (isOpen() is false).
    channel.onClose = null;
    if (channel.isOpen()) announce();
  }

  private receiveReliable(raw: unknown): void {
    const frame = decodeFrame(raw);
    if (!frame) return;
    if (frame.kind === 'fast-ready') {
      this.remoteFastReady = true;
      return;
    }
    if (frame.channel === 'reliable') this.counters.received.reliable += 1;
    else this.counters.received.fastFallback += 1;
    this.deliver(frame.channel, frame.data);
  }
}
