// Stage 4, hit labels: what each placed hit is, in pattern terms.
// Track (groove line), hi-hat articulation (closed / half / open, from the
// pad and the pedal position) and dynamics (accent / ghost, relative to that
// track's usual loudness). Output char uses the groove notation:
// x hit, X accent, g ghost, o open, O accented open, h half-open.
(function (root) {
  'use strict';
  const E = root.DrumEngine;
  const { median } = E.util;

  function trackOf(h) {
    const z = h.zone;
    if (z === 'hh_closed' || z === 'hh_open') {
      const o = h.openness;
      const open = z === 'hh_open' || (o != null && o >= 0.5);
      return { track: 'hihat', ch: open ? 'o' : o != null && o >= 0.25 ? 'h' : 'x' };
    }
    return { track: z, ch: 'x' };
  }

  E.stages.labels = function labels(placed) {
    const velsByTrack = {};
    const tagged = placed.map(h => { const tc = trackOf(h); (velsByTrack[tc.track] = velsByTrack[tc.track] || []).push(h.velocity); return tc; });
    const medVel = Object.fromEntries(Object.entries(velsByTrack).map(([k, v]) => [k, median(v)]));
    return placed.map((h, k) => {
      const { track, ch } = tagged[k];
      const m = medVel[track];
      const loud = h.velocity >= m + 16 && h.velocity >= 90;
      const soft = h.velocity <= m - 25 || h.velocity < 40;
      let char = ch, dynamic = 'normal';
      if (loud) { if (ch === 'o' || ch === 'x') { char = ch === 'o' ? 'O' : 'X'; dynamic = 'accent'; } }
      else if (soft && ch === 'x' && (track === 'snare' || track === 'hihat' || track === 'snare_rim')) { char = 'g'; dynamic = 'ghost'; }
      const articulation = track === 'hihat' ? ({ x: 'closed', h: 'half', o: 'open' })[ch] : null;
      return Object.assign({}, h, { track, articulation, dynamic, char });
    });
  };
  E.stages.labels.trackOf = trackOf;
})(typeof window !== 'undefined' ? window : globalThis);
