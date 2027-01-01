/**
 * Adapts an open PeerJS connection to what PeerLink needs: the reliable channel PeerJS made, and the lossy
 * channel opened next to it on the same RTCPeerConnection.
 */
import type { DataConnection } from 'peerjs';
import type { WireData } from '@/core/net';
import type { FastChannel, Wire } from './peer-link';

/** The lossy channel is agreed in advance (no handshake): both ends open channel 100 with these settings. */
const FAST_CHANNEL_ID = 100;
const FAST_CHANNEL_LABEL = 'fast';

export function wireFor(conn: DataConnection): Wire {
  // PeerJS forgets both objects when the connection closes; the link still needs them then.
  const pc = conn.peerConnection as RTCPeerConnection | null;
  const reliable = conn.dataChannel as RTCDataChannel | null;
  let ended = false;
  const wire: Wire = {
    onData: null,
    onEnd: null,
    send: (data) => void conn.send(data),
    backlog: () => (reliable && reliable.readyState === 'open' ? reliable.bufferedAmount : 0),
    openFast: () => (pc ? fastChannelOn(pc) : null),
    close: () => {
      ended = true;
      conn.close();
    },
  };
  const end = (reason: 'remote' | 'failed'): void => {
    if (ended) return;
    ended = true;
    wire.onEnd?.(reason);
  };
  conn.on('data', (data) => wire.onData?.(data));
  conn.on('close', () => end('remote'));
  conn.on('error', () => end('failed'));
  // PeerJS never notices a connection that dies without a goodbye; the browser does, after about 15 s.
  // (The session's heartbeat is quicker. 'disconnected' is not final and is left alone.)
  pc?.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') end('failed');
  });
  return wire;
}

function fastChannelOn(pc: RTCPeerConnection): FastChannel {
  const channel = pc.createDataChannel(FAST_CHANNEL_LABEL, {
    negotiated: true,
    id: FAST_CHANNEL_ID,
    ordered: false,
    maxRetransmits: 0,
  });
  channel.binaryType = 'arraybuffer';
  const fast: FastChannel = {
    onOpen: null,
    onMessage: null,
    onClose: null,
    isOpen: () => channel.readyState === 'open',
    backlog: () => channel.bufferedAmount,
    send: (data: WireData) => (typeof data === 'string' ? channel.send(data) : channel.send(data)),
    close: () => channel.close(),
    describe: () => ({
      state: channel.readyState,
      negotiated: channel.negotiated,
      id: channel.id,
      ordered: channel.ordered,
      maxRetransmits: channel.maxRetransmits,
    }),
  };
  channel.onopen = () => fast.onOpen?.();
  channel.onmessage = (event) => fast.onMessage?.(event.data);
  channel.onclose = () => fast.onClose?.();
  return fast;
}
