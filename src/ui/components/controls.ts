/** Form controls shared by the screens: segmented choice, switch, slider, name field. */
import { cleanName, MAX_NAME_LENGTH } from '@/core/catalog';
import { el, setAttr, setText } from './dom';

export interface Choice<T extends string> {
  value: T;
  label: string;
}

export interface Segmented<T extends string> {
  el: HTMLElement;
  /** `editable` false shows the current choice read-only (guests in the lobby). */
  set(value: T, editable?: boolean): void;
}

/** A row of buttons of which one is on. Built once; `set` only flips attributes. */
export function segmented<T extends string>(
  label: string,
  choices: readonly Choice<T>[],
  onChange: (value: T) => void,
): Segmented<T> {
  const group = el('div', 'nd-seg');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', label);
  const buttons = choices.map((choice) => {
    const b = el('button', 'nd-seg__opt', choice.label);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => onChange(choice.value));
    group.append(b);
    return b;
  });
  return {
    el: group,
    set(value, editable = true) {
      choices.forEach((choice, i) => {
        const b = buttons[i] as HTMLButtonElement;
        const on = choice.value === value;
        setAttr(b, 'aria-checked', on ? 'true' : 'false');
        // A read-only group keeps its chosen option readable and takes the others out of reach.
        const disabled = !editable;
        if (b.disabled !== disabled) b.disabled = disabled;
      });
      group.classList.toggle('nd-seg--readonly', !editable);
    },
  };
}

export interface Toggle {
  el: HTMLButtonElement;
  set(on: boolean, editable?: boolean): void;
}

export function toggle(label: string, onChange: (on: boolean) => void): Toggle {
  const b = el('button', 'nd-switch', el('span', 'nd-switch__knob'));
  b.type = 'button';
  b.setAttribute('role', 'switch');
  b.setAttribute('aria-label', label);
  b.addEventListener('click', () => onChange(b.getAttribute('aria-checked') !== 'true'));
  return {
    el: b,
    set(on, editable = true) {
      setAttr(b, 'aria-checked', on ? 'true' : 'false');
      if (b.disabled === editable) b.disabled = !editable;
    },
  };
}

export interface Slider {
  el: HTMLInputElement;
  /** value in 0..1 */
  set(value: number): void;
}

export function slider(label: string, onChange: (value: number) => void): Slider {
  const input = el('input', 'nd-slider');
  input.type = 'range';
  input.min = '0';
  input.max = '100';
  input.step = '5';
  input.setAttribute('aria-label', label);
  const paint = (): void => input.style.setProperty('--fill', `${input.value}%`);
  input.addEventListener('input', () => {
    paint();
    onChange(Number(input.value) / 100);
  });
  return {
    el: input,
    set(value) {
      const text = String(Math.round(value * 100));
      // Leave the thumb alone while it is being dragged: the store echoes our own changes back.
      if (input.value !== text && document.activeElement !== input) input.value = text;
      paint();
    },
  };
}

export interface NameField {
  el: HTMLInputElement;
  set(name: string): void;
}

/**
 * The player's name. Commits on Enter and when focus leaves; while the player is typing the
 * field is never written to, whatever the store says.
 */
export function nameField(onCommit: (name: string) => void): NameField {
  const input = el('input', 'nd-input');
  input.type = 'text';
  input.maxLength = MAX_NAME_LENGTH;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('autocapitalize', 'words');
  input.setAttribute('autocorrect', 'off');
  input.setAttribute('enterkeyhint', 'done');
  input.setAttribute('aria-label', 'Your name');
  input.placeholder = 'Your name';
  let stored = '';
  const commit = (): void => {
    const name = cleanName(input.value);
    if (name === '') {
      input.value = stored; // an empty name is not a name: put the old one back
    } else if (name !== stored) {
      stored = name;
      input.value = name;
      onCommit(name);
    } else {
      input.value = name;
    }
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      input.blur();
    }
    event.stopPropagation(); // typing never triggers screen shortcuts
  });
  return {
    el: input,
    set(name) {
      stored = name;
      if (document.activeElement !== input && input.value !== name) input.value = name;
    },
  };
}

/** "Label ........ control" */
export function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  const text = el('span', 'nd-field__label', label);
  const row = el('div', 'nd-field', text, control);
  if (hint) {
    const small = el('small', 'nd-field__hint');
    setText(small, hint);
    text.append(small);
  }
  return row;
}
