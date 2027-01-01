/**
 * Host handover (design §9.6): "if the host leaves, the room carries on".
 *
 * A session made here is a guest's or a host's session underneath, and can change from one into
 * the other without the game having to start over:
 *
 *  - A guest loses its host for good (the host said goodbye, or stayed silent past the one
 *    reconnect attempt). The first connected player in the room's succession opens the room again,
 *    one generation up, from the state it last mirrored, and becomes the host. Everyone else knocks
 *    on that generation and gets their seat back with their rejoin token. Players further down
 *    the succession wait a little longer each before opening the room themselves, so the next in
 *    line takes over when the first choice is gone too; two devices that both try end up in the
 *    same room, because only one of them can hold the address.
 *  - The new host also takes the room's first address (the one in the share link) as soon as it
 *    is free, so the link keeps working; joiners look at later generations when it is not.
 *  - A host that may have been left behind (its page was frozen, all its guests vanished) looks
 *    for a later generation of its own room and, if there is one, joins it as a guest.
 *
 * A race that was running when the host went is not carried over: the new host brings everyone
 * back to the lobby (see handoverState in game/room.ts).
 */
import type {
  HostPort,
  LobbyState,
  NetSession,
  NetStatus,
  RoomAuthority,
  SessionHandlers,
  Transport,
} from '@/core/net';
import type { RaceResult } from '@/core/sim';
import type { PilotId } from '@/core/types';
import { NET } from '../tuning';
import { createGuest, HOST_LOST_TEXT, JoinRejected, type GuestSessionOptions } from './guest';
import { createRoomSession, type RoomSession, type RoomSessionOptions } from './host';
import type { TokenStore } from './token';

/**
 * Builds the rules for a room this device takes over: `room` is the room as this device last saw
 * it, `me` its own player id, `now` the host clock it will keep (it carries on from the old host's).
 * The state of the returned authority must name `me` as the host and be one generation on.
 */
export type TakeOver = (room: LobbyState, me: string, now: () => number) => RoomAuthority;

export interface HandoverOptions extends GuestSessionOptions, RoomSessionOptions {
  takeOver: TakeOver;
}

/** Lets a host session made before its wrapper tell the wrapper that it is in doubt. */
export interface DoubtHook {
  raise: (() => void) | null;
}

const realTimer = (fn: () => void, ms: number): (() => void) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};

/** A token store for devices that have none: the token then lasts as long as the session. */
export function memoryTokenStore(): TokenStore {
  const data = new Map<string, string>();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) };
}

const isRoomSession = (s: NetSession): s is RoomSession => s.role === 'host';

export function withHandover(
  first: NetSession,
  transport: Transport,
  roomCode: string,
  profile: { name: string; pilot: PilotId },
  options: HandoverOptions,
  hook: DoubtHook = { raise: null },
): NetSession {
  const localNow = options.now ?? ((): number => performance.now());
  const timer = options.timer ?? realTimer;
  const me = { ...profile };

  let inner = first;
  let outer: SessionHandlers = {};
  let bound = false;
  let lastRoom = first.room;
  let lastRaceId = 0;
  /** The results the room is looking at, for the new host to show to whoever arrives late. */
  let lastEnd: { raceId: number; results: RaceResult[] } | null = null;
  /** The re-forming under way; `dead` once it has been called off. */
  let reforming: { dead: boolean } | null = null;
  let closed = false;
  /** Hosting after a handover: the share link's own address is still to be taken. */
  let alias: { held: boolean; busy: boolean; nextAt: number } | null = null;
  /** Hosting, and perhaps left behind: look for a later generation of the room until `until`. */
  let doubt: { until: number; nextAt: number; busy: boolean } | null = null;
  const status: NetStatus = { ...first.status, reforming: false };

  const copyStatus = (from: NetStatus): void => {
    status.state = from.state;
    status.error = from.error;
    status.hostSilent = from.hostSilent;
    status.rttMs = from.rttMs;
    status.waitingForHost = from.waitingForHost ?? false;
  };

  const sameResults = (a: RaceResult[], b: RaceResult[]): boolean => JSON.stringify(a) === JSON.stringify(b);

  // ---- the session underneath -------------------------------------------------------------------

  const bindInner = (): void => {
    const s = inner;
    s.handlers = {
      room: (room) => {
        if (inner !== s) return;
        lastRoom = room;
        outer.room?.(room);
      },
      raceInit: (setup, kart, controls) => {
        if (inner !== s) return;
        lastRaceId = setup.raceId;
        lastEnd = null;
        outer.raceInit?.(setup, kart, controls);
      },
      raceGo: (goAt) => {
        if (inner === s) outer.raceGo?.(goAt);
      },
      raceEnd: (results, room) => {
        if (inner !== s) return;
        lastRoom = room;
        // The new host shows the results again to everyone who comes back to it: once is enough.
        const again = lastEnd !== null && sameResults(lastEnd.results, results);
        lastEnd = { raceId: room.races ?? lastRaceId, results };
        if (again) outer.room?.(room);
        else outer.raceEnd?.(results, room);
      },
      status: (from) => {
        if (inner !== s) return;
        copyStatus(from);
        outer.status?.(status);
      },
      closed: (reason, message) => {
        if (inner !== s) return;
        if (reason === 'host-left' && s.role === 'guest' && !closed) {
          // Without a goodbye the host may still be there, and only out of this device's reach.
          reform(message === HOST_LOST_TEXT);
          return;
        }
        finish(reason, message);
      },
    };
  };

  const finish = (reason: 'kicked' | 'host-left' | 'left' | 'error', message: string): void => {
    if (closed) return;
    closed = true;
    if (reforming) reforming.dead = true;
    reforming = null;
    alias = null;
    doubt = null;
    status.state = reason === 'left' ? 'offline' : 'failed';
    status.error = message || null;
    status.hostSilent = false;
    status.reforming = false;
    outer.status?.(status);
    outer.closed?.(reason, message);
  };

  /** Carries on as `next`: a guest of the room's new host, or that host itself. */
  const swap = (next: NetSession): void => {
    inner = next;
    reforming = null;
    copyStatus(next.status);
    status.reforming = false;
    lastRoom = next.room;
    outer.status?.(status);
    outer.room?.(lastRoom);
    // A guest hands over what it was welcomed with (a race under way, results) once it is listened to.
    if (bound) bindInner();
  };

  const innerOptions = (): HandoverOptions => {
    const { onStatus: _onStatus, generations: _g, alsoTry: _a, seat: _s, ...rest } = options;
    return rest;
  };

  /** Looks for the room at the given generations, as the player `seat`. */
  const look = (
    generations: number[],
    alsoTry: number[],
    seat: string,
    patienceMs: number,
    probeDelayMs?: number,
  ): Promise<NetSession | 'kicked' | null> => {
    const sent = { ...me };
    return createGuest(transport, roomCode, sent, {
      ...innerOptions(),
      generations,
      alsoTry,
      seat,
      joinPatienceMs: patienceMs,
      // The new host may be a moment behind us in opening the room: knock again soon.
      joinRetryMs: NET.handoverRetryMs,
      probeDelayMs: probeDelayMs ?? NET.handoverRetryMs,
    }).then(
      (s) => {
        // A name or pilot changed while it was knocking: the room was told the old one.
        if (me.name !== sent.name || me.pilot !== sent.pilot) s.setProfile({ ...me });
        return s;
      },
      (error: unknown) => (error instanceof JoinRejected && error.reason === 'kicked' ? 'kicked' : null),
    );
  };

  /** One short look for the host this device lost, at the room's own address and the share link's. */
  const checkOldHost = (g: number, seat: string): Promise<NetSession | 'kicked' | null> =>
    new Promise((resolve) => {
      let late = false;
      const cancel = timer(() => {
        late = true;
        resolve(null);
      }, NET.handoverCheckMs);
      void look([g], g === 0 ? [] : [0], seat, 0, 0).then((found) => {
        if (!late) {
          cancel();
          resolve(found);
        } else if (found && found !== 'kicked') found.leave();
      });
    });

  const sleep = (ms: number): Promise<void> => new Promise((resolve) => void timer(resolve, ms));

  // ---- a guest whose host is gone ---------------------------------------------------------------

  const reform = (silent = false): void => {
    const room = lastRoom;
    const myId = inner.myPlayerId;
    const g = Math.max(0, Math.floor(room.generation) || 0);
    // The host clock carries on: everything scheduled in it (a draft's timer) stays meaningful.
    const offset = inner.hostNow() - localNow();
    let place = room.succession.indexOf(myId);
    if (place < 0) place = room.succession.length;
    const job = { dead: false };
    reforming = job;
    alias = null;
    doubt = null;
    status.state = 'reconnecting';
    status.error = null;
    status.hostSilent = false;
    status.reforming = true;
    outer.status?.(status);

    const deadline = localNow() + NET.handoverGiveUpMs;
    const giveUp = (): void => {
      if (job.dead || reforming !== job) return;
      // A host that said goodbye is gone, and its room with it. One that only fell silent may be
      // back later (or it is this device that has no network): the player can try the link again.
      if (silent) finish('error', 'The connection to the race was lost.');
      else finish('host-left', 'The host left and nobody could take over the room.');
    };
    // The loop below gives up by itself, unless the network leaves one of its steps hanging.
    timer(giveUp, NET.handoverGiveUpMs + NET.handoverLookMs + NET.handoverCheckMs + 2000);
    // Later generations too (this device may have missed a handover), and the addresses of the
    // host it just lost: after a mere network blip on this side, that host is still there.
    const others = [...new Set([g + 2, g + 3, 0, g])].filter((n) => n !== g + 1);

    void (async () => {
      // First in line opens the room at once; the others give those ahead of them time to.
      let wait = place * NET.handoverStepMs;
      for (let round = 0; !job.dead; round++) {
        if (wait > 0 || round > 0) {
          const found = await look([g + 1], others, myId, round === 0 ? wait : NET.handoverLookMs);
          if (job.dead) {
            if (found && found !== 'kicked') found.leave();
            return;
          }
          if (found === 'kicked') return finish('kicked', 'The host removed you from this room.');
          if (found) return swap(found);
        }
        if (localNow() >= deadline) break;
        let port: HostPort | null = null;
        try {
          port = await transport.host(roomCode, g + 1);
        } catch {
          // Taken (someone else is the new host: join them next round), or no network right now.
          port = null;
        }
        if (job.dead) {
          port?.close();
          return;
        }
        if (port) {
          // No goodbye: perhaps only this device was cut off. It has its network back (the address
          // is open), so see whether the old host is still there before a second room comes of it.
          // Whoever knocks on the new address meanwhile waits there.
          const old = silent ? await checkOldHost(g, myId) : null;
          if (!old && !job.dead) return becomeHost(port, room, myId, offset);
          port.close();
          if (job.dead) {
            if (old && old !== 'kicked') old.leave();
            return;
          }
          if (old === 'kicked') return finish('kicked', 'The host removed you from this room.');
          if (old) swap(old);
          return;
        }
        wait = 0;
        await sleep(round === 0 ? 50 : 1000);
      }
      giveUp();
    })();
  };

  const becomeHost = (port: HostPort, room: LobbyState, myId: string, offset: number): void => {
    const now = (): number => localNow() + offset;
    let session: RoomSession;
    try {
      const authority = options.takeOver(room, myId, now);
      session = createRoomSession('host', port, authority, me, {
        ...innerOptions(),
        now,
        hostId: myId,
        adopted: true,
        lastEnd: authority.state.phase === 'results' ? lastEnd : null,
        onDoubt: () => hook.raise?.(),
      });
    } catch {
      port.close();
      finish('host-left', 'The host left and the room could not be carried on.');
      return;
    }
    alias = { held: false, busy: false, nextAt: 0 };
    swap(session);
    upkeep();
  };

  // ---- a host after a handover, or in doubt -----------------------------------------------------

  /** The share link names the room's first address: the host takes it as soon as nobody else holds it. */
  const claimAlias = (host: RoomSession): void => {
    const a = alias;
    if (!a || a.held || a.busy || localNow() < a.nextAt) return;
    a.busy = true;
    transport.host(roomCode, 0).then(
      (port) => {
        a.busy = false;
        if (closed || inner !== host || alias !== a) return port.close();
        a.held = true;
        host.addPort(port, () => {
          a.held = false;
          a.nextAt = localNow() + NET.aliasRetryMs;
        });
      },
      () => {
        a.busy = false;
        a.nextAt = localNow() + NET.aliasRetryMs;
      },
    );
  };

  /** Has the room moved on without this host? If a later generation answers, join it as a guest. */
  const resolveDoubt = (host: RoomSession): void => {
    const d = doubt;
    if (!d || d.busy || localNow() < d.nextAt) return;
    if (localNow() > d.until) {
      doubt = null;
      return;
    }
    d.busy = true;
    const g = Math.max(0, Math.floor(host.room.generation) || 0);
    void look([g + 1], [g + 2, g + 3], host.myPlayerId, 0, 0).then((found) => {
      d.busy = false;
      d.nextAt = localNow() + NET.doubtEveryMs;
      if (!found || found === 'kicked') return;
      if (closed || inner !== host || found.room.generation <= g) return found.leave();
      // It has. Whoever is still with this host is told to go and look as well.
      host.handlers = {};
      doubt = null;
      alias = null;
      swap(found);
      host.leave();
    });
  };

  const upkeep = (): void => {
    if (closed || reforming || !isRoomSession(inner)) return;
    claimAlias(inner);
    resolveDoubt(inner);
  };

  hook.raise = () => {
    if (closed || reforming || inner.role !== 'host') return;
    doubt = { until: localNow() + NET.doubtForMs, nextAt: 0, busy: doubt?.busy ?? false };
    upkeep();
  };

  // ---- the session the game sees ----------------------------------------------------------------

  const live = (): NetSession | null => (closed || reforming ? null : inner);

  const session: NetSession = {
    get role() {
      return inner.role;
    },
    get myPlayerId() {
      return inner.myPlayerId;
    },
    get room() {
      return reforming ? lastRoom : inner.room;
    },
    status,
    get handlers() {
      return outer;
    },
    set handlers(next: SessionHandlers) {
      outer = next;
      bound = true;
      bindInner();
    },
    hostNow: () => inner.hostNow(),

    setProfile(patch) {
      if (patch.name !== undefined) me.name = patch.name;
      if (patch.pilot !== undefined) me.pilot = patch.pilot;
      live()?.setProfile(patch);
    },
    pickUpgrade: (card) => void live()?.pickUpgrade(card),
    leave() {
      if (closed) return;
      if (reforming) return finish('left', '');
      const s = inner;
      s.leave();
      // A session nobody listened to yet has nobody to tell.
      if (!closed) {
        closed = true;
        status.state = 'offline';
      }
    },
    setSettings: (patch) => void live()?.setSettings(patch),
    startRace: () => void live()?.startRace(),
    advance: () => void live()?.advance(),
    kick: (playerId) => void live()?.kick(playerId),

    attachWorld: (world) => inner.attachWorld(world),
    raceLoaded: (raceId) => void live()?.raceLoaded(raceId),
    beforeStep: () => inner.beforeStep(),
    afterStep: () => inner.afterStep(),
    update() {
      if (closed) return;
      if (!reforming) inner.update();
      upkeep();
    },
  };
  return session;
}
