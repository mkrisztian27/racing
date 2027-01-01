/**
 * The session of a device that joined someone else's room.
 *
 * A guest simulates only its own kart. It mirrors the room from the host, keeps an estimate of
 * the host's clock, sends its kart and its gameplay events, and shows everyone else from what the
 * host relays. If the host goes quiet it says so, tries once to reconnect with its rejoin token,
 * and otherwise closes with 'host-left'. Like the host session it runs on update() and the
 * per-tick hooks, not on timers (the one exception: getting in — the wait for the first welcome,
 * and trying again while the room does not answer — when there is no session to update yet).
 */
import { PROTOCOL_VERSION } from '@/config';
import { cleanName } from '@/core/catalog';
import {
  TransportError,
  type GuestMsg,
  type HostMsg,
  type Link,
  type LobbyState,
  type NetSession,
  type NetStatus,
  type RaceResume,
  type RejectReason,
  type SessionHandlers,
  type Transport,
  type WireData,
} from '@/core/net';
import { makeKartNetState, type IWorld, type NetEvent, type RaceResult, type RaceSetup } from '@/core/sim';
import type { KartControl, PilotId } from '@/core/types';
import { TICK_RATE } from '@/sim/tuning';
import { decodeSnapshots, encodeSnapshots, parseHostMsg } from '../protocol';
import { NET } from '../tuning';
import { ClockSync } from './clock';
import { RemoteKarts, type RemoteProbe } from './remote';
import { defaultTokenStore, loadToken, type TokenStore } from './token';

export interface GuestSessionOptions {
  autopilot?: boolean;
  /** This device's clock, ms. Defaults to performance.now(). */
  now?: () => number;
  /** Where the rejoin token is kept. Defaults to localStorage; null keeps it in memory only. */
  storage?: TokenStore | null;
  probe?: RemoteProbe;
  /** A join that finds no room is tried again this often (ms)... */
  joinRetryMs?: number;
  /** ...for this long (ms) before it gives up. 0 = one attempt only. */
  joinPatienceMs?: number;
  /**
   * Called when the status changes while the join is still under way — there is no session, and
   * so no status handler, until the host has answered. `waitingForHost` is the one to show.
   */
  onStatus?: (status: NetStatus) => void;
  /** Runs `fn` after `ms` and returns a way to call it off. Defaults to setTimeout. */
  timer?: (fn: () => void, ms: number) => () => void;
  /**
   * Which generations of the room to knock on (see Transport.host). Default: the address in the
   * share link, generation 0.
   */
  generations?: number[];
  /**
   * Generations to knock on as well when the first do not open quickly or at all: the host may
   * have changed since the link was made. Default: the next few after the share link's; none
   * when `generations` is given.
   */
  alsoTry?: number[];
  /** How long the first knock gets before the others start, ms. */
  probeDelayMs?: number;
  /** Re-joining after a host handover: the player id this device had in the room. */
  seat?: string;
}

/** Failures of a join that mean "nobody there (yet)": worth another try. */
const RETRY_KINDS: readonly string[] = ['room-not-found', 'signaling', 'unreachable', 'timeout'];

const realTimer = (fn: () => void, ms: number): (() => void) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};

/** Thrown by createGuestSession when the host turns the player away. */
export class JoinRejected extends Error {
  readonly reason: RejectReason;
  constructor(reason: RejectReason) {
    super(REJECT_TEXT[reason]);
    this.name = 'JoinRejected';
    this.reason = reason;
  }
}

const REJECT_TEXT: Record<RejectReason, string> = {
  full: 'That room is full.',
  version: 'This room runs a different version of the game. Reload the page and try again.',
  kicked: 'The host removed you from this room.',
  closed: 'That race has ended.',
};
const HOST_LEFT_TEXT = 'Host connection lost.';
const SNAPSHOT_EVERY = Math.max(1, Math.round(TICK_RATE / NET.snapshotHz));
/** A returning player takes the wheel once the world has caught up to within this of the present, s. */
const TAKEOVER_FRESH = 0.5;

interface Race {
  setup: RaceSetup;
  raceId: number;
  myKart: number;
  /** Host time of GO; 0 until known. */
  goAt: number;
  /** The game has built its world and called raceLoaded(). */
  loaded: boolean;
  goTold: boolean;
  ended: boolean;
  /** Our kart is still driven by the host's computer driver; we take over once in step with it. */
  takeover: boolean;
  /** Laps and finishes already applied, so a replay after a reconnect does not repeat them. */
  seen: Set<string>;
}

export function createGuest(
  transport: Transport,
  rawCode: string,
  profile: { name: string; pilot: PilotId },
  options: GuestSessionOptions = {},
): Promise<NetSession> {
  const roomCode = rawCode.trim().toUpperCase();
  const now = options.now ?? ((): number => performance.now());
  const token = loadToken(options.storage === undefined ? defaultTokenStore() : options.storage, roomCode);
  const me = { name: cleanName(profile.name), pilot: profile.pilot };
  const status: NetStatus = {
    state: 'connecting',
    error: null,
    hostSilent: false,
    rttMs: 0,
    waitingForHost: false,
  };
  const timer = options.timer ?? realTimer;
  const clock = new ClockSync();
  const remote = new RemoteKarts(options.probe ?? null);
  const scratch = makeKartNetState();

  let link: Link | null = null;
  let myId = options.seat ?? '';
  /** The generation of the room we got into: a reconnect goes to the same host. */
  let joinedGen = 0;
  let room: LobbyState | null = null;
  let race: Race | null = null;
  let world: IWorld | null = null;
  let incoming: NetEvent[] = [];
  let handlers: SessionHandlers = {};
  /** A race to hand to the game as soon as it has set its handlers (joined mid-race). */
  let pendingInit: { setup: RaceSetup; controls: KartControl[] } | null = null;
  /** Results to hand to the game as soon as it has set its handlers (joined after the race). */
  let pendingEnd: { results: RaceResult[]; room: LobbyState } | null = null;
  /** The race whose results the game has been given: they are never given twice. */
  let resultsOf = -1;
  let lastHeard = now();
  let lastPing = -Infinity;
  let burst = 0;
  let lastHousekeeping = -Infinity;
  /** Deadline of the reconnect attempt under way, or 0. */
  let reconnectUntil = 0;
  let reconnectSpent = false;
  let closed = false;
  /** Set while the join is under way: how to finish it, and how to call off its timer. */
  let settle: {
    resolve: (s: NetSession) => void;
    reject: (e: Error) => void;
    cancel: () => void;
  } | null = null;

  // ---- plumbing ---------------------------------------------------------------------------------

  const send = (msg: GuestMsg): void => link?.send('reliable', JSON.stringify(msg));
  const tellStatus = (): void => handlers.status?.(status);

  const ping = (): void => {
    lastPing = now();
    send({ t: 'sync', c: clock.ping(lastPing) });
  };

  const unbind = (): void => {
    if (!link) return;
    link.onMessage = null;
    link.onClose = null;
    link.close();
    link = null;
  };

  const bind = (l: Link): void => {
    link = l;
    l.onMessage = (_channel, data) => {
      if (link !== l) return;
      try {
        onData(data);
      } catch {
        // Nothing the host sends may crash the game.
      }
    };
    l.onClose = () => {
      if (link !== l) return;
      link = null;
      lost();
    };
    const hello: GuestMsg = { t: 'hello', v: PROTOCOL_VERSION, name: me.name, pilot: me.pilot, token };
    // Coming back: say which seat was ours, so the host does not take us for a second tab.
    if (myId) hello.seat = myId;
    send(hello);
  };

  const close = (reason: 'kicked' | 'host-left' | 'left' | 'error', message: string): void => {
    if (closed) return;
    closed = true;
    unbind();
    page.removeEventListener?.('pagehide', onPageHide);
    status.state = reason === 'left' ? 'offline' : 'failed';
    status.error = message || null;
    status.hostSilent = false;
    status.waitingForHost = false;
    if (settle) {
      settle.cancel();
      settle.reject(new TransportError('closed', message || 'The connection closed.'));
      settle = null;
      options.onStatus?.(status);
      return;
    }
    tellStatus();
    handlers.closed?.(reason, message);
  };

  /** The connection is gone or silent: one attempt to get back in with the token, then give up. */
  const lost = (): void => {
    if (closed) return;
    if (settle || reconnectSpent) return close('host-left', HOST_LEFT_TEXT);
    reconnectSpent = true;
    unbind();
    clock.reset();
    const until = (reconnectUntil = now() + NET.reconnectMs);
    status.state = 'reconnecting';
    tellStatus();
    transport.join(roomCode, joinedGen).then(
      (l) => {
        if (closed || reconnectUntil !== until) l.close();
        else bind(l);
      },
      () => {
        if (!closed && reconnectUntil === until) close('host-left', HOST_LEFT_TEXT);
      },
    );
  };

  // ---- races ------------------------------------------------------------------------------------

  const ownControl = (): KartControl => (options.autopilot ? 'ai' : 'local');

  const tellGo = (): void => {
    if (!race || !race.loaded || race.goAt === 0 || race.goTold) return;
    race.goTold = true;
    handlers.raceGo?.(race.goAt);
  };

  const deliverInit = (): void => {
    if (!pendingInit || !race || !handlers.raceInit) return;
    const { setup, controls } = pendingInit;
    pendingInit = null;
    handlers.raceInit(setup, race.myKart, controls);
  };

  const deliverEnd = (): void => {
    if (!pendingEnd || !handlers.raceEnd) return;
    const { results, room: at } = pendingEnd;
    pendingEnd = null;
    handlers.raceEnd(results, at);
  };

  /** `resume`: the race is already running and a computer driver on the host has our kart. */
  const startRace = (setup: RaceSetup, kart: number, goAt: number, resume: boolean): void => {
    const takeover = resume && kart >= 0;
    race = {
      setup,
      raceId: setup.raceId,
      myKart: kart,
      goAt,
      loaded: false,
      goTold: false,
      ended: false,
      takeover,
      seen: new Set(),
    };
    world = null;
    incoming = [];
    remote.reset();
    const controls: KartControl[] = [];
    for (const k of setup.karts) controls[k.id] = k.id === kart && !takeover ? ownControl() : 'remote';
    pendingInit = { setup, controls };
    deliverInit();
  };

  /** Welcomed again after a reconnect. */
  const resumeAfterReconnect = (resume: RaceResume | null): void => {
    if (!resume) {
      // The race finished while we were away: the room's phase tells the game where things stand,
      // and the host sends the results again right behind this welcome.
      if (race) race.ended = true;
      return;
    }
    if (race && !race.ended && world && race.raceId === resume.setup.raceId) {
      // Same race, and our world is intact: carry on. The host gives the kart back on our next
      // snapshot — unless its computer driver already finished the race for us.
      if (resume.kart !== race.myKart) {
        if (race.myKart >= 0) world.setControl(race.myKart, 'remote');
        race.myKart = resume.kart;
      }
      if (race.goAt === 0 && resume.goAt !== 0) race.goAt = resume.goAt;
      tellGo();
      return;
    }
    startRace(resume.setup, resume.kart, resume.goAt, true);
  };

  const onEvent = (raceId: number, ev: NetEvent): void => {
    if (!race || race.ended || raceId !== race.raceId) return;
    if (ev.e === 'lap' || ev.e === 'finish') {
      const key = `${ev.e}:${ev.kart}:${ev.e === 'lap' ? ev.lap : 0}`;
      if (race.seen.has(key)) return;
      race.seen.add(key);
    }
    if (incoming.length < 4096) incoming.push(ev);
  };

  // ---- messages from the host -------------------------------------------------------------------

  const onData = (data: WireData): void => {
    if (typeof data !== 'string') {
      lastHeard = now();
      const packet = decodeSnapshots(data);
      if (!packet || !race || race.ended || packet.raceId !== (race.raceId & 0xffff)) return;
      for (const snap of packet.karts) remote.push(snap);
      return;
    }
    const msg = parseHostMsg(data);
    if (!msg) return;
    lastHeard = now();
    switch (msg.t) {
      case 'welcome':
        onWelcome(msg);
        break;
      case 'reject':
        if (settle) {
          const { reject, cancel } = settle;
          settle = null;
          cancel();
          closed = true;
          unbind();
          reject(new JoinRejected(msg.reason));
        } else {
          // The host is there and will not have us back (the room filled up, the versions differ):
          // that is not a host that left, and no reason to look for another one.
          close(msg.reason === 'kicked' ? 'kicked' : 'error', REJECT_TEXT[msg.reason]);
        }
        break;
      case 'room':
        room = msg.room;
        handlers.room?.(room);
        break;
      case 'syncAck':
        if (clock.pong(msg.c, msg.h, now())) {
          if (status.rttMs !== clock.rtt) {
            status.rttMs = clock.rtt;
            tellStatus();
          }
          if (burst > 0) {
            burst--;
            ping();
          }
        }
        break;
      case 'raceInit':
        startRace(msg.setup, msg.kart, 0, false);
        break;
      case 'raceGo':
        if (race && msg.raceId === race.raceId) {
          race.goAt = msg.goAt;
          tellGo();
        }
        break;
      case 'ev':
        onEvent(msg.raceId, msg.ev);
        break;
      case 'raceEnd':
        // Normally the end of the race we are in. It also reaches a device that arrived, or came
        // back, after the flag fell — that one has no race under way to match it against.
        if (msg.raceId === resultsOf || (race && !race.ended && msg.raceId !== race.raceId)) break;
        resultsOf = msg.raceId;
        if (race?.raceId === msg.raceId) race.ended = true;
        room = msg.room;
        pendingEnd = { results: msg.results, room: msg.room };
        deliverEnd();
        break;
      case 'kick':
        close('kicked', REJECT_TEXT.kicked);
        break;
      case 'bye':
        close('host-left', 'The host has left the room.');
        break;
    }
  };

  const onWelcome = (msg: Extract<HostMsg, { t: 'welcome' }>): void => {
    const first = settle;
    myId = msg.you;
    room = msg.room;
    clock.seed(msg.hostTime, now());
    burst = NET.syncBurst - 1;
    ping();
    reconnectUntil = 0;
    reconnectSpent = false;
    status.state = 'online';
    status.error = null;
    status.hostSilent = false;
    status.waitingForHost = false;
    if (first) {
      settle = null;
      first.cancel();
      if (msg.race) startRace(msg.race.setup, msg.race.kart, msg.race.goAt, true);
      options.onStatus?.(status);
      first.resolve(session);
      return;
    }
    tellStatus();
    handlers.room?.(room);
    resumeAfterReconnect(msg.race);
  };

  // ---- housekeeping -----------------------------------------------------------------------------

  const housekeeping = (): void => {
    if (closed || settle) return;
    const t = now();
    lastHousekeeping = t;
    deliverInit();
    deliverEnd();
    if (reconnectUntil !== 0) {
      if (t >= reconnectUntil) close('host-left', HOST_LEFT_TEXT);
      return;
    }
    const silence = t - lastHeard;
    if (silence >= NET.hostGoneMs) return lost();
    const silent = silence >= NET.hostSilentMs;
    if (silent !== status.hostSilent) {
      status.hostSilent = silent;
      tellStatus();
    }
    // Housekeeping runs every quarter to half second: ask a little early rather than one round
    // late, so that the host never hears less than once a second from a guest that is there
    // (it takes a seat for abandoned after 1.5 s of quiet when its token turns up again).
    if (t - lastPing >= NET.heartbeatMs - 300) ping();
  };

  const onPageHide = (): void => {
    send({ t: 'bye' });
  };
  const page = globalThis as {
    addEventListener?: (type: string, fn: () => void) => void;
    removeEventListener?: (type: string, fn: () => void) => void;
  };

  // ---- the session ------------------------------------------------------------------------------

  const session: NetSession = {
    role: 'guest',
    get myPlayerId() {
      return myId;
    },
    get room() {
      return room!;
    },
    status,
    get handlers() {
      return handlers;
    },
    set handlers(next: SessionHandlers) {
      handlers = next;
      // A race that was already running (or over) when we joined can be handed over now.
      deliverInit();
      deliverEnd();
    },
    hostNow: () => now() + clock.offset,

    setProfile(patch) {
      const clean: { name?: string; pilot?: PilotId } = {};
      if (patch.name !== undefined) clean.name = me.name = cleanName(patch.name);
      if (patch.pilot !== undefined) clean.pilot = me.pilot = patch.pilot;
      send({ t: 'setMe', ...clean });
    },
    pickUpgrade(card) {
      send({ t: 'pick', card });
    },
    leave() {
      if (closed) return;
      send({ t: 'bye' });
      close('left', '');
    },
    setSettings() {},
    startRace() {},
    advance() {},
    kick() {},

    attachWorld(w) {
      world = w;
    },
    raceLoaded(raceId) {
      if (!race || raceId !== race.raceId) return;
      if (!race.loaded) {
        race.loaded = true;
        send({ t: 'loaded', raceId });
      }
      tellGo();
    },
    beforeStep() {
      if (!world || !race) return;
      if (incoming.length > 0) {
        const events = incoming;
        incoming = [];
        for (const ev of events) {
          try {
            world.applyRemoteEvent(ev);
          } catch {
            // An event the simulation cannot digest is skipped.
          }
        }
      }
      remote.apply(world);
      if (race.takeover && race.myKart >= 0) {
        const seen = remote.latestTime(race.myKart);
        if (seen !== undefined && Math.abs(world.time - seen) < TAKEOVER_FRESH) {
          race.takeover = false;
          world.setControl(race.myKart, ownControl());
          remote.forget(race.myKart);
        }
      }
    },
    afterStep() {
      if (!world || !race || race.ended) return;
      for (const ev of world.drainNetEvents()) send({ t: 'ev', raceId: race.raceId, ev });
      const mine = race.takeover ? undefined : world.karts[race.myKart];
      if (mine && mine.control !== 'remote' && race.goAt !== 0 && world.tick % SNAPSHOT_EVERY === 0) {
        const packet = encodeSnapshots(race.raceId, [
          { kart: mine.id, time: world.time, state: world.getNetState(mine.id, scratch) },
        ]);
        link?.send('fast', packet);
      }
      if (now() - lastHousekeeping >= 250) housekeeping();
    },
    update() {
      housekeeping();
    },
  };

  const primary = options.generations && options.generations.length > 0 ? options.generations : [0];
  const extra =
    options.alsoTry ?? (options.generations ? [] : Array.from({ length: NET.probeSpan }, (_, i) => i + 1));
  const probeDelayMs = Math.max(0, options.probeDelayMs ?? NET.probeDelayMs);

  /** Knocks on several addresses of the room at once: the first to open wins, the others are let go. */
  const knock = (gens: readonly number[]): Promise<{ link: Link; gen: number }> =>
    new Promise((resolveKnock, rejectKnock) => {
      let left = gens.length;
      let won = false;
      let answer: unknown = null;
      gens.forEach((gen, i) => {
        transport.join(roomCode, gen).then(
          (l) => {
            if (won) return l.close();
            won = true;
            resolveKnock({ link: l, gen });
          },
          (raw: unknown) => {
            // What the first address said is the answer, if all of them fail.
            if (i === 0 || answer === null) answer = raw;
            if (--left === 0 && !won) rejectKnock(answer);
          },
        );
      });
    });

  return new Promise<NetSession>((resolve, reject) => {
    const retryMs = Math.max(1, options.joinRetryMs ?? NET.joinRetryMs);
    const patienceMs = Math.max(0, options.joinPatienceMs ?? NET.joinPatienceMs);
    const deadline = now() + patienceMs;
    let first = true;
    /** How the last attempt that had its full time ended. */
    let answer: Error | null = null;

    const fail = (error: Error): void => {
      if (!settle) return;
      settle.cancel();
      settle = null;
      closed = true;
      unbind();
      page.removeEventListener?.('pagehide', onPageHide);
      status.state = 'failed';
      status.waitingForHost = false;
      options.onStatus?.(status);
      reject(error);
    };

    /**
     * An attempt came to nothing. A room that does not answer may be a host who is still on the
     * way (a shared link opened early, a host reloading their page): knock again in a moment, and
     * give up only when that has gone on for long enough. `cutShort`: the attempt ran out of the
     * little time the deadline left it, which proves nothing — what the network last said stands.
     */
    const missed = (raw: Error, cutShort = false): void => {
      const error = cutShort && answer ? answer : raw;
      answer = error;
      const worthIt = error instanceof TransportError && RETRY_KINDS.includes(error.kind);
      const left = deadline - now();
      if (!worthIt || left <= 0) return fail(error);
      settle?.cancel();
      unbind();
      if (!status.waitingForHost) {
        status.waitingForHost = true;
        options.onStatus?.(status);
      }
      // The last knock falls on the deadline itself.
      settle = { resolve, reject, cancel: timer(attempt, Math.min(retryMs, left)) };
    };

    function attempt(): void {
      if (closed) return;
      // One clock for the whole attempt: reaching the room, and hearing its welcome. Later
      // attempts are not given long past the deadline.
      const patience = first
        ? NET.welcomeTimeoutMs
        : Math.min(NET.welcomeTimeoutMs, Math.max(retryMs, deadline - now()));
      first = false;
      const cancel = timer(
        () =>
          missed(new TransportError('timeout', 'The host did not answer.'), patience < NET.welcomeTimeoutMs),
        patience,
      );
      settle = { resolve, reject, cancel };
      const mine = (): boolean => settle?.cancel === cancel;
      let done = false;
      /** When the other generations were knocked on (-1: not yet); `probeFailed`: none of them is there. */
      let probedAt = extra.length === 0 ? -Infinity : -1;
      let probeFailed = extra.length === 0;
      let firstAnswer: Error | null = null;
      const win = (found: { link: Link; gen: number }): void => {
        if (closed || done || !mine()) return found.link.close();
        done = true;
        cancelProbe();
        joinedGen = found.gen;
        page.addEventListener?.('pagehide', onPageHide);
        bind(found.link);
      };
      /** The address in the link has said no. Once the others have had their chance too, so has the attempt. */
      const lose = (): void => {
        if (done || closed || !mine() || !firstAnswer) return;
        const owed = probeFailed ? 0 : probedAt + probeDelayMs - now();
        if (owed > 0) {
          cancelProbe = timer(lose, owed);
          return;
        }
        done = true;
        missed(firstAnswer);
      };
      // The address in the link first. If it is slow or dead, the room may have changed hosts:
      // look at its next generations as well.
      const startProbe = (): void => {
        if (probedAt !== -1 || done || closed || !mine()) return;
        probedAt = now();
        knock(extra).then(win, () => {
          probeFailed = true;
          lose();
        });
      };
      let cancelProbe = extra.length > 0 && probeDelayMs > 0 ? timer(startProbe, probeDelayMs) : (): void => {};
      knock(primary).then(win, (raw: unknown) => {
        if (!mine()) return;
        firstAnswer = raw instanceof Error ? raw : new TransportError('unreachable', String(raw));
        cancelProbe();
        startProbe();
        lose();
      });
      if (extra.length > 0 && probeDelayMs === 0) startProbe();
    }
    attempt();
  });
}
