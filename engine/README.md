# Drum transcription engine

One job: **raw MIDI hits in, a structured transcription out.** Everything in the app that
needs to know "what was played" (timing report, *What I heard*, the AI coach) reads this
engine's output. Nothing else in the app interprets raw notes.

- Plain JavaScript, no build step, no dependencies. The same files run in Chrome (as
  `<script>` tags, exposing `window.DrumEngine`) and in Node (`require('./engine')`).
- Versioned: `DrumEngine.VERSION` changes whenever a transcription can change;
  `FORMAT_VERSION` changes only when the output's shape changes.
- Scored by the benchmark in [`bench/`](../bench/README.md) after every change.

## Stages

Each stage is a small function in `engine/stages/`, so any one of them can be improved
or replaced (for example by a trained model) without touching the others.

| Stage | File | Does |
|---|---|---|
| 1. Clean | `stages/clean.js` | Maps notes to pads with the kit map, removes latency, drops unknown pads and hits long before beat 1, merges double triggers and rim bleed (same drum within 20 ms, keeps the loudest). |
| 2. Pulse | `stages/pulse.js` | Follows the player's beat as it drifts from the click (on the 8th or triplet pulse), places each hit on the grid, measures tempo drift. |
| 3. Feel | `stages/feel.js` | Swung or straight (notes between the beats vs straight 16th positions and the player's own swung "&"; tuned on Google's Groove MIDI Dataset), then 8ths or 16ths. Reports the measured swing ratio. |
| 4. Hit labels | `stages/labels.js` | Track, hi-hat open/half/closed, accent/ghost/normal, written as groove characters. |
| 5. Pattern | `stages/pattern.js` | Bar-by-bar grids, the core pattern (steps played in at least half the full bars), and how each bar differs from it. |
| – Timing | `stages/timing.js` | Measurements: timing per drum and overall, hi-hat loudness by position, worst hits. |

`transcribe.js` runs them in order.

## Input

```js
DrumEngine.transcribe({
  tempo: { bpm: 90, beatsPerBar: 4 },              // the click the take was played to
  events: [{ t: 13.6, note: 36, velocity: 84, openness: 0 }, ...],
                                                   // t = ms from beat 1 of bar 1
                                                   // openness = hi-hat pedal, 0 closed .. 1 open (optional)
  kitMap: { notes: { "36": "kick", "26": "hihat_auto", ... }, hihat: { openThreshold: 0.5 } },
  // or, instead of events + kitMap, hits already mapped to pads:
  hits: [{ t, zone: 'kick', velocity, openness }],
  bars: 5,            // optional: bars recorded, so trailing empty bars are kept
  latencyMs: 0,       // optional: subtracted from every hit
  grid: 'auto',       // optional: 'auto' | '8' | '16' | '8t' | '16t'
})
```

Kit maps are the same JSON the app saves from calibration (`presets/mps850.json` is
Ranjan's kit, `bench/kits/td11.json` the Roland kit of the Groove MIDI Dataset).
`hihat_auto` means "same note open and closed, decide by the pedal position".

## Output: transcription format v1

Plain JSON. `i` on a hit or dropped item is the index of the input event it came from.

```js
{
  format: 'drum-transcription', formatVersion: 1,
  engine: { name: 'drum-transcriber', version: '0.2.0' },
  tempo: { bpm, beatsPerBar, bpmPlayed, driftPerBarMs },
  latencyMs,
  clean: { input, kept, dropped: [{ i, reason: 'unknown-pad' | 'before-start' | 'double-trigger', into? }] },
  feel: { grid: '16', label: '16th notes', stepsPerBeat: 4, stepsPerBar: 16, how: 'auto' | 'given',
          swing: { swung, notes, ratio /* swung "&" as share of the beat */, swungDist, straightDist }, between, errors },
  hits: [{
    i, t, zone, piece, track, velocity, openness,
    off,       // ms from the click's grid position (− early, + late)
    res,       // ms from the followed pulse
    gridT, bar, beat, sub, stepInBar, count: '2 e',
    articulation: 'closed' | 'half' | 'open' | null,   // hi-hat only
    dynamic: 'accent' | 'ghost' | 'normal',
    char: 'x' | 'X' | 'g' | 'o' | 'O' | 'h',            // groove notation
  }],
  bars: [{
    bar, kind: 'full' | 'partial' | 'empty',
    tracks: { hihat: 'x.x.x.x.x.x.x.x.', ... },        // one char per step
    hits: [indexes into hits], n, meanOff, sdOff, velMean, byTrack, worst,
    diffs: [{ kind: 'missing' | 'extra' | 'articulation', track, step, text }], matchesCore,
  }],
  pattern: { core: { hihat: '...', ... }, tracks: [...], allTracks: [...], fullBars: [...], partialBars: [...] },
  timing: { meanOff, sdOff, medianAbs, onTime, pieces: [...], hatAccents, flagged: [indexes into hits] },
}
```

`DrumEngine.coreGroove(transcription)` gives the core pattern in the app's groove format.

## Changing the engine

1. Make the change in one stage.
2. `node tests/equivalence.js` lists which of the app's readings changed compared with the
   last commit (none for a tidy-up; only the intended ones for an improvement).
3. `node bench/run.js` scores it. If a score is worse than `bench/baseline.json`, don't ship.
4. Bump `VERSION`, then `node bench/run.js --save-baseline`.
