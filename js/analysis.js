// Slice 3: timing analysis. Pure measuring code, no AI (the engine in engine/ does the measuring).
// For each hit: the nearest grid note, how early (-) or late (+) it was in ms,
// plus overall push/drag, consistency, tempo drift and velocity evenness.
(function () {
  'use strict';
  const EN = window.DrumEngine;
  const { GRIDS, ON_TIME_MS, FLAG_MS } = EN;
  const { mean } = EN.util;

  // The measuring is done by the transcription engine (engine/). This file
  // turns its output into the timing report's view and adds the plain-English
  // summary and the play-along comparison.
  function beatMap(take) {
    if (take.beats && take.beats.length > 8) return take.beats;
    if (!take.jam || !EN.trackBeats) return null;
    if (!take._beats) { const bt = EN.trackBeats(take.hits, { bpm: take.bpm }); take._beats = bt ? bt.beats : null; }
    return take._beats;
  }

  function analyze(take, opts = {}) {
    // A free-time take (app click off) is measured against the pulse fitted to the
    // playing, so the laptop's latency doesn't apply.
    const latencyMs = take.free ? 0 : opts.latencyMs || 0;
    // A play-along take is read on its groove's grid unless a grid is chosen.
    let grid = opts.grid && opts.grid !== 'auto' ? opts.grid : null;
    if (!grid && take.groove) grid = EN.GRID_BY_STEPS[take.groove.def.stepsPerBeat] || null;
    // A jam (free playing, tempo changing as it goes) is read against a beat that
    // follows the playing: hits are moved into steady "beat time" first. take.beats
    // holds the beat times (older jam takes get them worked out here).
    const beats = beatMap(take);
    const input = beats ? EN.warpHits(take.hits, beats, take.bpm) : take.hits;
    const barMs = (60000 / take.bpm) * take.beatsPerBar;
    const bars = beats ? Math.max(1, Math.ceil(Math.max(...input.map(h => h.t)) / barMs) + 1) : take.bars;
    const tr = EN.transcribe({ hits: input, tempo: { bpm: take.bpm, beatsPerBar: take.beatsPerBar }, bars, latencyMs, grid: grid || 'auto' });
    if (!tr.hits.length) return null;
    // Grid time (ms from bar 1, as in tr) -> time in the take, for playback.
    const toTake = beats ? ms => EN.unwarpMs(ms, beats, take.bpm) : ms => ms;

    const gridKey = tr.feel.grid;
    const hits = tr.hits.map(h => ({
      hit: take.hits[h.i], t: h.t, piece: h.piece, zone: h.zone, velocity: h.velocity,
      off: h.off, res: h.res, gridT: h.gridT, bar: h.bar, beat: h.beat, sub: h.sub, pos: `bar ${h.bar}, ${h.count}`,
    }));
    const { pieces, hatAccents } = tr.timing;
    const { driftPerBarMs: driftPerBar, bpmPlayed } = tr.tempo;
    const match = take.groove ? matchGroove(take, hits, gridKey) : null;

    const summary = summarise(tr.timing.meanOff, tr.timing.sdOff, driftPerBar, take.bpm, bpmPlayed, pieces, !!take.free);
    if (match) summary.unshift(...match.lines);
    return {
      grid: gridKey, gridLabel: GRIDS[gridKey].label, latencyMs, match,
      hits, pieces, hatAccents,
      n: hits.length,
      meanOff: tr.timing.meanOff, sdOff: tr.timing.sdOff, medianAbs: tr.timing.medianAbs,
      onTime: tr.timing.onTime,
      driftPerBar, bpmPlayed, beats, toTake,
      flagged: tr.timing.flagged.map(k => hits[k]),
      summary,
      transcription: tr,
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

  function summarise(m, s, drift, bpm, bpmPlayed, pieces, free) {
    const lines = [];
    const am = Math.abs(m);
    if (free) lines.push(`The app click was off, so this is measured against a steady pulse fitted to your own playing (about ${Math.round(bpm)} BPM): it shows how steady you were, not how close you were to your metronome.`);
    else if (am < 5) lines.push('Overall you sat right on the click.');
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
