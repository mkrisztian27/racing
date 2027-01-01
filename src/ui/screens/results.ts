/** After a race: the finishing order, times, and cup points when a cup is running. */
import type { AppState } from '@/core/app';
import type { RaceResult } from '@/core/sim';
import { avatar, seatColor, setAvatar } from '../components/avatar';
import { keyedList } from '../components/diff';
import { art, button, el, setShown, setStyleVar, setText } from '../components/dom';
import { fastestLapEntrant, formatTime, ordinal, pointsForRank } from '../components/format';
import { ICON } from '../components/icons';
import { TRACK_CARDS } from '../components/tracks';
import type { ViewFactory } from './types';

interface RowParts {
  rank: HTMLElement;
  face: HTMLElement;
  name: HTMLElement;
  lap: HTMLElement;
  time: HTMLElement;
  gained: HTMLElement;
  total: HTMLElement;
}

const parts = new WeakMap<HTMLElement, RowParts>();

function createRow(result: RaceResult): HTMLElement {
  const p: RowParts = {
    rank: el('span', 'nd-result__rank'),
    face: avatar(result.pilot, result.seat),
    name: el('span', 'nd-result__name'),
    lap: art(ICON.bolt, 'nd-result__lap'),
    time: el('span', 'nd-result__time'),
    gained: el('span', 'nd-result__gained'),
    total: el('span', 'nd-result__total'),
  };
  p.lap.setAttribute('aria-hidden', 'false');
  p.lap.setAttribute('role', 'img');
  p.lap.setAttribute('aria-label', 'Fastest lap');
  const row = el('li', 'nd-result', p.rank, p.face, p.name, p.lap, p.time, p.gained, p.total);
  parts.set(row, p);
  return row;
}

export const resultsScreen: ViewFactory = ({ actions, get }) => {
  const title = el('h1', 'nd-heading');
  const sub = el('span', 'nd-results__sub');
  const bestLap = el('span', 'nd-tag');
  const bestRace = el('span', 'nd-tag');
  const list = el('ol', 'nd-results__list');

  let state: AppState = get();
  const rows = keyedList<RaceResult>(
    list,
    (r) => r.entrant || `kart:${r.kart}`,
    createRow,
    (row, r) => {
      const p = parts.get(row);
      const results = state.results;
      if (!p || !results) return;
      const cup = results.cup;
      row.classList.toggle('nd-result--me', results.me !== '' && r.entrant === results.me);
      row.classList.toggle('nd-result--cpu', !r.human);
      row.dataset.rank = String(r.rank);
      setStyleVar(row, '--seat', seatColor(r.seat));
      setText(p.rank, ordinal(r.rank));
      setAvatar(p.face, r.pilot, r.seat);
      setText(p.name, r.name);
      setShown(p.lap, fastest === r.entrant);
      // Still racing when the race ended: an estimate from the distance left, marked as one.
      const estimate = r.finished ? undefined : results.estimates?.[r.kart];
      const racing = estimate !== undefined && Number.isFinite(estimate) && estimate >= 0;
      const estimated = racing && estimate > 0;
      setText(
        p.time,
        r.finished
          ? formatTime(r.time)
          : estimated
            ? `~${formatTime(estimate).slice(0, -2)}`
            : racing
              ? 'Still racing'
              : 'Did not finish',
      );
      p.time.classList.toggle('nd-result__time--estimated', racing);
      if (estimated) p.time.title = 'Estimated: still racing when the race ended';
      else p.time.removeAttribute('title');
      setShown(p.gained, cup !== null);
      setShown(p.total, cup !== null);
      if (cup) {
        const entrant = cup.entrants.find((e) => e.id === r.entrant);
        setText(p.gained, `+${pointsForRank(r.rank)}`);
        setText(p.total, entrant ? `${entrant.points} pts` : '');
      }
    },
  );
  let fastest: string | null = null;

  const nextLabel = el('span', '');
  const next = button(nextLabel, 'primary', () => actions.advance());
  const again = button([art(ICON.flag), el('span', '', 'Race again')], 'primary', () => {
    // Back to the lobby (or solo setup) and straight into a new race with the same settings.
    actions.advance();
    actions.startRace();
  });
  const backLabel = el('span', '');
  const back = button(backLabel, 'plain', () => actions.advance());
  const leaveLabel = el('span', '');
  const leave = button(leaveLabel, 'ghost', () =>
    get().mode === 'solo' ? actions.goHome() : actions.leaveRoom(),
  );
  const waiting = el('p', 'nd-waiting', el('span', 'nd-spinner'), el('span', '', 'Waiting for the host…'));

  const root = el(
    'section',
    'nd-screen nd-results',
    el(
      'div',
      'nd-panel nd-results__panel',
      el(
        'header',
        'nd-results__head',
        el('div', 'nd-results__titles', title, sub),
        el('div', 'nd-results__badges', bestLap, bestRace),
      ),
      list,
      el('footer', 'nd-actions', leave, waiting, back, again, next),
    ),
  );

  return {
    el: root,
    update(s) {
      state = s;
      const results = s.results;
      if (!results) return;
      const cup = results.cup;
      root.classList.toggle('nd-results--cup', cup !== null);
      setText(title, TRACK_CARDS[results.trackId].name);
      setText(
        sub,
        cup
          ? `Nebula Cup · race ${Math.min(cup.raceIndex + 1, cup.tracks.length)} of ${cup.tracks.length}`
          : 'Race results',
      );
      // My own best lap of this race, in gold when it beats everything this device has seen here.
      const mine = results.results.find((r) => r.entrant !== '' && r.entrant === results.me);
      const lap = mine && mine.bestLap > 0 ? formatTime(mine.bestLap) : '';
      setText(bestLap, results.newBestLap ? `New best lap! ${lap}` : `Your best lap ${lap}`);
      bestLap.classList.toggle('nd-tag--gold', results.newBestLap);
      setShown(bestLap, results.newBestLap || lap !== '');
      // The time to beat on this track at this speed: in gold when it was just set.
      const time = results.bestTime ? formatTime(results.bestTime) : '';
      setText(bestRace, results.newBestRace ? 'New best time!' : `Best time ${time}`);
      bestRace.classList.toggle('nd-tag--gold', results.newBestRace);
      setShown(bestRace, results.newBestRace || time !== '');
      fastest = fastestLapEntrant(results.results);
      rows.update([...results.results].sort((a, b) => a.rank - b.rank));

      const solo = s.mode === 'solo';
      const control = s.canControl;
      const lastCupRace = cup !== null && (cup.finished || cup.raceIndex >= cup.tracks.length - 1);
      setShown(next, control && cup !== null);
      setText(nextLabel, lastCupRace ? 'To the podium' : 'Pick upgrades');
      setShown(again, control && cup === null);
      setShown(back, control && cup === null);
      setText(backLabel, solo ? 'Change track' : 'Back to lobby');
      setShown(waiting, !control);
      setText(leaveLabel, solo ? (cup ? 'Quit cup' : 'Home') : 'Leave');
    },
    primary: () => (!next.hidden ? next : !again.hidden ? again : null),
  };
};
