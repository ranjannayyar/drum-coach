// Slice 4: the Grooves tab. Pick a groove, see it on a step grid, loop it,
// mute the parts you want to play yourself, and record a play-along take.
(function () {
  'use strict';
  const G = window.DrumGrooves;
  const A = window.DrumAudio;
  const $ = s => document.querySelector(s);
  const els = {
    list: $('#groove-list'), title: $('#groove-title'), meta: $('#groove-meta'), focus: $('#groove-focus'),
    grid: $('#groove-grid'), play: $('#groove-play'), bpm: $('#groove-bpm'), click: $('#groove-click'),
    parts: $('#groove-parts'), loops: $('#groove-loops'), record: $('#groove-record'),
    similar: $('#groove-similar-list'),
    importInput: $('#groove-import'), exportBtn: $('#groove-export'), deleteBtn: $('#groove-delete'), msg: $('#groove-msg'),
  };
  const TRACK_ORDER = ['crash1', 'crash2', 'ride', 'ride_bell', 'hihat', 'hh_pedal', 'tom1', 'tom2', 'tom3', 'tom4', 'snare', 'snare_rim', 'kick'];
  const TRACK_NAME = { crash1: 'Crash 1', crash2: 'Crash 2', ride: 'Ride', ride_bell: 'Ride bell', hihat: 'Hi-hat', hh_pedal: 'Hi-hat foot',
    tom1: 'Tom 1', tom2: 'Tom 2', tom3: 'Tom 3', tom4: 'Floor tom', snare: 'Snare', snare_rim: 'Snare rim', kick: 'Kick' };
  const COUNT = { 2: ['', '&'], 3: ['', 'trip', 'let'], 4: ['', 'e', '&', 'a'], 6: ['', 'ta', 'ki', '&', 'ta', 'ki'] };

  let grooves = G.all();
  let sel = grooves[0];
  let mute = new Set();   // tracks you play yourself (silent in playback)
  let play = null;        // looped playback state
  let raf = 0;

  function renderList() {
    const byLevel = {};
    grooves.forEach(g => { const k = g.user ? 'Your grooves' : `Level ${g.level}`; (byLevel[k] = byLevel[k] || []).push(g); });
    els.list.innerHTML = Object.entries(byLevel).map(([lvl, list]) => `<div class="glist-group"><div class="glist-head">${lvl}</div>
      ${list.map(g => `<button class="glist-item${sel && g.id === sel.id ? ' active' : ''}" data-id="${g.id}"><span>${esc(g.name)}</span><span class="muted small">${esc(g.style || '')}</span></button>`).join('')}</div>`).join('');
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function select(g) {
    stop();
    sel = g; mute = new Set();
    els.bpm.value = g.bpm;
    renderList(); renderGroove(); renderSimilar();
  }

  // ---------- similar real grooves (library) ----------
  let similar = [], simToken = 0, refPlay = null;
  async function renderSimilar() {
    const g = sel, token = ++simToken;
    stopRef();
    similar = [];
    if (!window.DrumLibrary || !g) { els.similar.innerHTML = ''; return; }
    if (g.id && String(g.id).startsWith('gmd')) { els.similar.innerHTML = '<p class="muted small">This one is from the library itself.</p>'; return; }
    els.similar.innerHTML = '<p class="muted small">Looking…</p>';
    let refs = [];
    try { refs = await window.DrumLibrary.find(g, '', g.bpm, 2); } catch (e) { refs = []; }
    if (token !== simToken) return;
    if (!refs.length) { els.similar.innerHTML = '<p class="muted small">The groove library didn\'t load. Open the app through start.command.</p>'; return; }
    similar = refs.map(r => window.DrumLibrary.asGroove(Object.assign({}, r, { ref: '' })));
    els.similar.innerHTML = refs.map((r, i) => {
      const rg = similar[i];
      const why = r.feel === 'swung' ? 'swung' : 'straight';
      return `<div class="xcard" data-i="${i}">
        <div class="xcard-head"><h3>${esc(r.style[0].toUpperCase() + r.style.slice(1))} groove</h3>
          <span class="muted small grow">${Math.round(r.similarity * 100)}% like yours · ${why} · played at ${r.bpm} BPM by ${esc(r.drummer.replace('drummer', 'drummer '))}</span>
          <button class="small-btn" data-act="play">▶ Play</button>
          <button class="small-btn" data-act="open">Open</button>
          <button class="small-btn" data-act="save">Save to my grooves</button></div>
        <div class="ggrid">${window.DrumSummary ? window.DrumSummary.gridHTML(rg) : ''}</div></div>`;
    }).join('') + '<p class="muted small">Grooves from the Groove MIDI Dataset by Google, CC BY 4.0.</p>';
  }
  function stopRef() {
    if (!refPlay) return;
    clearTimeout(refPlay.timer); refPlay.bus.disconnect(); if (refPlay.ph) refPlay.ph();
    refPlay.btn.textContent = '▶ Play'; refPlay.btn.classList.remove('playing');
    refPlay = null;
  }
  async function playRef(btn, rg) {
    stop(); stopRef();
    await A.ready();
    const ctx = await A.resume();
    const bpm = Math.max(30, Math.min(260, Number(els.bpm.value) || rg.bpm));
    const loops = 4, bus = A.bus('kit'), t0 = ctx.currentTime + 0.15;
    G.events(rg, { bpm, loops }).forEach(e => A.play(e.zone, e.velocity, t0 + e.t / 1000, e.openness || 0, bus));
    const durSec = (60 / bpm) * rg.beatsPerBar * rg.bars * loops;
    refPlay = { bus, btn, timer: setTimeout(stopRef, durSec * 1000 + 600),
      ph: window.DrumSummary ? window.DrumSummary.playhead(btn.closest('.xcard'), t0, 60 / bpm / rg.stepsPerBeat, G.steps(rg), durSec) : null };
    btn.textContent = '■ Stop'; btn.classList.add('playing');
  }
  els.similar.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const rg = similar[Number(btn.closest('.xcard').dataset.i)];
    if (!rg) return;
    if (btn.dataset.act === 'play') { if (refPlay && refPlay.btn === btn) stopRef(); else playRef(btn, rg); }
    else if (btn.dataset.act === 'open') { const bpm = els.bpm.value; select(rg); els.bpm.value = bpm; }
    else if (btn.dataset.act === 'save') {
      const saved = G.normalise(G.addUserGroove(Object.assign({}, rg, { id: 'lib-' + rg.id })));
      grooves = G.all(); renderList();
      btn.textContent = 'Saved'; btn.disabled = true;
      els.msg.textContent = `Added "${saved.name}" to your grooves.`;
    }
  });

  function renderGroove() {
    const g = sel;
    els.title.textContent = g.name;
    els.meta.textContent = `${g.style || 'Groove'} · level ${g.level} · ${g.bpm} BPM · ${g.stepsPerBeat === 3 ? 'triplets' : g.stepsPerBeat === 2 ? '8th notes' : '16th notes'}${g.bars > 1 ? ` · ${g.bars} bars` : ''}`;
    els.focus.textContent = g.focus || '';
    els.deleteBtn.hidden = !g.user;
    const n = G.steps(g);
    const tracks = TRACK_ORDER.filter(t => g.tracks[t]);
    const counts = COUNT[g.stepsPerBeat] || [];
    const cols = `90px repeat(${n}, minmax(18px, 1fr))`;
    let html = `<div class="ggrid-row count" style="grid-template-columns:${cols}"><div></div>${Array.from({ length: n }, (_, i) => {
      const sub = i % g.stepsPerBeat, beat = Math.floor(i / g.stepsPerBeat) % g.beatsPerBar + 1;
      return `<div class="gcount${sub === 0 ? ' beat' : ''}" data-step="${i}">${sub === 0 ? beat : counts[sub]}</div>`;
    }).join('')}</div>`;
    tracks.forEach(t => {
      const str = G.clean(g.tracks[t]);
      html += `<div class="ggrid-row${mute.has(t) ? ' muted' : ''}" style="grid-template-columns:${cols}"><div class="glabel">${TRACK_NAME[t]}</div>${str.split('').map((ch, i) => {
        const cls = ch === '.' || ch === '-' ? '' : ch === 'X' || ch === 'O' ? 'hit accent' : ch === 'g' ? 'hit ghost' : 'hit';
        const open = t === 'hihat' && (ch === 'o' || ch === 'O') ? ' open' : t === 'hihat' && ch === 'h' ? ' half' : '';
        return `<div class="gcell${i % g.stepsPerBeat === 0 ? ' beat' : ''}" data-step="${i}"><span class="${cls}${open}"></span></div>`;
      }).join('')}</div>`;
    });
    els.grid.innerHTML = html;
    els.parts.innerHTML = tracks.map(t => `<label><input type="checkbox" data-mute="${t}" ${mute.has(t) ? 'checked' : ''}> ${TRACK_NAME[t]}</label>`).join('');
  }

  // ---------- looped playback ----------
  async function start() {
    stopRef();
    const ctx = await A.resume();
    const bpm = Math.max(30, Math.min(260, Number(els.bpm.value) || sel.bpm));
    const loopSec = (60 / bpm) * sel.beatsPerBar * sel.bars;
    const evs = G.events(sel, { bpm, loops: 1, mute });
    play = { bpm, loopSec, evs, start: ctx.currentTime + 0.15, next: 0, kit: A.bus('kit'), clicks: A.bus('click'),
      stepSec: 60 / bpm / sel.stepsPerBeat };
    play.timer = setInterval(schedule, 25); schedule();
    els.play.textContent = '■ Stop'; els.play.classList.add('playing');
    tick();
  }
  function schedule() {
    const ctx = A.get();
    while (play.start + play.next * play.loopSec < ctx.currentTime + 0.25) {
      const t0 = play.start + play.next * play.loopSec;
      play.evs.forEach(e => A.play(e.zone, e.velocity, t0 + e.t / 1000, e.openness, play.kit));
      if (els.click.checked) {
        const beats = sel.beatsPerBar * sel.bars;
        for (let b = 0; b < beats; b++) A.click(t0 + b * (60 / play.bpm), b % sel.beatsPerBar === 0, play.clicks);
      }
      play.next++;
    }
  }
  function stop() {
    if (!play) return;
    clearInterval(play.timer); play.kit.disconnect(); play.clicks.disconnect(); play = null;
    cancelAnimationFrame(raf);
    els.play.textContent = '▶ Play'; els.play.classList.remove('playing');
    els.grid.querySelectorAll('.now').forEach(x => x.classList.remove('now'));
  }
  function tick() {
    if (!play) return;
    const el = A.get().currentTime - play.start;
    if (el >= 0) {
      const step = Math.floor((el % play.loopSec) / play.stepSec);
      els.grid.querySelectorAll('.now').forEach(x => x.classList.remove('now'));
      els.grid.querySelectorAll(`[data-step="${step}"]`).forEach(x => x.classList.add('now'));
    }
    raf = requestAnimationFrame(tick);
  }

  // ---------- events ----------
  els.list.addEventListener('click', e => {
    const b = e.target.closest('[data-id]');
    if (b) select(grooves.find(g => g.id === b.dataset.id));
  });
  els.play.addEventListener('click', () => (play ? stop() : start()));
  els.bpm.addEventListener('change', () => { if (play) { stop(); start(); } });
  els.parts.addEventListener('change', e => {
    const t = e.target.dataset.mute;
    if (!t) return;
    e.target.checked ? mute.add(t) : mute.delete(t);
    renderGroove();
    if (play) { stop(); start(); }
  });
  els.record.addEventListener('click', () => {
    stop();
    const bpm = Math.max(30, Math.min(260, Number(els.bpm.value) || sel.bpm));
    window.DrumRecorder.playAlong({ groove: sel, bpm, loops: Number(els.loops.value) || 4, mute: Array.from(mute) });
  });
  els.exportBtn.addEventListener('click', () => {
    const { user, ...g } = sel;
    const blob = new Blob([JSON.stringify(g, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `groove-${g.id}.json`; a.click(); URL.revokeObjectURL(a.href);
  });
  els.importInput.addEventListener('change', async () => {
    const f = els.importInput.files[0];
    els.importInput.value = '';
    if (!f) return;
    try {
      const g = JSON.parse(await f.text());
      const errs = G.validate(Object.assign({ beatsPerBar: 4, stepsPerBeat: 4, bars: 1 }, g));
      if (errs.length) throw new Error(errs.join(' '));
      const saved = G.normalise(G.addUserGroove(g));
      grooves = G.all(); select(grooves.find(x => x.id === saved.id));
      els.msg.textContent = `Added "${saved.name}".`;
    } catch (err) { els.msg.textContent = `Couldn't load that groove: ${err.message}`; }
  });
  els.deleteBtn.addEventListener('click', () => {
    if (!sel.user) return;
    G.removeUserGroove(sel.id); grooves = G.all(); select(grooves[0]);
  });

  renderList(); select(sel);
  // Pick up grooves saved elsewhere (coach, Find grooves) when the tab is opened.
  function refresh() { if (play) return; grooves = G.all(); if (sel) sel = grooves.find(g => g.id === sel.id) || grooves[0]; renderList(); if (!similar.length) renderSimilar(); }
  window.DrumGroovesUI = { stop: () => { stop(); stopRef(); }, refresh };
})();
