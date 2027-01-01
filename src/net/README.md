# net

Multiplayer: the transport, the message protocol, host-clock estimation, host and guest session logic, and replication of other players' karts.

May import from `core` and `sim`. Never from `render`, `audio`, `input`, `ui` or `game`.

## Host handover (`session/handover.ts`)

If the host leaves, the room carries on. A session made with a `takeOver` function in its options
(the game passes one; without it a guest simply gets `closed('host-left')` as before) is wrapped:
the wrapper holds a guest or host session inside and swaps it when the host is lost for good.

- **When.** A goodbye from the host, or silence past the one reconnect attempt (4 s + 2.5 s). A
  blip shorter than that reconnects to the same host as always.
- **Who.** `LobbyState.succession` (connected players by seat). Place 0 opens the room at once;
  place *i* first looks for it for *i* × 6 s, then opens it. Everyone gives up after 30 s
  (`closed('host-left')`).
- **Where.** A room has *generations*: the address of generation N is the room code plus `-N`
  (`Transport.host(code, generation)` / `join(code, generation)`). The new host opens generation
  g+1, because the old host's address can stay registered at the broker for a minute. It also
  keeps asking for the generation-0 address (the share link) and listens there too once it is free
  (`RoomSession.addPort`). A joiner knocks on generation 0 and, when that is slow or dead, on the
  next three generations as well; the first that answers wins.
- **Seats.** The host publishes `LobbyState.proofs`: player id → the first 32 hex digits of
  SHA-256 of that seat's rejoin token (and `banned`, the same for kicked players). Any later host
  recognises a returning player by the token in its hello; nobody can claim a seat from the public
  room state. A player who cannot prove a seat joins as a new one.
- **What carries over.** `takeOver(room, me, now)` builds the new RoomAuthority from the last room
  state (game: `handoverState` in `game/room.ts`): lobby, results, draft (the pick under way gets a
  full clock) and podium carry on as they were; a race under way is called off and everyone meets
  in the lobby, a cup keeping its standings (Start runs that race again). The host clock continues.
- **Two hosts.** Two devices that open the same generation: the broker gives it to one, the other
  joins it. A host whose page was frozen (gap in its own housekeeping, or all guests gone without
  a goodbye) looks for generations g+1…g+3 for 24 s and, finding one, says goodbye to whoever is
  still connected to it and joins as a guest with its own token.

`NetStatus.reforming` is true while a device is between hosts. Tests:
`tests/net-session-handover.test.ts`, `tests/game-handover.test.ts`, `e2e/mp-handover.cjs local|peer`.
