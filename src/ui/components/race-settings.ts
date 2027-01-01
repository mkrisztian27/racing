/** Mode, track, speed and CPU level: the same block on the solo setup screen and in the lobby. */
import type { AppActions, AppState } from '@/core/app';
import { TRACK_IDS, type CpuLevel, type TrackId } from '@/core/types';
import { field, segmented } from './controls';
import { art, el, setAttr, setShown, setText } from './dom';
import { formatTime } from './format';
import { TRACK_ART } from './icons';
import { CPU_CHOICES, MODE_CHOICES, SPEED_CHOICES, TRACK_CARDS } from './tracks';

export interface RaceSettingsForm {
  el: HTMLElement;
  update(state: AppState): void;
}

interface TrackCard {
  button: HTMLButtonElement;
  order: HTMLElement;
  best: HTMLElement;
}

function trackCard(id: TrackId, onPick: (id: TrackId) => void): TrackCard {
  const info = TRACK_CARDS[id];
  const pips = el('span', 'nd-track__pips');
  pips.setAttribute('aria-label', info.difficultyLabel);
  for (let i = 1; i <= 3; i++) pips.append(el('i', i <= info.difficulty ? 'on' : ''));
  const order = el('span', 'nd-track__order');
  const best = el('span', 'nd-track__best');
  const body = el(
    'span',
    'nd-track__body',
    el('b', 'nd-track__name', info.name),
    el('span', 'nd-track__blurb', info.blurb),
    el('span', 'nd-track__meta', pips, el('span', 'nd-track__level', info.difficultyLabel), best),
  );
  const b = el('button', 'nd-track', art(TRACK_ART[id], 'nd-track__art'), order, body);
  b.type = 'button';
  b.setAttribute('role', 'radio');
  b.dataset.difficulty = String(info.difficulty);
  b.addEventListener('click', () => onPick(id));
  return { button: b, order, best };
}

export function raceSettingsForm(actions: AppActions, options: { withFill: boolean }): RaceSettingsForm {
  const mode = segmented('Mode', MODE_CHOICES, (value) => actions.setRaceSettings({ mode: value }));
  const speed = segmented('Speed', SPEED_CHOICES, (value) => actions.setRaceSettings({ speed: value }));
  // In the lobby "no computer drivers" is simply one more level: None / Easy / Normal / Hard.
  const cpu = options.withFill
    ? segmented<CpuLevel | 'none'>(
        'Computer drivers',
        [{ value: 'none', label: 'None' }, ...CPU_CHOICES],
        (value) =>
          actions.setRaceSettings(value === 'none' ? { fillCpu: false } : { cpu: value, fillCpu: true }),
      )
    : segmented<CpuLevel | 'none'>('Computer drivers', CPU_CHOICES, (value) => {
        if (value !== 'none') actions.setRaceSettings({ cpu: value });
      });

  const cards = TRACK_IDS.map((id) => trackCard(id, (track) => actions.setRaceSettings({ track })));
  const tracks = el('div', 'nd-tracks', ...cards.map((c) => c.button));
  tracks.setAttribute('role', 'radiogroup');
  tracks.setAttribute('aria-label', 'Track');
  const cupNote = el('p', 'nd-tracks__note', 'Three races, with an upgrade pick between them.');

  const root = el(
    'div',
    'nd-race-form',
    el('div', 'nd-race-form__tracks', tracks, cupNote),
    el(
      'div',
      'nd-race-form__options',
      field('Mode', mode.el),
      field('Speed', speed.el),
      field(options.withFill ? 'CPUs' : 'CPU level', cpu.el),
    ),
  );

  return {
    el: root,
    update(state) {
      const settings = state.room?.settings;
      if (!settings) return;
      const editable = state.canControl;
      const cup = settings.mode === 'cup';
      const cupOrder = state.room?.cup?.tracks ?? TRACK_IDS;
      mode.set(settings.mode, editable);
      speed.set(settings.speed, editable);
      cpu.set(options.withFill && !settings.fillCpu ? 'none' : settings.cpu, editable);
      root.classList.toggle('nd-race-form--readonly', !editable);
      tracks.classList.toggle('nd-tracks--cup', cup);
      setShown(cupNote, cup);
      TRACK_IDS.forEach((id, i) => {
        const card = cards[i] as TrackCard;
        // In a cup every track is raced, in order; the cards become a running order instead of a choice.
        setAttr(card.button, 'aria-checked', cup || settings.track === id ? 'true' : 'false');
        const disabled = !editable || cup;
        if (card.button.disabled !== disabled) card.button.disabled = disabled;
        setText(card.order, cup ? String(cupOrder.indexOf(id) + 1) : '');
        const best = state.bests[id];
        setText(card.best, best && best.lap > 0 ? `Best lap ${formatTime(best.lap)}` : '');
      });
    },
  };
}
