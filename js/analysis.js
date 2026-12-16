// Slice 3: timing analysis. Pure measuring code, no AI.
// For each hit: the nearest grid note, how early (-) or late (+) it was in ms,
// plus overall push/drag, consistency, tempo drift and velocity evenness.
(function () {
  'use strict';
  const { zoneById } = window.DrumKit;

  const GRIDS = {
    '8': { label: '8th notes', perBeat: 2, subs: ['', '&'] },
    '16': { label: '16th notes', perBeat: 4, subs: ['', 'e', '&', 'a'] },
    '8t': { label: '8th-note triplets', perBeat: 3, subs: ['', 'trip', 'let'] },
    '16t': { label: '16th-note triplets', perBeat: 6, subs: ['', 'ta', 'ki', '&', 'ta', 'ki'] },
  };
  const ON_TIME_MS = 10;  // within this = on time
  const FLAG_MS = 25;     // beyond this = flagged
  const PIECE_NAMES = { hihat: 'Hi-hat', snare: 'Snare', kick: 'Kick', tom1: 'Tom 1', tom2: 'Tom 2', tom3: 'Tom 3', tom4: 'Floor tom', crash1: 'Crash 1', crash2: 'Crash 2', ride: 'Ride' };

  const mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
  const sd = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
  const median = a => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };

  // Usable hits: known pad, not long before beat 1; a double trigger on the
  // same drum within 20 ms (e.g. rim + head) counts once, keeping the loudest.
  function cleanHits(take, latencyMs) {
    const beatMs = 60000 / take.bpm;
    const out = [];
    const lastByPiece = {};
    take.hits.slice().sort((a, b) => a.t - b.t).forEach(h => {
      const zone = zoneById[h.zone];
      if (!zone || h.t - latencyMs < -beatMs / 2) return;
      const piece = zone.piece;
      const t = h.t - latencyMs;
      const prev = lastByPiece[piece];
      if (prev && t - prev.t < 20) {
        if (h.velocity > prev.velocity) Object.assign(prev, { hit: h, velocity: h.velocity, zone: h.zone });
        return;
      }
      const e = { hit: h, t, piece, zone: h.zone, velocity: h.velocity };
      lastByPiece[piece] = e; out.push(e);
    });
    return out;
  }

  function place(entries, take, gridKey) {
    const g = GRIDS[gridKey];
    const beatMs = 60000 / take.bpm;
    const step = beatMs / g.perBeat;
    const barMs = beatMs * take.beatsPerBar;
    return entries.map(e => {
      const idx = Math.round(e.t / step);
      const gridT = idx * step;
      const bar = Math.floor(gridT / barMs) + 1;
      const inBar = Math.round((gridT - (bar - 1) * barMs) / step);
      const beat = Math.floor(inBar / g.perBeat) + 1;
      const sub = inBar % g.perBeat;
      return Object.assign({}, e, { off: e.t - gridT, gridT, bar, beat, sub, pos: `bar ${bar}, ${beat}${g.subs[sub] ? ' ' + g.subs[sub] : ''}` });
    });
  }

  function analyze(take, opts = {}) {
    const latencyMs = opts.latencyMs || 0;
    const entries = cleanHits(take, latencyMs);
    if (!entries.length) return null;

    // Auto grid: the simplest grid that explains what was played. A rushed or
    // dragged 8th note shouldn't be read as a perfectly placed 16th.
    let gridKey = opts.grid && opts.grid !== 'auto' ? opts.grid : null;
    if (!gridKey) {
      const step8 = 60000 / take.bpm / 2;
      const p8 = place(entries, take, '8');
      const between = p8.filter(p => Math.abs(p.off) > 0.35 * step8).length / p8.length;
      const err = k => median(place(entries, take, k).map(p => Math.abs(p.off)));
      if (between > 0.25) gridKey = err('8t') < err('16') * 0.6 ? '8t' : '16';
      else gridKey = err('8t') < err('8') * 0.6 ? '8t' : '8';
    }
    const hits = place(entries, take, gridKey);
    const offs = hits.map(h => h.off);
    const barMs = (60000 / take.bpm) * take.beatsPerBar;

    // Drift: does the offset grow over the take? slope in ms per bar.
    let driftPerBar = 0, bpmPlayed = take.bpm;
    if (hits.length >= 8) {
      const xs = hits.map(h => h.t / barMs), mx = mean(xs), my = mean(offs);
      const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
      if (sxx > 0) {
        driftPerBar = xs.reduce((s, x, i) => s + (x - mx) * (offs[i] - my), 0) / sxx;
        bpmPlayed = take.bpm / (1 + driftPerBar / barMs);
      }
    }

    const byPiece = {};
    hits.forEach(h => { (byPiece[h.piece] = byPiece[h.piece] || []).push(h); });
    const pieces = Object.entries(byPiece).map(([piece, list]) => {
      const v = list.map(h => h.velocity);
      return {
        piece, name: PIECE_NAMES[piece] || piece, n: list.length,
        meanOff: mean(list.map(h => h.off)), sdOff: sd(list.map(h => h.off)),
        onTime: list.filter(h => Math.abs(h.off) <= ON_TIME_MS).length / list.length,
        velMean: mean(v), velCv: mean(v) ? sd(v) / mean(v) : 0,
      };
    }).sort((a, b) => b.n - a.n);

    // Hi-hat loudness by position in the beat (shows accents, e.g. on the "&").
    let hatAccents = null;
    if (byPiece.hihat && byPiece.hihat.length >= 4) {
      const subs = GRIDS[gridKey].subs;
      hatAccents = subs.map((s, i) => {
        const list = byPiece.hihat.filter(h => h.sub === i);
        return { label: s || 'beat', n: list.length, vel: list.length ? mean(list.map(h => h.velocity)) : null };
      });
    }

    return {
      grid: gridKey, gridLabel: GRIDS[gridKey].label, latencyMs,
      hits, pieces, hatAccents,
      n: hits.length,
      meanOff: mean(offs), sdOff: sd(offs), medianAbs: median(offs.map(Math.abs)),
      onTime: hits.filter(h => Math.abs(h.off) <= ON_TIME_MS).length / hits.length,
      driftPerBar, bpmPlayed,
      flagged: hits.filter(h => Math.abs(h.off) > FLAG_MS).sort((a, b) => Math.abs(b.off) - Math.abs(a.off)),
      summary: summarise(mean(offs), sd(offs), driftPerBar, take.bpm, bpmPlayed, pieces),
    };
  }

  function summarise(m, s, drift, bpm, bpmPlayed, pieces) {
    const lines = [];
    const am = Math.abs(m);
    if (am < 5) lines.push('Overall you sat right on the click.');
    else lines.push(`Overall you played ${am < 15 ? 'slightly' : 'noticeably'} ${m < 0 ? 'ahead of the beat (rushing)' : 'behind the beat (laid back)'}: ${Math.round(am)} ms on average.`);
    lines.push(s < 10 ? `Your timing was very consistent (hits varied by about ±${Math.round(s)} ms).`
      : s < 20 ? `Your timing was fairly consistent (hits varied by about ±${Math.round(s)} ms).`
      : `Your timing was loose (hits varied by about ±${Math.round(s)} ms). Try a slower tempo.`);
    if (Math.abs(bpmPlayed - bpm) >= 1) lines.push(`Your tempo drifted ${bpmPlayed > bpm ? 'faster' : 'slower'} over the take, to about ${Math.round(bpmPlayed)} BPM.`);
    const main = pieces.filter(p => p.n >= 4);
    if (main.length >= 2) {
      const early = main.reduce((a, b) => (a.meanOff < b.meanOff ? a : b));
      const late = main.reduce((a, b) => (a.meanOff > b.meanOff ? a : b));
      if (late.meanOff - early.meanOff >= 12) lines.push(`${early.name} tends to come ${Math.round(late.meanOff - early.meanOff)} ms before ${late.name.toLowerCase()}: they're not quite lining up.`);
    }
    const uneven = main.filter(p => p.velCv > 0.25).map(p => p.name.toLowerCase());
    if (uneven.length) lines.push(`Volume was uneven on the ${uneven.join(' and ')} (fine if those were deliberate accents).`);
    return lines;
  }

  window.DrumAnalysis = { analyze, GRIDS, ON_TIME_MS, FLAG_MS };
})();
