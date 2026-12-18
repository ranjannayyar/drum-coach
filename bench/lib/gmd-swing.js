// Labelled 8-bar windows from the full Groove MIDI Dataset, for tuning and
// scoring how the engine tells swung from straight playing.
// Each recording is cut into up to 6 windows of 8 bars (the length of a
// typical take in the app). Recordings are split into a tuning half and a
// held-out half by name, so no window of a held-out recording is ever seen
// while tuning.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { readMidi } = require('./midifile');
const { swingLabel } = require('./swing-labels');

const BARS = 8, MAX_WINDOWS = 6;

const hash = f => crypto.createHash('sha1').update(f).digest().readUInt32BE(0);

function loadWindows(root) {
  const info = fs.readFileSync(path.join(root, 'info.csv'), 'utf8').trim().split(/\r?\n/).slice(1).map(l => l.split(','));
  const recs = [];
  info.filter(r => r[5] === 'beat' && r[6] === '4-4').forEach(r => {
    const [, , , style, bpmS, , , file] = r;
    const bpm = Number(bpmS);
    const notes = readMidi(fs.readFileSync(path.join(root, file))).events.filter(e => e.kind === 'note');
    const label = swingLabel(style, notes, bpm);
    if (label) recs.push({ file, style, bpm, notes, label });
  });
  // Hold out 40% of the swung and 40% of the straight recordings (chosen by a hash of the name).
  const held = new Set();
  ['swing', 'straight'].forEach(l => {
    const list = recs.filter(r => r.label === l).sort((a, b) => hash(a.file) - hash(b.file));
    list.slice(0, Math.round(list.length * 0.4)).forEach(r => held.add(r.file));
  });
  const out = [];
  recs.forEach(({ file, style, bpm, notes, label }) => {
    const barMs = 240000 / bpm, lead = 60000 / bpm / 4;
    for (let w = 0; w < MAX_WINDOWS; w++) {
      const start = w * BARS * barMs, end = start + BARS * barMs;
      const ev = notes.filter(n => n.t >= start - lead && n.t < end - lead).map(n => Object.assign({}, n, { t: n.t - start }));
      if (ev.length < 24) break;
      out.push({ file, style, bpm, label, window: w, heldOut: held.has(file), events: ev });
    }
  });
  return out;
}

module.exports = { loadWindows, BARS };
