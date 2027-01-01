/** Between cup races: everyone takes one upgrade, last place first. */
import { UPGRADES } from '@/core/catalog';
import type { AppState } from '@/core/app';
import type { DraftCard, DraftState, Entrant } from '@/core/net';
import { avatar, seatColor, setAvatar } from '../components/avatar';
import { keyedList } from '../components/diff';
import { art, button, el, setAttr, setShown, setStyleVar, setText } from '../components/dom';
import { draftPhase, secondsLeft } from '../components/format';
import { draftCardWorth } from '../components/moments';
import { UPGRADE_ICON } from '../components/icons';
import { TRACK_CARDS } from '../components/tracks';
import type { ViewFactory } from './types';

/** Design §6.8: a human gets 8 s per pick. Only used to estimate the countdown without a host clock. */
const PICK_SECONDS = 8;
/** No countdown is ever shown longer than this, even if a clock is badly off. */
const MAX_SHOWN_SECONDS = 30;

interface CardParts {
  name: HTMLElement;
  blurb: HTMLElement;
  icon: HTMLElement;
  owner: HTMLElement;
  ownerFace: HTMLElement;
  ownerName: HTMLElement;
  /** "You have this": shown on a free card the player already owns. */
  have: HTMLElement;
}
interface OrderParts {
  face: HTMLElement;
  name: HTMLElement;
  pick: HTMLElement;
}

export const draftScreen: ViewFactory = ({ actions, get }) => {
  const cardParts = new WeakMap<HTMLElement, CardParts>();
  const orderParts = new WeakMap<HTMLElement, OrderParts>();
  const title = el('h1', 'nd-heading', 'Upgrade draft');
  const sub = el('span', 'nd-draft__sub');
  const turnMain = el('span', 'nd-draft__turn-main');
  const turnNote = el('span', 'nd-draft__turn-note');
  const turn = el('p', 'nd-draft__turn', turnMain, turnNote);
  turn.setAttribute('role', 'status');
  const clock = el('span', 'nd-draft__clock');
  const grid = el('div', 'nd-draft__cards');
  const order = el('ol', 'nd-draft__order');
  const next = button('Continue', 'primary', () => actions.advance());
  const waiting = el('p', 'nd-waiting', el('span', 'nd-spinner'), el('span', '', 'Waiting for the host…'));

  let state: AppState = get();
  let entrants = new Map<string, Entrant>();
  let myTurn = false;
  /** What this player brought into this draft (upgrades of earlier races). */
  let owned: string[] = [];
  /** True when every free card would be wasted on this player: then none is held back. */
  let noChoice = false;

  const cards = keyedList<DraftCard>(
    grid,
    (_card, index) => String(index),
    () => {
      const p: CardParts = {
        icon: art('', 'nd-upgrade__icon'),
        name: el('b', 'nd-upgrade__name'),
        blurb: el('span', 'nd-upgrade__blurb'),
        ownerFace: avatar('pix'),
        ownerName: el('span', 'nd-upgrade__owner-name'),
        owner: el('span', 'nd-upgrade__owner'),
        have: el('span', 'nd-upgrade__have'),
      };
      p.owner.append(p.ownerFace, p.ownerName);
      const b = el('button', 'nd-upgrade', p.icon, p.name, p.blurb, p.owner, p.have);
      b.type = 'button';
      b.addEventListener('click', () => actions.pickUpgrade(Number(b.dataset.index)));
      cardParts.set(b, p);
      return b;
    },
    (row, card, index) => {
      const p = cardParts.get(row);
      if (!p) return;
      const b = row as HTMLButtonElement;
      const info = UPGRADES[card.upgrade];
      if (!info) return; // an upgrade this build does not know
      b.dataset.index = String(index);
      if (b.dataset.upgrade !== card.upgrade) {
        b.dataset.upgrade = card.upgrade;
        p.icon.innerHTML = UPGRADE_ICON[card.upgrade];
      }
      setText(p.name, info.name);
      setText(p.blurb, info.blurb);
      const owner = card.takenBy === null ? null : (entrants.get(card.takenBy) ?? null);
      const taken = card.takenBy !== null;
      b.classList.toggle('nd-upgrade--taken', taken);
      b.classList.toggle('nd-upgrade--mine', taken && card.takenBy === state.myPlayerId);
      // Upgrades stack, except the two that are switches: a second Launch Control or Spare Shield
      // would be a wasted pick, so the card says so and is not offered to its owner.
      const worth = taken ? 'new' : draftCardWorth(card.upgrade, owned);
      const wasted = worth === 'wasted' && !noChoice;
      b.classList.toggle('nd-upgrade--have', worth === 'wasted');
      // A plate lies over the foot of the card: the text ends above it.
      b.classList.toggle('nd-upgrade--plate', taken || worth !== 'new');
      setShown(p.have, worth !== 'new');
      setText(p.have, worth === 'wasted' ? 'You have this' : worth === 'more' ? 'You have one: stacks' : '');
      const disabled = taken || !myTurn || wasted;
      if (b.disabled !== disabled) b.disabled = disabled;
      setShown(p.owner, taken);
      if (owner) {
        setAvatar(p.ownerFace, owner.pilot, owner.seat);
        setText(p.ownerName, owner.name);
      } else if (taken) {
        setText(p.ownerName, 'Taken');
      }
    },
  );

  const picks = keyedList<string>(
    order,
    (id) => id,
    () => {
      const p: OrderParts = {
        face: avatar('pix'),
        name: el('span', 'nd-pick__name'),
        pick: el('span', 'nd-pick__what'),
      };
      const row = el('li', 'nd-pick', p.face, el('span', 'nd-pick__text', p.name, p.pick));
      orderParts.set(row, p);
      return row;
    },
    (row, id, index) => {
      const p = orderParts.get(row);
      const draft = state.room?.cup?.draft;
      if (!p || !draft) return;
      const entrant = entrants.get(id);
      const card = draft.cards.find((c) => c.takenBy === id);
      setAttr(row, 'data-state', index < draft.turn ? 'done' : index === draft.turn ? 'now' : 'later');
      row.classList.toggle('nd-pick--me', id === state.myPlayerId);
      if (entrant) {
        setAvatar(p.face, entrant.pilot, entrant.seat);
        setStyleVar(row, '--seat', seatColor(entrant.seat));
      }
      setText(p.name, entrant ? entrant.name : '—');
      setText(p.pick, card ? (UPGRADES[card.upgrade]?.name ?? '') : index === draft.turn ? 'Picking…' : '');
    },
  );

  // Without a host clock the countdown is timed from the moment this device first saw the pick begin.
  let seenKey = '';
  let seenAt = 0;
  function timeLeft(draft: DraftState): number {
    if (actions.hostNow) return secondsLeft(draft.deadline, actions.hostNow(), MAX_SHOWN_SECONDS);
    if (state.mode !== 'guest') return secondsLeft(draft.deadline, performance.now(), MAX_SHOWN_SECONDS);
    return secondsLeft(seenAt + PICK_SECONDS * 1000, performance.now(), PICK_SECONDS);
  }
  function tick(): void {
    const draft = state.room?.cup?.draft;
    const picker = draft ? entrants.get(draft.order[draft.turn] ?? '') : undefined;
    const show = draft !== undefined && draft !== null && picker !== undefined && picker.human;
    setShown(clock, show);
    if (show && draft) {
      const left = timeLeft(draft);
      setText(clock, String(left));
      clock.classList.toggle('nd-draft__clock--low', left <= 3);
    }
  }
  const timer = window.setInterval(tick, 200);

  const root = el(
    'section',
    'nd-screen nd-draft',
    el(
      'div',
      'nd-panel nd-draft__panel',
      el('header', 'nd-draft__head', el('div', 'nd-draft__titles', title, sub), turn, clock),
      grid,
      order,
      el('footer', 'nd-actions', waiting, next),
    ),
  );

  return {
    el: root,
    update(s) {
      state = s;
      const cup = s.room?.cup;
      const draft = cup?.draft;
      if (!cup || !draft) return;
      entrants = new Map(cup.entrants.map((e) => [e.id, e]));
      const key = `${draft.turn}:${draft.deadline}`;
      if (key !== seenKey) {
        seenKey = key;
        seenAt = performance.now();
      }
      const phase = draftPhase(draft, s.myPlayerId);
      myTurn = phase.kind === 'mine';
      // An upgrade is added to its owner the moment it is picked: what was picked in this draft is
      // not "already owned".
      const me = s.myPlayerId ? entrants.get(s.myPlayerId) : undefined;
      owned = me ? [...me.upgrades] : [];
      const mine = draft.cards.find((c) => c.takenBy === s.myPlayerId);
      if (mine && owned.includes(mine.upgrade)) owned.splice(owned.lastIndexOf(mine.upgrade), 1);
      const free = draft.cards.filter((c) => c.takenBy === null);
      noChoice = free.length > 0 && free.every((c) => draftCardWorth(c.upgrade, owned) === 'wasted');
      const ownedNames = owned.map((id) => UPGRADES[id as keyof typeof UPGRADES]?.name ?? '').filter(Boolean);
      root.dataset.phase = phase.kind;

      // While the draft is open the cup already points at the race about to be run.
      const nextTrack = cup.tracks[cup.raceIndex];
      setText(sub, nextTrack ? `Next: ${TRACK_CARDS[nextTrack].name}` : '');
      const picker = phase.picker ? entrants.get(phase.picker) : undefined;
      setText(
        turnMain,
        phase.kind === 'done'
          ? 'Everyone is upgraded!'
          : phase.kind === 'mine'
            ? 'Your pick! Tap a card.'
            : `${picker ? picker.name : 'Someone'} is picking…`,
      );
      const have = ownedNames.length > 0 ? `You have ${ownedNames.join(', ')}.` : '';
      const when =
        phase.kind !== 'waiting' || phase.picksBeforeMe <= 0
          ? ''
          : phase.picksBeforeMe === 1
            ? 'You are next.'
            : `Your turn in ${phase.picksBeforeMe} picks.`;
      setText(turnNote, [when, phase.kind === 'done' ? '' : have].filter(Boolean).join(' '));
      cards.update(draft.cards);
      picks.update(draft.order);
      tick();

      const done = phase.kind === 'done';
      setShown(next, done && s.canControl);
      setShown(waiting, done && !s.canControl);
    },
    primary: () => (next.hidden ? null : next),
    dispose: () => window.clearInterval(timer),
  };
};
