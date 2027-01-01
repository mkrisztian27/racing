/**
 * The AudioEngine on the Web Audio API. Nothing is created until unlock() runs inside a user
 * gesture (browsers refuse to start audio before that); calls made earlier are remembered and
 * applied then. Every entry point is guarded: a failure in audio must never stop the game.
 */
import { clamp } from '@/core/math';
import type { IWorld, SimEvent } from '@/core/sim';
import type { MusicDef } from '@/core/track';
import type { AudioEngine, UiSound } from '@/core/view';
import { RaceLoops } from './loops';
import { createMixer, type Mixer } from './mixer';
import { MusicPlayer } from './music/player';
import { songFor } from './music/song';
import { hasBiggerStinger, playEvent, type EventHooks } from './sfx/events';
import { SfxPlayer } from './sfx/player';
import type { SfxName } from './sfx/recipes';

type Music = MusicDef | 'menu' | null;

const UI_SOUNDS: Record<UiSound, SfxName> = {
  tap: 'uiTap',
  back: 'uiBack',
  join: 'uiJoin',
  leave: 'uiLeave',
  start: 'uiStart',
  error: 'uiError',
  pick: 'uiPick',
  tick: 'uiTick',
  toggle: 'uiToggle',
};

/** Seconds for one piece of music to give way to the next. */
const CROSS_FADE = 1.2;
const PUMP_MS = 60;
/** Intensity comes from the lap; the final lap has its own switch. */
const MAX_LAP_INTENSITY = 2;

/** Internals for the preview page and the browser tests. */
export interface AudioDebug {
  readonly context: AudioContext | null;
  readonly mixer: Mixer | null;
  readonly player: MusicPlayer | null;
  readonly sfx: SfxPlayer | null;
}

export type WebAudioEngine = AudioEngine & { readonly debug: AudioDebug };

function musicKey(music: Music): string {
  if (music === null) return '';
  if (music === 'menu') return 'menu';
  return `${music.mood}|${music.bpm}|${music.root}|${music.scale}|${music.seed}`;
}

export function createWebAudioEngine(ContextClass: typeof AudioContext): WebAudioEngine {
  let ctx: AudioContext | null = null;
  let mixer: Mixer | null = null;
  let sfx: SfxPlayer | null = null;
  let loops: RaceLoops | null = null;
  let player: MusicPlayer | null = null;
  let broken = false;

  let wanted: Music = null;
  let playingKey = '';
  let musicVolume = 1;
  let sfxVolume = 1;
  let finalLap = false;
  /** The game asked for silence (page hidden): do not resume on our own. */
  let hidden = false;
  let warned = false;

  function guard(what: string, run: () => void): void {
    if (broken) return;
    try {
      run();
    } catch (error) {
      if (!warned) {
        warned = true;
        console.warn(`audio: ${what} failed`, error);
      }
    }
  }

  const running = () => ctx !== null && ctx.state === 'running';

  function wake(): void {
    if (!ctx || hidden || ctx.state === 'running' || ctx.state === 'closed') return;
    // Rejected when called outside a gesture or during an interruption: the next tap retries.
    void ctx.resume().catch(() => {});
  }

  function startMusic(): void {
    if (!ctx || !mixer) return;
    const key = musicKey(wanted);
    if (key === playingKey) return;
    playingKey = key;
    const now = ctx.currentTime;
    const hadMusic = player !== null;
    player?.stop(CROSS_FADE);
    player = null;
    if (wanted === null) return;
    player = new MusicPlayer(mixer, songFor(wanted), now + 0.06);
    // Race themes stay in their intro until GO; the menu theme runs straight through.
    player.setHoldIntro(wanted !== 'menu');
    player.synth.fadeIn(now, hadMusic ? CROSS_FADE * 0.6 : 0.15);
    if (finalLap) player.setFinalLap(true);
    player.pump();
  }

  function build(): void {
    if (ctx || broken) return;
    try {
      ctx = new ContextClass({ latencyHint: 'interactive' });
      mixer = createMixer(ctx);
      mixer.setVolumes(musicVolume, sfxVolume);
      sfx = new SfxPlayer(mixer);
      loops = new RaceLoops(mixer, sfx);
    } catch (error) {
      broken = true;
      console.warn('audio: could not start, continuing without sound', error);
      return;
    }
    // After a phone call or a lock screen iOS leaves the context "interrupted", then "suspended".
    ctx.onstatechange = () => {
      if (ctx && ctx.state !== 'running') wake();
      else player?.pump();
    };
    // Keeps the score scheduled even when frames are slow; update() pumps it as well.
    setInterval(() => {
      if (running()) guard('music', () => player?.pump());
    }, PUMP_MS);
    startMusic();
  }

  function unlock(): void {
    guard('unlock', () => {
      // iOS: without this the ring/silent switch mutes the whole game.
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (session && session.type !== 'playback') {
        try {
          session.type = 'playback';
        } catch {
          // Older Safari: the property exists but rejects the value.
        }
      }
      build();
      wake();
    });
  }

  const hooks: EventHooks = {
    go: () => player?.go(),
    finalLap: () => engine.setFinalLap(true),
    finished: (rank) => mixer?.duckMusic(rank <= 3 ? 0.6 : 0.4, 2.2),
    targeted: (by) => loops?.targeted(by),
    shieldRaised: () => loops?.shieldRaised(),
  };

  const engine: WebAudioEngine = {
    unlock,
    setVolumes(music, sfxLevel) {
      musicVolume = music;
      sfxVolume = sfxLevel;
      guard('setVolumes', () => mixer?.setVolumes(music, sfxLevel));
    },
    playMusic(music) {
      if (musicKey(music) !== musicKey(wanted)) finalLap = false;
      wanted = music;
      guard('playMusic', startMusic);
    },
    setFinalLap(on) {
      finalLap = on;
      guard('setFinalLap', () => player?.setFinalLap(on));
    },
    ui(sound) {
      if (!running()) return;
      guard('ui', () => sfx?.play(UI_SOUNDS[sound] ?? 'uiTap'));
    },
    handleEvents(events: readonly SimEvent[], world: IWorld, localKart: number) {
      // While suspended the audio clock stands still: anything scheduled now would all burst out
      // together on resume, so events are simply not voiced.
      if (!running() || events.length === 0) return;
      guard('handleEvents', () => {
        const quietLap = hasBiggerStinger(events, localKart);
        for (const ev of events) playEvent(sfx as SfxPlayer, ev, world, localKart, hooks, quietLap);
      });
    },
    update(world, localKart, dt) {
      if (!running()) return;
      guard('update', () => {
        loops?.update(world, localKart, dt);
        if (!player) return;
        if (world) {
          if (world.phase !== 'countdown') {
            // Covers a missed countdown event (joined late, tab was hidden at GO).
            player.go();
          } else if (!player.waitingForGo && wanted !== 'menu' && world.time < -0.5) {
            // A rematch on the same track: the piece is still where the last race left it.
            playingKey = '';
            finalLap = false;
            startMusic();
          }
          const kart = world.karts[localKart];
          if (kart) player.setIntensity(clamp(kart.lap - 1, 0, MAX_LAP_INTENSITY));
        }
        player.pump();
      });
    },
    suspend() {
      hidden = true;
      guard('suspend', () => {
        if (ctx && ctx.state === 'running') void ctx.suspend().catch(() => {});
      });
    },
    resume() {
      hidden = false;
      guard('resume', wake);
    },
    debug: {
      get context() {
        return ctx;
      },
      get mixer() {
        return mixer;
      },
      get player() {
        return player;
      },
      get sfx() {
        return sfx;
      },
    },
  };

  // Self-healing: whatever the game does, the next tap or key press (re)starts a stopped context,
  // and coming back to the tab resumes it. Audio can only start from pointerup/click/keydown.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onGesture = () => {
      if (!hidden && !running()) unlock();
    };
    for (const type of ['pointerup', 'click', 'touchend', 'keydown']) {
      window.addEventListener(type, onGesture, { capture: true, passive: true });
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') wake();
    });
  }
  return engine;
}
