#!/usr/bin/env node
// Builds library/gmd-grooves.json: a reference library of real drum grooves for the
// AI coach, converted from Google's Groove MIDI Dataset (CC BY 4.0) into the app's
// groove notation with the transcription engine.
//
//   sh bench/fetch-gmd.sh          (downloads the dataset, 3 MB, not committed)
//   node tools/build-library.js
//
// Each recording (4/4 beats only, no fills) is cut into 4-bar windows. The engine
// transcribes each window; its core pattern (steps played in at least half the bars)
// becomes one library groove, if the drummer actually repeated it (at least 2 of
// the 4 bars match it closely). Feel (straight/swung, 8ths/16ths/triplets) is
// measured by the engine, because the dataset's style labels don't say it reliably.
'use strict';
const fs = require('fs');
const path = require('path');
const E = require('../engine');
const { readMidi } = require('../bench/lib/midifile');

const ROOT = path.join(__dirname, '../bench/data/gmd-full/groove');
const OUT = path.join(__dirname, '../library/gmd-grooves.json');
const kit = JSON.parse(fs.readFileSync(path.join(__dirname, '../bench/kits/td11.json'), 'utf8'));
const WINDOW = 4, MAX_WINDOWS = 12;
const KEEP_TRACKS = ['hihat', 'hh_pedal', 'ride', 'ride_bell', 'crash1', 'crash2', 'snare', 'snare_rim', 'kick', 'tom1', 'tom2', 'tom4'];

if (!fs.existsSync(path.join(ROOT, 'info.csv'))) { console.error('Run sh bench/fetch-gmd.sh first.'); process.exit(1); }
const rows = fs.readFileSync(path.join(ROOT, 'info.csv'), 'utf8').trim().split(/\r?\n/).slice(1).map(l => l.split(','));

const hits = s => (s.match(/[^.]/g) || []).length;
// Share of a track's notes that fall off the beat (anything but the first step of a beat).
const offbeat = (s, spb) => { const n = hits(s); if (!n) return 0; let k = 0; s.split('').forEach((c, i) => { if (c !== '.' && i % spb) k++; }); return k / n; };

const out = [];
const seen = new Set();
rows.filter(r => r[5] === 'beat' && r[6] === '4-4').forEach(r => {
  const [drummer, , id, styleRaw, bpmS, , , file] = r;
  const bpm = Number(bpmS);
  const style = styleRaw.split('/')[0];
  const sub = styleRaw.split('/')[1] || '';
  const notes = readMidi(fs.readFileSync(path.join(ROOT, file))).events.filter(e => e.kind === 'note');
  const barMs = 240000 / bpm, lead = 60000 / bpm / 4;
  for (let w = 0; w < MAX_WINDOWS; w++) {
    const start = w * WINDOW * barMs, end = start + WINDOW * barMs;
    const ev = notes.filter(n => n.t >= start - lead && n.t < end - lead).map(n => Object.assign({}, n, { t: n.t - start }));
    if (ev.length < 12) break;
    const tr = E.transcribe({ events: ev, kitMap: kit, tempo: { bpm, beatsPerBar: 4 }, bars: WINDOW });
    if (!tr.pattern) continue;
    const full = tr.bars.filter(b => b.kind === 'full');
    const close = full.filter(b => b.diffs.length <= 2).length;
    if (full.length < 3 || close < 2) continue;      // a fill or a changing passage, not a groove
    const spb = tr.feel.stepsPerBeat;
    const tracks = {};
    tr.pattern.tracks.forEach(t => { if (KEEP_TRACKS.includes(t) && /[^.]/.test(tr.pattern.core[t])) tracks[t] = tr.pattern.core[t]; });
    if (!tracks.kick && !tracks.snare && !tracks.snare_rim) continue;
    const key = style + '|' + spb + '|' + JSON.stringify(tracks);
    if (seen.has(key)) continue;
    seen.add(key);
    const time = tracks.hihat || tracks.ride || '';
    const opens = tracks.hihat ? (tracks.hihat.match(/[oOh]/g) || []).length : 0;
    const ghosts = Object.values(tracks).join('').split('').filter(c => c === 'g').length;
    out.push({
      id: `gmd-${id.replace(/\//g, '-')}-w${w + 1}`,
      style, sub, bpm, drummer,
      feel: tr.feel.swing && tr.feel.swing.swung ? 'swung' : 'straight',
      swingRatio: tr.feel.swing && tr.feel.swing.ratio != null ? Math.round(tr.feel.swing.ratio * 100) / 100 : null,
      stepsPerBeat: spb,
      tracks,
      stats: {
        timekeeper: tracks.hihat ? 'hihat' : tracks.ride ? 'ride' : 'none',
        timeNotes: hits(time),
        timeOffbeat: Math.round(offbeat(time, spb) * 100) / 100,
        kickOffbeat: Math.round(offbeat(tracks.kick || '', spb) * 100) / 100,
        opens, ghosts,
        consistent: close / full.length,
      },
      source: { file, bars: `${w * WINDOW + 1}-${(w + 1) * WINDOW}` },
    });
  }
});

const styles = {};
out.forEach(g => { styles[g.style] = styles[g.style] || { n: 0, swung: 0 }; styles[g.style].n++; if (g.feel === 'swung') styles[g.style].swung++; });
const lib = {
  format: 'drum-coach-groove-library', version: 1,
  engine: E.VERSION,
  source: {
    name: 'Groove MIDI Dataset (GMD) v1.0.0',
    by: 'Google LLC (Magenta): Gillick, Roberts, Engel, Eck and Bamman, "Learning to Groove with Inverse Sequence Transformations", ICML 2019',
    url: 'https://magenta.tensorflow.org/datasets/groove',
    licence: 'CC BY 4.0', licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
    changes: 'Converted from MIDI to the app\'s one-character-per-step groove notation: each 4-bar window of a 4/4 beat recording reduced to its repeating 1-bar core pattern by the drum-coach transcription engine; fills, non-repeating passages and duplicates left out.',
  },
  styles, count: out.length, grooves: out,
};
fs.writeFileSync(OUT, JSON.stringify(lib));
console.log(`${out.length} grooves from ${new Set(out.map(g => g.source.file)).size} recordings → ${path.relative(process.cwd(), OUT)} (${Math.round(fs.statSync(OUT).size / 1024)} KB)`);
console.log(Object.entries(styles).map(([s, v]) => `${s} ${v.n}${v.swung ? ` (${v.swung} swung)` : ''}`).join(', '));
