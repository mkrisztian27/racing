/**
 * Everything between the shell and a NetSession: opening solo, host and guest sessions, and the
 * session handlers that drive the screen flow and the race lifecycle (design §5.1). Solo, host
 * and guest share this one code path; only how the session is made differs.
 */
import type { AppState } from '@/core/app';
import {
  TransportError,
  type LobbyState,
  type NetSession,
  type NetStatus,
  type RaceSettings,
} from '@/core/net';
import type { IWorld, RaceResult, RaceSetup } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import type { KartControl } from '@/core/types';
import { createWorld } from '@/sim/world';
import { closedMessage, connectErrorMessage, makeRoomCode, screenForRoom, shareLink } from './flow';
import { cancellableJoin, type CancellableJoin } from './joining';
import { forgetOwnRoom, ownRoom, rememberOwnRoom } from './last-room';
import { RaceRunner } from './race';
import { estimateFinishes } from './results';
import type { SessionOptions, TakeOver } from '@/net';
import { createRoomAuthority, handoverState, rerunState } from './room';
import { recordBests } from './settings';
import { failed, type Shell } from './shell';

export interface Sessions {
  /** A room of one, on the setup screen or already loading its race. */
  startSolo(settings: Partial<RaceSettings>, screen: 'setup' | 'loading'): NetSession;
  /** Opens a room as host. `my` is the attempt number; a stale attempt is dropped when it lands. */
  openRoom(my: number): Promise<void>;
  connectToRoom(my: number, code: string): Promise<void>;
  /** Leaves whatever is going on (also a connection attempt) and shows the home screen. */
  leaveAll(): void;
  /** Out of the race: back to the setup screen in solo, out of the room otherwise. */
  leaveRace(): void;
  /** Solo: the current race again from the grid. In a cup the standings and upgrades are kept. */
  restartSolo(): void;
}

function sameStatus(a: NetStatus, b: NetStatus): boolean {
  return (
    a.state === b.state &&
    a.error === b.error &&
    a.hostSilent === b.hostSilent &&
    a.rttMs === b.rttMs &&
    !!a.reforming === !!b.reforming
  );
}

/**
 * A kart whose player was away when the race began is set up as a computer driver's. Once that
 * player is back in the room it is a person's again: the race waits for them like for anyone else,
 * and the HUD and the results name them as a person. Every device does this on the same news.
 */
function countReturnedPlayers(world: IWorld, room: LobbyState): void {
  for (const k of world.karts) {
    if (k.setup.human || k.finished) continue;
    if (room.players.some((p) => p.id === k.setup.entrant && p.connected)) k.setup.human = true;
  }
}

const hostOf = (room: LobbyState | null): string | null => room?.players.find((p) => p.host)?.id ?? null;

export const HOST_LEFT_FINDING = 'The host left. Finding a new host…';
export const RACE_CALLED_OFF = 'The race was called off because the host left.';
export const CANNOT_JOIN_NOW = 'Friends cannot join right now - reconnecting…';

export function createSessions(shell: Shell): Sessions {
  const { deps, flags, store } = shell;
  /** A race was torn down because its host left: said once the room has its new host. */
  let calledOff = false;
  /** True while a session that was just joined hands over what was going on when it got in. */
  let adopting = false;
  /** The join under way, if any: leaving calls it off, so that it cannot take the seat later. */
  let joining: CancellableJoin | null = null;

  /**
   * Host handover: the rules for a room this device takes over, from the room as it last saw it.
   * A race under way is not carried over; everyone returns to the lobby (see handoverState).
   */
  const takeOver: TakeOver = (room, me, now) => {
    const resume = handoverState(room, me);
    if (!resume) throw new Error('this device is not in the room it was asked to host');
    return createRoomAuthority(room.roomCode, room.settings, {
      ...shell.roomOptions(),
      resume,
      raceId: room.races ?? 0,
      now,
    });
  };
  const roomSessionOptions = (): SessionOptions => ({ ...shell.sessionOptions(), takeOver });

  function adopt(s: NetSession, patch: Partial<AppState>): void {
    shell.session = s;
    calledOff = false;
    // A handler of a session that has been replaced must do nothing.
    const mine = <A extends unknown[]>(fn: (s: NetSession, ...args: A) => void) => {
      return (...args: A): void => {
        if (shell.session === s) fn(s, ...args);
      };
    };
    // The screen first, the handlers last: a guest's session hands over a race that is already
    // running the moment it is listened to, and that race must have the last word on the screen.
    store.update({
      mode: s.role,
      room: s.room,
      myPlayerId: s.myPlayerId,
      canControl: s.role !== 'guest',
      net: { ...s.status },
      bests: shell.bestsFor(s.room.settings.speed),
      // Anyone in a room can pass the link on, not only the host.
      shareUrl: s.role !== 'solo' ? shareLink(deps.baseUrl, s.room.roomCode) : null,
      results: null,
      loadingText: null,
      ...patch,
    });
    if (shell.session !== s) return; // a listener left the room
    adopting = true;
    try {
      s.handlers = {
        room: mine(onRoom),
        raceInit: mine(onRaceInit),
        raceGo: mine(onRaceGo),
        raceEnd: mine(onRaceEnd),
        status: mine(onStatus),
        closed: mine(onClosed),
      };
    } finally {
      adopting = false;
    }
  }

  function onRoom(s: NetSession, room: LobbyState): void {
    const state = store.get();
    const before = state.room ? state.room.players.length : room.players.length;
    const hostBefore = hostOf(state.room);
    const host = room.players.find((p) => p.host);
    const moved = s.role !== 'solo' && hostBefore !== null && host !== undefined && host.id !== hostBefore;
    store.update({
      room,
      // The track cards show the times of the chosen speed.
      bests: shell.bestsFor(room.settings.speed),
      // After a handover this device may be the host now (or, as a host left behind, a guest).
      mode: s.role,
      myPlayerId: s.myPlayerId,
      canControl: s.role !== 'guest',
      // While the room re-forms the spinner stays; a room update from the new host ends the wait.
      loadingText: moved ? null : state.loadingText,
      screen: screenForRoom(
        room.phase,
        s.role,
        moved && state.screen === 'loading' && shell.race === null ? 'lobby' : state.screen,
        shell.race !== null,
      ),
    });
    if (shell.race && !shell.race.ended) countReturnedPlayers(shell.race.world, room);
    if (s.role !== 'solo') {
      // With friends in the room, the host's own address names it too: a reload or a stray Back
      // then offers the way back in (as a guest of whoever has taken the room over meanwhile).
      // A host alone has no room to come back to. A guest always has one, also a former host
      // whose room went on without it.
      const company = s.role === 'guest' || room.players.some((p) => p.id !== s.myPlayerId && p.connected);
      // From now on the room can live on without this device: it must not open it a second time.
      if (company) forgetOwnRoom(deps.storage);
      if (company !== (state.joinCode !== null)) {
        store.update({ joinCode: company ? room.roomCode : null });
        try {
          deps.setAddressRoom?.(company ? room.roomCode : null);
        } catch (error) {
          shell.reportProblem(`could not set the address: ${String(error)}`);
        }
      }
    }
    if (moved) {
      // One clear sentence for everyone: who runs the room now, and what became of the race.
      const who = host.id === s.myPlayerId ? 'You are hosting now.' : `${host.name} is hosting now.`;
      const cupWaits = calledOff && room.phase === 'lobby' && room.cup !== null && !room.cup.finished;
      const why = calledOff
        ? ` ${RACE_CALLED_OFF}${cupWaits ? ' The cup standings are kept: Start runs this race again.' : ''}`
        : '';
      calledOff = false;
      shell.toast(who + why);
      shell.sound('join');
      return;
    }
    if (room.players.length > before) shell.sound('join');
    else if (room.players.length < before) shell.sound('leave');
  }

  function onRaceInit(s: NetSession, setup: RaceSetup, myKart: number, controls: KartControl[]): void {
    // Someone new who arrives while a race is running has no kart in it: they wait in the lobby
    // and are in the next race (design §9.5). A returning player's kart is handed back instead.
    if (adopting && s.role === 'guest' && myKart < 0) return;
    shell.dropRace();
    let runner: RaceRunner;
    let track: TrackRuntime;
    try {
      track = shell.trackFor(setup.trackId);
      const world = createWorld(setup, track);
      countReturnedPlayers(world, s.room);
      controls.forEach((control, kart) => world.setControl(kart, control));
      const kart = world.karts[myKart] ? myKart : -1;
      runner = new RaceRunner(world, track, setup, kart, {
        session: s,
        renderer: deps.renderer,
        audio: deps.audio,
        input: deps.input,
        ui: () => shell.ui,
        skipIntro: flags.skipIntro,
        // The driving controls go away with the finish, not only with the results.
        onLocalFinish: () => shell.sync(store.get()),
        onFault: (text) => shell.reportProblem(text),
      });
      // A best time must be the player's own, over the track's real distance, in an ordinary kart.
      runner.recordable =
        kart >= 0 &&
        controls[kart] === 'local' &&
        setup.laps === track.def.laps &&
        setup.karts[kart]!.upgrades.length === 0;
    } catch (error) {
      shell.reportProblem(`could not build the race: ${String(error)}`);
      shell.toast('That race could not be loaded.');
      return;
    }
    shell.race = runner;
    // The HUD draws its minimap from the track's outline.
    shell.showTrack(track);
    shell.playMusic(setup.trackId);
    // A card left open in the lobby (how to play, settings) must not sit over the race.
    store.update({ screen: 'loading', overlay: 'none', loadingText: null, results: null });
    if (shell.race !== runner) return; // a listener left the room
    runner.attach();
    deps.renderer.loadRace(track, runner.world, runner.myKart).then(
      () => {
        if (shell.race !== runner) return;
        runner.loaded = true;
        // The race was over before this device had its track: the results are on screen.
        if (runner.ended) return;
        if (runner.goAt !== null) enterRace();
        else if (s.role !== 'solo') store.update({ loadingText: 'Waiting for the other racers…' });
        s.raceLoaded(setup.raceId);
      },
      (error: unknown) => {
        if (shell.race !== runner) return;
        shell.reportProblem(`could not draw the track: ${String(error)}`);
        if (runner.ended) return;
        leaveRace();
        shell.toast('That race could not be loaded.');
      },
    );
  }

  function enterRace(): void {
    store.update({ screen: 'race', loadingText: null });
  }

  function onRaceGo(_s: NetSession, goAtHostMs: number): void {
    const runner = shell.race;
    if (!runner) return;
    runner.goAt = goAtHostMs;
    if (runner.loaded) enterRace();
  }

  function onRaceEnd(_s: NetSession, results: RaceResult[], room: LobbyState): void {
    const runner = shell.race;
    const state = store.get();
    if (!runner) {
      // Joined too late for this race: keep watching from the lobby.
      store.update({ room });
      return;
    }
    const mine = runner.myKart >= 0 ? results.find((r) => r.kart === runner.myKart) : undefined;
    const { trackId, speed } = runner.setup;
    let newBestLap = false;
    let newBestRace = false;
    let bestTime: number | undefined;
    if (mine && runner.recordable) {
      const update = recordBests(shell.bestsFor(speed), trackId, mine);
      ({ newBestLap, newBestRace } = update);
      bestTime = update.bests[trackId]?.race;
      if (newBestLap || newBestRace) shell.keepBests(speed, update.bests);
    }
    runner.end();
    store.update({
      room,
      bests: shell.bestsFor(room.settings.speed),
      screen: 'results',
      overlay: state.overlay === 'pause' ? 'none' : state.overlay,
      loadingText: null,
      results: {
        trackId,
        results,
        cup: room.cup,
        me: mine ? mine.entrant : '',
        newBestLap,
        newBestRace,
        ...(bestTime !== undefined ? { bestTime } : {}),
        estimates: estimateFinishes(runner.world, results, room),
      },
    });
    if (newBestLap || newBestRace) shell.persist();
  }

  function onStatus(s: NetSession, status: NetStatus): void {
    const state = store.get();
    if (sameStatus(status, state.net)) return;
    // A host that has lost the matchmaking service plays on with whoever is in, but nobody can
    // join or come back meanwhile: it is told so, and told when that is over.
    if (s.role === 'host' && status.state === 'online' && !status.reforming) {
      if (status.error && !state.net.error) shell.toast(CANNOT_JOIN_NOW);
      else if (!status.error && state.net.error && state.net.state === 'online')
        shell.toast('Friends can join again.');
    }
    const reforming = !!status.reforming && !state.net.reforming;
    if (!reforming) {
      store.update({ net: { ...status } });
      return;
    }
    // The host is gone and the room is moving to a new one. A race cannot move with it (its
    // computer drivers lived on the old host): it stops here, and everyone meets in the lobby.
    const racing = shell.race !== null && !shell.race.ended;
    if (racing || state.screen === 'loading') {
      calledOff = racing;
      shell.dropRace();
      store.update({
        net: { ...status },
        screen: 'loading',
        overlay: state.overlay === 'pause' ? 'none' : state.overlay,
        loadingText: HOST_LEFT_FINDING,
        results: null,
      });
    } else {
      store.update({ net: { ...status } });
      shell.toast(HOST_LEFT_FINDING);
    }
  }

  function onClosed(s: NetSession, reason: 'kicked' | 'host-left' | 'left' | 'error', message: string): void {
    const state = store.get();
    shell.session = null;
    s.handlers = {};
    shell.dropRace();
    const text = closedMessage(reason, message);
    if (s.role === 'guest' && reason === 'error' && state.joinCode) {
      // Back to the join card: one tap gets the player back in with the same link.
      shell.resetToHome({ screen: 'join', net: failed(text) });
    } else {
      shell.resetToHome();
      // A room that is gone for good must not be offered again on the home screen, nor by a reload.
      if (reason === 'kicked' || reason === 'host-left') shell.forgetRoom();
      if (text) shell.toast(text);
    }
    if (text) shell.sound('error');
  }

  function startSolo(
    settings: Partial<RaceSettings>,
    screen: 'setup' | 'loading',
    resume?: LobbyState,
  ): NetSession {
    // Solo always fills the grid: "CPUs: None" chosen in a lobby is a choice about that room.
    const authority = createRoomAuthority(
      'SOLO',
      { ...settings, fillCpu: true },
      {
        ...shell.roomOptions(),
        solo: true,
        ...(resume ? { resume } : {}),
      },
    );
    const s = shell.net.createSoloSession(authority, shell.profile(), shell.sessionOptions());
    adopt(s, { screen, overlay: 'none' });
    return s;
  }

  function restartSolo(): void {
    const s = shell.session;
    if (s?.role !== 'solo') return;
    // A solo room cannot rewind a running race, so the restart is a fresh room with the same settings.
    const room = s.room;
    const again = rerunState(room);
    shell.dropSession();
    if (again) startSolo(room.settings, 'loading', again).advance();
    else startSolo(room.settings, 'loading').startRace();
  }

  async function openRoom(my: number): Promise<void> {
    let lastError: unknown = null;
    // The room this device opened before its page was reloaded, if nobody had joined it yet.
    const again = ownRoom(deps.storage);
    // A code can belong to a room that already exists ('closed'): try another.
    for (let tries = 0; tries < 3; tries++) {
      try {
        const authority = createRoomAuthority(
          makeRoomCode(shell.random),
          shell.raceSettings,
          shell.roomOptions(),
        );
        const transport = shell.net.createTransport(flags.transport);
        const s = await shell.net.createHostSession(transport, authority, shell.profile(), {
          ...roomSessionOptions(),
          ...(again !== null && tries === 0 ? { roomCode: again } : {}),
        });
        if (my !== shell.attempt) {
          s.leave();
          return;
        }
        shell.connecting = false;
        rememberOwnRoom(deps.storage, s.room.roomCode);
        adopt(s, { screen: 'lobby' });
        shell.sound('join');
        return;
      } catch (error) {
        if (my !== shell.attempt) return;
        lastError = error;
        if (!(error instanceof TransportError && error.kind === 'closed')) break;
      }
    }
    shell.connecting = false;
    const text = connectErrorMessage(lastError);
    shell.resetToHome({ net: failed(text) });
    shell.toast(text);
    shell.sound('error');
  }

  async function connectToRoom(my: number, code: string): Promise<void> {
    let join: CancellableJoin | null = null;
    try {
      join = cancellableJoin(shell.net.createTransport(flags.transport));
      joining = join;
      const s = await shell.net.createGuestSession(join.transport, code, shell.profile(), {
        ...roomSessionOptions(),
        // Until the room answers, show whether we are still connecting or waiting for the host.
        onStatus: (status) => {
          if (my === shell.attempt && shell.connecting) store.update({ net: { ...status } });
        },
      });
      join.settled();
      if (my !== shell.attempt) {
        s.leave();
        return;
      }
      shell.connecting = false;
      shell.joinDead = false;
      adopt(s, {
        screen: screenForRoom(s.room.phase, 'guest', 'join', false),
        // The link to pass on is the one that worked here, not a code the host says it has.
        shareUrl: shareLink(deps.baseUrl, code),
      });
      // A reload of this page should come back to this room.
      try {
        deps.setAddressRoom?.(code);
      } catch (error) {
        shell.reportProblem(`could not set the address: ${String(error)}`);
      }
      shell.sound('join');
    } catch (error) {
      join?.settled();
      if (my !== shell.attempt) return;
      shell.connecting = false;
      const text = connectErrorMessage(error);
      const reason = (error as { reason?: unknown } | null)?.reason;
      if (reason === 'kicked') {
        // Removed by the host: there is nothing to try again.
        shell.resetToHome();
        shell.forgetRoom();
        shell.toast(text);
      } else {
        // The card stays, with "Try again" - but a room that is not there is forgotten once the
        // player gives up on it.
        shell.joinDead =
          reason === 'closed' ||
          (error instanceof TransportError && (error.kind === 'room-not-found' || error.kind === 'closed'));
        store.update({ screen: 'join', net: failed(text) });
      }
      shell.sound('error');
    }
  }

  function leaveAll(): void {
    shell.attempt++;
    shell.connecting = false;
    joining?.cancel();
    joining = null;
    // Out of a room on purpose, or giving up on one that did not answer: it is not offered again.
    // (Backing out of the join card before trying keeps the offer: that room may well be there.)
    const wasInRoom = shell.session !== null && shell.session.role !== 'solo';
    const gaveUp = shell.joinDead;
    shell.dropSession();
    shell.resetToHome();
    if (wasInRoom || gaveUp) shell.forgetRoom();
  }

  function leaveRace(): void {
    const s = shell.session;
    if (!s) return;
    if (s.role !== 'solo') {
      leaveAll();
      return;
    }
    // A solo room cannot rewind a race that has begun, so "back to setup" is a fresh room with the same settings.
    const settings = s.room.settings;
    shell.dropSession();
    startSolo(settings, 'setup');
  }

  return { startSolo, openRoom, connectToRoom, leaveAll, leaveRace, restartSolo };
}
