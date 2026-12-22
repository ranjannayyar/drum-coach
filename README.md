# Drum Coach

A personal AI drum coach for an electronic kit (built and tested on a **Millenium MPS-850**).
It runs locally in Google Chrome on a Mac, reads the kit over USB MIDI, and will grow slice by slice
into a coach that listens to what you play and helps you broaden your styles, starting with
syncopated hi-hat patterns.

**Principle:** code does all the measuring (timing, velocity, which pad, hi-hat openness).
The AI only explains, suggests what to practise next, and writes new grooves as structured data that the code plays back.

## Roadmap

| # | Slice | What you can test on the kit | Status |
|---|-------|------------------------------|--------|
| 1 | **Hear the kit** — MIDI connection, calibration (pad → note map, hi-hat pedal CC4 range), live hit view | Every pad lights up correctly; the hi-hat meter follows the pedal; open/closed hi-hat is told apart | ✅ tested on the MPS-850 |
| 2 | **Record a take** — start/stop, click track at a set BPM, take saved as data, played back with synthesised drum sounds on a grid | Record a take and replay it | ✅ tested on the MPS-850 |
| 3 | **Timing report** — per-hit early/late vs the click, drift, velocity evenness, on a timeline; latency check | Rush on purpose and see it flagged | ✅ tested on the MPS-850 |
| 4 | **Groove playback** — load a groove from a simple text/JSON format, play it with drum samples, show it on a grid (hi-hat open/closed/pedal as separate articulations) | You recognise a basic rock beat and a syncopated hi-hat groove | ✅ built (the canned library turned out not to be what's needed; the coach builds on your own playing instead) |
| 5 | **AI coach, features 1–3** — (1) *What I heard*: the take written out as your pattern, bar by bar; (2) chat with the coach about the take; (3) *Build on this*: small variations of your own pattern, before/after, to hear and play along with | Is the transcription right? Is the advice useful? Do the variations feel like yours? | ✅ built, awaiting kit test |
| 6 | **Try and compare** — play a variation, the coach compares it with your original take | Full loop works | not started (discuss first) |
| 7 | **Memory and progress** — takes and goals saved between sessions so the coach knows your history | Coach refers back to earlier sessions | not started (discuss first) |
| 8 | **Later** — pattern detection, voice, notation, multi-user | | |

## How it's built

- `engine/`: the **transcription engine**. Raw MIDI hits in, a structured transcription out
  (clean → pulse → feel → hit labels → pattern). The app's timing report, *What I heard* and
  the AI coach all read from it. See [engine/README.md](engine/README.md).
- `bench/`: the **benchmark** that scores the engine against takes with known answers
  (simulated drummers, Google's Groove MIDI Dataset, your own exported takes). See
  [bench/README.md](bench/README.md). Run `npm test` (Node 18+) before shipping an engine change.
- `js/`: the app (screens, recording, playback, AI coach).

## Run it on a Mac

You need **Google Chrome** (Safari has no Web MIDI).

1. Plug the MPS-850 module into the Mac with USB and switch it on.
2. Get the code: on the repo's GitHub page click **Code → Download ZIP**, then double-click the ZIP to unzip it.
   (Or `git clone` it if you prefer.)
3. In the unzipped folder, **double-click `start.command`**. Chrome opens at `http://localhost:8765`.
   - If macOS says it's from an unidentified developer: right-click `start.command` → **Open** → **Open**.
   - If macOS offers to install "command line developer tools", click Install, then double-click `start.command` again.
   - Leave the Terminal window open while you play; close it to stop the app.
4. Chrome asks to **use your MIDI devices** — click **Allow**.
5. The first time, the app opens on **Calibrate**. Click **Start calibration** and follow the prompts (about 2 minutes).
   Your calibration is remembered in Chrome. You can also save it to a file.
   To fix one pad later, open **Calibrate** and click **Redo** next to that pad: only that pad changes.
6. Switch to **Live** and play. Every pad should light up, and the hi-hat bar should follow your foot.

### Getting updates

Ranjan's copy lives in `~/Downloads/drum-coach-main`. When a Claude session in the project is connected to the Mac, it copies each new version straight into that folder: just press **Cmd+R** in Chrome. The version number next to the title shows which one is running. (If `start.command` was already running from an older version, close its Terminal window and double-click it again once.)

Manual alternative to step 3: open Terminal, `cd` into the folder, run `python3 -m http.server 8765`, then open `http://localhost:8765` in Chrome.

No kit handy? The Live tab has a keyboard test mode (X = kick, S = snare, H/O = hi-hat closed/open, ↑/↓ = hi-hat pedal, …).

## What to check in the Slice 1 test

- [ ] The status line says **Connected: …** with the MPS-850's name.
- [ ] Calibration captures a note on every pad (if a stray note from another pad appears, click it to remove it).
- [ ] After saving, each pad lights the right piece in **Live**, with brightness following how hard you hit.
- [ ] The hi-hat meter goes to 0% with the pedal down and 100% with it up.
- [ ] Hitting the hi-hat closed vs. open shows "closed" / "open" correctly; pedal chicks show as "pedal".
- [ ] Snare rim and ride bell are recognised separately.
- [ ] No "Notes the app doesn't recognise" warning while playing normally.

If something's off, **Calibrate → Save kit map to file** and share the JSON. It shows exactly what the kit sends.

## What to check in the Slice 2 test

- [ ] On **Record**, set a tempo, press **● Record** (or the space bar), hear a 1-bar count-in, then play a simple groove for a few bars and press **■ Stop**.
- [ ] The take appears in the list and on the grid; beats you played on the click sit on the grid lines.
- [ ] Open hi-hats show as rings, pedal chicks as ×, snare rims as diamonds.
- [ ] **▶ Play** plays it back with drum sounds (and the click, if ticked) and you recognise what you played.
- [ ] Takes are still there after closing and reopening the app.
- [ ] On **Live → Sound check**, every sound plays and sounds like the right drum.
- [ ] Optional: tick "Play app drum sounds while I play" if you want to hear the app's sounds live from the laptop.

## What to check in the Slice 3 test

- [ ] On **Record**, click **Check latency** once and hit the snare exactly on each click for 4 bars. A latency value appears (typically 10–60 ms).
- [ ] Record a take where you deliberately rush, then one where you drag: the report says "early"/"late" accordingly and the grid dots turn blue (early) / red (late).
- [ ] The per-drum table and the hit-by-hit chart match how the take felt.
- [ ] For a syncopated hi-hat pattern, "Hi-hat volume by position" shows your accents; switch the grid to 16ths if Auto picked 8ths.

## What to check in the Slice 4 test

- [ ] On **Grooves**, pick a few grooves and press **▶ Play**: each is recognisable, loops smoothly, and the green column follows along with the count row.
- [ ] Open hi-hats (rings) sound open and are cut off by the next closed note.
- [ ] Tick **Hi-hat** under *Play along*, press **● Play along & record**, and play the hi-hat part yourself. The take opens on **Record** with a *Pattern* score, the groove's notes drawn as squares, and open-hi-hat / accent feedback.
- [ ] Try a level 3 groove (e.g. *16ths, accents on "e" and "a"*) slower than written and see whether the accents come through.

## Groove format

Grooves are small JSON files (Grooves → *Save groove file* / *Load groove file*), one character per step:

```json
{ "name": "Open hi-hat on the \"&\" of 4", "bpm": 90, "stepsPerBeat": 4, "bars": 1,
  "tracks": { "hihat": "x.x. x.x. x.x. x.o.", "snare": ".... x... .... x...", "kick": "x... .... x.x. ...." } }
```

`x` hit · `X` accent · `g` ghost · `.` rest · on `hihat`: `o`/`O` open, `h` half-open. `stepsPerBeat`: 4 = 16ths, 2 = 8ths, 3 = triplets. Tracks: kick, snare, snare_rim, hihat, hh_pedal, tom1–tom4, crash1, crash2, ride, ride_bell. This is the format the AI coach will write in Slice 6.

## What to check in the AI coach test

- [ ] Open **Coach settings** on the Record tab, choose **Google Gemini** (default) or **Anthropic Claude**, and paste that provider's API key (Gemini: aistudio.google.com/apikey). It's kept only in this browser.
- [ ] Select a take. Under **What I heard**, is the grid the pattern you meant to play? Press **▶ Play it** to hear it. Open *Bar by bar* to see exactly what the coach reads.
- [ ] Ask the coach a few questions (the quick buttons or your own). Are the answers specific to your take and useful?
- [ ] Ask the chat for a groove in your own words (e.g. "a syncopated hi-hat variation that sounds jazz inspired"). It appears as a grid in the chat that you can play, compare with yours, play along with and save.
- [ ] Press **Suggest variations** (optionally type what you want to work on). Do they feel like small steps from your own pattern? Switch *Variation / Yours*, play both, then **● Play along & record** one.

## Credits

Reference grooves: **Groove MIDI Dataset** by Google LLC (Gillick, Roberts, Engel, Eck and Bamman, ICML 2019), [magenta.tensorflow.org/datasets/groove](https://magenta.tensorflow.org/datasets/groove), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed: converted from MIDI to the app's groove notation, reduced to repeating 1-bar patterns, fills and duplicates left out (`tools/build-library.js`). Drum sounds: **Naked Drums** by Wilkinson Audio (SFZ by kinwie), [github.com/sfzinstruments/WilkinsonAudio.NakedDrums](https://github.com/sfzinstruments/WilkinsonAudio.NakedDrums), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed: microphones mixed to stereo, a subset of the recorded variations kept, trimmed and re-encoded (see `samples/README.md`).

## How it works

Plain HTML/CSS/JavaScript, no build step. The only library is the official Anthropic SDK (used when Claude is chosen), bundled into `js/vendor/` (see its README). Gemini is called directly over its REST API.

- `js/midi.js` — Web MIDI wrapper: note-on → `hit`, control change → `cc`, poly aftertouch → `aftertouch` (cymbal chokes).
- `js/kit.js` — the zones you can hit (kick, snare head/rim, hi-hat closed/open/pedal, toms, crashes, ride/bell) and the on-screen layout. Until you calibrate, the built-in MPS-850 preset (`presets/mps850.json`, from Ranjan's kit) is used.
- `js/kitmap.js` — the saved note → zone map and hi-hat pedal range (in `localStorage`). If the kit sends the same note for open and closed hi-hat, it's mapped to "hi-hat (by pedal)" and resolved using the CC4 position at the moment of the hit.
- `js/calibration.js` — the step-by-step calibration wizard.
- `js/app.js` — the Live view, hit log, keyboard test mode and wiring.
- `js/audio.js` — shared Web Audio context, the drum sounds and the click. Playback uses recorded acoustic samples from `samples/` (*Naked Drums*, CC BY 4.0, WAV files: recordings ordered softest to loudest and picked by velocity, hi-hat closed/half/open chosen by pedal position), with synthesised sounds as a fallback. Open the app via `start.command` (http://localhost:8765): opened as a file, the samples can't load.
- `js/recorder.js` — click scheduling, recording takes, saved takes (`localStorage`), playback. Hit times are ms from beat 1 after the count-in, measured against when the click is actually heard. With the app's **Click** off (e.g. playing to the kit's own metronome), the take's tempo and bar 1 are worked out from the playing (`engine/stages/align.js`: tempo within about ±15% of the BPM set in the app, downbeat from kick/snare placement and where you start); the report then shows how steady you were, and has buttons to move bar 1 by a beat if it guessed wrong.
- `js/analysis.js` — timing analysis: nearest grid note (auto-picks 8ths, 16ths or triplets; the grid follows you if you drift, so a rushed beat is read as an early beat, not the 16th before it), early/late per hit, push/drag, consistency, tempo drift, velocity evenness, hi-hat accents by position.
- `js/report.js` — the timing report UI and early/late chart.
- `js/grooves.js` — the groove format, validation, and the starter library (15 grooves, levels 1–4, mostly hi-hat patterns).
- `js/groovesui.js` — the Grooves tab: step grid, looped playback, muting parts, play-along recording.
- `js/summary.js` — the coach's view of a take: what you played as groove notation (core pattern + each bar), with timing and loudness per bar. Pure code, no AI.
- `js/ai.js` — the AI behind the coach, with two interchangeable providers: Google Gemini (default; Gemini 4 Argon or 3.8 Flash, REST API with streaming and JSON-schema output) and Anthropic Claude (Opus 5.5 via the bundled SDK, with server-side fallbacks). Keys live only in this browser's `localStorage`.
- `js/coach.js` — the Coach panel: settings, chat about a take (streaming), and *Build on this* variations (structured JSON output, validated before display). Chats and variations are saved per take in `localStorage` (`drumcoach.coach.v1`).
- `js/library.js` + `library/gmd-grooves.json` — the reference groove library: about 1,000 one-bar grooves from Google's [Groove MIDI Dataset](https://magenta.tensorflow.org/datasets/groove) (CC BY 4.0, Google LLC), converted to the app's notation by `tools/build-library.js` with the transcription engine (feel measured, not taken from the dataset's style labels). When you ask the coach for a groove, the grooves closest to your pattern and request go to the coach as inspiration and are shown under its answer with play buttons.
- `js/timeline.js` — draws a take on a bars/beats/16ths grid, one lane per kit piece.
- Every groove grid shows a playhead (the step being played) while it plays: `DrumSummary.playhead()`.
- `js/jam.js` — the **Jam** tab, a coach-style loop: jam with no click (tempo and bar 1 worked out from the playing, saved as a normal take), then a review (session strip, each groove playable, your own bar, the whole jam, a freestyle report and the coach's observations), then *Stretch it* (3 harder variations from the AI coach), *Refine it* (best/loosest bar, chat, and loop it with the click and a score per pass) or *Something new* (2 library grooves picked for your level and for things you didn't play), then *Back to Jam*. Round stats are kept in `drumcoach.jams.v1` so the next review compares. Under the review, *Talk about this jam* is one chat that knows every groove (A, B, C…): ask for a change by letter and the answer comes back as cards compared with your groove (play, play yours, play along and score, save). Only the grooves a message names get bar-by-bar detail. Requests about grooves, styles or feel also get 4 matching real grooves from the library (as Build on this does); a card that borrowed from one says what it took and has a Reference view and ▶ Play reference. *Keep jamming* records more into the same jam, shown below the earlier part and its chat (the page reads in the order things happened): new grooves carry on the letters and join the chat. When a message names a card from the chat ("I was trying to play Fusion Ride Skip"), the groove is read again on that card's grid and cycle length (the same notes can look like triplets on one grid and 16ths on another), shown as a comparison card, and that reading goes to the coach. Each jam's chat is saved in `drumcoach.jamtalk.v1` and listed under *Past jams* in the Jam tab's left sidebar (the start screen can also run any saved take through the review, so you don't have to play it again), to reopen (its takes are read again from the Record tab's takes) and carry on.
- `engine/stages/beats.js` — beat tracking for jams (no click): the tempo and the beat are followed through the take (8-second windows, then beat by beat, pulled towards the kick and snare), each section after a pause gets its own bar 1, and hits are moved into steady beat time before transcribing. Jam takes keep the beat times in `take.beats`, so playback stays real.
- `engine/grooves.js` + `js/extract.js` — the **Find grooves** tab: splits a long take into its key grooves. Bars are compared note by note (snare rim counts as snare, ghosts count half, a one-step drift is allowed), similar bars are grouped, then each bar is matched to its group's essence (a dropped note costs less than an extra one). A groove needs at least max(2, 5% of the bars), so longer takes can show more grooves. The length that repeats is found region by region: normally a bar; 2 bars where every other bar matches (a steady bar and an answering bar); 3 beats where the playing cycles every 6 eighth notes across the 4/4 bar lines. A small groove that is a bigger one with a kick or snare note changed is folded into it. Each groove shows its essence (notes played in at least half its bars) with play buttons, your own most typical bar, and *Save to Grooves*. Test: `node tests/grooves.js`.
