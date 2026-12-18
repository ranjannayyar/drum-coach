// Stage 3, feel: which grid explains the take best (straight 8ths, 16ths or triplets).
// Picks the simplest grid that explains what was played.
(function (root) {
  'use strict';
  const E = root.DrumEngine;
  const { median } = E.util;

  // grid: 'auto' or a key of E.GRIDS. returns { grid, how, between, errors }
  E.stages.feel = function feel(entries, tempo, { grid = 'auto' } = {}) {
    if (grid && grid !== 'auto') return { grid, how: 'given', between: null, errors: null };
    const place = E.stages.pulse.place;
    const step8 = 60000 / tempo.bpm / 2;
    const p8 = place(entries, tempo, '8');
    // With the grid following the player, a note well away from every 8th is a real 16th (or triplet).
    const between = p8.filter(p => Math.abs(p.res) > 0.3 * step8).length;
    const errors = {};
    const err = k => (errors[k] = median(place(entries, tempo, k).map(p => Math.abs(p.res))));
    let pick;
    if (between >= Math.max(2, 0.05 * p8.length)) pick = err('8t') < err('16') * 0.6 ? '8t' : '16';
    else pick = err('8t') < err('8') * 0.6 ? '8t' : '8';
    return { grid: pick, how: 'auto', between, errors };
  };
})(typeof window !== 'undefined' ? window : globalThis);
