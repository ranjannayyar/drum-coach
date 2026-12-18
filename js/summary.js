// AI coach, step 1: the coach's view of a take. Pure measuring code, no AI.
// Turns a take into what you actually played, written in the groove notation
// (one character per step), bar by bar, with timing and loudness per bar.
// The same text is what the AI coach reads, so you can check it's right.
(function () {
  'use strict';
  const AN = window.DrumAnalysis;
  const G = window.DrumGrooves;

  const TRACK_ORDER = ['crash1', 'crash2', 'ride', 'ride_bell', 'hihat', 'hh_pedal', 'tom1', 'tom2', 'tom3', 'tom4', 'snare', 'snare_rim', 'kick'];
  const TRACK_NAME = { crash1: 'Crash 1', crash2: 'Crash 2', ride: 'Ride', ride_bell: 'Ride bell', hihat: 'Hi-hat', hh_pedal: 'Hi-hat foot',
    tom1: 'Tom 1', tom2: 'Tom 2', tom3: 'Tom 3', tom4: 'Floor tom', snare: 'Snare', snare_rim: 'Snare rim', kick: 'Kick' };
  const PER_BEAT = { 8: 2, 16: 4, '8t': 3, '16t': 6 };
  const COUNT = { 2: ['', '&'], 3: ['', 'trip', 'let'], 4: ['', 'e', '&', 'a'], 6: ['', 'ta', 'ki', '&', 'ta', 'ki'] };

  const mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
  const sd = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
  const median = a => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
  const signed = ms => `${ms > 0 ? '+' : ms < 0 ? '−' : '±'}${Math.abs(Math.round(ms))} ms`;

  // Which groove track a hit belongs to, and its hi-hat character (x closed, h half, o open).
  function trackOf(h) {
    const z = h.zone;
    if (z === 'hh_closed' || z === 'hh_open') {
      const o = h.hit.openness;
      const open = z === 'hh_open' || (o != null && o >= 0.5);
      return { track: 'hihat', ch: open ? 'o' : o != null && o >= 0.25 ? 'h' : 'x' };
    }
    return { track: z, ch: 'x' };
  }

  // Name a step in counting language: "3 &", "2 e", "4".
  function countName(stepInBar, spb) {
    const beat = Math.floor(stepInBar / spb) + 1, sub = stepInBar % spb;
    return COUNT[spb] && COUNT[spb][sub] ? `${beat} ${COUNT[spb][sub]}` : String(beat);
  }

  function build(take, analysis) {
    if (!analysis || !analysis.hits.length) return null;
    const spb = PER_BEAT[analysis.grid];
    const bpb = take.beatsPerBar;
    const n = spb * bpb;

    // Loudness per track decides accents (X) and ghost notes (g).
    const velsByTrack = {};
    analysis.hits.forEach(h => { const { track } = trackOf(h); (velsByTrack[track] = velsByTrack[track] || []).push(h.velocity); });
    const medVel = Object.fromEntries(Object.entries(velsByTrack).map(([k, v]) => [k, median(v)]));
    const dyn = (track, ch, vel) => {
      const m = medVel[track];
      const loud = vel >= m + 16 && vel >= 90;
      const soft = vel <= m - 25 || vel < 40;
      if (loud) return ch === 'o' ? 'O' : ch === 'x' ? 'X' : ch;
      if (soft && ch === 'x' && (track === 'snare' || track === 'hihat' || track === 'snare_rim')) return 'g';
      return ch;
    };

    const lastBar = Math.max(take.bars || 0, ...analysis.hits.map(h => h.bar));
    const bars = [];
    for (let b = 1; b <= lastBar; b++) bars.push({ bar: b, cells: {}, hits: [] });
    analysis.hits.forEach(h => {
      const bar = bars[h.bar - 1];
      if (!bar) return;
      const stepInBar = (h.beat - 1) * spb + h.sub;
      const { track, ch } = trackOf(h);
      const key = track + ':' + stepInBar;
      const prev = bar.cells[key];
      if (!prev || h.velocity > prev.velocity) bar.cells[key] = { track, step: stepInBar, ch: dyn(track, ch, h.velocity), velocity: h.velocity };
      bar.hits.push(Object.assign({ track, stepInBar }, h));
    });

    const tracks = TRACK_ORDER.filter(t => velsByTrack[t]);
    bars.forEach(bar => {
      bar.tracks = {};
      tracks.forEach(t => {
        const s = Array(n).fill('.');
        Object.values(bar.cells).forEach(c => { if (c.track === t) s[c.step] = c.ch; });
        bar.tracks[t] = s.join('');
      });
      const offs = bar.hits.map(h => h.off);
      bar.n = bar.hits.length;
      bar.meanOff = mean(offs); bar.sdOff = sd(offs);
      bar.velMean = mean(bar.hits.map(h => h.velocity));
      bar.byTrack = {};
      tracks.forEach(t => {
        const list = bar.hits.filter(h => h.track === t);
        if (list.length) bar.byTrack[t] = { meanOff: mean(list.map(h => h.off)), vel: mean(list.map(h => h.velocity)), n: list.length };
      });
      // The worst-timed notes in the bar, named by count.
      bar.worst = bar.hits.filter(h => Math.abs(h.off) > AN.FLAG_MS).sort((a, b) => Math.abs(b.off) - Math.abs(a.off)).slice(0, 3)
        .map(h => ({ track: h.track, count: countName(h.stepInBar, spb), off: h.off }));
    });

    // A bar is "full" if it isn't just a closing hit (e.g. one crash on the next downbeat).
    const full = bars.filter(b => b.n >= Math.max(3, bpb));
    const partial = bars.filter(b => b.n > 0 && b.n < Math.max(3, bpb));

    // Your core pattern: each step played in at least half of the full bars.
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
    const coreTracks = TRACK_ORDER.filter(t => core[t]);
    const isHit = c => c && c !== '.';
    full.concat(partial).forEach(bar => {
      bar.diffs = [];
      tracks.forEach(t => {
        const a = core[t] || '.'.repeat(n), b = bar.tracks[t];
        for (let i = 0; i < n; i++) {
          if (isHit(a[i]) && !isHit(b[i])) bar.diffs.push(`no ${TRACK_NAME[t].toLowerCase()} on ${countName(i, spb)}`);
          else if (!isHit(a[i]) && isHit(b[i])) bar.diffs.push(`extra ${TRACK_NAME[t].toLowerCase()} on ${countName(i, spb)}`);
          else if (t === 'hihat' && isHit(a[i]) && /[oO]/.test(a[i]) !== /[oO]/.test(b[i])) bar.diffs.push(`hi-hat ${/[oO]/.test(b[i]) ? 'open' : 'closed'} on ${countName(i, spb)}`);
        }
      });
      bar.matchesCore = bar.diffs.length === 0;
    });

    const groove = {
      id: 'take-' + take.id, name: 'What you played', style: 'From your take', bpm: take.bpm,
      beatsPerBar: bpb, stepsPerBeat: spb, bars: 1, level: 0,
      focus: `Your core pattern from the take on ${new Date(take.createdAt).toLocaleString()}.`,
      tracks: Object.fromEntries(coreTracks.map(t => [t, core[t]])),
    };
    const s = { take, analysis, spb, n, tracks, bars, full, partial, core, coreTracks, groove };
    s.text = describe(s);
    return s;
  }

  // Bar strings split into beats so they're easy to read: "x.x. x.x. x.x. x.x."
  const beats = (str, spb) => str.match(new RegExp(`.{1,${spb}}`, 'g')).join(' ');

  function describe(s) {
    const { take, analysis: r, spb, n } = s;
    const counting = Array.from({ length: n }, (_, i) => countName(i, spb).split(' ').pop()).join(' ');
    const lines = [];
    lines.push(`TAKE: ${take.bpm} BPM, ${take.beatsPerBar}/4, ${s.full.length} full bar${s.full.length === 1 ? '' : 's'}${s.partial.length ? ` plus ${s.partial.length} partial` : ''}, ${r.n} hits. Read on a grid of ${r.gridLabel} (${spb} steps per beat, ${n} per bar). Timing is corrected for ${r.latencyMs} ms of laptop latency.`);
    if (take.groove) lines.push(`This was a play-along take with the groove "${take.groove.name}"${take.groove.mute.length ? ` (the player's part: ${take.groove.mute.join(', ')})` : ''}.`);
    lines.push('');
    lines.push(`NOTATION: one character per step. x = hit, X = accent (clearly louder), g = ghost note (clearly softer), . = rest. On hi-hat: o = open, O = accented open, h = half-open. Steps are grouped by beat. Count per step: ${counting}`);
    lines.push('');
    lines.push(`CORE PATTERN (steps played in at least half the full bars):`);
    s.coreTracks.forEach(t => lines.push(`  ${TRACK_NAME[t].padEnd(11)} ${beats(s.core[t], spb)}`));
    lines.push('');
    lines.push('BAR BY BAR (timing: + = late/behind the click, − = early/rushing; vel = average MIDI velocity 1–127):');
    s.bars.forEach(bar => {
      if (!bar.n) { lines.push(`Bar ${bar.bar}: nothing played.`); return; }
      const kind = s.partial.includes(bar) ? ' (partial bar)' : '';
      lines.push(`Bar ${bar.bar}${kind}: average ${signed(bar.meanOff)}, spread ±${Math.round(bar.sdOff)} ms, vel ${Math.round(bar.velMean)}. ${bar.matchesCore ? 'Same as the core pattern.' : 'Differs from the core: ' + bar.diffs.slice(0, 6).join('; ') + (bar.diffs.length > 6 ? '; …' : '') + '.'}`);
      s.tracks.forEach(t => {
        if (bar.tracks[t].includes('x') || /[^.]/.test(bar.tracks[t])) {
          const bt = bar.byTrack[t];
          lines.push(`  ${TRACK_NAME[t].padEnd(11)} ${beats(bar.tracks[t], spb)}   ${signed(bt.meanOff)}, vel ${Math.round(bt.vel)}`);
        }
      });
      if (bar.worst.length) lines.push(`  Off the grid: ${bar.worst.map(w => `${TRACK_NAME[w.track].toLowerCase()} on ${w.count} ${signed(w.off)}`).join('; ')}`);
    });
    lines.push('');
    lines.push('PER DRUM (whole take):');
    r.pieces.forEach(p => lines.push(`  ${p.name}: ${p.n} hits, average ${signed(p.meanOff)}, spread ±${Math.round(p.sdOff)} ms, ${Math.round(p.onTime * 100)}% within ±${AN.ON_TIME_MS} ms, velocity ${Math.round(p.velMean)} (varies ±${Math.round(p.velCv * 100)}%)`));
    if (r.hatAccents) lines.push(`  Hi-hat velocity by position in the beat: ${r.hatAccents.map(a => `${a.label} ${a.vel ? Math.round(a.vel) : '–'} (${a.n})`).join(', ')}`);
    lines.push('');
    lines.push('OVERALL:');
    lines.push(`  Average ${signed(r.meanOff)}, spread ±${Math.round(r.sdOff)} ms, ${Math.round(r.onTime * 100)}% of hits within ±${AN.ON_TIME_MS} ms. Tempo drift ${r.driftPerBar >= 0 ? '+' : '−'}${Math.abs(r.driftPerBar).toFixed(1)} ms per bar (played about ${Math.round(r.bpmPlayed)} BPM).`);
    r.summary.forEach(l => lines.push('  ' + l));
    return lines.join('\n');
  }

  // HTML step grid for a groove. `base` (optional) marks the cells that differ from it.
  function gridHTML(g, { mute = new Set(), base = null } = {}) {
    const n = G.steps(g);
    const tracks = TRACK_ORDER.filter(t => g.tracks[t] || (base && base.tracks[t]));
    const counts = COUNT[g.stepsPerBeat] || [];
    const cols = `90px repeat(${n}, minmax(18px, 1fr))`;
    let html = `<div class="ggrid-row count" style="grid-template-columns:${cols}"><div></div>${Array.from({ length: n }, (_, i) => {
      const sub = i % g.stepsPerBeat, beat = Math.floor(i / g.stepsPerBeat) % g.beatsPerBar + 1;
      return `<div class="gcount${sub === 0 ? ' beat' : ''}" data-step="${i}">${sub === 0 ? beat : counts[sub]}</div>`;
    }).join('')}</div>`;
    tracks.forEach(t => {
      const str = G.clean(g.tracks[t] || '.'.repeat(n));
      const b = base && base.tracks[t] ? G.clean(base.tracks[t]) : base ? '.'.repeat(n) : null;
      html += `<div class="ggrid-row${mute.has(t) ? ' muted' : ''}" style="grid-template-columns:${cols}"><div class="glabel">${TRACK_NAME[t]}</div>${str.split('').map((ch, i) => {
        const cls = ch === '.' || ch === '-' ? '' : ch === 'X' || ch === 'O' ? 'hit accent' : ch === 'g' ? 'hit ghost' : 'hit';
        const open = t === 'hihat' && (ch === 'o' || ch === 'O') ? ' open' : t === 'hihat' && ch === 'h' ? ' half' : '';
        let diff = '';
        if (b) {
          const was = b[i] || '.';
          if (was !== ch) diff = ch === '.' || ch === '-' ? ' removed' : was === '.' || was === '-' ? ' added' : ' changed';
        }
        return `<div class="gcell${i % g.stepsPerBeat === 0 ? ' beat' : ''}${diff}" data-step="${i}"><span class="${cls}${open}"></span></div>`;
      }).join('')}</div>`;
    });
    return html;
  }

  window.DrumSummary = { build, describe, gridHTML, countName, TRACK_ORDER, TRACK_NAME };
})();
