/** The eight pilots as a grid of faces, plus the name field: the "who am I" block of home, join and lobby. */
import { PILOTS } from '@/core/catalog';
import { PILOT_IDS, type PilotId } from '@/core/types';
import type { AppActions, AppState } from '@/core/app';
import { avatar } from './avatar';
import { nameField } from './controls';
import { el, setAttr, setText } from './dom';

const WEIGHT_LABEL = { light: 'Light', medium: 'Medium', heavy: 'Heavy' } as const;

export interface PilotPicker {
  el: HTMLElement;
  set(pilot: PilotId): void;
}

export function pilotPicker(onPick: (pilot: PilotId) => void): PilotPicker {
  const grid = el('div', 'nd-pilots');
  grid.setAttribute('role', 'radiogroup');
  grid.setAttribute('aria-label', 'Pilot');
  const buttons = PILOT_IDS.map((id) => {
    const b = el('button', 'nd-pilot', avatar(id));
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', PILOTS[id].name);
    b.addEventListener('click', () => onPick(id));
    grid.append(b);
    return b;
  });
  const name = el('b', 'nd-pilot-info__name');
  const weight = el('span', 'nd-pilot-info__class');
  const blurb = el('span', 'nd-pilot-info__blurb');
  const info = el('div', 'nd-pilot-info', name, weight, blurb);
  return {
    el: el('div', 'nd-pilot-picker', grid, info),
    set(pilot) {
      PILOT_IDS.forEach((id, i) =>
        setAttr(buttons[i] as HTMLElement, 'aria-checked', id === pilot ? 'true' : 'false'),
      );
      const p = PILOTS[pilot];
      setText(name, p.name);
      setText(weight, WEIGHT_LABEL[p.weight]);
      setText(blurb, p.blurb);
      info.style.setProperty('--pilot', p.color);
    },
  };
}

export interface ProfileBlock {
  el: HTMLElement;
  update(state: AppState): void;
}

/** Name field above the pilot grid, wired to setProfile. */
export function profileBlock(actions: AppActions): ProfileBlock {
  const name = nameField((value) => actions.setProfile({ name: value }));
  const picker = pilotPicker((pilot) => actions.setProfile({ pilot }));
  return {
    el: el('div', 'nd-profile', name.el, picker.el),
    update(state) {
      name.set(state.settings.name);
      picker.set(state.settings.pilot);
    },
  };
}
