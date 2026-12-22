// "Find grooves" tab: pick a long take, find the key grooves in it (engine/grooves.js),
// and show each one's essence on a step grid that you can play back.
(function () {
  'use strict';
  const A = window.DrumAudio;
  const G = window.DrumGrooves;
  const AN = window.DrumAnalysis;
  const EN = window.DrumEngine;
  const $ = s => document.querySelector(s);
  const els = { take: $('#extract-take'), status: $('#extract-status'), strip: $('#extract-strip'), list: $('#extract-list') };
  // Identity colours for groove letters (the letter is always shown too).
  const COLOURS = ['#58a6ff', '#ffb020', '#3fb950', '#d2a8ff', '#ff7b72', '#39c5cf', '#e3b341', '#f778ba'];
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  let takes = [];
  let current = null;   // { take, tr, result }
  let play = null;      // { bus, btn, label, timer }

  function takeLabel(t) {
    const full = t.bars || 0;
    return `${new Date(t.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · ${t.bpm} BPM · ${full} bars`;
  }

  function onShow() {
    takes = window.DrumRecorder ? window.DrumRecorder.takes().filter(t => !t.check) : [];
    const keep = current && takes.find(t => t.id === current.take.id);
    els.take.innerHTML = takes.length
      ? takes.map(t => `<option value="${esc(t.id)}">${esc(takeLabel(t))}</option>`).join('')
      : '<option value="">No takes yet: record one on the Record tab</option>';
    if (keep) els.take.value = keep.id;
    analyse();
  }

  function analyse() {
    stop();
    const take = takes.find(t => t.id === els.take.value);
    els.strip.innerHTML = ''; els.list.innerHTML = '';
    if (!take) { current = null; els.status.textContent = ''; return; }
    const latencyMs = take.free ? 0 : (window.DrumRecorder ? window.DrumRecorder.latencyMs() : 0);
    const r = AN.analyze(take, { grid: 'auto', latencyMs });
    if (!r) { current = null; els.status.textContent = 'No recognised hits in this take.'; return; }
    const tr = r.transcription;
    const result = EN.extractGrooves(tr);
    current = { take, tr, result, toTake: r.toTake || (ms => ms) };
    render();
  }

  // A note when some grooves aren't plain 1-bar grooves.
  function odd(result) {
    const two = result.grooves.filter(g => g.groove.bars === 2).length, cyc = result.grooves.filter(g => g.groove.bars === 1 && g.groove.beatsPerBar !== 4);
    const bits = [];
    if (two) bits.push(`${two === result.grooves.length ? 'your playing repeats every 2 bars, so ' + (two === 1 ? 'it is' : 'each is') : two + (two === 1 ? ' of them repeats' : ' of them repeat') + ' every 2 bars, so ' + (two === 1 ? 'it is' : 'they are')} 2 bars long`);
    if (cyc.length) bits.push(`${cyc.map(g => g.letter).join(' and ')} ${cyc.length === 1 ? 'repeats' : 'repeat'} every ${cyc[0].groove.beatsPerBar} beats, across the bar lines`);
    return bits.length ? ` (${bits.join('; ')})` : '';
  }

  function render() {
    const { take, tr, result } = current;
    const full = tr.bars.filter(b => b.kind === 'full').length;
    const n = result.grooves.length;
    els.status.textContent = !n
      ? `${full} full bar${full === 1 ? '' : 's'}, but no groove was repeated enough to count (a groove needs at least ${result.minBars} bars). Try a longer take.`
      : `${full} bars → ${n} key groove${n === 1 ? '' : 's'}${odd(result)}. A groove counts if you played it for at least ${result.minBars} bars.`;
    const colour = {};
    result.grooves.forEach((g, i) => { colour[g.letter] = COLOURS[i % COLOURS.length]; });
    // Section strip: one box per bar, lettered by groove.
    els.strip.innerHTML = result.strip.map(s => s.label
      ? `<span class="sb g" style="background:${colour[s.label]}" title="Bar ${s.bar}: groove ${s.label}">${s.label}</span>`
      : `<span class="sb" title="Bar ${s.bar}${s.kind === 'full' ? ': not one of the key grooves' : ''}">${s.kind === 'full' ? '·' : ''}</span>`).join('');
    els.list.innerHTML = result.grooves.map((g, i) => {
      const barsText = g.ranges.map(([a, b]) => (a === b ? a : `${a}–${b}`)).join(', ');
      return `<div class="xcard" data-i="${i}">
        <div class="xcard-head">
          <h3><span class="swatch" style="background:${colour[g.letter]}"></span>Groove ${g.letter}</h3>
          <span class="muted small grow">${g.barCount} bar${g.barCount === 1 ? '' : 's'} (bar${g.ranges.length > 1 || g.ranges[0][0] !== g.ranges[0][1] ? 's' : ''} ${esc(barsText)})</span>
          <button class="small-btn" data-act="essence">▶ Play groove</button>
          <button class="small-btn" data-act="yours" title="Your own most typical ${unitWord(g.groove)} of this groove (around bar ${g.typicalBars[0]}), with your real timing and dynamics">▶ Your ${unitWord(g.groove)}</button>
          <button class="small-btn" data-act="save">Save to Grooves</button>
        </div>
        <div class="ggrid">${window.DrumSummary.gridHTML(g.groove)}</div>
        <div class="xsim"><div class="xsim-head">Similar real grooves <span class="muted small">from Google's Groove MIDI Dataset, for ideas</span></div><div class="xsim-list muted small">Looking…</div></div>
      </div>`;
    }).join('');
    findSimilar();
  }

  // The 2 closest real grooves from the library, for each groove found.
  async function findSimilar() {
    const cur = current;
    cur.refs = [];
    const lists = els.list.querySelectorAll('.xsim-list');
    if (!window.DrumLibrary) { lists.forEach(l => { l.textContent = 'The groove library isn\'t available.'; }); return; }
    for (let i = 0; i < cur.result.grooves.length; i++) {
      const g = cur.result.grooves[i];
      let refs = [];
      try { refs = await window.DrumLibrary.find(g.groove, '', g.groove.bpm, 2); } catch (e) { refs = []; }
      if (current !== cur) return;
      cur.refs[i] = refs.map(r => window.DrumLibrary.asGroove(Object.assign({}, r, { ref: '' })));
      lists[i].classList.toggle('muted', !refs.length);
      lists[i].innerHTML = !refs.length ? 'The groove library didn\'t load. Open the app through start.command.'
        : refs.map((r, k) => `<div class="xsim-item">
            <div class="xcard-head"><b>${esc(r.style[0].toUpperCase() + r.style.slice(1))}</b>
              <span class="muted small grow">${Math.round(r.similarity * 100)}% like yours · ${r.feel} · played at ${r.bpm} BPM by ${esc(r.drummer.replace('drummer', 'drummer '))}</span>
              <button class="small-btn" data-act="refplay" data-r="${k}">▶ Play</button>
              <button class="small-btn" data-act="refsave" data-r="${k}">Save to Grooves</button></div>
            <div class="ggrid">${window.DrumSummary.gridHTML(cur.refs[i][k])}</div></div>`).join('');
    }
  }

  function stop() {
    if (!play) return;
    clearTimeout(play.timer);
    play.bus.disconnect();
    if (play.ph) play.ph();
    play.btn.textContent = play.label; play.btn.classList.remove('playing');
    play = null;
  }

  // def (optional): the groove being played, for a playhead on its grid (`where`: the grid or card).
  async function start(btn, events, durMs, def, where, stepMs) {
    stop();
    await A.ready();
    const ctx = await A.resume();
    const bus = A.bus('kit');
    const t0 = ctx.currentTime + 0.15;
    events.forEach(e => A.play(e.zone, e.velocity, t0 + e.t / 1000, e.openness || 0, bus));
    play = { bus, btn, label: btn.textContent, timer: setTimeout(stop, durMs + 600),
      ph: def && where && window.DrumSummary ? window.DrumSummary.playhead(where, t0, (stepMs || 60000 / def.bpm / def.stepsPerBeat) / 1000, G.steps(def), durMs / 1000) : null };
    btn.textContent = '■ Stop'; btn.classList.add('playing');
  }

  // Your own most typical stretch of a groove (a bar, 2 bars or a 3-beat cycle),
  // played twice, from the take's real hits.
  function yourEvents(g) {
    const { take, tr, toTake } = current;
    const n = tr.feel.stepsPerBar, stepMs = 60000 / take.bpm / tr.feel.stepsPerBeat;
    const ty = g.typical || { start: (g.typicalBars[0] - 1) * n, len: n * g.typicalBars.length };
    const step = h => (h.bar - 1) * n + h.stepInBar;
    const hs = tr.hits.filter(h => h.zone && take.hits[h.i] && step(h) >= ty.start && step(h) < ty.start + ty.len);
    if (!hs.length) return { events: [], durMs: 0 };
    const t0 = toTake(ty.start * stepMs), unit = toTake((ty.start + ty.len) * stepMs) - t0;
    const events = [];
    for (let loop = 0; loop < 2; loop++) {
      hs.forEach(h => { const hit = take.hits[h.i]; events.push({ zone: hit.zone, velocity: hit.velocity, openness: hit.openness || 0, t: Math.max(0, hit.t - t0) + loop * unit }); });
    }
    return { events, durMs: unit * 2 };
  }
  const unitWord = d => (d.bars > 1 ? `${d.bars} bars` : d.beatsPerBar !== 4 ? `${d.beatsPerBar}-beat cycle` : 'bar');

  els.take.addEventListener('change', analyse);
  els.list.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn || !current) return;
    const g = current.result.grooves[Number(btn.closest('.xcard').dataset.i)];
    if (play && play.btn === btn) { stop(); return; }
    const ref = btn.dataset.r != null && current.refs && current.refs[Number(btn.closest('.xcard').dataset.i)]
      ? current.refs[Number(btn.closest('.xcard').dataset.i)][Number(btn.dataset.r)] : null;
    if (btn.dataset.act === 'refplay' && ref) {
      const loops = 4, bpm = g.groove.bpm;
      start(btn, G.events(ref, { bpm, loops }), (60000 / bpm) * ref.beatsPerBar * ref.bars * loops, ref, btn.closest('.xsim-item'), 60000 / bpm / ref.stepsPerBeat);
    } else if (btn.dataset.act === 'refsave' && ref) {
      G.addUserGroove(Object.assign({}, ref, { id: 'lib-' + ref.id }));
      btn.textContent = 'Saved'; btn.disabled = true;
    } else if (btn.dataset.act === 'essence') {
      const loops = 4;
      const def = g.groove;
      start(btn, G.events(def, { bpm: def.bpm, loops }), (60000 / def.bpm) * def.beatsPerBar * def.bars * loops, def, btn.closest('.xcard').querySelector('.ggrid'));
    } else if (btn.dataset.act === 'yours') {
      const { events, durMs } = yourEvents(g);
      if (events.length) start(btn, events, durMs, g.groove, btn.closest('.xcard').querySelector('.ggrid'), durMs / 2 / G.steps(g.groove));
    } else if (btn.dataset.act === 'save') {
      const when = new Date(current.take.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      G.addUserGroove(Object.assign({}, g.groove, {
        id: `found-${current.take.id}-${g.letter}`, name: `Groove ${g.letter} from ${when}`,
        focus: `Found in your take from ${when}: the notes you played in most of its ${g.barCount} bars.`,
      }));
      btn.textContent = 'Saved'; btn.disabled = true;
    }
  });

  window.DrumExtract = { onShow, stop };
})();
