// Stage 3, feel: which grid explains the take best (straight 8ths, 16ths or triplets).
// Picks the simplest grid that explains what was played.
//
// Two questions, in order:
//  1. Swung or straight? Only the notes between the beats can tell (notes on
//     the beat fit every grid). For those, compare how far they sit from
//     straight 16th positions (1/4, 1/2, 3/4) and from swung positions: the
//     player's own swung "&" (anywhere from a light 58% to a hard 78% of the
//     beat, measured from the take) plus the triplet "trip" (1/3) for ghost
//     notes. A tie counts as straight. The beat is followed as the player drifts.
//  2. If straight: 8ths, or 16ths? A note well away from every 8th is a real 16th.
// The numbers in TUNING were tuned on Google's Groove MIDI Dataset (see bench/).
(function (root) {
  'use strict';
  const E = root.DrumEngine;
  const { median, mean } = E.util;

  E.FEEL_TUNING = {
    offLo: 0.12, offHi: 0.8, // a note counts as "between the beats" in this part of the beat
    cap: 0.1,                // a note further than this (in beats) from a grid counts as this far
    ratio: 1.0,              // swung if the swung distance is below this share of the straight distance
    minNotes: 4,             // fewer notes between the beats than this: call it straight
    swingMin: 0.58, swingMax: 0.78, // range of the swung "&", as a share of the beat
  };

  const SIXTEENTH = [0, 0.25, 0.5, 0.75, 1];
  const dist = (p, grid, cap) => Math.min(cap, ...grid.map(g => Math.abs(p - g)));

  // Where each note sits in its beat (0..1), following the player's beat.
  function beatPhases(entries, bpm) {
    const beat = 60000 / bpm;
    let phase = 0;
    return entries.map(e => {
      const x = (e.t - phase) / beat;
      const res = x - Math.round(x);
      if (Math.abs(res) < 0.12) phase += 0.35 * res * beat;
      return ((x % 1) + 1) % 1;
    });
  }

  function swingTest(entries, tempo, T = E.FEEL_TUNING) {
    const off = beatPhases(entries, tempo.bpm).filter(p => p > T.offLo && p < T.offHi);
    if (off.length < T.minNotes) return { swung: false, notes: off.length, ratio: null, swungDist: null, straightDist: null };
    const ands = off.filter(p => p > 0.55 && p < 0.8);
    const ratio = Math.max(T.swingMin, Math.min(T.swingMax, ands.length ? median(ands) : 2 / 3));
    const swungDist = mean(off.map(p => dist(p, [0, 1 / 3, ratio, 1], T.cap)));
    const straightDist = mean(off.map(p => dist(p, SIXTEENTH, T.cap)));
    return { swung: swungDist < straightDist * T.ratio, notes: off.length, ratio, swungDist, straightDist };
  }

  // grid: 'auto' or a key of E.GRIDS. returns { grid, how, swing, between, errors }
  E.stages.feel = function feel(entries, tempo, { grid = 'auto' } = {}) {
    if (grid && grid !== 'auto') return { grid, how: 'given', swing: null, between: null, errors: null };
    const swing = swingTest(entries, tempo);
    if (swing.swung) return { grid: '8t', how: 'auto', swing, between: null, errors: null };
    const place = E.stages.pulse.place;
    const step8 = 60000 / tempo.bpm / 2;
    const p8 = place(entries, tempo, '8');
    // With the grid following the player, a note well away from every 8th is a real 16th.
    const between = p8.filter(p => Math.abs(p.res) > 0.3 * step8).length;
    const errors = { '8': median(p8.map(p => Math.abs(p.res))) };
    const pick = between >= Math.max(2, 0.05 * p8.length) ? '16' : '8';
    return { grid: pick, how: 'auto', swing, between, errors };
  };
  E.stages.feel.swingTest = swingTest;
})(typeof window !== 'undefined' ? window : globalThis);
