# audio

Sound made with Web Audio, no audio files: engine, effects, music.

May import from `core`, and may read state types from `sim`. Never from `render`, `input` or `ui`; only `game` wires these together.
