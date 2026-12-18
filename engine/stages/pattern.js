// Stage 5, pattern: the take written out bar by bar, the core groove (each
// step played in at least half of the full bars), and how each bar differs
// from the core (fills, variations, slips).
(function (root) {
  'use strict';
  const E = root.DrumEngine;
  const { mean, sd } = E.util;

  // hits: labelled hits (with bar, stepInBar, track, char, off, velocity)
  E.stages.pattern = function pattern(hits, { beatsPerBar, bars: barsHint = 0 }, spb) {
    const n = spb * beatsPerBar;
    const tracks = E.TRACK_ORDER.filter(t => hits.some(h => h.track === t));
    const lastBar = Math.max(barsHint || 0, ...hits.map(h => h.bar));
    const bars = [];
    for (let b = 1; b <= lastBar; b++) bars.push({ bar: b, cells: {}, hits: [] });
    hits.forEach((h, k) => {
      const bar = bars[h.bar - 1];
      if (!bar) return;
      const key = h.track + ':' + h.stepInBar;
      const prev = bar.cells[key];
      if (!prev || h.velocity > prev.velocity) bar.cells[key] = { track: h.track, step: h.stepInBar, ch: h.char, velocity: h.velocity };
      bar.hits.push(k);
    });

    bars.forEach(bar => {
      const list = bar.hits.map(k => hits[k]);
      bar.tracks = {};
      tracks.forEach(t => {
        const s = Array(n).fill('.');
        Object.values(bar.cells).forEach(c => { if (c.track === t) s[c.step] = c.ch; });
        bar.tracks[t] = s.join('');
      });
      const offs = list.map(h => h.off);
      bar.n = list.length;
      bar.meanOff = mean(offs); bar.sdOff = sd(offs);
      bar.velMean = mean(list.map(h => h.velocity));
      bar.byTrack = {};
      tracks.forEach(t => {
        const l = list.filter(h => h.track === t);
        if (l.length) bar.byTrack[t] = { meanOff: mean(l.map(h => h.off)), vel: mean(l.map(h => h.velocity)), n: l.length };
      });
      // The worst-timed notes in the bar, named by count.
      bar.worst = list.filter(h => Math.abs(h.off) > E.FLAG_MS).sort((a, b) => Math.abs(b.off) - Math.abs(a.off)).slice(0, 3)
        .map(h => ({ track: h.track, count: E.countName(h.stepInBar, spb), off: h.off }));
      // A bar is "full" if it isn't just a closing hit (e.g. one crash on the next downbeat).
      bar.kind = !bar.n ? 'empty' : bar.n >= Math.max(3, beatsPerBar) ? 'full' : 'partial';
    });

    const full = bars.filter(b => b.kind === 'full');
    const core = {};
    tracks.forEach(t => {
      const s = Array(n).fill('.');
      for (let i = 0; i < n; i++) {
        const chars = full.map(b => b.tracks[t][i]).filter(c => c !== '.');
        if (full.length && chars.length >= full.length / 2) {
          const counts = {};
          chars.forEach(c => { counts[c] = (counts[c] || 0) + 1; });
          s[i] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
        }
      }
      if (s.some(c => c !== '.')) core[t] = s.join('');
    });
    const coreTracks = E.TRACK_ORDER.filter(t => core[t]);

    const isHit = c => c && c !== '.';
    bars.filter(b => b.kind !== 'empty').forEach(bar => {
      bar.diffs = [];
      tracks.forEach(t => {
        const a = core[t] || '.'.repeat(n), b = bar.tracks[t];
        const name = E.TRACK_NAME[t].toLowerCase();
        for (let i = 0; i < n; i++) {
          const count = E.countName(i, spb);
          if (isHit(a[i]) && !isHit(b[i])) bar.diffs.push({ kind: 'missing', track: t, step: i, text: `no ${name} on ${count}` });
          else if (!isHit(a[i]) && isHit(b[i])) bar.diffs.push({ kind: 'extra', track: t, step: i, text: `extra ${name} on ${count}` });
          else if (t === 'hihat' && isHit(a[i]) && /[oO]/.test(a[i]) !== /[oO]/.test(b[i])) bar.diffs.push({ kind: 'articulation', track: t, step: i, text: `hi-hat ${/[oO]/.test(b[i]) ? 'open' : 'closed'} on ${count}` });
        }
      });
      bar.matchesCore = bar.diffs.length === 0;
    });
    return { stepsPerBar: n, tracks, bars, core, coreTracks };
  };
})(typeof window !== 'undefined' ? window : globalThis);
