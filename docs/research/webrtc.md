## WebRTC P2P probe: results

Node 22.24.0, Playwright 1.63.0 (`chromium.launch()` → headless shell, Chromium 159.0.8154.112), PeerJS 1.5.5. The 4-core container was shared with other running probes.

**Verdict:** P2P data channels are testable end to end here with plain `chromium.launch()`, no flags. Only same-container host candidates work, so nothing involving STUN, TURN or NAT can be tested.

### 1. Raw WebRTC (trickle ICE relayed by Playwright via `page.exposeFunction`)
- Connected in 12/12 cases: {two pages in one context, two contexts, two browsers} × iceServers {`[]`, STUN} × {default reliable, `{ordered:false,maxRetransmits:0}`}.
- Channel open 25–51 ms after `new RTCPeerConnection`.
- 200 pings, one per 16 ms: RTT p50 1.0–1.3 ms, p95 1.4–2.1, max 1.7–7.0. Back-to-back: p50 0.3–0.6 ms. Loss 0/200 in every run, both channel types.
- The lossy channel dropped only under bursts: 2 of 22 single-task bursts lost messages (38/200, 22/1000); the reliable channel never did. At 60 Hz for 10 s both delivered 600/600, so packet loss must be simulated in app code.
- Four simultaneous (empty) pages all ran 60 rAF/s with unthrottled timers.

### 2. ICE candidates and UDP egress
- `iceServers: []` gives one candidate: `udp host <uuid>.local` (mDNS). The names resolve across separate browser processes.
- With `stun:stun.l.google.com:19302` and `stun:stun.cloudflare.com:3478`: the same single host candidate, no srflx, and `icecandidateerror` 701 "STUN binding request timed out." for both at 39.9 s. Node `dgram` STUN requests to both got no reply in 4 s (DNS resolves). Outbound UDP is black-holed.
- Sandbox quirk: with no IPv6 in the kernel, Chromium's IPv6 wildcard port fails (`bind() to :::0 failed: -109`). That gives an immediate, harmless 701 "UDP socket was closed." per STUN URL, and `iceGatheringState` never reaches `complete` before the peers connect (30 s+ with `[]`, 39.9 s with STUN). Use trickle ICE; never await gathering-complete.
- Flags, none needed: `--disable-features=WebRtcHideLocalIpsWithMdns` or `--force-webrtc-ip-handling-policy=default_public_and_private_interfaces` turn the candidate into `udp host 192.0.2.2` and still connect; `--allow-loopback-in-peer-connection` changes nothing. A user `--disable-features=` lands after Playwright's own, and Chromium honours only the last.

### 3. PeerJS via the public broker (`new Peer(id)` → `wss://0.peerjs.com/peerjs`)
- Works. Signalling, WSS upgrade included, goes through the sandbox HTTPS proxy (TLS intercepted), so the times below include it.
- Peer `open`: 254–563 ms with a chosen id (p50 385, n=15); 378–1023 ms with a broker-assigned id.
- `peer.connect()` to `open`: p50 520 ms (n=24, 515–622); 229–300 ms in other runs; up to 1.6 s when 7 guests joined at once. The broker sometimes relays CANDIDATE about 250 ms after OFFER.
- `reliable:false` gives `{ordered:false}` and `reliable:true` gives `{ordered:true}`; `maxRetransmits` is null in both. PeerJS cannot open a lossy channel.
- 200 pings: paced p50 1.3–1.6 ms, p95 2.1–3.8, max 3.8–6.8; back-to-back p50 0.6–0.9 ms; 0 lost in 7 runs.
- Id already taken: the second peer gets `error` type `unavailable-id` in 316–509 ms, then `disconnected` and `close`. The holder's socket sees nothing.
- Unknown id: `peer-unavailable` after 5.1 s.
- Host A leaves; guest B sees:

| A does | B gets |
|---|---|
| `peer.destroy()`, `conn.close()`, reload, navigate away, or tab close with a `pagehide` handler calling `peer.destroy()` | conn `close` in 6–13 ms |
| tab closed with no handler, or browser SIGKILL | only `iceStateChanged: disconnected` after 5–6 s; `pc.connectionState` is `failed` at 15 s; no `close` or `error` in 130 s and `conn.open` stays true |

- Reclaiming the host id works at once after destroy, reload or tab close (272–594 ms). After SIGKILL it stayed `unavailable-id` for 40 s.
- The broker is needed only to join: with both peers `peer.disconnect()`ed, 100/100 pings still flowed, new joins failed, and `peer.reconnect()` restored the same id in 337–443 ms. The socket stayed up through 240 s idle.
- 114 registrations and 71 connections in about 20 minutes, no unexpected failure.

### 4. Star topology (PeerJS, host rebroadcasts)
- Host + 3 guests, 20 msg/s × 10 s each, 5 runs (reliable false/true; one context, separate contexts, separate browsers): host received 600/600 and guests 1200/1200 every run, 0 out of order, 0 duplicates. Guest→host→guest latency p50 1.8–2.4 ms, p95 2.7–4.4, p99 4.3–6.8, max 5.5–11.6. All connected 1.2–2.0 s after start.
- Host + 7 guests: at 20 msg/s 8400/8400 (p50 3.6, p95 6.5, max 14 ms); at 60 msg/s 25200/25200 (p50 2.4, p95 4.2, max 20.5 ms).

### Caveats
- Every number is a same-machine host-candidate path. PeerJS's default ICE servers (`stun.l.google.com`, `turn:{eu,us}-0.turn.peerjs.com:3478`) were never exercised.
- Detecting a vanished peer needs an app-level heartbeat or `pc.connectionState`; PeerJS alone never reports it.
- Scripts and results: `/tmp/claude-0/s/013401068844/scratchpad/recon/webrtc` (`raw.cjs`, `gather.cjs`, `peer.cjs`, `peer-close.cjs`, `peer-extra.cjs`, `star.cjs`, `flood.cjs`, `udp.cjs`, `out/*.json`). All processes I started have exited. No memory notes were used.