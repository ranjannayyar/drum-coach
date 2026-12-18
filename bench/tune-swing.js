// Tunes the swing test in engine/stages/feel.js on the tuning half of the
// Groove MIDI Dataset (bench/fetch-gmd.sh first). Prints the best settings;
// copy them into E.FEEL_TUNING by hand, then run bench/run.js, which scores
// them on the held-out half.
//
// Rule used to choose: straight takes must stay at least 99% right (most of
// what you play is straight, so a false "swing" is the worse mistake), then
// the most swung takes right, then the most conservative ratio.
'use strict';
const path = require('path');
const E = require('../engine');
const { loadWindows } = require('./lib/gmd-swing');
const kit = require('./kits/td11.json');

const W = loadWindows(path.join(__dirname, 'data/gmd-full/groove')).filter(w => !w.heldOut);
W.forEach(w => {
  const raw = w.events.map((h, i) => ({ i, t: h.t, velocity: h.velocity, openness: null, zone: E.resolveZone(h.note, null, kit) }));
  w.entries = E.stages.clean(raw, { bpm: w.bpm, latencyMs: 0 }).entries;
});
const sw = W.filter(w => w.label === 'swing'), st = W.filter(w => w.label === 'straight');
console.log(`Tuning on ${sw.length} swung and ${st.length} straight 8-bar takes.`);
const swingTest = E.stages.feel.swingTest;
const results = [];
for (const offLo of [0.12, 0.2, 0.3]) for (const offHi of [0.8, 0.88]) for (const cap of [0.04, 0.05, 0.06, 0.07, 0.08, 0.1])
  for (const ratio of [0.6, 0.7, 0.8, 0.9, 1.0]) {
    const T = Object.assign({}, E.FEEL_TUNING, { offLo, offHi, cap, ratio });
    const a = sw.filter(w => swingTest(w.entries, { bpm: w.bpm }, T).swung).length / sw.length;
    const b = st.filter(w => !swingTest(w.entries, { bpm: w.bpm }, T).swung).length / st.length;
    results.push({ T: { offLo, offHi, cap, ratio }, swung: a, straight: b });
  }
results.filter(r => r.straight >= 0.99).sort((x, y) => y.swung - x.swung || y.straight - x.straight || x.T.ratio - y.T.ratio).slice(0, 8)
  .forEach(r => console.log(`swung ${(r.swung * 100).toFixed(1)}%  straight ${(r.straight * 100).toFixed(1)}%  ${JSON.stringify(r.T)}`));
console.log('Current:', JSON.stringify(E.FEEL_TUNING));
