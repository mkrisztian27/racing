/**
 * Ways for devices to reach each other, all behind the Transport interface in core/net.ts.
 * See README.md in this folder for what each one guarantees.
 */
import type { Link, Transport } from '@/core/net';
import { createLocalTransport as localTransport } from './local';
import { createPeerTransport as peerTransport, type PeerTransportOptions } from './peer';
import { BaseLink, type LinkDiagnostics } from './link';

export type { PeerTransportOptions } from './peer';
export type { CloseReason, LinkDiagnostics } from './link';
export { isRoomCode, normalizeRoomCode, randomRoomCode } from './codes';

/** Over the internet: WebRTC data channels, introduced by the public PeerJS broker. */
export function createPeerTransport(options?: PeerTransportOptions): Transport {
  return peerTransport(options);
}

/** Between tabs of one browser (BroadcastChannel): for browser tests and development. */
export function createLocalTransport(): Transport {
  return localTransport();
}

/** Counters and channel facts for a link made by one of these transports; null for any other link. */
export function linkDiagnostics(link: Link): LinkDiagnostics | null {
  return link instanceof BaseLink ? link.diagnostics() : null;
}
