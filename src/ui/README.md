# ui

The DOM layer above the canvas: screens, HUD, touch controls, sharing and the QR code. Plain DOM and CSS, no framework.

May import from `core`, and may read state types from `sim`. Never from `render`, `audio` or `input`; only `game` wires these together.
