// Transcription benchmark: scores the engine against takes where we know the answer.
//
//   node bench/run.js                 score, print the report, compare with the baseline
//   node bench/run.js --check         same, but exit with an error if any score got worse
//   node bench/run.js --save-baseline accept the current scores as the new baseline
//
// Three test sets (see bench/README.md):
//   synthetic  written grooves "played" by a simulated drummer: every note's
//              intended position, loudness and timing is known exactly.
//   gmd        a sample of Google's Groove MIDI Dataset: pros on a Roland
//              TD-11 to a click. Known: tempo and style. Scored on tempo, fit
//              to the grid, consistency, and straight-vs-swing by style.
//   takes      Ranjan's own exported takes (bench/data/takes), with what he
//              meant to play (labels.json) and play-along grooves as answers.
'use strict';
const fs = require('fs');
const path = require('path');
const E = require('../engine');
const { perform } = require('./lib/synth');
const { readMidi } = require('./lib/midifile');
const { loadApp } = require('../tests/load-app');
const { swingLabel } = require('./lib/swing-labels');
const { loadWindows, BARS: SWING_BARS } = require('./lib/gmd-swing');
const FULL_GMD = path.join(__dirname, 'data/gmd-full/groove');

const HERE = __dirname;
const args = new Set(process.argv.slice(2));
const { mean, median } = E.util;
const pct = x => (x == null ? '–' : `${(x * 100).toFixed(1)}%`);
const num = (x, d = 1) => (x == null ? '–' : x.toFixed(d));

// ---------- helpers: compare a transcription with a written answer ----------
const beatKey = (bar, step, spb) => `${bar}|${Math.round((step / spb) * 12)}`;
const cls = ch => ({ articulation: /[oO]/.test(ch) ? 'open' : ch === 'h' ? 'half' : 'closed', dynamic: /[XO]/.test(ch) ? 'accent' : ch === 'g' ? 'ghost' : 'normal' });

function cellsFromTranscription(tr, bars) {
  const m = new Map(), spb = tr.feel.stepsPerBeat;
  tr.bars.forEach(b => { if (bars && !bars.has(b.bar)) return; Object.entries(b.tracks).forEach(([t, s]) => s.split('').forEach((ch, i) => { if (ch !== '.') m.set(`${t}|${beatKey(b.bar, i, spb)}`, ch); })); });
  return m;
}
function cellsFromGroove(g, bars, onlyTracks) {
  const m = new Map(), spb = g.stepsPerBeat, perBar = spb * g.beatsPerBar, gb = g.bars || 1;
  for (let bar = 1; bar <= bars; bar++) Object.entries(g.tracks).forEach(([t, s]) => {
    if (onlyTracks && !onlyTracks.has(t)) return;
    const str = s.replace(/[\s|]/g, ''), off = ((bar - 1) % gb) * perBar;
    for (let i = 0; i < perBar; i++) { const ch = str[off + i]; if (ch && ch !== '.' && ch !== '-') m.set(`${t}|${beatKey(bar, i, spb)}`, ch); }
  });
  return m;
}
function compareCells(got, want) {
  let tp = 0, art = 0, artN = 0, dyn = 0, dynN = 0;
  want.forEach((ch, k) => {
    if (!got.has(k)) return;
    tp++;
    const a = cls(ch), b = cls(got.get(k));
    if (k.startsWith('hihat|')) { artN++; if (a.articulation === b.articulation) art++; }
    dynN++; if (a.dynamic === b.dynamic) dyn++;
  });
  return { tp, fp: got.size - tp, fn: want.size - tp, art, artN, dyn, dynN };
}
const f1 = c => (2 * c.tp) / (2 * c.tp + c.fp + c.fn || 1);
const sum = (list, k) => list.reduce((s, x) => s + x[k], 0);
function coreCells(tr) {
  const m = new Map(), spb = tr.feel.stepsPerBeat;
  Object.entries(tr.pattern.core).forEach(([t, s]) => s.split('').forEach((ch, i) => { if (ch !== '.') m.set(`${t}|${Math.round((i / spb) * 12)}`, ch); }));
  return m;
}
function grooveCoreCells(g, onlyTracks) {
  const m = new Map(), spb = g.stepsPerBeat, perBar = spb * g.beatsPerBar;
  Object.entries(g.tracks).forEach(([t, s]) => {
    if (onlyTracks && !onlyTracks.has(t)) return;
    s.replace(/[\s|]/g, '').slice(0, perBar).split('').forEach((ch, i) => { if (ch !== '.' && ch !== '-') m.set(`${t}|${Math.round((i / spb) * 12)}`, ch); });
  });
  return m;
}
const sameKeys = (a, b) => a.size === b.size && [...a.keys()].every(k => b.has(k));
// The simplest grid that can write a groove down.
function simplestGrid(g) {
  if (g.stepsPerBeat === 3) return '8t';
  if (g.stepsPerBeat === 6) return '16t';
  if (g.stepsPerBeat === 2) return '8';
  const evenOnly = Object.values(g.tracks).every(s => s.replace(/[\s|]/g, '').split('').every((ch, i) => i % 2 === 0 || ch === '.' || ch === '-'));
  return evenOnly ? '8' : '16';
}

// ---------- synthetic ----------
function synthetic() {
  const app = loadApp(['js/kit.js', 'js/kitmap.js', 'js/grooves.js']);
  const extra = JSON.parse(fs.readFileSync(path.join(HERE, 'data/grooves-extra.json'), 'utf8')).grooves;
  const grooves = app.DrumGrooves.LIBRARY.map(g => JSON.parse(JSON.stringify(g))).concat(extra);
  const rows = [];
  grooves.forEach((g, gi) => ['tight', 'human', 'sloppy'].forEach((profile, pi) => [1, 2, 3].forEach(seed => {
    const bars = 4;
    const { take, truth } = perform(g, { profile, seed: 1000 * seed + 31 * gi + pi, bars });
    const tr = E.transcribe({ hits: take.hits, tempo: take, bars, latencyMs: truth.latencyMs });
    const got = cellsFromTranscription(tr), want = cellsFromGroove(g, bars);
    const c = compareCells(got, want);
    const byI = new Map(tr.hits.map(h => [h.i, h]));
    const terr = truth.notes.filter(n => byI.has(n.hit)).map(n => Math.abs(byI.get(n.hit).off - n.off));
    rows.push(Object.assign({ groove: g.id, profile, seed, feelOk: tr.feel.grid === simplestGrid(g), coreOk: sameKeys(coreCells(tr), grooveCoreCells(g)),
      timingErr: mean(terr), tempoErr: Math.abs(tr.tempo.bpmPlayed - truth.bpmPlayed), grid: tr.feel.grid, want: simplestGrid(g) }, c));
  })));
  const by = p => rows.filter(r => !p || r.profile === p);
  const metrics = {};
  const add = (key, label, value, better, tol) => { metrics[key] = { label, value, better, tol }; };
  add('synthetic.noteF1', 'Notes right (F1, all takes)', f1({ tp: sum(rows, 'tp'), fp: sum(rows, 'fp'), fn: sum(rows, 'fn') }), 'higher', 0.002);
  ['tight', 'human', 'sloppy'].forEach(p => add(`synthetic.noteF1.${p}`, `Notes right (F1), ${p} player`, f1({ tp: sum(by(p), 'tp'), fp: sum(by(p), 'fp'), fn: sum(by(p), 'fn') }), 'higher', 0.002));
  add('synthetic.feel', 'Feel right (8ths / 16ths / triplets)', mean(rows.map(r => +r.feelOk)), 'higher', 0.001);
  add('synthetic.core', 'Core pattern exactly right', mean(rows.map(r => +r.coreOk)), 'higher', 0.001);
  add('synthetic.hatOpenClosed', 'Hi-hat open/closed/half right', sum(rows, 'art') / (sum(rows, 'artN') || 1), 'higher', 0.002);
  add('synthetic.dynamics', 'Accent / ghost / normal right', sum(rows, 'dyn') / (sum(rows, 'dynN') || 1), 'higher', 0.002);
  add('synthetic.timingErrMs', 'Timing error vs truth (ms, lower is better)', mean(rows.map(r => r.timingErr)), 'lower', 0.2);
  add('synthetic.tempoErrBpm', 'Tempo error (BPM, lower is better)', mean(rows.map(r => r.tempoErr)), 'lower', 0.05);
  const misses = rows.filter(r => !r.feelOk || !r.coreOk || r.fp || r.fn);
  const worst = {};
  misses.forEach(r => { const k = r.groove; worst[k] = worst[k] || { groove: k, takes: 0, feelWrong: 0, coreWrong: 0, wrongNotes: 0, grids: new Set() }; const w = worst[k]; w.takes++; w.feelWrong += !r.feelOk; w.coreWrong += !r.coreOk; w.wrongNotes += r.fp + r.fn; if (!r.feelOk) w.grids.add(`${r.grid} (want ${r.want})`); });
  return { name: 'synthetic', takes: rows.length, metrics, details: Object.values(worst).map(w => Object.assign(w, { grids: [...w.grids] })).sort((a, b) => b.wrongNotes - a.wrongNotes) };
}

// ---------- Groove MIDI Dataset sample ----------
function gmd() {
  const dir = path.join(HERE, 'data/gmd');
  const kit = JSON.parse(fs.readFileSync(path.join(HERE, 'kits/td11.json'), 'utf8'));
  const lines = fs.readFileSync(path.join(dir, 'sample.csv'), 'utf8').trim().split('\n').slice(1).map(l => l.split(','));
  const BARS = 16; // the first 16 bars, like a long take in the app
  const rows = lines.map(([file, drummer, style, bpm]) => {
    const { events } = readMidi(fs.readFileSync(path.join(dir, 'midi', file)));
    bpm = Number(bpm);
    const label = swingLabel(style, events.filter(e => e.kind === 'note'), bpm);
    const barMs = 240000 / bpm;
    const notes = events.filter(e => e.kind === 'note' && e.t < BARS * barMs - 60000 / bpm / 4);
    const tr = E.transcribe({ events: notes, kitMap: kit, tempo: { bpm, beatsPerBar: 4 }, bars: BARS });
    const stepMs = 60000 / bpm / tr.feel.stepsPerBeat;
    const cells = tr.bars.reduce((s, b) => s + Object.values(b.tracks).join('').replace(/\./g, '').length, 0);
    const full = tr.bars.filter(b => b.kind === 'full');
    const main = style.split('/')[0];
    return { file, style: main, label, bpm, grid: tr.feel.grid, notes: notes.length, kept: tr.clean.kept,
      tempoErr: Math.abs(tr.tempo.bpmPlayed - bpm), fitMs: median(tr.hits.map(h => Math.abs(h.res))),
      onGrid: mean(tr.hits.map(h => +(Math.abs(h.res) < 0.25 * stepMs))), cellsPerHit: cells / (tr.hits.length || 1),
      consistent: full.length ? mean(full.map(b => +(b.diffs.length <= 2))) : 0,
      swingRead: tr.feel.grid === '8t' || tr.feel.grid === '16t' };
  });
  const metrics = {};
  const add = (key, label, value, better, tol) => { metrics[key] = { label, value, better, tol }; };
  const sw = rows.filter(r => r.label === 'swing'), st = rows.filter(r => r.label === 'straight');
  add('gmd.tempoErrBpm', 'Tempo error vs the click (BPM)', mean(rows.map(r => r.tempoErr)), 'lower', 0.05);
  add('gmd.fitMs', 'Typical distance from the grid (ms)', mean(rows.map(r => r.fitMs)), 'lower', 0.2);
  add('gmd.onGrid', 'Notes that sit clearly on the chosen grid', mean(rows.map(r => r.onGrid)), 'higher', 0.002);
  add('gmd.kept', 'Notes kept (not thrown away as noise)', sum(rows, 'kept') / sum(rows, 'notes'), 'higher', 0.002);
  add('gmd.noCollisions', 'Notes that get their own grid cell', mean(rows.map(r => r.cellsPerHit)), 'higher', 0.002);
  add('gmd.consistent', 'Bars that match the core pattern (≤2 changes)', mean(rows.map(r => r.consistent)), 'higher', 0.005);
  add('gmd.swungRead', `Swung recordings read as swung (${sw.length})`, sw.length ? mean(sw.map(r => +r.swingRead)) : null, 'higher', 0.001);
  add('gmd.straightRead', `Straight recordings read as straight (${st.length})`, st.length ? mean(st.map(r => +!r.swingRead)) : null, 'higher', 0.001);
  const byStyle = {};
  rows.forEach(r => { const s = byStyle[r.style] = byStyle[r.style] || { style: r.style, files: 0, grids: {} }; s.files++; s.grids[r.grid] = (s.grids[r.grid] || 0) + 1; });
  return { name: 'gmd', takes: rows.length, metrics, details: Object.values(byStyle) };
}

// ---------- swing on the full Groove MIDI Dataset (held-out half) ----------
// Needs the full dataset: bench/fetch-gmd.sh downloads it (3 MB, not committed).
function gmdSwing() {
  if (!fs.existsSync(path.join(FULL_GMD, 'info.csv'))) return null;
  const kit = JSON.parse(fs.readFileSync(path.join(HERE, 'kits/td11.json'), 'utf8'));
  const rows = loadWindows(FULL_GMD).filter(w => w.heldOut).map(w => {
    const tr = E.transcribe({ events: w.events, kitMap: kit, tempo: { bpm: w.bpm, beatsPerBar: 4 }, bars: SWING_BARS });
    return { file: w.file, label: w.label, swingRead: tr.feel.grid === '8t' || tr.feel.grid === '16t' };
  });
  const metrics = {};
  const add = (key, label, value, better, tol) => { metrics[key] = { label, value, better, tol }; };
  const sw = rows.filter(r => r.label === 'swing'), st = rows.filter(r => r.label === 'straight');
  add('gmdSwing.swingAsSwing', `Swung 8-bar takes read as swung (${sw.length} takes, ${new Set(sw.map(r => r.file)).size} recordings)`, mean(sw.map(r => +r.swingRead)), 'higher', 0.001);
  add('gmdSwing.straightAsStraight', `Straight 8-bar takes read as straight (${st.length} takes, ${new Set(st.map(r => r.file)).size} recordings)`, mean(st.map(r => +!r.swingRead)), 'higher', 0.001);
  return { name: 'gmd-swing (held out, never used for tuning)', takes: rows.length, metrics, details: [] };
}

// ---------- Ranjan's takes ----------
function takes() {
  const dir = path.join(HERE, 'data/takes');
  const labels = JSON.parse(fs.readFileSync(path.join(dir, 'labels.json'), 'utf8')).takes;
  const rows = fs.readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'labels.json').map(file => {
    const take = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const L = labels[file] || {};
    const kitMap = JSON.parse(fs.readFileSync(path.join(HERE, '..', L.kitMap || 'presets/mps850.json'), 'utf8'));
    const grid = take.groove ? E.GRID_BY_STEPS[take.groove.def.stepsPerBeat] : 'auto';
    const tr = E.transcribe({ hits: take.hits.map(h => Object.assign({}, h, { zone: h.zone || undefined })), kitMap, tempo: take, bars: take.bars, latencyMs: L.latencyMs || 0, grid });
    const row = { file, grid: tr.feel.grid };
    if (L.approvedCore) row.approvedOk = sameKeys(coreCells(tr), new Map(Object.entries(L.approvedCore).flatMap(([t, s]) => s.replace(/\s/g, '').split('').map((ch, i) => [`${t}|${Math.round((i / (L.approvedStepsPerBeat || tr.feel.stepsPerBeat)) * 12)}`, ch]).filter(([, ch]) => ch !== '.'))));
    // What was meant: Ranjan's written intention, or the play-along groove (his part only).
    const intended = L.intended || (take.groove && take.groove.def);
    if (intended) {
      const only = take.groove && take.groove.mute && take.groove.mute.length ? new Set(take.groove.mute) : null;
      const fullBars = new Set(tr.bars.filter(b => b.kind === 'full').map(b => b.bar));
      const got = cellsFromTranscription(tr, fullBars);
      if (only) [...got.keys()].forEach(k => { if (!only.has(k.split('|')[0])) got.delete(k); });
      const want = cellsFromGroove(intended, take.bars, only);
      [...want.keys()].forEach(k => { if (!fullBars.has(Number(k.split('|')[1]))) want.delete(k); });
      Object.assign(row, compareCells(got, want), { intended: true });
    }
    return row;
  });
  const metrics = {};
  const add = (key, label, value, better, tol) => { metrics[key] = { label, value, better, tol }; };
  const ap = rows.filter(r => r.approvedOk != null), it = rows.filter(r => r.intended);
  add('takes.approved', 'Readings you confirmed still read the same', ap.length ? mean(ap.map(r => +r.approvedOk)) : null, 'higher', 0.001);
  add('takes.noteF1', 'Notes right vs what you meant (F1)', it.length ? f1({ tp: sum(it, 'tp'), fp: sum(it, 'fp'), fn: sum(it, 'fn') }) : null, 'higher', 0.002);
  return { name: 'takes', takes: rows.length, labelled: it.length, metrics, details: rows };
}

// ---------- run, compare, report ----------
const suites = [synthetic(), gmd(), gmdSwing(), takes()].filter(Boolean);
if (suites.length < 4) console.log('(Swing test on the full Groove MIDI Dataset skipped: run bench/fetch-gmd.sh once to download it.)\n');
const all = Object.assign({}, ...suites.map(s => s.metrics));
const basePath = path.join(HERE, 'baseline.json');
const baseline = fs.existsSync(basePath) ? JSON.parse(fs.readFileSync(basePath, 'utf8')) : null;
const worse = [], better = [];
Object.entries(all).forEach(([k, m]) => {
  const b = baseline && baseline.metrics[k];
  if (!b || b.value == null || m.value == null) return;
  const d = m.value - b.value;
  if ((m.better === 'higher' && d < -m.tol) || (m.better === 'lower' && d > m.tol)) worse.push(k);
  else if ((m.better === 'higher' && d > m.tol) || (m.better === 'lower' && d < -m.tol)) better.push(k);
});
const fmt = (k, v) => (v == null ? '–' : /Ms$|Bpm$/.test(k) ? num(v, 2) : pct(v));

const md = [];
md.push(`# Transcription benchmark`, '', `Engine ${E.NAME} ${E.VERSION} (format v${E.FORMAT_VERSION})${baseline ? `, compared with baseline from engine ${baseline.engine}` : ''}.`, '');
suites.forEach(s => {
  md.push(`## ${s.name} (${s.takes} takes${s.labelled != null ? `, ${s.labelled} with what was meant` : ''})`, '', '| Measure | Score | Baseline |', '|---|---|---|');
  Object.entries(s.metrics).forEach(([k, m]) => { const b = baseline && baseline.metrics[k]; md.push(`| ${m.label} | ${fmt(k, m.value)}${worse.includes(k) ? ' ⚠ worse' : better.includes(k) ? ' ✓ better' : ''} | ${b ? fmt(k, b.value) : '–'} |`); });
  md.push('');
});
const syn = suites[0];
if (syn.details.length) { md.push('### Synthetic grooves with mistakes', '', '| Groove | Takes with a mistake (of 9) | Feel wrong | Core wrong | Wrong notes | Grid read |', '|---|---|---|---|---|---|'); syn.details.forEach(d => md.push(`| ${d.groove} | ${d.takes} | ${d.feelWrong} | ${d.coreWrong} | ${d.wrongNotes} | ${d.grids.join(', ') || '–'} |`)); md.push(''); }
md.push('### Groove MIDI sample: grid read per style', '', '| Style | Files | Grids |', '|---|---|---|');
suites.find(x => x.name === 'gmd').details.forEach(d => md.push(`| ${d.style} | ${d.files} | ${Object.entries(d.grids).map(([g, n]) => `${E.GRIDS[g].label}: ${n}`).join(', ')} |`));
md.push('', '### Your takes', '', '| Take | Grid | Confirmed reading | Notes vs meant |', '|---|---|---|---|');
suites.find(x => x.name === 'takes').details.forEach(d => md.push(`| ${d.file} | ${E.GRIDS[d.grid].label} | ${d.approvedOk == null ? '–' : d.approvedOk ? 'same' : 'CHANGED'} | ${d.intended ? pct(f1(d)) : 'not labelled yet'} |`));
md.push('');

const resDir = path.join(HERE, 'results');
fs.mkdirSync(resDir, { recursive: true });
const result = { engine: E.VERSION, formatVersion: E.FORMAT_VERSION, metrics: Object.fromEntries(Object.entries(all).map(([k, m]) => [k, { label: m.label, value: m.value, better: m.better, tol: m.tol }])) };
fs.writeFileSync(path.join(resDir, 'latest.json'), JSON.stringify(Object.assign({}, result, { suites }), null, 1));
fs.writeFileSync(path.join(resDir, 'latest.md'), md.join('\n'));
console.log(md.join('\n'));
if (args.has('--save-baseline')) { fs.writeFileSync(basePath, JSON.stringify(result, null, 1) + '\n'); console.log('Baseline saved.'); }
if (worse.length) console.log(`\nWORSE than the baseline: ${worse.join(', ')}`);
if (args.has('--check') && worse.length) process.exit(1);
