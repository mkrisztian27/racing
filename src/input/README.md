# input

Keyboard, gamepad, touch and tilt, all reduced to one input state.

May import from `core`, and may read state types from `sim`. Never from `render`, `audio` or `ui`; only `game` wires these together.
