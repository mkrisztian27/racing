# net/transport

The one small interface the game sees for talking to other players (`Transport`, `HostPort`, `Link` in
`core/net.ts`) and its two implementations.

```ts
import { createPeerTransport, createLocalTransport } from '@/net/transport';

const port = await transport.host();        // fresh room code; host('AB3K7') re-opens that exact room
port.onGuest = (link) => { ... };
const link = await transport.join('AB3K7'); // rejects with a TransportError
link.send('reliable', json);                // ordered, guaranteed
link.send('fast', arrayBuffer);             // unordered, may be lost
```

|              | `createPeerTransport()`                                    | `createLocalTransport()`                                |
| ------------ | ---------------------------------------------------------- | ------------------------------------------------------- |
| Reaches      | any browser on the internet                                | tabs and pages of the same browser (also Node 22 tests) |
| Carried by   | WebRTC data channels, introduced by a PeerJS broker        | `BroadcastChannel`                                      |
| `reliable`   | the PeerJS connection (`reliable: true`, raw)              | in order, nothing lost                                  |
| `fast`       | a second data channel: unordered, no retransmits           | in order, nothing lost                                  |
| Unknown room | `room-not-found` after about 5.5 s (the broker's own wait) | `room-not-found` after 1.5 s                            |

Broker and ICE (STUN/TURN) settings live in the `NET` block of `src/config.ts`.

## What both guarantee

- `Link.send` never throws. Data sent on a closed link is dropped.
- `Link.onClose` is called exactly once, with one of `'local'` (this side closed it), `'remote'` (the other
  side closed it or its page went away), `'failed'` (the connection broke) or `'pagehide'` (this page is
  going away). It is called even when the handler is set after the link has already closed.
- Messages that arrive before `onMessage` is set are kept (up to 512) and handed over when it is set. The
  same goes for guests that arrive before `HostPort.onGuest` is set.
- `link.close()` right after `send('reliable', goodbye)` still delivers the goodbye.
- `HostPort.close()` closes the room **and every link that came through it**. To stop taking guests but
  keep the race going, keep the port open.
- Closing, reloading or leaving the page (`pagehide`) closes everything at once, so the other side sees
  `'remote'` within milliseconds.
- `host()` picks a free code (up to 5 tries). `host(code)` claims exactly that code, or rejects with
  `'closed'` when someone else holds it. Codes are forgiving on input: `ab3-k7` is `AB3K7`.

Neither transport sends heartbeats. A device that vanishes without a goodbye (crash, sleep, lost signal) is
noticed by the browser only after about 15 s (`'failed'`); the session layer's own heartbeat is quicker.

## The peer transport

- The host registers `NET.roomIdPrefix + CODE` with the broker. PeerJS itself is loaded with `import()` on
  the first `host()` or `join()`, so solo players never download it.
- **Two channels, one connection.** The fast channel is opened by both ends on the same
  `RTCPeerConnection` with `{ negotiated: true, id: 100, ordered: false, maxRetransmits: 0 }`. Each end
  announces on the reliable channel when its fast channel is open, and `fast` data moves there only once
  both ends have said so. Before that, or for good if it never opens, `fast` messages travel on the reliable
  channel (`framing.ts`): the game works either way.
- `fast` messages are dropped, not queued, when more than 64 KiB is already waiting to be sent.
- **The broker is needed only for joining.** If its socket drops, the room reconnects by itself (waits of
  0.25, 1, 2, 4, 8, 8 s). `HostPort.onError` fires once, and only when the room can no longer take guests:
  `'signaling'` when the broker stayed away, `'closed'` when the code was taken over. Existing links keep
  working. After `onError` the port no longer retries, so `host(code)` can be called to claim the room again.
- Errors from `join`: `'room-not-found'` (nobody holds the code), `'signaling'` (broker unreachable, or
  PeerJS could not be loaded), `'unreachable'` (no direct connection within 15 s).

## Files

| File           |                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------ |
| `index.ts`     | the two factories, `linkDiagnostics(link)` and the room-code helpers                       |
| `codes.ts`     | room codes: make, check, tidy up                                                           |
| `link.ts`      | what every link shares: never-throwing send, waiting messages, close exactly once          |
| `framing.ts`   | what travels on the reliable channel of a peer link                                        |
| `peer-link.ts` | the two-channel link and its fallback (no PeerJS in here; tested in Node with a fake wire) |
| `peer.ts`      | PeerJS: opening rooms, joining, loading PeerJS on demand, page-hide                        |
| `peer-room.ts` | the host's side of a room: taking guests in, broker reconnects                             |
| `peer-wire.ts` | adapts a PeerJS connection (and the extra lossy channel) to the link                       |
| `local.ts`     | the `BroadcastChannel` transport                                                           |

## Trying it

- `npx vitest run tests/net-transport` covers codes, framing, the two-channel link and the local transport.
- `node e2e/net-transport.cjs` runs both transports in real browsers (the peer part through the public
  broker; `--local-only` skips it, `--require-peer` fails instead of skipping when the broker is away).
- By hand: `npm run dev`, then open `/tools/net-test/index.html` in two tabs (`?fast=0` keeps the lossy
  channel closed). `window.__t` has `host`, `join`, `send`, `burst`, `summary`, `log`.
