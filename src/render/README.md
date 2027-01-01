# render

Everything drawn with Three.js: the renderer and its quality tiers, track mesh, scenery for each world, karts and pilots, effects, camera.

May import from `core`, and may read state types from `sim`. Never from `audio`, `input` or `ui`; only `game` wires these together.
