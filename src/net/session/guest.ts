/**
 * The session of a device that joined someone else's room.
 *
 * A guest simulates only its own kart. It mirrors the room from the host, keeps an estimate of
 * the host's clock, sends its kart and its gameplay events, and shows everyone else from what the
 * host relays. If the host goes quiet it says so, tries once to reconnect with its rejoin token,
 * and otherwise closes with 'host-left'. Like the host session it runs on update() and the
 * per-tick hooks, not on timers (the one exception: the wait for the first welcome).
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
import { makeKartNetState, type IWorld, type NetEvent, type RaceSetup } from '@/core/sim';
import type { KartControl, PilotId } from '@/core/types';
import { TICK_RATE } from '@/sim/tuning';
import { decodeSnapshots, encodeSnapshots, parseHostMsg } from '../protocol';
import { NET } from '../tuning';
import { ClockSync } from './clock';
import { RemoteKarts } from './remote';
import { defaultTokenStore, loadToken, type TokenStore } from './token';

export interface GuestSessionOptions {
  autopilot?: boolean;
  /** This device's clock, ms. Defaults to performance.now(). */
  now?: () => number;
  /** Where the rejoin token is kept. Defaults to localStorage; null keeps it in memory only. */
  storage?: TokenStore | null;
}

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
  const status: NetStatus = { state: 'connecting', error: null, hostSilent: false, rttMs: 0 };
  const clock = new ClockSync();
  const remote = new RemoteKarts();
  const scratch = makeKartNetState();

  let link: Link | null = null;
  let myId = '';
  let room: LobbyState | null = null;
  let race: Race | null = null;
  let world: IWorld | null = null;
  let incoming: NetEvent[] = [];
  let handlers: SessionHandlers = {};
  /** A race to hand to the game as soon as it has set its handlers (joined mid-race). */
  let pendingInit: { setup: RaceSetup; controls: KartControl[] } | null = null;
  let lastHeard = now();
  let lastPing = -Infinity;
  let burst = 0;
  let lastHousekeeping = -Infinity;
  /** Deadline of the reconnect attempt under way, or 0. */
  let reconnectUntil = 0;
  let reconnectSpent = false;
  let closed = false;
  let settle: {
    resolve: (s: NetSession) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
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
    send({ t: 'hello', v: PROTOCOL_VERSION, name: me.name, pilot: me.pilot, token });
  };

  const close = (reason: 'kicked' | 'host-left' | 'left' | 'error', message: string): void => {
    if (closed) return;
    closed = true;
    unbind();
    page.removeEventListener?.('pagehide', onPageHide);
    status.state = reason === 'left' ? 'offline' : 'failed';
    status.error = message || null;
    status.hostSilent = false;
    if (settle) {
      clearTimeout(settle.timer);
      settle.reject(new TransportError('closed', message || 'The connection closed.'));
      settle = null;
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
    transport.join(roomCode).then(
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
      // The race finished while we were away; the room's phase tells the game where things stand.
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
          const { reject, timer } = settle;
          settle = null;
          clearTimeout(timer);
          closed = true;
          unbind();
          reject(new JoinRejected(msg.reason));
        } else {
          close(msg.reason === 'kicked' ? 'kicked' : 'host-left', REJECT_TEXT[msg.reason]);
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
        if (race && msg.raceId === race.raceId && !race.ended) {
          race.ended = true;
          room = msg.room;
          handlers.raceEnd?.(msg.results, msg.room);
        }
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
    if (first) {
      settle = null;
      clearTimeout(first.timer);
      if (msg.race) startRace(msg.race.setup, msg.race.kart, msg.race.goAt, true);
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
    if (t - lastPing >= NET.heartbeatMs) ping();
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
      // A race that was already running when we joined can be handed over now.
      deliverInit();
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

  return new Promise<NetSession>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!settle) return;
      settle = null;
      closed = true;
      unbind();
      reject(new TransportError('timeout', 'The host did not answer.'));
    }, NET.welcomeTimeoutMs);
    settle = { resolve, reject, timer };
    transport.join(roomCode).then(
      (l) => {
        if (closed) return l.close();
        page.addEventListener?.('pagehide', onPageHide);
        bind(l);
      },
      (error: unknown) => {
        if (!settle) return;
        settle = null;
        clearTimeout(timer);
        closed = true;
        reject(error instanceof Error ? error : new TransportError('unreachable', String(error)));
      },
    );
  });
}
