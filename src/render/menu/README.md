# menu

The 3D picture behind the home screen, the setup screen and the lobby. `core/menuScene.ts` is
the entry point the renderer uses; everything else is here.

| File | What it does |
|---|---|
| `index.ts` | `createMenuScene(lineup, quality, renderer, reducedMotion)`. The stage is shared per renderer: a new line-up takes it over from the scene before and only the karts that changed are rebuilt. It is freed when a race replaces the menus. |
| `stage.ts` | The scene: sky, planet, deck, pads, the line-up, the karts on the circuit, the drones, the camera. |
| `layout.ts` | Pure numbers: where the racers stand on the screen for each menu layout, where the camera stands for that, the seats of the line-up. |
| `deck.ts` | The launch deck as two merged meshes (lit parts, lights and holograms), built with the karts' `GeoBuilder`. |
| `surface.ts` | The deck's cartoon material: the karts' shading without the rim light on the floor, darker toward the back. |
| `lights.ts` | One unlit material for all lights that move: running lights, beacons, the start lights' countdown, the chequered hologram, the sweep over the plating. |
| `circuit.ts` | The loop behind the deck, sampled once into flat arrays. |
| `planet.ts` | The ringed planet on one card, worked out per pixel. |
| `pads.ts` | Shadow and seat-coloured ring under every racer, one instanced draw call. |

## Where the racers stand

The menus lie on top, so the racers go where the menus leave room (measured on pictures of the
real screens; `heroFraming` and `lobbyFraming` in `layout.ts`):

- **Home, two columns** (laptops, phones held sideways): the hero stands in the strip under the
  racer card, bottom right. On a sideways phone that strip is 60 px: the kart shows, the pilot's
  head is behind the card's lower edge.
- **Home, one column on a wide window** (960 x 540): beside the column, on the right; the camera
  looks a little to the left so that the start lights hang above the hero, not behind the title.
- **Home on a phone held upright**: the menu covers everything, so the hero stands at the very
  top and the pilot looks out over the title.
- **Lobby**: everybody in a row along the bottom edge. Seat 0 is in the middle, the next to its
  right, then left, and so on: nobody moves when somebody joins, the camera glides instead.

The camera always looks straight down the deck, 2.5 degrees above level, and stands wherever that
puts its subject at the wanted place on the screen (`standFor`). So the deck, the gantry and the
sky are in the same place on every landscape screen: the gantry's beam and the chequered hologram
in the band above the menus, the start lights above the racer card, the planet in the top right
corner, the near straight of the circuit along the deck's back edge.

What ends up behind text is kept dark: the plating fades toward the back, the gantry's legs
stand at the edges of the picture and carry no neon, and the nearest bright things (the pit-lane
arrows, the seat chevrons, the pad) are in the strip under the buttons.

## Cost

Draw calls: sky 3, planet 1, deck 2, pads 1, two per racer, two per kart on the circuit (2 / 3 /
4 of them by tier, always built at the Low tier) and one per drone (2 / 3 / 4). `node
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
