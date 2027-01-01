/** Everything the UI can ask for (AppActions). Each call is safe in any state. */
import type { AppActions, Overlay, Settings } from '@/core/app';
import { GAME_TITLE } from '@/config';
import { cancelJoins } from '@/net';
import { normalizeRoomCode } from './flow';
import type { Sessions } from './sessions';
import { sanitizeSettings } from './settings';
import { CONNECTING, failed, type Shell } from './shell';

const OVERLAYS: readonly Overlay[] = ['none', 'settings', 'howto', 'pause'];

export function createActions(shell: Shell, sessions: Sessions, diagnostics: () => string): AppActions {
  const { deps, store } = shell;
  const audio = deps.audio;

  function setOverlay(overlay: Overlay): void {
    if (!OVERLAYS.includes(overlay)) return;
    // The pause menu only exists over a race.
    if (overlay === 'pause' && store.get().screen !== 'race') return;
    store.update({ overlay });
  }

  function updateSettings(patch: Partial<Settings>): void {
    const current = store.get().settings;
    const next = sanitizeSettings({ ...current, ...patch }, current);
    if ((Object.keys(next) as (keyof Settings)[]).every((key) => next[key] === current[key])) return;
    // First the devices, then the store: its listeners may rebuild the backdrop with the new setting.
    shell.applySettings(next);
    store.update({ settings: next });
    shell.persist();
    const changed: { name?: string; pilot?: Settings['pilot'] } = {};
    if (next.name !== current.name) changed.name = next.name;
    if (next.pilot !== current.pilot) changed.pilot = next.pilot;
    if (shell.session && (changed.name !== undefined || changed.pilot !== undefined))
      shell.session.setProfile(changed);
  }

  const actions: AppActions = {
    goHome() {
      sessions.leaveAll();
      cancelJoins();
      shell.sound('back');
    },
    openSolo() {
      if (shell.session || shell.connecting) return;
      audio.unlock();
      sessions.startSolo(shell.raceSettings, 'setup');
      shell.sound('tap');
    },
    createRoom() {
      if (shell.session || shell.connecting) return;
      audio.unlock();
      shell.connecting = true;
      store.update({ screen: 'loading', loadingText: 'Opening a room…', net: CONNECTING, toast: null });
      void sessions.openRoom(++shell.attempt);
    },
    joinRoom(code) {
      if (shell.session || shell.connecting) return;
      const clean = normalizeRoomCode(code);
      if (!clean) {
        store.update({ screen: 'join', net: failed('That link does not look right - ask for it again.') });
        return;
      }
      audio.unlock();
      shell.connecting = true;
      store.update({ screen: 'join', joinCode: clean, net: CONNECTING, toast: null });
      void sessions.connectToRoom(++shell.attempt, clean);
    },
    leaveRoom() {
      actions.goHome();
    },
    setRaceSettings(patch) {
      const s = shell.session;
      if (!s || s.role === 'guest') return;
      if (s.role === 'solo') {
        // Solo has no "CPUs: None": the choice made in a lobby stays that lobby's.
        const { fillCpu: _lobbyOnly, ...solo } = patch ?? {};
        patch = solo;
      }
      shell.chooseRaceSettings(patch);
      s.setSettings(patch);
      shell.sound('toggle');
    },
    startRace() {
      const s = shell.session;
      const screen = store.get().screen;
      if (!s || s.role === 'guest' || (screen !== 'setup' && screen !== 'lobby')) return;
      audio.unlock();
      shell.sound('start');
      // Start means go: a card left open over the menu (how to play, settings) must not sit on the race.
      store.update({ overlay: 'none' });
      s.startRace();
    },
    advance() {
      const s = shell.session;
      const screen = store.get().screen;
      if (!s || s.role === 'guest') return;
      if (screen !== 'results' && screen !== 'draft' && screen !== 'podium') return;
      shell.sound('tap');
      s.advance();
    },
    kick(playerId) {
      const s = shell.session;
      if (s?.role === 'host' && playerId !== s.myPlayerId) s.kick(playerId);
    },
    pickUpgrade(card) {
      if (!shell.session) return;
      shell.session.pickUpgrade(card);
      shell.sound('pick');
    },
    setProfile(patch) {
      updateSettings({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.pilot !== undefined ? { pilot: patch.pilot } : {}),
      });
    },
    setSettings(patch) {
      updateSettings(patch);
    },
    setOverlay,
    pause() {
      const state = store.get();
      if (state.mode === 'solo' && state.screen === 'race') setOverlay('pause');
    },
    resume() {
      if (store.get().overlay === 'pause') setOverlay('none');
    },
    restartRace() {
      const s = shell.session;
      const screen = store.get().screen;
      if (s?.role !== 'solo' || (screen !== 'race' && screen !== 'results')) return;
      // A cup race that has been scored stays scored: from its results the only way is on.
      if (screen === 'results' && s.room.cup) return;
      sessions.restartSolo();
    },
    quitRace() {
      if (!shell.session) return;
      sessions.leaveRace();
      shell.sound('back');
    },
    async share() {
      const url = store.get().shareUrl;
      if (!url) return 'failed';
      if (deps.share) {
        try {
          // The link and no sentence next to it: where both are given, some apps, and "Copy" in the
          // share sheet of an iPhone, keep only the sentence. The link's preview says what it is.
          await deps.share({ title: GAME_TITLE, url });
          return 'shared';
        } catch (error) {
          // Closing the share sheet is a choice, not a fault: say nothing, the link stays on screen.
          if (error instanceof Error && error.name === 'AbortError') return 'failed';
        }
      }
      if (deps.copyText) {
        try {
          await deps.copyText(url);
          shell.toast('Link copied');
          return 'copied';
        } catch {
          // fall through: the UI shows the link as text
        }
      }
      shell.toast('Could not copy the link - copy it by hand.');
      return 'failed';
    },
    async copyDiagnostics() {
      try {
        if (!deps.copyText) throw new Error('no clipboard');
        await deps.copyText(diagnostics());
        shell.toast('Diagnostics copied');
        return true;
      } catch {
        shell.toast('Could not copy the diagnostics.');
        return false;
      }
    },
    diagnostics,
    hostNow() {
      return shell.session ? shell.session.hostNow() : performance.now();
    },
    dismissToast() {
      store.update({ toast: null });
    },
  };
  return actions;
}
