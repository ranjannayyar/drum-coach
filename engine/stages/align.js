// Free-time alignment: for a take recorded without the app's click (for example
// to the kit's own metronome), find the tempo and the "1" from the playing itself.
//
// 1. Tempo: try every tempo within about ±15% of the one set in the app and keep the
//    one whose 8th-note pulse the hits fit best (a comb fit; real 16ths and ghost
//    notes still fit an 8th grid half the time, so they don't pull it far).
// 2. Downbeat: of the 8 eighth notes in a bar, pick the one that makes the most
//    musical sense as "1": kick on 1 (and 3), snare on 2 and 4, louder notes on beats,
//    and most takes start on 1.
// 3. Shift: bar 1 starts on that downbeat at or just before the first hit.
// The result is { bpm, shiftMs, fit } so callers can rewrite hit times (t - shiftMs).
(function (root) {
  'use strict';
  const E = root.DrumEngine;

  function comb(times, weights, periodMs) {
    let re = 0, im = 0, W = 0;
    for (let i = 0; i < times.length; i++) {
      const a = (2 * Math.PI * times[i]) / periodMs;
      re += weights[i] * Math.cos(a); im += weights[i] * Math.sin(a); W += weights[i];
    }
    return { fit: Math.hypot(re, im) / (W || 1), phase: (((Math.atan2(im, re) / (2 * Math.PI)) * periodMs) % periodMs + periodMs) % periodMs };
  }

  function alignFree(hits, { bpm: guess = 90, beatsPerBar = 4, minRatio = 0.85, maxRatio = 1.18 } = {}) {
    const hs = hits.filter(h => h && Number.isFinite(h.t) && (!h.zone || h.zone !== 'hh_pedal'));
    if (hs.length < 6) return null;
    const times = hs.map(h => h.t);
    const piece = h => (h.zone && E.ZONE_PIECE[h.zone]) || null;
    const weights = hs.map(h => {
      const p = piece(h);
      return (p === 'kick' || p === 'snare' ? 1.5 : 1) * (0.5 + (h.velocity || 64) / 127);
    });

    const ks = hs.filter(h => ['kick', 'snare'].includes(piece(h)));
    const ktimes = (ks.length >= 4 ? ks : hs).map(h => h.t);
    const kweights = (ks.length >= 4 ? ks : hs).map(h => 0.5 + (h.velocity || 64) / 127);

    // 1. tempo: coarse 0.5 BPM scan, then a 0.05 BPM refine around the best.
    let best = null;
    const scan = (lo, hi, step) => {
      for (let b = lo; b <= hi + 1e-9; b += step) {
        // The 8th-note pulse counts most; the beat (on kick and snare) and the
        // 16th pulse help rule out tempos that only fit part of the groove.
        const c = comb(times, weights, 30000 / b);
        const q = comb(ktimes, kweights, 60000 / b), s16 = comb(times, weights, 15000 / b);
        // A small preference for the tempo set in the app breaks near-ties.
        const score = 0.5 * c.fit + 0.3 * q.fit + 0.2 * s16.fit - 0.15 * Math.abs(Math.log(b / guess));
        if (!best || score > best.score) best = { bpm: b, score, fit: c.fit, phase: c.phase };
      }
    };
    scan(guess * minRatio, guess * maxRatio, 0.5);
    const coarse = best.bpm;
    scan(coarse - 0.5, coarse + 0.5, 0.05);
    const bpm = Math.round(best.bpm * 10) / 10;
    const eighth = 30000 / bpm, per = beatsPerBar * 2;
    const phase = comb(times, weights, eighth).phase;

    // 2. downbeat: which of the bar's eighths is "1".
    const firstHit = hs.reduce((a, b) => (b.t < a.t ? b : a));
    let bestJ = 0, bestS = -Infinity;
    for (let j = 0; j < per; j++) {
      const origin = phase + j * eighth;
      let s = 0;
      hs.forEach((h, i) => {
        const k = Math.round((h.t - origin) / eighth);
        const pos = ((k % per) + per) % per;
        const p = piece(h), v = (h.velocity || 64) / 127;
        if (p === 'kick') s += pos === 0 ? 2 : pos === per / 2 ? 1 : 0;
        else if (p === 'snare') s += pos === 2 || pos === 6 ? 2 : 0;
        else if (p === 'crash1' || p === 'crash2') s += pos === 0 ? 1.5 : 0;
        if (pos % 2 === 0) s += 0.3 * v; // louder notes tend to sit on the beat
      });
      // Most takes start on "1": the first note (if it's a kick, snare or crash) is a strong hint.
      const k0 = Math.round((firstHit.t - origin) / eighth), pos0 = ((k0 % per) + per) % per;
      if (pos0 === 0) s += 0.15 * hs.length;
      if (s > bestS) { bestS = s; bestJ = j; }
    }
    const origin = phase + bestJ * eighth, barMs = eighth * per;
    const first = Math.min(...times);
    const m = Math.floor((first + eighth / 2 - origin) / barMs);
    return { bpm, shiftMs: origin + m * barMs, fit: best.fit, guessBpm: guess };
  }

  E.stages.align = { alignFree };
  E.alignFree = alignFree;
})(typeof window !== 'undefined' ? window : globalThis);
