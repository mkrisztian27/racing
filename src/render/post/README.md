# render/post

Everything that happens to the picture after the scene is drawn. One entry point:

```ts
const post = createPostPipeline(gl, { quality, width, height, pixelRatio, theme, reducedMotion });
post.setState({ boost, speed, warp });   // targets 0..1, eased inside
post.pulse('hit');                        // one-shots that fade by themselves: 'hit', 'flash'
post.render(scene, camera, dt);           // instead of gl.render(scene, camera)
```

In the game the pipeline is made once by `core/renderer.ts` with `speedLines: false` (the effects
module draws its own speed lines and its own flash, so `flash` is never pulsed), two samples on a
desktop's Medium, and the renderer's exposure. If it cannot be built, or throws while drawing,
the renderer drops it and draws straight to the screen.

## The chain

1. **Scene** into a linear half-float buffer (8-bit sRGB-encoded where half float cannot be
   rendered to), multisampled on High. Three.js does not tone map into a buffer, so neon keeps its
   values above 1.
2. **Bright pass** at half (High) or quarter (Medium) resolution: four bilinear fetches, each
   thresholded at 1.0 with a soft knee, so thin neon still counts; values are capped at 3 so one
   explosion cannot fog the screen.
3. **Bloom pyramid**: dual-filter downsample (5 fetches) to each smaller level, then a tent
   upsample (8 fetches on High, 4 on Medium) blended back into the level above. No extra buffers.
4. **Streaks** (High): two 9-fetch horizontal passes on a small wide buffer fed from the second
   bloom level.
5. **Composite**, the only full-resolution pass: radial blur and colour split in one loop, bloom
   and streaks, speed lines, hit / flash / warp, tone mapping (the NeutralToneMapping curve at the
   game's exposure), the world's grade, vignette, sRGB, dither.

| Tier | Buffers at 1280×720 | Passes | Cost in screen areas |
|---|---|---|---|
| Low | none | 1 (a blended quad with no texture fetch; 0 with `lowOverlay: false`) | 1 |
| Low + `lowGlow` | scene 1280×720, bloom 320×180, 160×90 | 4 | 1.14 |
| Medium | scene 1280×720, bloom 320×180, 160×90, 80×45 | 6 | 1.16 |
| High | scene 1280×720 ×4 MSAA, bloom 640×360 … 40×23, streak 2 × 160×180 | 12 | 1.73 |

`post.info.layout` reports the same numbers for the current size; `post.passes` counts what the
last frame drew.

## Things to know

- **Colours.** Lit, tone-mapped materials come out of the chain exactly as they do without it
  (set `grade: 0` to compare). Materials with `toneMapped: false` (neon, the sky) now go through
  the tone curve as well, as they already did on High with the stock bloom: neon gets a hot core
  instead of clipping to a flat colour.
- **A hit** also pulls the glow back by almost half while the colour is drained: the kart flashes
  white on its own at that moment.
- **Reduced motion** switches off blur, colour split, speed lines, the flash and the warp
  stretch. Bloom, grade, vignette and dither stay; a hit drains some colour slowly and the warp
  darkens the rim.
- **View space only.** Every screen effect is a function of the distance from the middle of the
  screen; nothing here knows which way is up, so the orbital ring needs no special case.
- **Time** is kept inside, wrapped at 1000 s. Nothing allocates per frame.
- **Lost context.** The pipeline listens for `webglcontextrestored` on the canvas and builds new
  buffers on the next frame; while the context is lost `render` draws nothing.

## Looking at it

`/tools/post-preview/index.html` (parameters at the top of `main.ts`; `game=megacity` draws the real
race scene through the chain). `node e2e/post-shots.cjs` saves comparison sheets to `e2e/out/` and
fails on shader errors, wrong pass counts, needless rebuilds and a context that does not come back.
