/**
 * Canned application states for looking at the UI without the game. A preset is a query string;
 * every parameter can also be typed by hand:
 *
 *   screen   home | join | setup | lobby | loading | race | results | draft | podium
 *   overlay  none | settings | howto | pause
 *   role     solo | host | guest
 *   players  1..8 humans in the room
 *   long     1 = the widest names the game accepts
 *   cup      1 = a Nebula Cup is running
 *   net      offline | connecting | online | reconnecting | failed
 *   turn     mine | other | cpu | done   (draft)
 *   touch    1 = a touch device
 *   calm     1 = reduced motion
 *   seen     0 = the how-to card has not been seen yet
 *   toast    text to flash
 *   code     room code in the page address (join link)
 *   loading  the text under the spinner on the loading screen
 */
import { PILOTS } from '@/core/catalog';
import type { AppState, ResultsState, Screen, Overlay } from '@/core/app';
import type { CupState, DraftState, Entrant, LobbyPlayer, LobbyState, NetStatus } from '@/core/net';
import type { RaceResult } from '@/core/sim';
import { PILOT_IDS, TRACK_IDS, UPGRADE_IDS, type PilotId } from '@/core/types';

export const PRESETS: Record<string, string> = {
  home: 'screen=home',
  'home-link': 'screen=home&code=KQ7WM',
  'home-touch': 'screen=home&touch=1&long=1',
  join: 'screen=join&code=KQ7WM&touch=1',
  'join-connecting': 'screen=join&code=KQ7WM&net=connecting',
  'join-waiting': 'screen=join&code=KQ7WM&net=online',
  'join-failed': 'screen=join&code=KQ7WM&net=failed',
  setup: 'screen=setup&role=solo',
  'setup-cup': 'screen=setup&role=solo&cup=1',
  'lobby-host': 'screen=lobby&role=host&players=5',
  'lobby-alone': 'screen=lobby&role=host&players=1',
  'lobby-guest': 'screen=lobby&role=guest&players=3&cup=1',
  'lobby-full-long': 'screen=lobby&role=host&players=8&long=1&touch=1',
  'lobby-qr': 'screen=lobby&role=host&players=1&touch=1&click=.nd-lobby__qr',
  'lobby-reconnecting': 'screen=lobby&role=guest&players=4&net=reconnecting&away=1',
  loading: 'screen=loading&role=solo&cup=1',
  'loading-room': 'screen=loading&net=connecting&loading=Opening+a+room%E2%80%A6',
  'pause-solo': 'screen=race&role=solo&overlay=pause',
  'pause-multi': 'screen=race&role=guest&players=4&overlay=pause',
  results: 'screen=results&role=solo',
  'results-cup': 'screen=results&role=host&players=4&cup=1&long=1',
  'results-guest': 'screen=results&role=guest&players=8&long=1',
  'draft-mine': 'screen=draft&role=host&players=4&cup=1&turn=mine',
  'draft-other': 'screen=draft&role=guest&players=8&cup=1&turn=other&long=1',
  'draft-done': 'screen=draft&role=host&players=3&cup=1&turn=done',
  podium: 'screen=podium&role=host&players=4&cup=1',
  'podium-guest': 'screen=podium&role=guest&players=8&cup=1&long=1',
  settings: 'screen=home&overlay=settings',
  'settings-touch': 'screen=lobby&role=host&players=2&overlay=settings&touch=1',
  howto: 'screen=setup&role=solo&overlay=howto',
  'howto-touch': 'screen=lobby&role=guest&players=2&overlay=howto&touch=1',
  toast: 'screen=lobby&role=host&players=2&toast=Link+copied+%E2%80%94+paste+it+to+your+friends',
  calm: 'screen=home&calm=1',
};

const NAMES = [
  'Turbo Otter',
  'Captain Zoom',
  'Moon Noodle',
  'Rocket Sock',
  'Star Pickle',
  'Nebula Ned',
  'Cosmo Kiwi',
  'Laser Llama',
];
/** Fourteen of the widest letters: the worst case for every name slot. */
const LONG_NAMES = [
  'WWWWWWWWWWWWWW',
  'MMMMMMMMMMMMMM',
  'Wolfgang Mmmmm',
  'QQQQQQ WWWWWWW',
  'Maximum Widths',
  'WMWMWMWMWMWMWM',
  '@@@@@@@@@@@@@@',
  'Ðððð Wwwwwwww',
];

const ME = 'p0';

function pilotAt(i: number): PilotId {
  return PILOT_IDS[i % PILOT_IDS.length] as PilotId;
}

function entrantsFor(players: LobbyPlayer[], fill: boolean): Entrant[] {
  const list: Entrant[] = players.map((p) => ({
    id: p.id,
    seat: p.seat,
    name: p.name,
    pilot: p.pilot,
    human: true,
    points: 0,
    bestRank: 0,
    upgrades: [],
  }));
  for (let seat = 0; fill && seat < 8; seat++) {
    if (list.some((e) => e.seat === seat)) continue;
    const pilot = pilotAt(seat + 3);
    list.push({
      id: `cpu:${seat}`,
      seat,
      name: PILOTS[pilot].name,
      pilot,
      human: false,
      points: 0,
      bestRank: 0,
      upgrades: [],
    });
  }
  return list.sort((a, b) => a.seat - b.seat);
}

function resultsFor(entrants: Entrant[]): RaceResult[] {
  // A fixed shuffle so that the local player lands mid-field and the order is not the seat order.
  const order = [3, 0, 5, 1, 7, 2, 6, 4].filter((i) => i < entrants.length);
  for (let i = 0; i < entrants.length; i++) if (!order.includes(i)) order.push(i);
  return order.map((index, place) => {
    const e = entrants[index] as Entrant;
    const finished = place < 6;
    return {
      kart: index,
      entrant: e.id,
      name: e.name,
      pilot: e.pilot,
      seat: e.seat,
      human: e.human,
      rank: place + 1,
      time: finished ? 151.204 + place * 2.317 : -1,
      bestLap: finished ? 48.9 - (place === 2 ? 1.25 : 0) + place * 0.41 : -1,
      finished,
    };
  });
}

export function buildState(q: URLSearchParams): AppState {
  const screen = (q.get('screen') ?? 'home') as Screen;
  const overlay = (q.get('overlay') ?? 'none') as Overlay;
  const role = (q.get('role') ?? (screen === 'home' || screen === 'join' ? '' : 'solo')) as
    'solo' | 'host' | 'guest' | '';
  const long = q.get('long') === '1';
  const cupOn = q.get('cup') === '1';
  const count = role === 'solo' ? 1 : Math.max(1, Math.min(8, Number(q.get('players') ?? 4)));
  const names = long ? LONG_NAMES : NAMES;
  const netState = (q.get('net') ??
    (role === 'host' || role === 'guest' ? 'online' : 'offline')) as NetStatus['state'];

  // The local player sits in seat 0 when hosting, seat 1 as a guest.
  const mySeat = role === 'guest' ? 1 : 0;
  const players: LobbyPlayer[] = [];
  for (let seat = 0; seat < Math.max(count, mySeat + 1); seat++) {
    players.push({
      id: seat === mySeat ? ME : `p${seat === 0 ? mySeat : seat}`,
      seat,
      name: names[seat] as string,
      pilot: pilotAt(seat * 3 + 1),
      host: seat === 0,
      connected: !(q.get('away') === '1' && seat === 2),
    });
  }
  const me = players[mySeat] as LobbyPlayer;

  let cup: CupState | null = null;
  const inCupScreens =
    screen === 'loading' ||
    screen === 'race' ||
    screen === 'results' ||
    screen === 'draft' ||
    screen === 'podium';
  if (cupOn && inCupScreens) {
    const entrants = entrantsFor(players, true);
    const points = [27, 12, 21, 9, 15, 30, 4, 18];
    entrants.forEach((e, i) => {
      e.points = points[i] ?? 0;
      e.bestRank = (i % 4) + 1;
      e.upgrades = i % 2 ? ['overclock'] : [];
    });
    let draft: DraftState | null = null;
    if (screen === 'draft') {
      const turnKind = q.get('turn') ?? 'mine';
      const order = [...entrants].sort((a, b) => a.points - b.points).map((e) => e.id);
      // Put the local player where the preset needs them in the picking order.
      const mine = order.indexOf(ME);
      order.splice(mine, 1);
      order.splice(turnKind === 'other' ? 4 : 1, 0, ME);
      const turn = turnKind === 'done' ? order.length : turnKind === 'mine' ? 1 : turnKind === 'cpu' ? 0 : 2;
      const cards = UPGRADE_IDS.slice(0, entrants.length + 1).map((upgrade, i) => ({
        upgrade,
        takenBy: turnKind === 'done' ? (order[i] ?? null) : null,
      }));
      if (turnKind !== 'done') {
        for (let i = 0; i < turn; i++)
          (cards[(i * 3 + 2) % cards.length] as { takenBy: string | null }).takenBy = order[i] as string;
      }
      draft = { cards, order, turn, deadline: performance.now() + 6400 };
    }
    cup = {
      tracks: [...TRACK_IDS],
      raceIndex: screen === 'podium' ? 2 : 1,
      entrants,
      draft,
      finished: screen === 'podium',
    };
  }

  const room: LobbyState | null =
    role === ''
      ? null
      : {
          roomCode: role === 'solo' ? 'SOLO' : 'KQ7WM',
          phase:
            screen === 'results' || screen === 'draft' || screen === 'podium' || screen === 'loading'
              ? screen
              : screen === 'race'
                ? 'racing'
                : 'lobby',
          players,
          settings: {
            mode: cupOn ? 'cup' : 'single',
            track: 'orbital',
            speed: 'race',
            cpu: 'normal',
            fillCpu: q.get('fill') !== '0',
          },
          cup,
          succession: players.map((p) => p.id),
          generation: 0,
        };

  let results: ResultsState | null = null;
  if (screen === 'results' || screen === 'podium') {
    const entrants = cup ? cup.entrants : entrantsFor(players, true);
    results = {
      trackId: cup ? 'orbital' : 'megacity',
      results: resultsFor(entrants),
      cup,
      me: ME,
      newBestLap: true,
      newBestRace: !cupOn,
    };
  }

  return {
    screen,
    overlay,
    mode: role === '' ? null : role,
    settings: {
      name: me.name,
      pilot: me.pilot,
      autoAccel: 'auto',
      steerAssist: false,
      touchScheme: 'pad',
      musicVolume: 0.7,
      sfxVolume: 0.9,
      quality: 'auto',
      reducedMotion: q.get('calm') === '1',
      seenHowTo: q.get('seen') !== '0',
    },
    bests: { megacity: { lap: 47.318, race: 149.02 }, orbital: { lap: 58.077, race: 181.5 } },
    room,
    myPlayerId: role === '' ? null : ME,
    shareUrl: role === 'host' ? 'https://example.test/racing/?r=KQ7WM' : null,
    joinCode: q.get('code'),
    net: {
      state: netState,
      error: netState === 'failed' ? 'That race is full. Eight racers are already in.' : null,
      hostSilent: false,
      rttMs: role === 'guest' ? 48 : 0,
    },
    results,
    loadingText: screen === 'loading' ? (q.get('loading') ?? 'Building the track…') : null,
    toast: q.get('toast'),
    isTouch: q.get('touch') === '1',
    canControl: role === 'solo' || role === 'host',
  };
}
