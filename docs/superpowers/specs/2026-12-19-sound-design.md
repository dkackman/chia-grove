# Sound: an opt-in generated soundscape (Phase 2, step 4)

The user said "use your judgment" for the Phase 2 steps. Every choice below is a call I made.

> **Superseded 2026-12-21:** the synthesized notes read as "just a tone on each scene", so every scene now plays recorded or composed clips (approach 3) through the same engine and feed. The current design is in `web/CLAUDE.md`, "Sound".

## Intent

The scenes are made to be left open: on a second monitor, a TV, a kiosk. Sound lets the chain be _heard_ while nobody is looking: a chime when a block lands, a soft scatter of notes for its spends, a bed that roughens with fee pressure. It should feel like a wind chime, not a slot machine.

## Goals, non-goals, anti-goals

**Goals**

- Off by default. A legend button "sound: off / on" and the `M` key toggle it; the choice persists (`localStorage["grove.sound"]`). Browsers only start audio after a gesture, and the button is that gesture.
- Every sound is synthesized with the Web Audio API. There are no audio files.
- Each theme has its own palette (timbre, scale, reverb), so the six scenes sound different. It is data in one table, not code in the themes.
- Sound follows the feed events the themes already get, so replay sounds too.

**Non-goals**

- No music sequencing or melodies, and no per-event-type mixer UI. Volume is the device's.
- No sound for history: the snapshot drain is silent.

**Anti-goals**

- Never loud or fatiguing. A 22-spend block must not be 22 sharp notes at once; a 160-spend block must not be louder than a 5-spend one by much.
- Never a console error or an exception when audio is unavailable (no `AudioContext`, a blocked context, a device change). Sound fails silent.

## Approach

Three options:

1. **Per-theme sound code** inside each theme, driven by what it draws. The sounds would match the visuals exactly, but that is six implementations and it touches every theme.
2. **Shared engine on the feed** (chosen): `main.ts` hands every `GroveEvent` to a `Soundscape`, which picks the theme's palette. One implementation, no theme changes, and replay works for free. The cost: sound follows event arrival, not each theme's animation timing (a farm crop sprouts when the tractor passes it, a little after its event).
3. **Samples** (recorded chimes). They sound richer, but they add assets, licensing and download weight, and they are hard to vary per theme.

### Pure core (`web/src/sound/score.ts`, tested)

- **Live gate.** A block is live when its timestamp is under 120 s old (the same rule as the themes). Sprouts and reorgs follow their block's liveness: the gate remembers the last block's verdict. Ambient is always heard (it only moves the bed).
- **`scoreBlock(block, palette)`** gives the block note: the palette's bell at its root, a touch louder with fees (log scale, capped).
- **Sprout notes.** Each live sprout becomes a note from the palette's scale: degree by kind (XCH, CAT, NFT, DID), octave by amount (log scale). Mints add a sparkle (a high fifth).
- **`Spreader`** keeps a block's sprouts from piling up: notes are spaced at least 60 ms apart and at most 24 notes per block are played; the rest are dropped (the scale degree still reflects the mix of kinds that are kept).
- **Reorg:** a low falling tone.
- **Bed:** a sustained pad whose level and filter follow the weather level (`weatherLevel` from conditions) with a slow ease; above `RAIN_START`, a filtered noise layer (rain or wind) fades in. Each palette says what its noise layer is.

### Engine (`web/src/sound/engine.ts`)

- The engine takes a `BaseAudioContext` and schedules everything on `ctx.currentTime` (no `setTimeout` or `Date.now()`), so the same code renders into an `OfflineAudioContext` for the level check. The pure layer emits `{ offset, note }` (seconds from now); the engine adds `ctx.currentTime`.
- In the app, one `AudioContext` is created on the first toggle-on (inside the click). Signal path: voices → per-palette convolver reverb (a generated decaying-noise impulse) → master gain → `DynamicsCompressor` → destination.
- Voices are one-shot oscillator graphs (FM bell, pluck, square blip, noise click), each with its own gain envelope, stopped and disconnected after their release. At most 32 voices at once; the oldest is cut.
- **A hidden tab keeps playing** (my call): hearing the chain while looking elsewhere is the main use, and the drain queue already dispatches while hidden (in 1 s bursts, which the spreader spaces out). Cost if wrong: a forgotten tab chimes in the background until the visitor mutes it or closes it. Toggling off ramps the master gain down over 0.3 s and then suspends.

### Palettes (`web/src/sound/palettes.ts`)

| theme    | voice                                                                        | scale                  | bed                              |
| -------- | ---------------------------------------------------------------------------- | ---------------------- | -------------------------------- |
| grove    | soft sine bell, long reverb                                                  | minor pentatonic, low  | dark pad; night insects as noise |
| farm     | wooden pluck                                                                 | major pentatonic       | warm pad; rain                   |
| gallery  | felt piano-like (sine + soft attack)                                         | major, sparse          | quiet room tone                  |
| mine     | square blip                                                                  | major pentatonic, high | pad; rain                        |
| board    | the flap click (filtered noise burst) per sprout, a two-tone chime per block | none (clicks)          | station hum                      |
| timelord | glassy FM bell                                                               | whole-tone             | deep drone                       |

### UI

- Legend button `#legend-sound` reads "sound: off" or "sound: on". The `M` key toggles it (`shortcutFor` gains `{ type: "sound" }`).
- A persisted "on" cannot start audio on page load (no gesture). The button then reads "sound: tap to start" and the first pointer or key press anywhere starts it.

## Testing

- **Unit:** the live gate (history silent, replayed blocks heard, sprouts follow their block), note mapping (kind → degree, amount → octave, fees → level), `Spreader` spacing and cap, the bed level from the weather, the `M` shortcut, and the toggle state persistence.
- **Engine:** run against a minimal fake `AudioContext` in node: voices are created and released, the voice cap holds, and a missing `AudioContext` makes `enable()` a no-op.
- **e2e:** in grove, click `#legend-sound`; it reads "sound: on", `window.__groveSound.notes` (counted in the score layer, not by engine voices: CI has no audio device and the fake clock doesn't drive audio time) grows as live demo blocks land, and there are no console errors.
- **Levels, measured:** I can't listen, so each palette renders a busy minute (a block every 4 s, 60-spend blocks, a storm bed) through an `OfflineAudioContext` in the browser. Measured before the compressor (so the mix has its own headroom): peak under −1 dBFS, and RMS within 6 dB across the six palettes. That catches clipping, pile-ups and one scene far louder than the rest.
- **By ear:** the user listens to all six with the demo before merge. Timbre is theirs to judge.
