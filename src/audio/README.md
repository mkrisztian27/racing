# audio

Sound made with Web Audio, no audio files: a generated cinematic score, the engine and every effect.

May import from `core` only. Never from `sim`, `render`, `input` or `ui`; only `game` wires these together.

## Using it

`createAudio()` returns the `AudioEngine` of `core/view.ts`, or a silent one where Web Audio is missing.

- Nothing exists until `unlock()` runs inside a user gesture (`click`, `pointerup`, `keydown`). Calls made
  before that are remembered. The engine also listens for the next tap itself, so a context that iOS left
  "interrupted" comes back on its own.
- `playMusic(def)` starts a race theme in its **intro**, which loops until GO: the `countdown` event with
  `n: 0` passed to `handleEvents`, or the first `update()` that sees the race running. `playMusic('menu')`
  runs straight through. Calling `playMusic` again with the same music does nothing; different music
  cross-fades. A new piece clears the final-lap state.
- `update(world, localKart, dt)` every frame: engine, drift, wind, rival engines, roulette ticks, warning
  beeps, and the music's intensity (lap 1, 2, 3+ of the local kart). Pass `null` outside a race.
- `handleEvents` plays the one-shots. The local kart's `finalLap` event also switches the final-lap
  arrangement on, so `setFinalLap(true)` from the game is optional (and harmless).

## Layout

| File | What |
|---|---|
| `music/theory.ts`, `music/song.ts`, `music/compose.ts` | Pure composition: `MusicDef` -> song -> the notes of any bar. Tested in Node. |
| `music/palette.ts`, `music/synth.ts` | The instruments: fixed oscillators per layer, drum buffers per hit. |
| `music/player.ts` | Look-ahead scheduler on the audio clock; jumps for GO and the final lap. |
| `samples.ts` | Drum hits, noise and the reverb impulse response, computed as plain arrays. |
| `mixer.ts` | Buses, hall reverb, compressor, limiter and a ceiling the output cannot pass. |
| `sfx/` | `kit.ts` building blocks and the 12-slot pool, `recipes.ts` every effect, `events.ts` which event plays what. |
| `loops.ts`, `spatial.ts` | Continuous race sounds; distance and left/right from the local kart's own frame. |
| `engine.ts`, `offline.ts` | The `AudioEngine`; rendering the score offline for measurements. |

## Checking it

- `npm test` covers the composition rules, placement, samples and the silent engine.
- `node e2e/audio-measure.cjs` renders each theme offline and measures it (level, peak, spectrum, tempo,
  final lap against lap 1 and lap 3), then plays every effect in a live context.
- To listen: `npm run dev`, then open `/tools/audio-preview/index.html`.
