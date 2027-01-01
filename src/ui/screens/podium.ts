/** End of a cup: the top three on the steps, everyone else listed beside them. */
import type { Entrant } from '@/core/net';
import { avatar, seatColor, setAvatar } from '../components/avatar';
import { keyedList } from '../components/diff';
import { button, el, setShown, setStyleVar, setText } from '../components/dom';
import { ordinal, sortStandings } from '../components/format';
import type { ViewFactory } from './types';

interface Parts {
  rank: HTMLElement;
  face: HTMLElement;
  name: HTMLElement;
  points: HTMLElement;
}

export const podiumScreen: ViewFactory = ({ actions, get }) => {
  const parts = new WeakMap<HTMLElement, Parts>();
  let me: string | null = null;

  function create(className: string): () => HTMLElement {
    return () => {
      const p: Parts = {
        rank: el('span', 'nd-stand__rank'),
        face: avatar('pix'),
        name: el('span', 'nd-stand__name'),
        points: el('span', 'nd-stand__points'),
      };
      const row = el('li', className, p.rank, p.face, p.name, p.points);
      parts.set(row, p);
      return row;
    };
  }
  function patch(offset: number): (row: HTMLElement, e: Entrant, index: number) => void {
    return (row, e, index) => {
      const p = parts.get(row);
      if (!p) return;
      const place = index + 1 + offset;
      row.dataset.place = String(place);
      row.classList.toggle('nd-stand--me', e.id === me);
      setStyleVar(row, '--seat', seatColor(e.seat));
      setText(p.rank, ordinal(place));
      setAvatar(p.face, e.pilot, e.seat);
      setText(p.name, e.name);
      setText(p.points, `${e.points} pts`);
    };
  }

  const steps = el('ol', 'nd-podium__steps');
  const rest = el('ol', 'nd-podium__rest');
  const top = keyedList<Entrant>(steps, (e) => e.id, create('nd-step'), patch(0));
  const others = keyedList<Entrant>(rest, (e) => e.id, create('nd-stand'), patch(3));

  const headline = el('p', 'nd-podium__headline');
  const next = button('Finish', 'primary', () => actions.advance());
  const leave = button('Leave', 'ghost', () =>
    get().mode === 'solo' ? actions.goHome() : actions.leaveRoom(),
  );
  const waiting = el('p', 'nd-waiting', el('span', 'nd-spinner'), el('span', '', 'Waiting for the host…'));

  const root = el(
    'section',
    'nd-screen nd-podium',
    el(
      'div',
      'nd-panel nd-podium__panel',
      el('header', 'nd-podium__head', el('h1', 'nd-heading', 'Nebula Cup'), headline),
      steps,
      rest,
      el('footer', 'nd-actions', leave, waiting, next),
    ),
  );

  return {
    el: root,
    update(state) {
      const cup = state.room?.cup ?? state.results?.cup ?? null;
      if (!cup) return;
      me = state.myPlayerId;
      const standings = sortStandings(cup.entrants);
      top.update(standings.slice(0, 3));
      others.update(standings.slice(3));
      const winner = standings[0];
      const myPlace = standings.findIndex((e) => e.id === me) + 1;
      setText(
        headline,
        !winner
          ? ''
          : winner.id === me
            ? 'You win the cup!'
            : myPlace > 0
              ? `${winner.name} wins! You finished ${ordinal(myPlace)}.`
              : `${winner.name} wins the cup!`,
      );
      setShown(next, state.canControl);
      setShown(waiting, !state.canControl);
      setShown(leave, state.mode !== 'solo');
    },
    primary: () => (next.hidden ? null : next),
  };
};
