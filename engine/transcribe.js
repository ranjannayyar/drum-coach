// The engine's one entry point: transcribe(input) -> transcription.
//
// INPUT
// {
//   tempo:     { bpm: 90, beatsPerBar: 4 },          // the click the take was played to
//   events:    [{ t, note, velocity, openness? }],   // raw MIDI note-ons, t in ms from beat 1 of bar 1,
//                                                    // openness 0 (closed) .. 1 (open) from the hi-hat pedal
//   kitMap:    { notes: { "36": "kick", "26": "hihat_auto", ... }, hihat: { openThreshold: 0.5 } },
//   // or, instead of events + kitMap, hits already mapped to zones:
//   hits:      [{ t, zone, velocity, openness? }],
//   bars:      4,          // optional: bars recorded (so trailing empty bars are kept)
//   latencyMs: 0,          // optional: subtract this from every hit
//   grid:      'auto',     // optional: 'auto' | '8' | '16' | '8t' | '16t'
// }
//
// OUTPUT: see engine/README.md ("Transcription format"). Plain JSON, no
// references back to the input except `i` (the index of the input event).
(function (root) {
  'use strict';
  const E = root.DrumEngine;
  const S = E.stages;

  function normalise(input) {
    const src = input.hits || input.events || [];
    return src.map((h, i) => ({
      i, t: h.t, velocity: h.velocity, openness: h.openness == null ? null : h.openness,
      zone: h.zone != null ? h.zone : E.resolveZone(h.note, h.openness, input.kitMap),
    }));
  }

  E.transcribe = function transcribe(input) {
    const tempo = { bpm: input.tempo.bpm, beatsPerBar: input.tempo.beatsPerBar || 4 };
    const latencyMs = input.latencyMs || 0;
    const raw = normalise(input);
    const { entries, dropped } = S.clean(raw, { bpm: tempo.bpm, latencyMs });

    const out = {
      format: E.FORMAT, formatVersion: E.FORMAT_VERSION,
      engine: { name: E.NAME, version: E.VERSION },
      tempo: Object.assign({}, tempo, { bpmPlayed: tempo.bpm, driftPerBarMs: 0 }),
      latencyMs,
      clean: { input: raw.length, kept: entries.length, dropped },
      feel: null, hits: [], bars: [], pattern: null, timing: null,
    };
    if (!entries.length) return out;

    const feel = S.feel(entries, tempo, { grid: input.grid });
    const g = E.GRIDS[feel.grid];
    out.feel = Object.assign({ label: g.label, stepsPerBeat: g.perBeat, stepsPerBar: g.perBeat * tempo.beatsPerBar }, feel);

    const placed = S.pulse.place(entries, tempo, feel.grid);
    const { driftPerBar, bpmPlayed } = S.pulse.drift(placed, tempo);
    out.tempo.driftPerBarMs = driftPerBar;
    out.tempo.bpmPlayed = bpmPlayed;

    const labelled = S.labels(placed);
    out.hits = labelled.map(h => ({
      i: h.i, t: h.t, zone: h.zone, piece: h.piece, track: h.track, velocity: h.velocity, openness: h.openness,
      off: h.off, res: h.res, gridT: h.gridT, bar: h.bar, beat: h.beat, sub: h.sub, stepInBar: h.stepInBar,
      count: `${h.beat}${g.subs[h.sub] ? ' ' + g.subs[h.sub] : ''}`,
      articulation: h.articulation, dynamic: h.dynamic, char: h.char,
    }));

    const p = S.pattern(out.hits, { beatsPerBar: tempo.beatsPerBar, bars: input.bars }, g.perBeat);
    out.bars = p.bars;
    out.pattern = { core: p.core, tracks: p.coreTracks, allTracks: p.tracks,
      fullBars: p.bars.filter(b => b.kind === 'full').map(b => b.bar),
      partialBars: p.bars.filter(b => b.kind === 'partial').map(b => b.bar) };
    out.timing = S.timing(out.hits, feel.grid);
    return out;
  };

  // The core pattern as a groove in the app's groove format (one bar).
  E.coreGroove = function (tr, extra = {}) {
    if (!tr.pattern) return null;
    return Object.assign({
      bpm: tr.tempo.bpm, beatsPerBar: tr.tempo.beatsPerBar, stepsPerBeat: tr.feel.stepsPerBeat, bars: 1,
      tracks: Object.fromEntries(tr.pattern.tracks.map(t => [t, tr.pattern.core[t]])),
    }, extra);
  };
})(typeof window !== 'undefined' ? window : globalThis);
