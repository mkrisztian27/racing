/**
 * UI preview: mounts the real UI on a fake store so every screen can be seen, clicked and
 * screenshotted without the game, the simulation or the network.
 *
 *   /tools/ui-preview/index.html                 list of presets
 *   /tools/ui-preview/index.html?preset=lobby-host
 *   /tools/ui-preview/index.html?screen=lobby&role=host&players=5   (see presets.ts for every parameter)
 *
 * The actions change the fake state just enough to click through the flows by hand.
 */
import type { AppActions, AppState, AppStore } from '@/core/app';
import { mountUi } from '@/ui';
import { buildState, PRESETS } from './presets';

declare global {
  interface Window {
    __uiPreview: {
      presets: Record<string, string>;
      state(): AppState;
      calls: string[];
      set(patch: Partial<AppState>): void;
      go(search: string): void;
    };
  }
}

const params = new URLSearchParams(location.search);
const presetName = params.get('preset');
const query = presetName && PRESETS[presetName] ? new URLSearchParams(PRESETS[presetName]) : params;
// A preset can be adjusted in the address: ?preset=draft-mine&touch=1
if (query !== params) {
  for (const [key, value] of params) if (key !== 'preset') query.set(key, value);
}

/** Something to see through the panels: a flat neon stand-in for the 3D scene. */
function paintBackdrop(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  const g = canvas?.getContext('2d');
  if (!canvas || !g) return;
  const w = (canvas.width = canvas.clientWidth);
  const h = (canvas.height = canvas.clientHeight);
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#0a0d33');
  sky.addColorStop(0.55, '#3a1470');
  sky.addColorStop(1, '#0b1030');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#ffffff';
  for (let i = 0; i < 90; i++) g.fillRect((i * 7919) % w, (i * 104729) % (h * 0.6), 2, 2);
  g.strokeStyle = '#29e6ff';
  g.lineWidth = 3;
  for (let i = -8; i <= 8; i++) {
    g.beginPath();
    g.moveTo(w / 2 + i * 12, h * 0.55);
    g.lineTo(w / 2 + i * w * 0.16, h);
    g.stroke();
  }
  g.strokeStyle = '#ff3df2';
  for (let i = 0; i < 7; i++) {
    const y = h * 0.55 + ((i * i) / 36) * h * 0.45;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(w, y);
    g.stroke();
  }
  g.fillStyle = '#ffd23f';
  g.beginPath();
  g.arc(w * 0.72, h * 0.3, Math.min(w, h) * 0.14, 0, Math.PI * 2);
  g.fill();
}

function createFakeGame(initial: AppState): {
  store: AppStore;
  actions: AppActions;
  calls: string[];
  set(patch: Partial<AppState>): void;
} {
  let state = initial;
  const listeners = new Set<(s: AppState) => void>();
  const calls: string[] = [];
  const set = (patch: Partial<AppState>): void => {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener(state);
  };
  const log = (name: string, ...args: unknown[]): void => {
    calls.push(`${name}(${args.map((a) => JSON.stringify(a)).join(', ')})`);
  };
  const soloRoom = (): AppState => buildState(new URLSearchParams('screen=setup&role=solo'));

  const actions: AppActions = {
    goHome: () => (log('goHome'), set({ screen: 'home', overlay: 'none', mode: null, room: null })),
    openSolo: () => (log('openSolo'), set({ ...soloRoom(), settings: state.settings })),
    createRoom: () => (
      log('createRoom'),
      set({
        ...buildState(new URLSearchParams('screen=lobby&role=host&players=1')),
        settings: state.settings,
      })
    ),
    joinRoom: (code) => (
      log('joinRoom', code),
      set({ screen: 'join', net: { ...state.net, state: 'connecting', error: null } })
    ),
    leaveRoom: () => (
      log('leaveRoom'),
      set({
        screen: 'home',
        overlay: 'none',
        mode: null,
        room: null,
        net: { ...state.net, state: 'offline' },
      })
    ),
    setRaceSettings: (patch) => {
      log('setRaceSettings', patch);
      if (state.room) set({ room: { ...state.room, settings: { ...state.room.settings, ...patch } } });
    },
    startRace: () => (log('startRace'), set({ screen: 'loading', loadingText: 'Building the track…' })),
    advance: () => (log('advance'), set({ screen: state.mode === 'solo' ? 'setup' : 'lobby' })),
    kick: (id) => {
      log('kick', id);
      if (state.room)
        set({ room: { ...state.room, players: state.room.players.filter((p) => p.id !== id) } });
    },
    pickUpgrade: (card) => {
      log('pickUpgrade', card);
      const cup = state.room?.cup;
      const draft = cup?.draft;
      if (!state.room || !cup || !draft) return;
      const cards = draft.cards.map((c, i) => (i === card ? { ...c, takenBy: state.myPlayerId } : c));
      set({
        room: {
          ...state.room,
          cup: {
            ...cup,
            draft: { ...draft, cards, turn: draft.turn + 1, deadline: performance.now() + 8000 },
          },
        },
      });
    },
    setProfile: (patch) => {
      log('setProfile', patch);
      const settings = { ...state.settings, ...patch };
      const room = state.room
        ? {
            ...state.room,
            players: state.room.players.map((p) => (p.id === state.myPlayerId ? { ...p, ...patch } : p)),
          }
        : null;
      set({ settings, room });
    },
    setSettings: (patch) => (log('setSettings', patch), set({ settings: { ...state.settings, ...patch } })),
    setOverlay: (overlay) => (log('setOverlay', overlay), set({ overlay })),
    pause: () => (log('pause'), set({ overlay: 'pause' })),
    resume: () => (log('resume'), set({ overlay: 'none' })),
    restartRace: () => (log('restartRace'), set({ overlay: 'none' })),
    quitRace: () => (log('quitRace'), set({ screen: 'setup', overlay: 'none' })),
    share: async () => {
      log('share');
      return 'copied';
    },
    dismissToast: () => (log('dismissToast'), set({ toast: null })),
    hostNow: () => performance.now(),
    copyDiagnostics: async () => (log('copyDiagnostics'), true),
  };

  return {
    store: {
      get: () => state,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    actions,
    calls,
    set,
  };
}

function showIndex(root: HTMLElement): void {
  const list = document.createElement('div');
  list.style.cssText =
    'position:absolute;inset:0;overflow:auto;padding:24px;pointer-events:auto;display:flex;flex-wrap:wrap;gap:10px;align-content:flex-start;font:600 15px system-ui';
  for (const name of Object.keys(PRESETS)) {
    const link = document.createElement('a');
    link.href = `?preset=${name}`;
    link.textContent = name;
    link.style.cssText =
      'padding:10px 14px;border-radius:12px;background:#1b2566;color:#e8f1ff;text-decoration:none';
    list.append(link);
  }
  root.append(list);
}

paintBackdrop();
window.addEventListener('resize', paintBackdrop);

const root = document.querySelector<HTMLElement>('#ui');
if (root) {
  const game = createFakeGame(buildState(query));
  window.__uiPreview = {
    presets: PRESETS,
    state: () => game.store.get(),
    calls: game.calls,
    // For browser scripts: change the state as the game would (a race ending, a setting changing).
    set: (patch) => game.set(patch),
    go: (search) => game.set(buildState(new URLSearchParams(search))),
  };
  if (!params.has('preset') && !params.has('screen')) showIndex(root);
  else {
    mountUi(root, game.store, game.actions);
    // click=<selector>: what a tap on this opens (a sheet of the screen itself).
    const target = query.get('click');
    if (target) root.querySelector<HTMLElement>(target)?.click();
  }
}
