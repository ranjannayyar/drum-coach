// Stage 2, pulse: where the beat is, following the player.
// If you drift ahead of or behind the click, the grid drifts with you, so a
// rushed beat 2 is read as an early beat 2, not as the 16th note before it.
// The drift is tracked on the 8th-note (or triplet) pulse, using only notes
// that clearly sit on it, so real 16th notes don't pull the grid around.
// Offsets ("off") are always measured against the click.
(function (root) {
  'use strict';
  const E = root.DrumEngine;
  const { mean } = E.util;

  function trackPhase(entries, bpm, triplet) {
    const step = 60000 / bpm / (triplet ? 3 : 2);
    let phase = 0;
    return entries.map(e => {
      const before = phase;
      const idx = Math.round((e.t - phase) / step);
      const res = e.t - phase - idx * step;
      if (Math.abs(res) < 0.3 * step) phase = Math.max(-step * 0.9, Math.min(step * 0.9, phase + 0.35 * res));
      return before;
    });
  }

  // Put each entry on a grid position. Returns new objects:
  // off = ms from the click's grid note, res = ms from the followed pulse.
  function place(entries, { bpm, beatsPerBar }, gridKey) {
    const g = E.GRIDS[gridKey];
    const beatMs = 60000 / bpm;
    const step = beatMs / g.perBeat;
    const barMs = beatMs * beatsPerBar;
    const phases = trackPhase(entries, bpm, gridKey === '8t' || gridKey === '16t');
    return entries.map((e, k) => {
      const phase = phases[k];
      const idx = Math.round((e.t - phase) / step);
      const gridT = idx * step;
      const res = e.t - phase - gridT;
      const bar = Math.floor(gridT / barMs) + 1;
      const inBar = Math.round((gridT - (bar - 1) * barMs) / step);
      const beat = Math.floor(inBar / g.perBeat) + 1;
      const sub = inBar % g.perBeat;
      return Object.assign({}, e, { off: e.t - gridT, res, gridT, phase, bar, beat, sub, stepInBar: inBar });
    });
  }

  // Does the offset grow over the take? Slope in ms per bar, and the tempo that implies.
  function drift(placed, { bpm, beatsPerBar }) {
    const barMs = (60000 / bpm) * beatsPerBar;
    let driftPerBar = 0, bpmPlayed = bpm;
    if (placed.length >= 8) {
      const offs = placed.map(h => h.off);
      const xs = placed.map(h => h.t / barMs), mx = mean(xs), my = mean(offs);
      const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
      if (sxx > 0) {
        driftPerBar = xs.reduce((s, x, i) => s + (x - mx) * (offs[i] - my), 0) / sxx;
        bpmPlayed = bpm / (1 + driftPerBar / barMs);
      }
    }
    return { driftPerBar, bpmPlayed };
  }

  E.stages.pulse = { trackPhase, place, drift };
})(typeof window !== 'undefined' ? window : globalThis);
