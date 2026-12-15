// Slice 2: record a take against a click, save it, and play it back with drum sounds.
// Hit times are stored in ms from beat 1 of bar 1 (after the count-in), measured
// against when the click is actually heard, so Slice 3 can compare them to the grid.
(function () {
  'use strict';
  const A = window.DrumAudio;
  const KM = window.DrumKitMap;
  const { zoneById } = window.DrumKit;
  const STORE = 'drumcoach.takes.v1';
  const MAX_TAKES = 50;
  const BEATS_PER_BAR = 4;

  const $ = s => document.querySelector(s);
  const els = {
    bpm: $('#bpm'), bpmRange: $('#bpm-range'), countIn: $('#count-in'), click: $('#click-on'),
    clickVol: $('#click-vol'), kitVol: $('#kit-vol'), monitor: $('#monitor'),
    recBtn: $('#rec-btn'), recStatus: $('#rec-status'), beatDots: $('#beat-dots'),
    canvas: $('#timeline'), scroller: $('#timeline-scroll'), takes: $('#takes tbody'), takeTitle: $('#take-title'),
  };

  const timeline = window.DrumTimeline.create(els.canvas, els.scroller);

  // ---------- settings ----------
  const SETTINGS = 'drumcoach.recsettings.v1';
  const settings = Object.assign({ bpm: 90, countIn: true, click: true, clickVol: 0.6, kitVol: 0.8, monitor: false },
    JSON.parse(localStorage.getItem(SETTINGS) || '{}'));
  function saveSettings() { localStorage.setItem(SETTINGS, JSON.stringify(settings)); }
  function applySettings() {
    els.bpm.value = els.bpmRange.value = settings.bpm;
    els.countIn.checked = settings.countIn; els.click.checked = settings.click;
    els.clickVol.value = settings.clickVol; els.kitVol.value = settings.kitVol; els.monitor.checked = settings.monitor;
  }
  function setBpm(v) {
    const n = Math.max(30, Math.min(260, Math.round(Number(v) || 90)));
    settings.bpm = n; els.bpm.value = els.bpmRange.value = n; saveSettings();
  }
  els.bpm.addEventListener('change', () => setBpm(els.bpm.value));
  els.bpmRange.addEventListener('input', () => setBpm(els.bpmRange.value));
  els.countIn.addEventListener('change', () => { settings.countIn = els.countIn.checked; saveSettings(); });
  els.click.addEventListener('change', () => { settings.click = els.click.checked; saveSettings(); });
  els.monitor.addEventListener('change', () => { settings.monitor = els.monitor.checked; saveSettings(); });
  els.clickVol.addEventListener('input', () => { settings.clickVol = Number(els.clickVol.value); A.setClickVolume(settings.clickVol); saveSettings(); });
  els.kitVol.addEventListener('input', () => { settings.kitVol = Number(els.kitVol.value); A.setKitVolume(settings.kitVol); saveSettings(); });

  // ---------- takes storage ----------
  function loadTakes() {
    let list;
    try { list = JSON.parse(localStorage.getItem(STORE) || '[]'); } catch (e) { return []; }
    // Hits that weren't recognised when recorded get another chance with the current kit map.
    list.forEach(t => t.hits.forEach(h => { if (!h.zone) h.zone = KM.resolve(h.note, h.openness == null ? 0 : h.openness); }));
    return list;
  }
  let takes = loadTakes();
  function saveTakes() {
    while (takes.length > MAX_TAKES) takes.pop();
    try { localStorage.setItem(STORE, JSON.stringify(takes)); }
    catch (e) { takes.pop(); localStorage.setItem(STORE, JSON.stringify(takes)); }
  }

  // ---------- state ----------
  let mode = 'idle'; // idle | recording | playing
  let rec = null;    // current recording
  let play = null;   // current playback
  let selected = takes[0] || null;
  let raf = 0;

  function barMs(bpm) { return (60000 / bpm) * BEATS_PER_BAR; }
  function usedPieces(take) {
    const s = new Set(Object.values(KM.get().notes).map(z => z === KM.HIHAT_AUTO ? 'hihat' : (zoneById[z] || {}).piece));
    if (take) take.hits.forEach(h => zoneById[h.zone] && s.add(zoneById[h.zone].piece));
    return s;
  }

  function renderBeatDots(activeBeat, counting) {
    els.beatDots.innerHTML = Array.from({ length: BEATS_PER_BAR }, (_, i) =>
      `<span class="${i === activeBeat ? (counting ? 'on count' : 'on') : ''}">${i + 1}</span>`).join('');
  }

  // ---------- recording ----------
  async function startRecording() {
    stopPlayback();
    const ctx = await A.resume();
    A.setClickVolume(settings.clickVol); A.setKitVolume(settings.kitVol);
    const bpm = settings.bpm, beatSec = 60 / bpm;
    const countInBeats = settings.countIn ? BEATS_PER_BAR : 0;
    const startAudio = ctx.currentTime + 0.25;
    const zeroAudio = startAudio + countInBeats * beatSec;
    rec = {
      bpm, countInBeats, startAudio, zeroAudio, beatSec,
      zeroPerf: A.heardAt(zeroAudio),
      nextBeat: 0, hits: [], cc: [], clickBus: A.bus('click'),
      take: { bpm, beatsPerBar: BEATS_PER_BAR, bars: 1, hits: [] },
    };
    rec.take.hits = rec.hits;
    rec.timer = setInterval(scheduleClicks, 25);
    scheduleClicks();
    mode = 'recording';
    els.recBtn.textContent = '■ Stop'; els.recBtn.classList.add('recording');
    els.takeTitle.textContent = 'Recording…';
    timeline.show(rec.take, usedPieces());
    loop();
  }

  function scheduleClicks() {
    const ctx = A.get();
    while (rec.startAudio + rec.nextBeat * rec.beatSec < ctx.currentTime + 0.15) {
      const t = rec.startAudio + rec.nextBeat * rec.beatSec;
      if (settings.click || rec.nextBeat < rec.countInBeats) A.click(t, rec.nextBeat % BEATS_PER_BAR === 0, rec.clickBus);
      rec.nextBeat++;
    }
  }

  function stopRecording() {
    clearInterval(rec.timer);
    rec.clickBus.disconnect();
    cancelAnimationFrame(raf);
    const elapsed = performance.now() - rec.zeroPerf;
    mode = 'idle';
    els.recBtn.textContent = '● Record'; els.recBtn.classList.remove('recording');
    renderBeatDots(-1);
    const hits = rec.hits.filter(h => h.t > -rec.beatSec * 1000); // keep pickups in the last count-in beat
    if (!hits.length) {
      els.recStatus.textContent = 'Nothing was played, so no take was saved.';
      rec = null; showTake(selected); return;
    }
    const lastT = Math.max(elapsed, ...hits.map(h => h.t));
    const take = {
      id: String(Date.now()),
      createdAt: new Date().toISOString(),
      bpm: rec.bpm, beatsPerBar: BEATS_PER_BAR, countInBeats: rec.countInBeats,
      bars: Math.max(1, Math.ceil((lastT - 1) / barMs(rec.bpm))),
      hits, cc: rec.cc,
    };
    takes.unshift(take); saveTakes();
    rec = null;
    els.recStatus.textContent = `Saved: ${take.bars} bar${take.bars > 1 ? 's' : ''}, ${hits.length} hits at ${take.bpm} BPM. Press Play to hear it.`;
    showTake(take);
  }

  function onMidi(ev) {
    if (ev.type === 'hit') {
      const zone = KM.resolve(ev.note);
      const openness = KM.openness();
      if (settings.monitor && zone) A.play(zone, ev.velocity, 0, openness || 0);
      if (mode !== 'recording') return;
      rec.hits.push({ t: Math.round((ev.time - rec.zeroPerf) * 10) / 10, note: ev.note, zone, velocity: ev.velocity, openness: openness == null ? null : Math.round(openness * 100) / 100 });
    } else if (ev.type === 'cc' && mode === 'recording' && ev.cc === KM.get().hihat.cc) {
      rec.cc.push({ t: Math.round((ev.time - rec.zeroPerf) * 10) / 10, value: ev.value });
    }
  }

  // ---------- playback ----------
  async function startPlayback(take) {
    if (mode === 'recording') return;
    stopPlayback();
    const ctx = await A.resume();
    A.setClickVolume(settings.clickVol); A.setKitVolume(settings.kitVol);
    const zero = ctx.currentTime + 0.2;
    const kit = A.bus('kit'), clicks = A.bus('click');
    take.hits.forEach(h => { if (h.zone) A.play(h.zone, h.velocity, zero + h.t / 1000, h.openness || 0, kit); });
    if (settings.click) {
      const beats = take.bars * take.beatsPerBar, beatSec = 60 / take.bpm;
      for (let b = 0; b < beats; b++) A.click(zero + b * beatSec, b % take.beatsPerBar === 0, clicks);
    }
    play = { take, zero, kit, clicks, end: take.bars * barMs(take.bpm) + 300 };
    mode = 'playing';
    showTake(take);
    loop();
  }

  function stopPlayback() {
    if (!play) return;
    play.kit.disconnect(); play.clicks.disconnect();
    play = null; mode = 'idle';
    cancelAnimationFrame(raf);
    timeline.setPlayhead(null);
    renderBeatDots(-1);
    renderTakes();
  }

  // ---------- animation ----------
  function loop() {
    cancelAnimationFrame(raf);
    const ctx = A.get();
    if (mode === 'recording') {
      const now = performance.now() - rec.zeroPerf; // ms since beat 1
      const beatMs = rec.beatSec * 1000;
      const beatIdx = Math.floor(now / beatMs);
      if (now < 0) {
        const left = Math.ceil(-now / beatMs);
        els.recStatus.textContent = `Count-in… ${left}`;
        renderBeatDots((rec.countInBeats - left) % BEATS_PER_BAR, true);
      } else {
        const bar = Math.floor(beatIdx / BEATS_PER_BAR) + 1;
        els.recStatus.textContent = `Recording · bar ${bar} · ${rec.hits.length} hits`;
        renderBeatDots(beatIdx % BEATS_PER_BAR);
      }
      rec.take.bars = Math.max(1, Math.ceil(Math.max(now, 1) / barMs(rec.bpm)));
      timeline.setPlayhead(Math.max(0, now));
    } else if (mode === 'playing') {
      const now = (ctx.currentTime - play.zero) * 1000;
      if (now > play.end) { stopPlayback(); return; }
      const beatMs = 60000 / play.take.bpm;
      renderBeatDots(now >= 0 ? Math.floor(now / beatMs) % BEATS_PER_BAR : -1);
      timeline.setPlayhead(Math.max(0, now));
    } else return;
    raf = requestAnimationFrame(loop);
  }

  // ---------- takes list ----------
  function showTake(take) {
    selected = take;
    if (take) {
      els.takeTitle.textContent = `Take from ${new Date(take.createdAt).toLocaleString()} · ${take.bpm} BPM`;
      timeline.show(take, usedPieces(take));
    } else {
      els.takeTitle.textContent = 'No take yet: press Record and play.';
      timeline.show(null, usedPieces());
    }
    renderTakes();
  }

  function renderTakes() {
    if (!takes.length) { els.takes.innerHTML = '<tr><td colspan="5" class="muted">No takes yet.</td></tr>'; return; }
    els.takes.innerHTML = takes.map(t => {
      const playing = play && play.take.id === t.id;
      return `<tr class="${selected && selected.id === t.id ? 'selected' : ''}" data-id="${t.id}">
        <td>${new Date(t.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td>
        <td>${t.bpm}</td><td>${t.bars}</td><td>${t.hits.length}</td>
        <td class="actions">
          <button class="small-btn" data-take="${playing ? 'stop' : 'play'}">${playing ? '■ Stop' : '▶ Play'}</button>
          <button class="small-btn" data-take="export" title="Save this take as a file">Export</button>
          <button class="small-btn" data-take="delete">Delete</button>
        </td></tr>`;
    }).join('');
  }

  els.takes.addEventListener('click', e => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    const take = takes.find(t => t.id === tr.dataset.id);
    const act = e.target.closest('[data-take]');
    if (!act) { if (mode !== 'recording') { stopPlayback(); showTake(take); } return; }
    const a = act.dataset.take;
    if (a === 'play') startPlayback(take);
    else if (a === 'stop') stopPlayback();
    else if (a === 'export') {
      const blob = new Blob([JSON.stringify(take, null, 2)], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `take-${take.createdAt.slice(0, 19).replace(/[:T]/g, '-')}-${take.bpm}bpm.json`;
      link.click(); URL.revokeObjectURL(link.href);
    } else if (a === 'delete') {
      if (play && play.take.id === take.id) stopPlayback();
      takes = takes.filter(t => t.id !== take.id); saveTakes();
      showTake(selected && selected.id === take.id ? (takes[0] || null) : selected);
    }
  });

  els.recBtn.addEventListener('click', () => { mode === 'recording' ? stopRecording() : startRecording(); });
  document.addEventListener('keydown', e => {
    if (e.code !== 'Space' || e.target.matches('input, select, textarea, button')) return;
    if ($('#panel-record').hidden) return;
    e.preventDefault();
    mode === 'recording' ? stopRecording() : startRecording();
  });
  window.addEventListener('resize', () => timeline.redraw());

  window.DrumMidi.on(onMidi);
  applySettings();
  renderBeatDots(-1);
  showTake(selected);

  window.DrumRecorder = {
    isBusy: () => mode === 'recording',
    onShow() { timeline.redraw(); },
    // For tests
    _state: () => ({ mode, takes, selected }),
  };
})();
