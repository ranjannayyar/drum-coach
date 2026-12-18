// Drum transcription engine: shared definitions.
//
// The engine has one job: raw MIDI hits in, a structured transcription out.
// It has no knowledge of the app's screens, storage or AI. The same files run
// in the browser (as plain <script> tags, no build step) and in Node (for the
// benchmark, see bench/). Each stage lives in engine/stages/ behind a small
// function, so any one of them can be replaced later (e.g. by a trained model)
// without touching the others.
//
// Load order in a browser: core.js, stages/*.js, transcribe.js.
// In Node: require('./engine') (engine/index.js).
(function (root) {
  'use strict';
  const E = root.DrumEngine = root.DrumEngine || {};
  E.stages = E.stages || {};

  // Bump VERSION for any change that can change a transcription.
  // Bump FORMAT_VERSION only when the output's shape changes.
  E.NAME = 'drum-transcriber';
  E.VERSION = '0.1.0';
  E.FORMAT = 'drum-transcription';
  E.FORMAT_VERSION = 1;

  // Grids the engine can read a take on.
  E.GRIDS = {
    '8': { label: '8th notes', perBeat: 2, subs: ['', '&'] },
    '16': { label: '16th notes', perBeat: 4, subs: ['', 'e', '&', 'a'] },
    '8t': { label: '8th-note triplets', perBeat: 3, subs: ['', 'trip', 'let'] },
    '16t': { label: '16th-note triplets', perBeat: 6, subs: ['', 'ta', 'ki', '&', 'ta', 'ki'] },
  };
  E.GRID_BY_STEPS = { 2: '8', 3: '8t', 4: '16', 6: '16t' };
  E.ON_TIME_MS = 10;  // within this = on time
  E.FLAG_MS = 25;     // beyond this = flagged

  // Every zone (something you can hit) and the drum ("piece") it belongs to.
  E.ZONE_PIECE = {
    kick: 'kick', snare: 'snare', snare_rim: 'snare',
    hh_closed: 'hihat', hh_open: 'hihat', hh_pedal: 'hihat',
    tom1: 'tom1', tom2: 'tom2', tom3: 'tom3', tom4: 'tom4',
    crash1: 'crash1', crash2: 'crash2', ride: 'ride', ride_bell: 'ride',
  };
  E.HIHAT_AUTO = 'hihat_auto'; // kit map value: same note open and closed, decided by pedal position
  E.PIECE_NAMES = { hihat: 'Hi-hat', snare: 'Snare', kick: 'Kick', tom1: 'Tom 1', tom2: 'Tom 2', tom3: 'Tom 3', tom4: 'Floor tom', crash1: 'Crash 1', crash2: 'Crash 2', ride: 'Ride' };

  // Tracks of the written pattern (same names as the app's groove format).
  E.TRACK_ORDER = ['crash1', 'crash2', 'ride', 'ride_bell', 'hihat', 'hh_pedal', 'tom1', 'tom2', 'tom3', 'tom4', 'snare', 'snare_rim', 'kick'];
  E.TRACK_NAME = { crash1: 'Crash 1', crash2: 'Crash 2', ride: 'Ride', ride_bell: 'Ride bell', hihat: 'Hi-hat', hh_pedal: 'Hi-hat foot',
    tom1: 'Tom 1', tom2: 'Tom 2', tom3: 'Tom 3', tom4: 'Floor tom', snare: 'Snare', snare_rim: 'Snare rim', kick: 'Kick' };
  E.COUNT = { 2: ['', '&'], 3: ['', 'trip', 'let'], 4: ['', 'e', '&', 'a'], 6: ['', 'ta', 'ki', '&', 'ta', 'ki'] };

  E.util = {
    mean: a => a.reduce((s, x) => s + x, 0) / (a.length || 1),
    sd(a) { if (a.length < 2) return 0; const m = E.util.mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); },
    median(a) { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; },
  };

  // Name a step in counting language: "3 &", "2 e", "4".
  E.countName = function (stepInBar, spb) {
    const beat = Math.floor(stepInBar / spb) + 1, sub = stepInBar % spb;
    return E.COUNT[spb] && E.COUNT[spb][sub] ? `${beat} ${E.COUNT[spb][sub]}` : String(beat);
  };

  // MIDI note -> zone, using a kit map ({ notes: { "38": "snare", ... }, hihat: { openThreshold } }).
  E.resolveZone = function (note, openness, kitMap) {
    const z = kitMap && kitMap.notes && kitMap.notes[String(note)];
    if (!z) return null;
    if (z === E.HIHAT_AUTO) {
      const th = kitMap.hihat && kitMap.hihat.openThreshold != null ? kitMap.hihat.openThreshold : 0.5;
      return openness != null && openness >= th ? 'hh_open' : 'hh_closed';
    }
    return E.ZONE_PIECE[z] ? z : null;
  };
})(typeof window !== 'undefined' ? window : globalThis);
