// Proves the app reads takes exactly as it did before the engine was split
// out: the old js/analysis.js + js/summary.js (from git, at the commit given)
// and the new ones (using engine/) must give identical results on Ranjan's
// real take and on hundreds of synthetic takes, for every grid setting.
//   node tests/equivalence.js [old-commit]   (default d6a628c)
'use strict';
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { loadApp, ENGINE_FILES, ROOT } = require('./load-app');
const { perform } = require('../bench/lib/synth');

const OLD = process.argv[2] || 'd6a628c';
const git = f => execSync(`git show ${OLD}:${f}`, { cwd: ROOT, encoding: 'utf8' });
const base = ['js/kit.js', 'js/kitmap.js', 'js/grooves.js'];
const oldApp = loadApp([...base, 'js/analysis.js', 'js/summary.js'], { 'js/analysis.js': git('js/analysis.js'), 'js/summary.js': git('js/summary.js') });
const newApp = loadApp([...base, ...ENGINE_FILES, 'js/analysis.js', 'js/summary.js']);

// Same shape as the app: hits whose zone is missing are resolved with the kit map on load.
function prep(app, take) {
  const t = JSON.parse(JSON.stringify(take));
  t.hits.forEach(h => { if (!h.zone) h.zone = app.DrumKitMap.resolve(h.note, h.openness == null ? 0 : h.openness); });
  return t;
}
// Comparable form: `hit` references become indexes; the new result's extra `transcription` is left out.
function view(take, r, s) {
  if (!r) return null;
  const idx = h => take.hits.indexOf(h);
  const hit = h => Object.assign({}, h, { hit: idx(h.hit) });
  const out = Object.assign({}, r, { transcription: undefined, hits: r.hits.map(hit), flagged: r.flagged.map(hit),
    match: r.match && Object.assign({}, r.match, { extras: r.match.extras.map(x => ({ piece: x.piece, pos: x.pos, t: x.p.t })) }) });
  const sv = s && { text: s.text, groove: s.groove, core: s.core, coreTracks: s.coreTracks, tracks: s.tracks, full: s.full.map(b => b.bar), partial: s.partial.map(b => b.bar),
    bars: s.bars.map(b => ({ bar: b.bar, tracks: b.tracks, n: b.n, meanOff: b.meanOff, sdOff: b.sdOff, velMean: b.velMean, byTrack: b.byTrack, worst: b.worst, diffs: b.diffs, matchesCore: b.matchesCore,
      hits: b.hits.map(h => [h.track, h.stepInBar, idx(h.hit), h.off]) })) };
  return JSON.stringify([out, sv]);
}

const cases = [];
const takesDir = path.join(ROOT, 'bench/data/takes');
fs.readdirSync(takesDir).filter(f => f.endsWith('.json') && f !== 'labels.json').forEach(f => cases.push({ name: f, take: JSON.parse(fs.readFileSync(path.join(takesDir, f), 'utf8')) }));
oldApp.DrumGrooves.LIBRARY.forEach((g, gi) => ['tight', 'human', 'sloppy'].forEach((profile, pi) => [1, 2].forEach(seed => {
  const { take } = perform(g, { profile, seed: seed * 100 + gi * 7 + pi, bars: 4 });
  cases.push({ name: `${g.id}/${profile}/${seed}`, take });
  // As a play-along take too (the player's part = hi-hat, or everything).
  if (seed === 1) {
    const mute = g.tracks.hihat ? ['hihat'] : [];
    cases.push({ name: `${g.id}/${profile}/play-along`, take: Object.assign({}, take, { groove: { id: g.id, name: g.name, def: g, mute, loops: 4 } }) });
  }
})));

let fails = 0, runs = 0;
cases.forEach(c => ['auto', '8', '16', '8t', '16t'].forEach(grid => [0, 20].forEach(latencyMs => {
  const a = prep(oldApp, c.take), b = prep(newApp, c.take);
  const ra = oldApp.DrumAnalysis.analyze(a, { grid, latencyMs });
  const rb = newApp.DrumAnalysis.analyze(b, { grid, latencyMs });
  const va = view(a, ra, ra && oldApp.DrumSummary.build(a, ra));
  const vb = view(b, rb, rb && newApp.DrumSummary.build(b, rb));
  runs++;
  if (va !== vb) {
    fails++;
    if (fails <= 3) {
      console.log(`DIFFERENT: ${c.name} grid=${grid} latency=${latencyMs}`);
      let k = 0; while (k < va.length && va[k] === vb[k]) k++;
      console.log('  old: …' + String(va).slice(Math.max(0, k - 150), k + 150));
      console.log('  new: …' + String(vb).slice(Math.max(0, k - 150), k + 150));
    }
  }
})));
console.log(`${runs - fails} of ${runs} readings identical (${cases.length} takes × 5 grid settings × 2 latencies).`);
process.exit(fails ? 1 : 0);
