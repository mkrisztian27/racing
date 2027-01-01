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
- `window.__ndAudio` (set by `createAudio`) exposes the context, mixer, player and effects log to the
  browser tests; nothing in the game reads it.

## The score

- **Form.** After a two-bar intro (held until GO) the two themes A and B alternate in eight-bar sections,
  but each section is arranged by `FORM` in `music/compose.ts`: drum feel (full, driving, breakdown,
  build), brass part (slow swells, accents, a long swell out of silence), lead (as written, an octave
  down, answering phrases only, resting), string register, and key (the bridge sits a minor third up).
  The cycle is eight sections, about two minutes; no section is arranged like either of the two before it.
- **Section changes.** Every section opens on an impact and a sub drop and is announced by a riser; the
  last brass swell of a section runs over the bar line into the next.
- **Laps.** The lap sets the intensity (more layers). The final lap stops the score for 0.42 s of riser
  and drum roll (under the fanfare's pickup), then lands a whole tone higher and 12% faster with every
  layer in, the low drum on every beat and its own four-section form with no breakdowns. Across the
  line the score drops back to its first-lap arrangement.
- **Melodies** come from the track's seed by the rules in `music/song.ts`; nothing is quoted.

## The mix

- Effects the player steers by (countdown, item pickup and result, drift tiers, incoming warning, being
  hit, lap stingers) dip the music by 2-4 dB for as long as they sound, and only when they are the local
  kart's own. The finish fanfare dips it further for two seconds.
- Other karts are quieter with distance and panned by the local kart's own right vector (`spatial.ts`).
- Voices: 8 effect slots, and the engine lowers that while the score and the race sounds are busy
  (`VOICE_BUDGET` = 24). The player's own sounds may always use a fourth slot, so rivals cannot swallow a boost. A drum that is struck again stops ringing, which caps the score's percussion.
  Effects such as wall scrapes have a minimum gap so a kart grinding along a wall is one sound.

## On phones

- `isLightDevice()` (`device.ts`: a coarse main pointer, or four cores or fewer) picks a lighter mix: a hall of
  1.4 s instead of 2.8 s, at the same loudness, and the "balanced" output buffer instead of the smallest.
- The drum hits and the hall are rendered in the background from page load, one piece at a time (`prepare.ts`).
  The first tap renders only what is still missing, and the hall opens 60 ms after it.
- iOS before 16.4 has no `navigator.audioSession`; there a silent looping track keeps the silent switch from
  muting the game. It pauses with the page.
- After a call or a lock screen the sound returns by itself or at the next tap, also when the context claims to
  be running while its clock stands still. A stalled score carries on from now; missed notes are dropped in time,
  never played in a bunch.

## Layout

| File | What |
|---|---|
| `music/theory.ts`, `music/song.ts`, `music/compose.ts` | Pure composition: `MusicDef` -> song -> the notes of any bar. Tested in Node. |
| `music/palette.ts`, `music/synth.ts` | The instruments: fixed oscillators per layer, drum buffers per hit. |
| `music/player.ts` | Look-ahead scheduler on the audio clock; jumps for GO and the final lap. |
| `samples.ts` | Drum hits, noise and the reverb impulse response, computed as plain arrays. |
| `device.ts`, `prepare.ts` | What a phone needs: the light mix, the silent track, sounds rendered ahead. |
| `mixer.ts` | Buses, hall reverb, compressor, limiter and a ceiling the output cannot pass. |
| `sfx/` | `kit.ts` building blocks and the 8-slot pool, `recipes.ts` every effect, `events.ts` which event plays what. |
| `loops.ts`, `spatial.ts` | Continuous race sounds; distance and left/right from the local kart's own frame. |
| `engine.ts`, `offline.ts` | The `AudioEngine`; rendering the score offline for measurements. |

## Checking it

- `npm test` covers the composition rules and the form (`tests/audio-compose.test.ts`), placement, samples
  and the silent engine (`tests/audio-engine.test.ts`), and the lifecycle on a fake Web Audio with a clock
  turned by hand: unlock, interruption, hidden page, three races, ducking, the voice budget
  (`tests/audio-lifecycle.test.ts`).
- `node e2e/audio-measure.cjs` renders each track's theme offline and measures it: level and peak, energy
  in five bands (sub, low drums, brass, strings, air), loudness second by second, tempo, how far each
  section is from the one and two before it, the final lap against lap 1; then plays every effect in a
  live context. Slow: about ten minutes on a shared machine.
- `node e2e/audio-game.cjs [track]` drives the real game with clicks, un-muted, through a two-lap race
  with eight karts and meters the master: menu theme, countdown beeps against the race clock, GO, final
  lap, fanfare, level and peak, limiter activity, voices, pause, hidden page, volumes, three races.
- To listen: `npm run dev`, then open `/tools/audio-preview/index.html`.
