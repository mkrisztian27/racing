/**
 * The behaviour every Link shares, whatever carries its messages: sending never throws, messages that
 * arrive before anyone listens are kept, and onClose is called exactly once.
 */
import type { Channel, Link, WireData } from '@/core/net';

/**
 * Why a link closed, as passed to Link.onClose:
 *   'local'    this side called close() (on the link, or on the room it came from)
 *   'remote'   the other side closed it, or its page went away
 *   'failed'   the connection broke
 *   'pagehide' this page is going away (onClose is then called just BEFORE the link stops carrying
 *              messages, so that the owner can still say goodbye on it)
 */
export type CloseReason = 'local' | 'remote' | 'failed' | 'pagehide';

/** Counters and channel facts for tests and the network debug overlay. */
export interface LinkDiagnostics {
  transport: 'peer' | 'local';
  /** True when 'fast' messages travel on the lossy channel right now (always false for 'local'). */
  fastIsNative: boolean;
  /** The lossy channel as the browser reports it; null when there is none. */
  fastChannel: {
    state: string;
    negotiated: boolean;
    id: number | null;
    ordered: boolean;
    maxRetransmits: number | null;
  } | null;
  sent: { reliable: number; fastNative: number; fastFallback: number; dropped: number };
  received: { reliable: number; fastNative: number; fastFallback: number };
}

export function emptyCounters(): Pick<LinkDiagnostics, 'sent' | 'received'> {
  return {
    sent: { reliable: 0, fastNative: 0, fastFallback: 0, dropped: 0 },
    received: { reliable: 0, fastNative: 0, fastFallback: 0 },
  };
}

type MessageHandler = (channel: Channel, data: WireData) => void;
type CloseHandler = (reason: string) => void;

/** Messages kept while nobody listens yet. Anything beyond this is a bug in the caller, not a burst. */
const MAX_WAITING_MESSAGES = 512;

export abstract class BaseLink implements Link {
  readonly id: string;
  private isOpen = true;
  private closeReason: CloseReason | null = null;
  private closeReported = false;
  private messageHandler: MessageHandler | null = null;
  private closeHandler: CloseHandler | null = null;
  private waiting: Array<[Channel, WireData]> = [];

  constructor(id: string) {
    this.id = id;
  }

  get open(): boolean {
    return this.isOpen;
  }

  get onMessage(): MessageHandler | null {
    return this.messageHandler;
  }

  set onMessage(handler: MessageHandler | null) {
    this.messageHandler = handler;
    if (!handler) return;
    const waiting = this.waiting;
    this.waiting = [];
    for (const [channel, data] of waiting) handler(channel, data);
  }

  get onClose(): CloseHandler | null {
    return this.closeHandler;
  }

  set onClose(handler: CloseHandler | null) {
    this.closeHandler = handler;
    // A link can close before its owner starts listening; the owner must still hear about it, once.
    if (handler && this.closeReason && !this.closeReported) {
      queueMicrotask(() => this.reportClose());
    }
  }

  send(channel: Channel, data: WireData): void {
    if (!this.isOpen) return;
    if (channel !== 'reliable' && channel !== 'fast') return;
    try {
      if (typeof data === 'string') this.transmit(channel, data);
      else if (data instanceof ArrayBuffer) this.transmit(channel, data);
      else if (ArrayBuffer.isView(data)) this.transmit(channel, copyOfView(data));
    } catch {
      // Sending never throws. A channel that refuses data will report its own end.
    }
  }

  close(): void {
    this.end('local', true);
  }

  /** Closes at once, without waiting for queued messages to leave. */
  abort(reason: CloseReason): void {
    this.end(reason, false);
  }

  abstract diagnostics(): LinkDiagnostics;

  /** Puts one message on the wire. May throw; send() catches. */
  protected abstract transmit(channel: Channel, data: WireData): void;

  /** Releases the connection. `graceful` asks to let queued reliable messages leave first. */
  protected abstract release(graceful: boolean): void;

  /** Hands a message from the wire to the owner. */
  protected deliver(channel: Channel, data: unknown): void {
    if (!this.isOpen) return;
    if (typeof data !== 'string' && !(data instanceof ArrayBuffer)) return;
    if (this.messageHandler) this.messageHandler(channel, data);
    else if (this.waiting.length < MAX_WAITING_MESSAGES) this.waiting.push([channel, data]);
  }

  /** Ends the link. Safe to call any number of times, from any event. */
  protected end(reason: CloseReason, graceful: boolean): void {
    if (!this.isOpen) return;
    if (reason === 'pagehide' && !this.closeReported && this.closeHandler) {
      // This page is going away. The owner hears of it while the link can still carry a last
      // message: a goodbye sent after the cut would never leave.
      this.closeReason = reason;
      this.reportClose();
      if (!this.isOpen) return; // the owner closed it itself
    }
    this.isOpen = false;
    this.closeReason = reason;
    this.waiting = [];
    try {
      this.release(graceful);
    } catch {
      // Nothing more can be done for a connection that fails while being released.
    }
    this.reportClose();
  }

  private reportClose(): void {
    if (this.closeReported || !this.closeHandler || !this.closeReason) return;
    this.closeReported = true;
    this.closeHandler(this.closeReason);
  }
}

function copyOfView(view: ArrayBufferView): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
  return copy.buffer;
}
