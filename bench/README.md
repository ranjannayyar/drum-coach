# Transcription benchmark

Scores the engine against takes where we know what was meant.

```
node bench/run.js                  # score, print the report, compare with the baseline
node bench/run.js --check          # same, exit with an error if any score is worse
node bench/run.js --save-baseline  # accept the current scores as the new baseline
node tests/equivalence.js          # which of the app's readings changed since the last commit
sh bench/fetch-gmd.sh              # once: download the full Groove MIDI Dataset (3 MB, not committed)
node bench/tune-swing.js           # re-tune the swing test on the dataset's tuning half
```

The report is also written to `bench/results/latest.md` (not committed).

## Test sets

**synthetic**: written grooves (the app's 15 starter grooves plus 6 harder ones in
`data/grooves-extra.json`: swing, ghost notes, syncopated and open hi-hats), each "played"
by three simulated drummers (tight, human, sloppy: timing wobble, tempo drift, loudness
wobble, double triggers, rim bleed, latency), 3 takes each. Every note's intended position,
loudness and timing is known, so this gives exact scores: notes right, feel right, core
pattern right, hi-hat articulation, accents/ghosts, timing and tempo error.

**gmd**: 54 performances from Google's Groove MIDI Dataset (listed in `data/gmd/sample.csv`;
"beat" takes in 4/4, a spread of styles and drummers, first 16 bars of each). Professional
drummers on a Roland TD-11 played to a click, so tempo is known and style is labelled,
but the intended notes are not. Scored on tempo, how well the grid fits, notes kept, how
consistent the bars are, and swung vs straight for the recordings that can be labelled
(same rule as gmd-swing).

**gmd-swing** (needs `bench/fetch-gmd.sh`): every 4/4 "beat" recording in the full Groove
MIDI Dataset that can be labelled swung or straight, cut into 8-bar takes (up to 6 per
recording). A recording counts as swung only when its style says so (jazz swing,
shuffles, blues) *and* its off-beat notes sit near 2/3 of the beat; straight only when
its style is a straight one *and* its off-beat notes sit near 1/2. Others are left out
(`lib/swing-labels.js`). 40% of the swung and 40% of the straight recordings are held out
(`lib/gmd-swing.js`): `tune-swing.js` only ever sees the other 60%, and the benchmark
scores only the held-out 40%.

**takes**: Ranjan's own takes, exported from the app (Record tab → Export) into
`data/takes/`. `data/takes/labels.json` says what each should read as: a reading Ranjan
confirmed (`approvedCore`) and/or what he meant to play (`intended`, in the groove
format). Play-along takes need no label: their groove is the answer.

To add a take: export it in the app, copy it into `data/takes/`, add an entry to
`labels.json`, run the benchmark.

## Groove MIDI Dataset: licence and credit

The files in `data/gmd/midi/` are from the Groove MIDI Dataset by Google LLC, licensed
under [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/)
(`data/gmd/LICENSE`). Source: https://magenta.tensorflow.org/datasets/groove. They are
unchanged; file names have their folder path joined with `__`.

Jon Gillick, Adam Roberts, Jesse Engel, Douglas Eck, and David Bamman. "Learning to Groove
with Inverse Sequence Transformations." International Conference on Machine Learning
(ICML), 2019.

CC BY 4.0 allows commercial use, sharing and changes, as long as the credit above is kept,
the licence is linked, and changes are indicated.
