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

  // Follow the player: if you drift ahead of or behind the click, the grid
  // drifts with you, so a rushed beat 2 is read as an early beat 2, not as
  // the 16th note before it. The drift is tracked on the 8th-note (or triplet)
  // pulse, using only notes that clearly sit on it, so real 16th notes don't
  // pull the grid around. `off` is always measured against the click.
  function trackPhase(entries, take, triplet) {
    const step = 60000 / take.bpm / (triplet ? 3 : 2);
    let phase = 0;
    return entries.map(e => {
      const before = phase;
      const idx = Math.round((e.t - phase) / step);
      const res = e.t - phase - idx * step;
      if (Math.abs(res) < 0.3 * step) phase = Math.max(-step * 0.9, Math.min(step * 0.9, phase + 0.35 * res));
      return before;
    });
  }

  function place(entries, take, gridKey) {
    const g = GRIDS[gridKey];
    const beatMs = 60000 / take.bpm;
    const step = beatMs / g.perBeat;
    const barMs = beatMs * take.beatsPerBar;
    const phases = trackPhase(entries, take, gridKey === '8t' || gridKey === '16t');
    return entries.map((e, i) => {
      const phase = phases[i];
      const idx = Math.round((e.t - phase) / step);
      const gridT = idx * step;
      const res = e.t - phase - gridT;
      const bar = Math.floor(gridT / barMs) + 1;
      const inBar = Math.round((gridT - (bar - 1) * barMs) / step);
      const beat = Math.floor(inBar / g.perBeat) + 1;
      const sub = inBar % g.perBeat;
      return Object.assign({}, e, { off: e.t - gridT, res, gridT, bar, beat, sub, pos: `bar ${bar}, ${beat}${g.subs[sub] ? ' ' + g.subs[sub] : ''}` });
    });
  }

  function analyze(take, opts = {}) {
    const latencyMs = opts.latencyMs || 0;
    const entries = cleanHits(take, latencyMs);
    if (!entries.length) return null;

    // Auto grid: the simplest grid that explains what was played.
    let gridKey = opts.grid && opts.grid !== 'auto' ? opts.grid : null;
    if (!gridKey && take.groove) gridKey = { 2: '8', 3: '8t', 4: '16', 6: '16t' }[take.groove.def.stepsPerBeat] || null;
    if (!gridKey) {
      const step8 = 60000 / take.bpm / 2;
      const p8 = place(entries, take, '8');
      // With the grid following the player, a note well away from every 8th is a real 16th (or triplet).
      const between = p8.filter(p => Math.abs(p.res) > 0.3 * step8).length;
      const err = k => median(place(entries, take, k).map(p => Math.abs(p.res)));
      if (between >= Math.max(2, 0.05 * p8.length)) gridKey = err('8t') < err('16') * 0.6 ? '8t' : '16';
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

    const match = take.groove ? matchGroove(take, entries, gridKey) : null;

    const summary = summarise(mean(offs), sd(offs), driftPerBar, take.bpm, bpmPlayed, pieces);
    if (match) summary.unshift(...match.lines);
    return {
      grid: gridKey, gridLabel: GRIDS[gridKey].label, latencyMs, match,
      hits, pieces, hatAccents,
      n: hits.length,
      meanOff: mean(offs), sdOff: sd(offs), medianAbs: median(offs.map(Math.abs)),
      onTime: hits.filter(h => Math.abs(h.off) <= ON_TIME_MS).length / hits.length,
      driftPerBar, bpmPlayed,
      flagged: hits.filter(h => Math.abs(h.off) > FLAG_MS).sort((a, b) => Math.abs(b.off) - Math.abs(a.off)),
      summary,
    };
  }

  // Play-along takes: compare what was played with the groove's notes for your part(s).
  function matchGroove(take, entries, gridKey) {
    const gv = take.groove, def = gv.def;
    const mine = gv.mute && gv.mute.length ? gv.mute : Object.keys(def.tracks);
    const notMine = new Set(Object.keys(def.tracks).filter(t => !mine.includes(t)));
    const expected = window.DrumGrooves.events(def, { bpm: take.bpm, loops: gv.loops, mute: notMine });
    const stepMs = 60000 / take.bpm / def.stepsPerBeat;
    const myPieces = new Set(expected.map(e => e.piece));
    const subs = (GRIDS[gridKey] || GRIDS['16']).subs;
    const posOf = step => {
      const perBar = def.beatsPerBar * def.stepsPerBeat;
      const bar = Math.floor(step / perBar) + 1, inBar = step % perBar;
      const beat = Math.floor(inBar / def.stepsPerBeat) + 1, sub = inBar % def.stepsPerBeat;
      const label = def.stepsPerBeat === 4 ? ['', 'e', '&', 'a'][sub] : def.stepsPerBeat === 2 ? ['', '&'][sub] : def.stepsPerBeat === 3 ? ['', 'trip', 'let'][sub] : subs[sub];
      return `bar ${bar}, ${beat}${label ? ' ' + label : ''}`;
    };
    const used = new Set();
    const pairs = [];
    const missed = [];
    expected.forEach(e => {
      let best = null, bd = stepMs / 2;
      entries.forEach((p, i) => {
        if (used.has(i) || p.piece !== e.piece) return;
        const d = Math.abs(p.t - e.t);
        if (d <= bd) { bd = d; best = i; }
      });
      if (best == null) missed.push({ piece: e.piece, pos: posOf(e.step), e });
      else { used.add(best); pairs.push({ e, p: entries[best] }); }
    });
    const extras = entries.filter((p, i) => !used.has(i) && myPieces.has(p.piece))
      .map(p => ({ piece: p.piece, pos: `bar ${Math.floor(p.t / (stepMs * def.stepsPerBeat * def.beatsPerBar)) + 1}`, p }));
    const hatPairs = pairs.filter(x => x.e.piece === 'hihat' && x.e.zone !== 'hh_pedal');
    const opens = hatPairs.filter(x => x.e.openness > 0.5);
    const openOk = opens.filter(x => x.p.zone === 'hh_open').length;
    const closed = hatPairs.filter(x => x.e.openness === 0);
    const closedOk = closed.filter(x => x.p.zone !== 'hh_open').length;
    let accents = null;
    const acc = pairs.filter(x => x.e.accent), norm = pairs.filter(x => !x.e.accent && !x.e.ghost && x.e.piece === 'hihat');
    if (acc.length && norm.length) accents = { accent: mean(acc.map(x => x.p.velocity)), normal: mean(norm.map(x => x.p.velocity)) };
    const score = expected.length ? pairs.length / expected.length : 0;

    const names = { hihat: 'hi-hat', snare: 'snare', kick: 'kick', ride: 'ride' };
    const lines = [`You played ${pairs.length} of the groove's ${expected.length} notes (${Math.round(score * 100)}%)${extras.length ? `, plus ${extras.length} extra hit${extras.length > 1 ? 's' : ''}` : ''}.`];
    if (opens.length) lines.push(`Open hi-hats: ${openOk} of ${opens.length} were played open.${closed.length && closedOk < closed.length ? ` ${closed.length - closedOk} hi-hat notes that should be closed came out open.` : ''}`);
    else if (closed.length && closedOk < closed.length) lines.push(`${closed.length - closedOk} hi-hat notes that should be closed came out open: keep the pedal down.`);
    if (accents) {
      const diff = accents.accent - accents.normal;
      lines.push(diff >= 15 ? `Accents came through clearly (accented notes about ${Math.round(diff)} velocity louder).`
        : `Accents weren't clear: accented notes were only ${Math.round(diff)} velocity louder than the rest. Aim for about 25.`);
    }
    if (missed.length) {
      const byPiece = {};
      missed.forEach(m => { byPiece[m.piece] = (byPiece[m.piece] || 0) + 1; });
      lines.push(`Missed: ${Object.entries(byPiece).map(([k, n]) => `${n} ${names[k] || k}`).join(', ')}.`);
    }
    return { expected: expected.length, matched: pairs.length, score, missed, extras, opens: { expected: opens.length, correct: openOk }, accents, lines, expectedEvents: expected };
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
