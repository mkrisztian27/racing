/**
 * Ways for devices to reach each other, all behind the Transport interface in core/net.ts.
 * PLACEHOLDER: nothing connects yet. The real transports (design §9.1, §18.5) replace the bodies;
 * keep the exported names.
 */
import { TransportError, type Transport } from '@/core/net';

function notBuilt(): Transport {
  const fail = (): Promise<never> => Promise.reject(new TransportError('signaling', 'Multiplayer is not built yet.'));
  return { host: fail, join: fail };
}

/** Over the internet: WebRTC data channels, introduced by the public PeerJS broker. */
export function createPeerTransport(): Transport {
  return notBuilt();
}

/** Between tabs of one browser (BroadcastChannel): for browser tests and development. */
export function createLocalTransport(): Transport {
  return notBuilt();
}
