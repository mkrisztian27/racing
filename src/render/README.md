# render

Everything drawn with Three.js. Imports only `core` (and `three`); `game` wires it to the rest.

## Layout

| Folder | What lives there |
|---|---|
| `index.ts` | `createRenderer(canvas, options)`: the one entry point (`GameRenderer` in `core/view.ts`). Never throws: without WebGL it returns a renderer that draws nothing. |
| `core/` | WebGL context (`renderer.ts`), quality tiers and dynamic resolution (`quality.ts`), theme palettes, the race scene and the menu scene, kart poses, name tags, disposal. |
| `post/` | The screen effects: everything that happens to the picture after the scene is drawn (its own README). |
| `sky/` | The painted sky of each world and of the home screen. |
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
  brighter than 1 feeds the glow on Medium and High (threshold 1.0, soft knee) and gets a hot core
  from the tone curve; on Low it simply clips to a saturated colour. Effects and scenery that
  should glow follow the same convention.
- **No coplanar faces.** Paint and pads sit on the road with polygon offset; a branch's road is
  pushed back in depth where it overlaps the main road; neon caps replace the top of a wall rather
  than lying on it.
- **Sky.** `createThemeSky` paints each world's far background once into a cube map (gradient,
  clouds, nebulae, galaxy, stars, aurora, horizon glow, lightning). The scenery owns celestial
  bodies and everything with parallax near the track, so `SKY_LOOKS` in `raceScene.ts` leaves out
  what would be drawn twice: megacity has no painted moons, searchlights, skyline or street
  lights; orbital no painted sun or lens flares (never two suns); alien no painted moon, spores,
  hills or pools. Fog and the clear colour are the painting's horizon (`sky.horizon`), and the
  same colours are what the road mirrors.

## How the picture is built

1. **Scene.** Sky (render order −20 … −18, depth test off), then the opaque world, then the
   transparent things. On Medium and High it is drawn into a linear half-float buffer (8-bit
   sRGB where half float cannot be rendered to), multisampled ×4 on High and ×2 on a desktop's
   Medium; on Low straight to the screen.
2. **Screen effects** (`post/`, Medium and High): bright pass, a small glow pyramid, streaks on
   High, and one composite pass with the boost blur and colour split, the hit's loss of colour,
   the warp, tone mapping, the world's colour grade, vignette and dither. Low draws one blended
   quad instead (vignette, warp rim) and tone maps in the renderer, with a lower exposure per
   world (`DIRECT_EXPOSURE`) standing in for the grade.
3. The renderer feeds the chain every frame from the kart the camera rides behind (`boost`,
   `speed`, `warp`; nothing during the flyover or the orbit behind the results),
   pulses `hit` when the local kart is hit, and sets the grade per race (`menu` on the home
   screen). Speed lines and the white flash are the effects module's own overlay: the chain is
   built with `speedLines: false` and its flash is never pulsed.

| | Low | Medium | High |
|---|---|---|---|
| Scene buffer | none | half float, ×2 MSAA on desktop | half float, ×4 MSAA |
| Full-screen passes | 1 (blended quad, no texture) | 6 | 12 |
| Glow | none (neon clips) | quarter resolution, 3 levels | half resolution, 5 levels, streaks |
| Boost blur / colour split | no | 4 fetches | 8 fetches, faint split at the edges always |
| Colour grade | exposure only | yes | yes |
| Sky cube map | 256² | 512² | 1024² |
| Sky layers | fewer stars, 1 aurora curtain, 1 cloud fetch | 2 and 2 | 3 and 3, sun and star spikes |

- **Quality policy** (`quality.ts`). The drawing buffer is CSS size × min(devicePixelRatio, 2) ×
  scale, scale 0.5–1. `auto` starts every device, phones included, on Medium and measures only
  while a race is on screen: too slow and the scale gives first (steps sized to the shortfall,
  half a second apart); still too slow at half resolution for 1.5 s and the tier drops to Low —
  about four seconds of stutter in all, once per page session. A desktop at full resolution
  with no slow frames and little main-thread work for ten seconds steps up to High once; if High
  does not hold it goes straight back to Medium and stays. The tier and scale a device settled
  on carry over to the next race. A tier picked in Settings is never changed; only Low lets its
  scale follow the frame time.
- **A tier change in the middle of a race** resizes or rebuilds the chain's buffers and nothing
  else: the scene is not rebuilt. Karts, effects, scenery, track materials and the sky keep the
  tier that was in force at `loadRace` until the next race. Both program variants of every
  material (screen and buffer) are compiled at load where the tier may change, so a drop to Low
  does not compile anything but one small quad.
- **Robustness.** If the chain cannot be built or throws while drawing, the renderer logs once and
  draws straight to the screen from then on. After a restored WebGL context the sky is painted
  again (`SceneContent.restore`) and the chain builds new buffers on the next frame.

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
  wears the stripes of a kerb along the crossing (`wallMarks` in `geometry.ts`) at very nearly its
  full height, because the simulation's wall is as solid there as anywhere; the buses hop over it
  (`busHop` in `hazards.ts`).
- **Gates**: each leaf ends a metre short of the centre line, where a kart in the middle gets past.
  Two gates on one spot are drawn as one door (`gateDoors`) whose leaves do meet.
- **Name tags** keep between 3.4 % and 5.5 % of the screen height (`tagScale`), sit on a dark
  pill, and fade out where they would cover the HUD (`tagOpacityAt`).

## The kart is the hero

The player looks at their own kart from behind for the whole race, so the karts, the effects and
the screen effects are tuned together around it:

- **One owner for everything on a kart.** The model (`karts/`) draws what is part of the machine:
  one flame per nozzle (on a boost the longer boost flame takes the cruising flame's place), tail
  lamps, the shield bubble, the held item over the pilot. The effects layer (`fx/`) draws what
  leaves the kart: drift sparks and marks, boost sparks and the flame's pool of light on the road,
  slipstream and warp streaks, rings on the road, bursts. Nothing is drawn by both. Warp Drive adds
  nothing to the model: thin streaks start behind its rear face, so the kart keeps its colours.
- **Rivals never hide it.** `core/kartLayer.ts` thins out (screen-door discard, so it works on Low)
  any rival whose middle is less than 3.6 m in front of the camera (15 % left at 2.2 m, gone under
  0.9 m) and any nearer rival whose box overlaps the followed kart on the screen (25 % left); its
  shadow and name tag fade with it. `KartVisual.setFade()` is the hook.
- **The boost flame is hot on every tier.** The chase camera looks straight up the flame, so on
  Medium and High a small bright heart sits in each nozzle and feeds the glow pass; the flame is
  tilted 12° down to lay a streak on the road and swells for 0.15 s at ignition. Low keeps its halo.
- **Nothing buries it.** Kart paint is held under the glow threshold (only neon strips and the
  heart of the boost flame feed the glow), the chain adds no glow of its own on a boost, effect
  sprites are capped at a fifth of their distance from the camera and stay a hair under the
  threshold, debris shrinks within 7 m of the lens, and hit and pickup bursts sit above the kart.
- **Speed** is told by the flame's length, the camera's pull-back and wider view, the blur at the
  screen's edge and the speed lines: short tinted dashes in the outer third of the screen, only
  on a boost or above 90 % of the kart's top speed, deeper in colour on the station's pale deck.
- **Drift charge** is blue, then yellow, then pink: a sparkle at both rear corners of every kart.
- **Low has no glow pass**, so the few things whose glow carries the look get one soft halo each:
  nozzle flames and tail lamps (an eight-faced ball in the kart's glow mesh, built on Low only),
  drift sparks and item boxes (one sprite each in the effects batch). No extra draw calls; about
  50 triangles per kart and two per box in view.
- `node e2e/fx-moments.cjs [world] [quality=] [size=]` stages these moments (pack, boost, the
  three drift charges, hit, pickup, shield, the dark places) on the real renderer and saves a
  contact sheet per world.

## What the plug-ins can rely on

- Karts: `object.position` and `object.quaternion` are set every frame from the interpolated pose
  (model space −Z forward, +Y up), then `update(kart, dt, world.time)` is called. On the menu pad
  `update` receives a stationary `KartState`.
- Effects: `createEffects(scene, quality, reducedMotion)` once per race; `handleEvents` gets every
  batch; `update` runs after the camera has moved.
- Scenery: `group` is added to the scene, `update(world.time, dt, camera)` runs every frame. The
  camera far plane is 2000 m. The painted sky has no distance: it is drawn first with the depth
  test off at render orders −20 to −18, so a planet or a sun of the scenery only needs a render
  order above that (they use −9 and up) or a transparent material. `Scenery.sky.fogDensity` is
  still read (times a per-world factor in `SKY_LOOKS`); its colours are not, the fog is the
  painted horizon.
- Everything left in the scene is disposed (geometries, materials, textures) when the race ends.

## Camera modes

`chase` (4.2 m back, 1.9 m up in the kart frame for a medium kart, 6 % nearer a light one and 15 %
farther from a heavy one (`chaseOffset`), looking at a point 8 m ahead and 0.35 m above the
road: the player's kart fills about a fifth of a laptop's width and the horizon lies 40% down the
picture; it follows the velocity, pulls back 0.45 m and widens the field of view 62→69 on a boost,
shakes on hits unless `reducedMotion`; it stays at least 1.6 m above the road under it and 0.45 m
inside a wall, fading that out as the kart leaves the ground, and swings round at most 3.4 rad/s),
`lookBack`, `intro` (a 6 s flyover of the last half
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
- `node e2e/render-check.cjs` asserts pictures are drawn, budgets and pass counts hold, GPU memory
  returns to its baseline after three races on every tier, a lost context comes back with its
  effects, the 8-bit and no-chain fallbacks draw, and resizing works.
- `node e2e/post-look.cjs <spots|tiers|sky|fx|menu|finish|hdr|context|switch> [track] [quality=]` saves
  pictures of the whole picture (sky, scenery, screen effects) for looking at: the dark places,
  the three tiers side by side, boost / hit / warp with and without reduced motion, the fallbacks,
  a lost context, a tier switched in the middle of a race. The preview takes `hdr=0`, `post=0`
  and `lowglow=1`, and `window.__rp` offers `post()`, `fx(...)`, `setOptions(...)`, `showMenu()`.
