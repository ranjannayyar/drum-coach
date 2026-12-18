// Stage 1, clean: turn raw hits into usable ones.
// Drops unknown pads and hits long before beat 1, removes the take's latency,
// and merges a double trigger on the same drum within 20 ms (e.g. rim + head
// bleed) into one hit, keeping the loudest.
(function (root) {
  'use strict';
  const E = root.DrumEngine;
  const DOUBLE_MS = 20;

  // hits: [{ i, t, zone, velocity, openness }] (zone already resolved, may be null)
  // returns { entries: [{ i, t, piece, zone, velocity, openness }], dropped: [{ i, reason, into? }] }
  E.stages.clean = function clean(hits, { bpm, latencyMs = 0 }) {
    const beatMs = 60000 / bpm;
    const entries = [], dropped = [];
    const lastByPiece = {};
    hits.slice().sort((a, b) => a.t - b.t).forEach(h => {
      const piece = h.zone && E.ZONE_PIECE[h.zone];
      if (!piece) { dropped.push({ i: h.i, reason: 'unknown-pad' }); return; }
      if (h.t - latencyMs < -beatMs / 2) { dropped.push({ i: h.i, reason: 'before-start' }); return; }
      const t = h.t - latencyMs;
      const prev = lastByPiece[piece];
      if (prev && t - prev.t < DOUBLE_MS) {
        if (h.velocity > prev.velocity) {
          dropped.push({ i: prev.i, reason: 'double-trigger', into: h.i });
          Object.assign(prev, { i: h.i, velocity: h.velocity, zone: h.zone, openness: h.openness });
        } else dropped.push({ i: h.i, reason: 'double-trigger', into: prev.i });
        return;
      }
      const e = { i: h.i, t, piece, zone: h.zone, velocity: h.velocity, openness: h.openness };
      lastByPiece[piece] = e; entries.push(e);
    });
    // A hit merged into another that was itself merged later points at the survivor.
    const survivor = new Map(entries.map(e => [e.i, e.i]));
    dropped.forEach(d => { if (d.into != null && !survivor.has(d.into)) { const s = dropped.find(x => x.i === d.into); if (s && s.into != null) d.into = s.into; } });
    return { entries, dropped };
  };
})(typeof window !== 'undefined' ? window : globalThis);
