// Measurements over the placed hits: timing against the click per drum and
// overall, hi-hat loudness by position in the beat, and the worst hits.
(function (root) {
  'use strict';
  const E = root.DrumEngine;
  const { mean, sd, median } = E.util;

  E.stages.timing = function timing(hits, gridKey) {
    const offs = hits.map(h => h.off);
    const byPiece = {};
    hits.forEach(h => { (byPiece[h.piece] = byPiece[h.piece] || []).push(h); });
    const pieces = Object.entries(byPiece).map(([piece, list]) => {
      const v = list.map(h => h.velocity);
      return {
        piece, name: E.PIECE_NAMES[piece] || piece, n: list.length,
        meanOff: mean(list.map(h => h.off)), sdOff: sd(list.map(h => h.off)),
        onTime: list.filter(h => Math.abs(h.off) <= E.ON_TIME_MS).length / list.length,
        velMean: mean(v), velCv: mean(v) ? sd(v) / mean(v) : 0,
      };
    }).sort((a, b) => b.n - a.n);

    // Hi-hat loudness by position in the beat (shows accents, e.g. on the "&").
    let hatAccents = null;
    if (byPiece.hihat && byPiece.hihat.length >= 4) {
      hatAccents = E.GRIDS[gridKey].subs.map((s, i) => {
        const list = byPiece.hihat.filter(h => h.sub === i);
        return { label: s || 'beat', n: list.length, vel: list.length ? mean(list.map(h => h.velocity)) : null };
      });
    }
    const flagged = hits.map((h, k) => k).filter(k => Math.abs(hits[k].off) > E.FLAG_MS)
      .sort((a, b) => Math.abs(hits[b].off) - Math.abs(hits[a].off));
    return {
      meanOff: mean(offs), sdOff: sd(offs), medianAbs: median(offs.map(Math.abs)),
      onTime: hits.filter(h => Math.abs(h.off) <= E.ON_TIME_MS).length / hits.length,
      pieces, hatAccents, flagged,
    };
  };
})(typeof window !== 'undefined' ? window : globalThis);
