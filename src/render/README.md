# render

Everything drawn with Three.js. Imports only `core` (and `three`); `game` wires it to the rest.

## Layout

| Folder | What lives there |
|---|---|
| `index.ts` | `createRenderer(canvas, options)`: the one entry point (`GameRenderer` in `core/view.ts`). Never throws: without WebGL it returns a renderer that draws nothing. |
| `core/` | WebGL context, quality tiers and dynamic resolution (`quality.ts`), theme palettes, sky, bloom, the race scene and the menu scene, kart poses, name tags, disposal. |
| `track/` | The track generated from the ribbons: pure geometry builders (`ribbonGeometry.ts`, `featureGeometry.ts`, testable in Node), materials with the road shader, item boxes, moving hazards. |
| `camera/` | The camera rig (chase, look back, intro flyover, finish orbit, spectate) and the field-of-view rules. |
| `karts/`, `fx/`, `scenery/` | Plug-ins owned by other streams. The race scene calls `createKartVisual`, `createEffects`, `buildScenery`. |

## Rules the code follows

- **Local frame, always.** Geometry is placed with `pos + right·d + up·h` from the ribbon arrays or
  `track.frameAt()`. The camera's up is the smoothed up of the kart it follows. Even the lights are
  aimed along the camera's up, so a kart upside-down in a loop is lit like one on a flat street.
- **One merged mesh per material** for the static track (road, branch roads, lit body, neon, paint,
  boost pads, glass): seven draw calls whatever the track length. Item boxes and blob shadows are
  instanced. A 1 km track is about 15k triangles.
- **Neon** is unlit, `toneMapped: false`, with colours multiplied by `NEON_GAIN` (1.7). Anything
  brighter than 1 feeds the bloom on High (threshold 1.0) and simply clips to a saturated colour on
  Low and Medium. Effects and scenery that should glow can follow the same convention.
- **No coplanar faces.** Paint and pads sit on the road with polygon offset; a branch's road is
  pushed back in depth where it overlaps the main road; neon caps replace the top of a wall rather
  than lying on it.
- **Quality.** `auto` is Medium on desktop and Low on touch devices. The drawing buffer is
  CSS size × min(devicePixelRatio, 2) × scale, scale 0.5–1; on Low and in Auto the scale follows the
  measured frame time, and Auto drops a tier when half resolution is still slow. The tier in force
  at `loadRace` is the one passed to karts, effects and scenery; bloom and resolution switch live.
- **Sky.** The scenery's `sky` colours are used once its group has children; while a theme's
  scenery is still the empty placeholder, the theme palette's own sky is used so the three worlds
  look different from day one.

## What the plug-ins can rely on

- Karts: `object.position` and `object.quaternion` are set every frame from the interpolated pose
  (model space −Z forward, +Y up), then `update(kart, dt, world.time)` is called. On the menu pad
  `update` receives a stationary `KartState`.
- Effects: `createEffects(scene, quality, reducedMotion)` once per race; `handleEvents` gets every
  batch; `update` runs after the camera has moved.
- Scenery: `group` is added to the scene, `update(world.time, dt, camera)` runs every frame. The
  camera far plane is 2000 m and the sky dome sits at 900 m around the camera.
- Everything left in the scene is disposed (geometries, materials, textures) when the race ends.

## Camera modes

`chase` (6.5 m back, 2.6 m up in the kart frame, follows the velocity, field of view 70→82 on
boost, shake on hits unless `reducedMotion`), `lookBack`, `intro` (a 6 s flyover of the last half
lap that blends into the chase view; start it right after `loadRace`), `finish` (orbit), `spectate`
(the best-placed kart still racing). The mode set with `setCamera` survives `loadRace`. In portrait
the vertical field of view widens so the horizontal one stays at least 60°.

## Dev harness

`tools/render-preview/` draws a track with eight computer drivers and nothing else of the game.
Serve the repository root with Vite (`npx vite`) and open `/tools/render-preview/index.html`; the
query parameters are listed at the top of `main.ts`. `track=test` is a loop built to show every
surface and edge code, a shortcut and an upside-down section.

- `node e2e/render-shots.cjs [words]` saves pictures to `e2e/out/` for looking at.
- `node e2e/render-check.cjs` asserts pictures are drawn, budgets hold, GPU memory returns to its
  baseline after three races, a lost context comes back and resizing works.
