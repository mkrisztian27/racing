# menu

The 3D picture behind the home screen, the setup screen and the lobby. `core/menuScene.ts` is
the entry point the renderer uses; everything else is here.

| File         | What it does                                                                                                                                                                                                                              |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`   | `createMenuScene(lineup, quality, renderer, reducedMotion)`. The stage is shared per renderer: a new line-up takes it over from the scene before and only the karts that changed are rebuilt. It is freed when a race replaces the menus. |
| `stage.ts`   | The scene: sky, planet, deck, pads, the line-up, the karts on the circuit, the drones, the camera.                                                                                                                                        |
| `layout.ts`  | Pure numbers: where the racers stand on the screen for each menu layout, where the camera stands for that, the seats of the line-up.                                                                                                      |
| `deck.ts`    | The launch deck as two merged meshes (lit parts, lights and holograms), built with the karts' `GeoBuilder`.                                                                                                                               |
| `surface.ts` | The deck's cartoon material: the karts' shading without the rim light on the floor, darker toward the back.                                                                                                                               |
| `lights.ts`  | One unlit material for all lights that move: running lights, beacons, the start lights' countdown, the chequered hologram, the sweep over the plating.                                                                                    |
| `circuit.ts` | The loop behind the deck, sampled once into flat arrays.                                                                                                                                                                                  |
| `planet.ts`  | The ringed planet on one card, worked out per pixel.                                                                                                                                                                                      |
| `pads.ts`    | Shadow and seat-coloured ring under every racer, one instanced draw call.                                                                                                                                                                 |
| `tags.ts`    | Name tags in the lobby: one small canvas, one draw call, redrawn only when a name or a seat changes.                                                                                                                                      |

## What is in the picture

The deck with its light channels, the start gantry (neon along the beam, start lights that count
down, a chequered hologram), fuel pods in the far left corner, the control booth, crates and
cones on the right. Behind it a skyline of megacity towers with lit floors on a platform of its
own; the circuit, a road 8 m wide between two low walls of light (cyan and magenta) with running
arrows and arches of light, crossing the sky above the menus, swooping down past the right edge
and diving under the deck's back edge; the ring station turning slowly high on the left and the
ringed planet on the right; karts racing on the road and cargo drones drifting past.

## Where the racers stand

The menus lie on top, so the racers go where the menus leave room (`heroFraming` and
`lobbyFraming` in `layout.ts`). Every pilot is measured (`MenuStage.measure`: deck to the top of
its horns or antennae) and the whole figure, ring included, is fitted into that room: nothing is
cut by a card or by the edge of the screen.

The room is **marked** by the screen, **told** by the menus or **assumed**:

- **Home**: the screen keeps an empty box for the racer, `[data-nd-hero-slot]` (`src/ui/screens/home.ts`,
  laid out in `home.css`). The stage looks for it twice a second and whenever the window or the
  line-up changes (`MenuStage.lookForSlot`, `slotRoom`), and fits the hero into it. Two columns
  (laptops, sideways phones): under the racer card, down to the edge of the window. One column
  (upright phones and tablets): between the title and the card. A box lower than 48 px: nobody
  is shown. `node e2e/menu-hero.cjs` checks the box at nine sizes and saves the pictures.
- `setMenuRoom({ screen: 'home' | 'lobby', free: { left, top, right, bottom } })` (exported from
  `index.ts` and `core/menuScene.ts`; CSS pixels) says the same from code and wins over the box.
  `screen: 'lobby'` gives a lone host the lobby's framing with a name tag. `setMenuRoom(null)`
  takes it back. Only the preview page calls it.
- **Setup, join**: no box, so the hero stands where `heroFraming` assumes room for that size of
  window: bottom right on wide windows, at the top on upright phones.
- **Lobby** (the page says `data-screen="lobby"`, or there is more than one racer): a row under the
  panel with a name tag in front of every kart, a host who is still alone included. Seat 0 is in the
  middle, the next to its right, then left, and so on: nobody moves when somebody joins, the
  camera glides instead. Where the panel leaves less than 96 px (phones, small windows) nobody
  is shown and the camera looks down the deck from above the apron.

The camera always looks straight down the deck, 2.5 degrees above level, and stands wherever that
puts its subject at the wanted place on the screen (`standFor`); how far away it stands follows
from the size of the racers, so a smaller hero means a wider view of the deck.

What ends up behind text is kept calm: the plating fades toward the back, the left of the apron
carries no props, the road dives out of sight behind the deck where the cards are, and the neon
on the gantry's beam and on the road is turned down on the screens where the title lies across
it (`beamLevel`, `roadLevel`).

## Cost

Draw calls: sky 3, planet 1, deck 2 (the skyline and the road are part of them), station 1, pads
1, name tags 1 (lobby only), two per racer, two per kart on the circuit (2 / 3 / 4 of them by
tier, always built at the Low tier) and one per drone (2 / 3 / 4). `node
e2e/menu-shots.cjs` prints the totals the renderer reports (screen effects included) and fails
over the budget (45 calls / 45k triangles on Low, 60 / 80k on Medium, 90 / 140k on High).

Nothing is allocated per frame. With reduced motion the camera, the karts on the circuit, the
drones, the hero's turntable, the running lights and the sweep hold still; the pilots' idles,
the hover bob and the slow breathing of the lamps stay.

## Looking at it

- `tools/menu-preview/` (serve the repository root with Vite): the real renderer with switches
  for the number of racers, the tier, reduced motion and the screen size, and stand-ins for the
  menus. `node e2e/menu-shots.cjs` saves the standard pictures from it.
- `node e2e/menu-game.cjs` saves the same screens from the real game, by real clicks.
