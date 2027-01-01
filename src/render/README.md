# render

Everything drawn with Three.js. Imports only `core` (and `three`); `game` wires it to the rest.

## Layout

| Folder | What lives there |
|---|---|
| `index.ts` | `createRenderer(canvas, options)`: the one entry point (`GameRenderer` in `core/view.ts`). Never throws: without WebGL it returns a renderer that draws nothing. |
| `core/` | WebGL context, quality tiers and dynamic resolution (`quality.ts`), theme palettes, sky, bloom, the race scene and the menu scene, kart poses, name tags, disposal. |
| `track/` | The track generated from the ribbons: pure geometry builders (`ribbonGeometry.ts`, `featureGeometry.ts`, `looks.ts`, testable in Node), materials with the road shader, item boxes, moving hazards. |
| `camera/` | The camera rig (chase, look back, intro flyover, finish orbit, spectate) and the field-of-view rules. |
| `karts/`, `fx/`, `scenery/` | Plug-ins owned by other streams. The race scene calls `createKartVisual`, `createEffects`, `buildScenery`. |

## Rules the code follows

- **Local frame, always.** Geometry is placed with `pos + right·d + up·h` from the ribbon arrays or
  `track.frameAt()`. The camera's up is the smoothed up of the kart it follows. Even the lights are
  aimed along the camera's up, so a kart upside-down in a loop is lit like one on a flat street.
- **One merged mesh per material** for the static track (road, branch roads, lit body, neon, paint,
  boost pads, glass): seven draw calls whatever the track length. Item boxes, blob shadows and
  every moving hazard are instanced. The real tracks are 20–30k triangles.
- **The nearest sample decides.** The simulation reads edge and surface codes from the nearest
  ribbon sample, so a gap, a wall opening or a tunnel begins half a step before its first flagged
  sample. `RibbonReader` inserts a cross-section halfway between two samples that differ and gives
  each span the codes of the sample it is nearest to: the drawn edge of a gap is the edge a kart
  falls off, to the centimetre.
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

## What the track draws by itself

- **Gaps**: the slab is cut with an end face and a bright line across the lip and the landing.
- **Tunnels** (`SURF_TUNNEL`): a shell with light strips and ribs, and a portal (pylons, lintel,
  neon outline) at both ends. A stretch of a shortcut that is still merging with the main road
  (one edge is `EDGE_JUNCTION`) gets no shell: it would stand across the main road.
- **Glass tubes** (`SURF_GLASS`): hoops every 10 m and a solid collar at both ends.
- **Shortcuts**: from `track.main.links`: arrows on the road sweeping toward the opening and a
  chevron board on a tall post where the roads part; the road's glowing edge line stops across
  the mouth.
- **Feature looks** (`looks.ts` maps the free-form `look` string; unknown looks get a generic
  shape): `hoverBus` a bus with lit windows, `cargo-drone` a crate under four rotors,
  `colossusTail` a spiked club with the tail arching away overhead, `mushroomStem` a thick stem
  with a glowing collar and a cap, gates a striped door per half that drops shut and lifts clear
  over the camera, geysers a stone vent with a wisp of steam that swells into the column.
  Models are built for a collision radius of 1 and scaled by the feature's radius.
- **Cross-traffic** (`sweeper` with `motion: 'cross'` reaching past the road edge): the wall
  drops to a striped 0.4 m kerb along the crossing (`wallMarks` in `geometry.ts`); the
  simulation's wall is unchanged.
- **Name tags** keep between 2.2 % and 5 % of the screen height (`tagScale`).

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
boost, shake on hits unless `reducedMotion`; it stays at least 1.6 m above the road under it and
0.45 m inside a wall, fading that out as the kart leaves the ground, and swings round at most
3.4 rad/s), `lookBack`, `intro` (a 6 s flyover of the last half
lap that blends into the chase view; start it right after `loadRace`), `finish` (orbit), `spectate`
(the best-placed kart still racing). The mode set with `setCamera` survives `loadRace`. In portrait
the vertical field of view widens so the horizontal one stays at least 60°.

## Dev harness

`tools/render-preview/` draws a track with eight computer drivers and nothing else of the game.
Serve the repository root with Vite (`npx vite`) and open `/tools/render-preview/index.html`; the
query parameters are listed at the top of `main.ts`. `track=test` is a loop built to show every
surface and edge code, a shortcut and an upside-down section.

`rail=1` puts the followed kart on rails down the centre line, so a picture of "the road at s"
does not depend on anyone's driving; `window.__rp` then offers `railTo(s, d, ribbon)`,
`photo(...)` (a fixed camera), `intro(seconds)`, `cameraInfo()` and `layout()`.

- `node e2e/render-shots.cjs [words]` saves pictures to `e2e/out/` for looking at.
- `node e2e/render-real-tracks.cjs [track] [lap|branch|wide|low|intro|budget]` photographs the
  three real tracks every 70 m, their shortcuts, set pieces, flyover and finish orbit, builds
  contact sheets, and checks the camera and the draw-call and triangle budgets.
- `node e2e/render-check.cjs` asserts pictures are drawn, budgets hold, GPU memory returns to its
  baseline after three races, a lost context comes back and resizing works.
