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
    latency: $('#latency-ms'), latencyBtn: $('#latency-btn'),
    canvas: $('#timeline'), scroller: $('#timeline-scroll'), takes: $('#takes tbody'), takeTitle: $('#take-title'), takePlay: $('#take-play'),
  };

  const timeline = window.DrumTimeline.create(els.canvas, els.scroller);
  timeline.onSeek(ms => { if (mode !== 'recording' && selected) startPlayback(selected, ms); });

  // ---------- settings ----------
  const SETTINGS = 'drumcoach.recsettings.v1';
  const settings = Object.assign({ bpm: 90, countIn: true, click: true, clickVol: 0.6, kitVol: 0.8, monitor: false, latencyMs: 0 },
    JSON.parse(localStorage.getItem(SETTINGS) || '{}'));
  function saveSettings() { localStorage.setItem(SETTINGS, JSON.stringify(settings)); }
  function applySettings() {
    els.bpm.value = els.bpmRange.value = settings.bpm;
    els.countIn.checked = settings.countIn; els.click.checked = settings.click;
    els.latency.value = settings.latencyMs;
    els.clickVol.value = settings.clickVol; els.kitVol.value = settings.kitVol; els.monitor.checked = settings.monitor;
  }
  function setBpm(v) {
    const n = Math.max(30, Math.min(260, Math.round(Number(v) || 90)));
    settings.bpm = n; els.bpm.value = els.bpmRange.value = n; saveSettings();
  }
  els.bpm.addEventListener('change', () => setBpm(els.bpm.value));
  els.bpmRange.addEventListener('input', () => setBpm(els.bpmRange.value));
  els.latency.addEventListener('change', () => {
    settings.latencyMs = Math.max(-50, Math.min(250, Math.round(Number(els.latency.value) || 0)));
    els.latency.value = settings.latencyMs; saveSettings(); showTake(selected);
  });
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
  // opts.check = latency check; opts.groove = { groove, bpm, loops, mute: [tracks] } to play along with.
  async function startRecording(opts = {}) {
    const check = !!opts.check, gv = opts.groove || null;
    stopPlayback();
    if (window.DrumCoach) window.DrumCoach.stop();
    const ctx = await A.resume();
    A.setClickVolume(settings.clickVol); A.setKitVolume(settings.kitVol);
    const bpm = check ? 100 : gv ? gv.bpm : settings.bpm, beatSec = 60 / bpm;
    const countInBeats = check || gv || settings.countIn ? BEATS_PER_BAR : 0;
    const startAudio = ctx.currentTime + 0.25;
    const zeroAudio = startAudio + countInBeats * beatSec;
    rec = {
      bpm, countInBeats, startAudio, zeroAudio, beatSec, check, gv, latencyMs: settings.latencyMs,
      clickOn: settings.click,
      stopAfterBeats: check ? 4 * BEATS_PER_BAR : gv ? gv.loops * gv.groove.bars * BEATS_PER_BAR : null,
      zeroPerf: A.heardAt(zeroAudio),
      nextBeat: 0, hits: [], cc: [], clickBus: A.bus('click'),
      take: { bpm, beatsPerBar: BEATS_PER_BAR, bars: 1, hits: [] },
    };
    rec.take.hits = rec.hits;
    if (gv) {
      rec.take.groove = grooveInfo(gv);
      rec.take.bars = gv.loops * gv.groove.bars;
      rec.grooveBus = A.bus('kit');
      window.DrumGrooves.events(gv.groove, { bpm, loops: gv.loops, mute: new Set(gv.mute) })
        .forEach(e => A.play(e.zone, e.velocity, zeroAudio + e.t / 1000, e.openness, rec.grooveBus));
    }
    rec.timer = setInterval(scheduleClicks, 25);
    scheduleClicks();
    mode = 'recording';
    els.recBtn.textContent = '■ Stop'; els.recBtn.classList.add('recording');
    els.takeTitle.textContent = check ? 'Latency check: hit the snare exactly on every click for 4 bars'
      : gv ? `Playing along: ${gv.groove.name}${gv.mute.length ? ` (you play the ${gv.mute.join(', ').replace('hihat', 'hi-hat').replace('hh_pedal', 'hi-hat foot')})` : ''}` : 'Recording…';
    timeline.show(rec.take, usedPieces());
    loop();
  }

  function grooveInfo(gv) {
    return { id: gv.groove.id, name: gv.groove.name, loops: gv.loops, mute: gv.mute, def: gv.groove };
  }

  function scheduleClicks() {
    const ctx = A.get();
    while (rec.startAudio + rec.nextBeat * rec.beatSec < ctx.currentTime + 0.15) {
      const t = rec.startAudio + rec.nextBeat * rec.beatSec;
      if (rec.stopAfterBeats && rec.nextBeat >= rec.countInBeats + rec.stopAfterBeats) { setTimeout(() => mode === 'recording' && stopRecording(), 400); break; }
      if (settings.click || rec.check || rec.nextBeat < rec.countInBeats) A.click(t, rec.nextBeat % BEATS_PER_BAR === 0, rec.clickBus);
      rec.nextBeat++;
    }
  }

  function stopRecording() {
    clearInterval(rec.timer);
    rec.clickBus.disconnect();
    if (rec.grooveBus) rec.grooveBus.disconnect();
    cancelAnimationFrame(raf);
    timeline.setPlayhead(null);
    const elapsed = performance.now() - rec.zeroPerf;
    mode = 'idle';
    els.recBtn.textContent = '● Record'; els.recBtn.classList.remove('recording');
    renderBeatDots(-1);
    if (rec.check) { finishLatencyCheck(); return; }
    const hits = rec.hits.filter(h => h.t > -rec.beatSec * 1000); // keep pickups in the last count-in beat
    if (!hits.length) {
      els.recStatus.textContent = 'Nothing was played, so no take was saved.';
      rec = null; showTake(selected); return;
    }
    const lastT = Math.max(elapsed, ...hits.map(h => h.t));
    const take = {
      id: String(Date.now()),
      createdAt: new Date().toISOString(),
      bpm: rec.bpm, beatsPerBar: BEATS_PER_BAR, countInBeats: rec.countInBeats, latencyMs: rec.latencyMs,
      bars: rec.gv ? rec.take.bars : Math.max(1, Math.ceil((lastT - 1) / barMs(rec.bpm))),
      hits, cc: rec.cc,
    };
    if (rec.gv) take.groove = rec.take.groove;
    // App click off (e.g. playing to the kit's own metronome): fit the tempo and bar 1 to the playing.
    const free = !rec.gv && !rec.clickOn ? alignToPlaying(take) : null;
    takes.unshift(take); saveTakes();
    rec = null;
    els.recStatus.textContent = `Saved: ${take.bars} bar${take.bars > 1 ? 's' : ''}, ${hits.length} hits at ${take.bpm} BPM.`
      + (free ? ` The app click was off, so the tempo and bar 1 were worked out from your playing.` : '') + ' Press Play to hear it.';
    showTake(take);
  }

  // Latency check: you hit along with the click; the typical delay between the
  // click and your hits is the laptop's audio + MIDI latency, which reports then subtract.
  function finishLatencyCheck() {
    const beatMs = rec.beatSec * 1000;
    const offs = rec.hits.filter(h => h.t > -beatMs / 2).map(h => h.t - Math.round(h.t / beatMs) * beatMs);
    rec = null;
    if (offs.length < 8) {
      els.recStatus.textContent = `Only ${offs.length} hits heard. Run the latency check again and hit along with every click.`;
      showTake(selected); return;
    }
    const sorted = offs.slice().sort((a, b) => a - b);
    const med = sorted[sorted.length >> 1];
    const spread = sorted[Math.floor(sorted.length * 0.8)] - sorted[Math.floor(sorted.length * 0.2)];
    settings.latencyMs = Math.max(-50, Math.min(250, Math.round(med)));
    els.latency.value = settings.latencyMs; saveSettings();
    els.recStatus.textContent = `Latency measured: ${settings.latencyMs} ms (from ${offs.length} hits${spread > 40 ? '; your hits were spread out, so you may want to run it again' : ''}). Timing reports now subtract it.`;
    showTake(selected);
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
  async function startPlayback(take, fromMs = 0) {
    if (mode === 'recording') return;
    stopPlayback();
    await A.ready();
    const ctx = await A.resume();
    A.setClickVolume(settings.clickVol); A.setKitVolume(settings.kitVol);
    // fromMs: start part-way through (clicking the timeline). Hits before that point are skipped.
    const zero = ctx.currentTime + 0.2 - fromMs / 1000;
    const kit = A.bus('kit'), clicks = A.bus('click');
    take.hits.forEach(h => { if (h.zone && h.t >= fromMs - 5) A.play(h.zone, h.velocity, zero + h.t / 1000, h.openness || 0, kit); });
    // Play-along takes: the backing parts you didn't play come back quietly underneath.
    if (take.groove && take.groove.mute && take.groove.mute.length) {
      const backing = A.bus('kit'); backing.gain.value = 0.6; backing.disconnect(); backing.connect(kit);
      const muteSet = new Set(Object.keys(take.groove.def.tracks).filter(t => !take.groove.mute.includes(t)));
      window.DrumGrooves.events(take.groove.def, { bpm: take.bpm, loops: take.groove.loops, mute: muteSet })
        .filter(e => e.t >= fromMs - 5)
        .forEach(e => A.play(e.zone, e.velocity, zero + e.t / 1000, e.openness, backing));
    }
    if (settings.click) {
      const beats = take.bars * take.beatsPerBar, beatSec = 60 / take.bpm;
      for (let b = Math.ceil(fromMs / 1000 / beatSec - 0.01); b < beats; b++) A.click(zero + b * beatSec, b % take.beatsPerBar === 0, clicks);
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
      if (!rec.gv) rec.take.bars = Math.max(1, Math.ceil(Math.max(now, 1) / barMs(rec.bpm)));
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

  // ---------- free-time takes (app click off) ----------
  // Rewrites the take so bar 1 starts on the "1" the engine found and the take's tempo
  // is the one you played. The original start and tempo are kept in take.free.
  function alignToPlaying(take) {
    const a = window.DrumEngine.alignFree(take.hits, { bpm: take.bpm, beatsPerBar: take.beatsPerBar });
    if (!a) return null;
    take.free = { setBpm: take.bpm, shiftMs: a.shiftMs, fit: Math.round(a.fit * 100) / 100 };
    take.bpm = a.bpm;
    shiftTake(take, a.shiftMs);
    return a;
  }
  function shiftTake(take, ms) {
    take.hits = take.hits.map(h => Object.assign({}, h, { t: h.t - ms }));
    if (take.cc) take.cc = take.cc.map(c => Object.assign({}, c, { t: c.t - ms }));
    const lastT = Math.max(...take.hits.map(h => h.t));
    take.bars = Math.max(1, Math.ceil((lastT + 1) / barMs(take.bpm)));
  }
  // "Move the 1": if bar 1 was put on the wrong beat, shift it by whole beats.
  function moveDownbeat(take, beats) {
    if (!take || !take.free || mode === 'recording') return;
    // A jam take is read against a beat map that follows the playing: move the 1 by
    // dropping or adding beats at its start.
    const map = take.beats || take._beats;
    if (map && map.length > 8) {
      const k = Math.round(beats);
      if (k > 0) map.splice(0, k);
      else for (let j = 0; j < -k; j++) map.unshift(map[0] - (map[1] - map[0]));
      saveTakes(); showTake(take);
      return;
    }
    let ms = beats * 60000 / take.bpm;
    // Keep the first note within the first bar (or a short pickup before it).
    const first = Math.min(...take.hits.map(h => h.t)) - ms, bar = barMs(take.bpm);
    if (first < -bar / 4) ms -= bar; else if (first >= bar - bar / 8) ms += bar;
    take.free.shiftMs += ms;
    shiftTake(take, ms);
    saveTakes(); showTake(take);
  }

  // ---------- takes list ----------
  // Latency is a property of this laptop setup, so reports always use the current measurement.
  function latencyFor() { return settings.latencyMs; }

  function showTake(take) {
    selected = take;
    if (window.DrumReport) window.DrumReport.show(take, latencyFor(take));
    if (take) {
      els.takeTitle.textContent = `Take from ${new Date(take.createdAt).toLocaleString()} · ${take.bpm} BPM`;
      timeline.show(take, usedPieces(take));
    } else {
      els.takeTitle.textContent = 'No take yet: press Record and play.';
      timeline.show(null, usedPieces());
    }
    renderTakes();
  }

  // The play button next to the take's title (the takes list is far down the page).
  function renderTakePlay() {
    if (!els.takePlay) return;
    const playing = !!(play && selected && play.take.id === selected.id);
    els.takePlay.hidden = !selected || mode === 'recording';
    els.takePlay.textContent = playing ? '■ Stop' : '▶ Play this take';
    els.takePlay.classList.toggle('playing', playing);
  }
  if (els.takePlay) els.takePlay.addEventListener('click', () => {
    if (play && selected && play.take.id === selected.id) stopPlayback();
    else if (selected) startPlayback(selected);
  });

  function renderTakes() {
    renderTakePlay();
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
  els.latencyBtn.addEventListener('click', () => { if (mode !== 'recording') startRecording({ check: true }); });
  if (window.DrumReport) window.DrumReport.onColours(() => timeline.redraw());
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
    playAlong(gv) { if (mode === 'recording') return; document.querySelector('[data-tab=record]').click(); startRecording({ groove: gv }); },
    onShow() { timeline.redraw(); },
    moveDownbeat,
    takes: () => takes,
    // Takes made elsewhere (the Jam tab) are kept with the rest, so they show up here and in Find grooves.
    addTake(take) { takes.unshift(take); saveTakes(); if (mode !== 'recording') showTake(take); },
    settings: () => settings,
    latencyMs: () => settings.latencyMs,
    // For tests
    _state: () => ({ mode, takes, selected }),
  };
})();
