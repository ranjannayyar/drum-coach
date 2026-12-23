// AI coach, step 1: the coach's view of a take. Pure measuring code, no AI.
// Turns a take into what you actually played, written in the groove notation
// (one character per step), bar by bar, with timing and loudness per bar.
// The same text is what the AI coach reads, so you can check it's right.
(function () {
  'use strict';
  const AN = window.DrumAnalysis;
  const G = window.DrumGrooves;
  const EN = window.DrumEngine;
  const { TRACK_ORDER, TRACK_NAME, COUNT, countName } = EN;
  const signed = ms => `${ms > 0 ? '+' : ms < 0 ? '−' : '±'}${Math.abs(Math.round(ms))} ms`;

  // The bars, core pattern and labels come from the transcription engine
  // (engine/), via the analysis. This file writes them out for people and the AI.
  function build(take, analysis) {
    if (!analysis || !analysis.hits.length) return null;
    const tr = analysis.transcription;
    const spb = tr.feel.stepsPerBeat;
    const n = tr.feel.stepsPerBar;
    const tracks = tr.pattern.allTracks;
    const bars = tr.bars.map(b => Object.assign({}, b, {
      hits: b.hits.map(k => Object.assign({ track: tr.hits[k].track, stepInBar: tr.hits[k].stepInBar }, analysis.hits[k])),
      diffs: b.diffs ? b.diffs.map(d => d.text) : undefined,
    }));
    const full = bars.filter(b => b.kind === 'full');
    const partial = bars.filter(b => b.kind === 'partial');
    const core = tr.pattern.core;
    const coreTracks = tr.pattern.tracks;
    const groove = {
      id: 'take-' + take.id, name: 'What you played', style: 'From your take', bpm: take.bpm,
      beatsPerBar: take.beatsPerBar, stepsPerBeat: spb, bars: 1, level: 0,
      focus: `Your core pattern from the take on ${new Date(take.createdAt).toLocaleString()}.`,
      tracks: Object.fromEntries(coreTracks.map(t => [t, core[t]])),
    };
    const s = { take, analysis, transcription: tr, spb, n, tracks, bars, full, partial, core, coreTracks, groove };
    s.text = describe(s);
    return s;
  }

  // Bar strings split into beats so they're easy to read: "x.x. x.x. x.x. x.x."
  const beats = (str, spb) => str.match(new RegExp(`.{1,${spb}}`, 'g')).join(' ');

  function describe(s) {
    const { take, analysis: r, spb, n } = s;
    const counting = Array.from({ length: n }, (_, i) => countName(i, spb).split(' ').pop()).join(' ');
    const lines = [];
    lines.push(`TAKE: ${take.bpm} BPM, ${take.beatsPerBar}/4, ${s.full.length} full bar${s.full.length === 1 ? '' : 's'}${s.partial.length ? ` plus ${s.partial.length} partial` : ''}, ${r.n} hits. Read on a grid of ${r.gridLabel} (${spb} steps per beat, ${n} per bar). ${take.free ? `Recorded WITHOUT the app's click (the player used their own metronome or none): the tempo and where bar 1 starts were worked out from the playing, so timing is measured against the player's own steady pulse (not a click), and bar 1 could be off by a beat.` : `Timing is corrected for ${r.latencyMs} ms of laptop latency.`}`);
    if (take.groove) lines.push(`This was a play-along take with the groove "${take.groove.name}"${take.groove.mute.length ? ` (the player's part: ${take.groove.mute.join(', ')})` : ''}.`);
    lines.push('');
    lines.push(`NOTATION: one character per step. x = hit, X = accent (clearly louder), g = ghost note (clearly softer), . = rest. On hi-hat: o = open, O = accented open, h = half-open. Steps are grouped by beat. Count per step: ${counting}`);
    lines.push('');
    lines.push(`CORE PATTERN (steps played in at least half the full bars):`);
    s.coreTracks.forEach(t => lines.push(`  ${TRACK_NAME[t].padEnd(11)} ${beats(s.core[t], spb)}`));
    lines.push('');
    lines.push(`BAR BY BAR (timing: + = late/behind the ${take.free ? 'pulse' : 'click'}, − = early/rushing; vel = average MIDI velocity 1–127):`);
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
  function gridHTML(g, opts = {}) {
    // Long grooves (more than 2 bars, or wider than about 32 steps over several bars) are shown
    // one bar under the other, so they read like a page; steps keep their place in the groove.
    const n = G.steps(g), perBar = g.stepsPerBeat * g.beatsPerBar;
    if (g.bars > 1 && (g.bars > 2 || n > 32)) {
      const cut = (t, b) => (t ? G.clean(t).slice(b * perBar, (b + 1) * perBar) : t);
      const part = (x, b) => x && Object.assign({}, x, { bars: 1, tracks: Object.fromEntries(Object.entries(x.tracks).map(([k, v]) => [k, cut(v, b)])) });
      return Array.from({ length: g.bars }, (_, b) => `<div class="gbar"><div class="muted small">Bar ${b + 1}</div>${gridOne(part(g, b), Object.assign({}, opts, { base: part(opts.base, b) }), b * perBar)}</div>`).join('');
    }
    return gridOne(g, opts, 0);
  }
  function gridOne(g, { mute = new Set(), base = null } = {}, offset = 0) {
    const n = G.steps(g);
    const tracks = TRACK_ORDER.filter(t => g.tracks[t] || (base && base.tracks[t]));
    const counts = COUNT[g.stepsPerBeat] || [];
    const cols = `90px repeat(${n}, minmax(18px, 1fr))`;
    let html = `<div class="ggrid-row count" style="grid-template-columns:${cols}"><div></div>${Array.from({ length: n }, (_, i) => {
      const sub = i % g.stepsPerBeat, beat = Math.floor(i / g.stepsPerBeat) % g.beatsPerBar + 1;
      return `<div class="gcount${sub === 0 ? ' beat' : ''}" data-step="${i + offset}">${sub === 0 ? beat : counts[sub]}</div>`;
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
        return `<div class="gcell${i % g.stepsPerBeat === 0 ? ' beat' : ''}${diff}" data-step="${i + offset}"><span class="${cls}${open}"></span></div>`;
      }).join('')}</div>`;
    });
    return html;
  }

  // Playhead: lights up the step being played in every grid inside `where` (a grid or a card
  // holding several, e.g. Variation / Yours views) that has `steps` steps. `startAudio` is the
  // audio-clock time of step 0; the pattern repeats until stop() is called or `durSec` runs out.
  function playhead(where, startAudio, stepSec, steps, durSec) {
    const A = window.DrumAudio;
    if (!where || !A || !A.get() || !(stepSec > 0) || !steps) return () => {};
    const grids = [...(where.matches && where.matches('.ggrid') ? [where] : []), ...where.querySelectorAll('.ggrid')]
      .filter(g => g.querySelectorAll('.gcount[data-step]').length === steps);
    let raf = 0, last = -1, done = false;
    const clear = () => grids.forEach(g => g.querySelectorAll('.now').forEach(x => x.classList.remove('now')));
    const tick = () => {
      if (done) return;
      const el = A.get().currentTime - startAudio;
      if (durSec && el > durSec) { stop(); return; }
      const step = el < 0 ? -1 : Math.floor(el / stepSec) % steps;
      if (step !== last) {
        clear();
        if (step >= 0) grids.forEach(g => g.querySelectorAll(`[data-step="${step}"]`).forEach(x => x.classList.add('now')));
        last = step;
      }
      raf = requestAnimationFrame(tick);
    };
    function stop() { done = true; cancelAnimationFrame(raf); clear(); }
    tick();
    return stop;
  }

  window.DrumSummary = { build, describe, gridHTML, countName, playhead, TRACK_ORDER, TRACK_NAME };
})();
