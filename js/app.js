// Slice 1 app: connect to the kit, show hits live, run calibration.
(function () {
  'use strict';
  const { PIECES, zoneById, DEFAULT_MAP } = window.DrumKit;
  const KM = window.DrumKitMap;
  const MIDI = window.DrumMidi;

  const $ = sel => document.querySelector(sel);
  const els = {
    status: $('#midi-status'), inputSelect: $('#input-select'), connectBtn: $('#connect-btn'),
    stage: $('#stage'), lastHit: $('#last-hit'), hhFill: $('#hh-fill'), hhValue: $('#hh-value'),
    log: $('#hit-log tbody'), unmapped: $('#unmapped'), calRoot: $('#calibration'),
    calBadge: $('#cal-badge'), tabs: document.querySelectorAll('[data-tab]'),
    exportBtn: $('#export-btn'), importInput: $('#import-input'), resetBtn: $('#reset-btn'),
    clearLogBtn: $('#clear-log-btn'), hitCount: $('#hit-count'),
  };

  // ---------- Kit stage ----------
  const pieceEls = {};
  PIECES.forEach(p => {
    const d = document.createElement('div');
    d.className = `piece ${p.kind}`;
    d.style.left = `${p.x}%`; d.style.top = `${p.y}%`;
    d.style.width = `${p.r * 2}%`;
    d.innerHTML = `<span class="piece-label">${p.label}</span><span class="piece-sub"></span>`;
    els.stage.appendChild(d);
    pieceEls[p.id] = d;
  });

  function flash(pieceId, velocity, sub) {
    const el = pieceEls[pieceId];
    if (!el) return;
    const v = velocity / 127;
    el.style.setProperty('--glow', (0.35 + 0.65 * v).toFixed(2));
    el.style.setProperty('--scale', (1 + 0.12 * v).toFixed(3));
    el.querySelector('.piece-sub').textContent = sub || '';
    el.classList.remove('hit');
    void el.offsetWidth; // restart the CSS animation
    el.classList.add('hit');
  }

  // ---------- Sound check ----------
  const SOUND_CHECK = [
    ['Kick', 'kick'], ['Snare', 'snare'], ['Snare rim', 'snare_rim'],
    ['Hi-hat closed', 'hh_closed', 0], ['Hi-hat half-open', 'hh_open', 0.45], ['Hi-hat open', 'hh_open', 1], ['Hi-hat pedal', 'hh_pedal'],
    ['Tom 1', 'tom1'], ['Tom 2', 'tom2'], ['Tom 3', 'tom3'], ['Floor tom', 'tom4'],
    ['Crash 1', 'crash1'], ['Crash 2', 'crash2'], ['Ride', 'ride'], ['Ride bell', 'ride_bell'],
  ];
  const scButtons = document.getElementById('sc-buttons');
  const scVel = document.getElementById('sc-vel');
  scButtons.innerHTML = SOUND_CHECK.map(([label], i) => `<button class="small-btn" data-sc="${i}">${label}</button>`).join('');
  async function audition(zone, openness) {
    await window.DrumAudio.resume();
    const v = Number(scVel.value);
    window.DrumAudio.play(zone, v, 0, openness == null ? 0 : openness);
    const lp = window.DrumAudio.lastPlayed && window.DrumAudio.lastPlayed();
    if (lp && lp.zone === zone) {
      document.getElementById('sc-source').textContent = `Played ${lp.file} (${lp.sound}), velocity ${lp.velocity}, level ${lp.gainDb} dB`
        + (lp.filterHz ? `, tone filter ${Math.round(lp.filterHz / 100) / 10} kHz` : '') + ` · v${window.DRUM_COACH_VERSION}`;
    }
    const z = zoneById[zone];
    if (z) flash(z.piece, v, zone.startsWith('hh_') ? (zone === 'hh_pedal' ? 'pedal' : openness >= 0.6 ? 'open' : openness > 0 ? 'half' : 'closed') : '');
  }
  scButtons.addEventListener('click', e => {
    const b = e.target.closest('[data-sc]');
    if (!b) return;
    const [, zone, openness] = SOUND_CHECK[Number(b.dataset.sc)];
    audition(zone, openness);
  });
  const PIECE_DEFAULT_ZONE = { hihat: 'hh_closed' };
  Object.entries(pieceEls).forEach(([pieceId, el]) => {
    el.style.cursor = 'pointer';
    el.title = 'Click to hear this sound';
    el.addEventListener('click', () => audition(PIECE_DEFAULT_ZONE[pieceId] || pieceId, 0));
  });
  window.DrumAudio.loadSamples().then(state => {
    const errs = window.DrumAudio.loadErrors();
    const el = document.getElementById('sc-source');
    el.textContent = state === 'ready'
      ? 'Sounds: Naked Drums (recorded acoustic kit)' + (errs.length ? ` · ${errs.length} file(s) failed: ${errs.slice(0, 3).join('; ')}` : '')
      : `Sounds: SYNTHESISED stand-ins, the recorded kit failed to load (${errs.slice(0, 2).join('; ')})`;
    if (state !== 'ready' || errs.length) el.style.color = '#f0883e';
  });

  // ---------- Live hit handling ----------
  let firstHitTime = null;
  let hitCount = 0;
  const unmapped = new Map();

  function pct(o) { return o == null ? '–' : `${Math.round(o * 100)}%`; }

  function onHit(ev) {
    const zoneId = KM.resolve(ev.note);
    const openness = KM.openness();
    if (firstHitTime == null) firstHitTime = ev.time;
    hitCount++;
    els.hitCount.textContent = hitCount;

    if (!zoneId) {
      unmapped.set(ev.note, (unmapped.get(ev.note) || 0) + 1);
      renderUnmapped();
    }
    const zone = zoneId ? zoneById[zoneId] : null;
    const isHH = zone && zone.piece === 'hihat';
    let sub = '';
    if (zone) {
      if (zoneId === 'snare_rim') sub = 'rim';
      else if (zoneId === 'ride_bell') sub = 'bell';
      else if (zoneId === 'hh_pedal') sub = 'pedal';
      else if (isHH) sub = zoneId === 'hh_open' ? `open ${pct(openness)}` : 'closed';
      flash(zone.piece, ev.velocity, sub);
    }

    els.lastHit.innerHTML = zone
      ? `<div class="big">${zone.label}</div><div class="muted">note ${ev.note} · velocity ${ev.velocity}${isHH ? ` · pedal open ${pct(openness)}` : ''}</div>`
      : `<div class="big warn">Unknown pad</div><div class="muted">note ${ev.note} · velocity ${ev.velocity} — run calibration</div>`;

    const tr = document.createElement('tr');
    if (!zone) tr.className = 'unknown';
    tr.innerHTML = `
      <td>${((ev.time - firstHitTime) / 1000).toFixed(3)}s</td>
      <td>${zone ? zone.label : 'Unknown'}</td>
      <td>${ev.note}</td>
      <td><div class="vel"><div style="width:${(ev.velocity / 127) * 100}%"></div></div><span>${ev.velocity}</span></td>
      <td>${isHH ? pct(openness) : ''}</td>`;
    els.log.prepend(tr);
    while (els.log.children.length > 200) els.log.lastChild.remove();
  }

  // ---------- Troubleshooting: raw MIDI + hi-hat test ----------
  const rawLog = document.getElementById('raw-log');
  const rawDetails = document.getElementById('raw-midi');
  const hhTest = { n: 0, min: null, notes: new Map() };
  const rawLines = [];
  function describeRaw(d) {
    const [st, a = 0, b = 0] = d, cmd = st & 0xf0, ch = (st & 0x0f) + 1;
    if (cmd === 0x90) return b > 0 ? `note on   ch${ch} note ${a} vel ${b}  ${KM.resolve(a) || 'not mapped'}` : `note on   ch${ch} note ${a} vel 0 (= note off, ignored)`;
    if (cmd === 0x80) return `note off  ch${ch} note ${a} (ignored)`;
    if (cmd === 0xb0) return `control   ch${ch} cc ${a} = ${b}${a === KM.get().hihat.cc ? ' (hi-hat pedal)' : ''}`;
    if (cmd === 0xa0) return `aftertouch ch${ch} note ${a} = ${b}`;
    if (cmd === 0xd0) return `ch pressure ch${ch} = ${a}`;
    if (cmd === 0xc0) return `program   ch${ch} = ${a}`;
    if (cmd === 0xe0) return `pitch bend ch${ch}`;
    return `other ${d.map(x => x.toString(16).padStart(2, '0')).join(' ')}`;
  }
  function renderHhTest() {
    document.getElementById('hh-test-count').textContent = hhTest.n;
    document.getElementById('hh-test-min').textContent = hhTest.min == null ? '–' : hhTest.min;
    document.getElementById('hh-test-notes').textContent = hhTest.notes.size ? Array.from(hhTest.notes).map(([n, c]) => `${n}×${c}`).join(', ') : '–';
  }
  window.DrumMidi.onRaw(m => {
    const [st, a = 0, b = 0] = m.data;
    if ((st & 0xf0) === 0x90 && b > 0) {
      const z = KM.resolve(a);
      if (z && z.startsWith('hh_') && z !== 'hh_pedal') {
        hhTest.n++; hhTest.min = hhTest.min == null ? b : Math.min(hhTest.min, b);
        hhTest.notes.set(a, (hhTest.notes.get(a) || 0) + 1); renderHhTest();
      }
    }
    // Only keep the log while the panel is open.
    if (!rawDetails.open) return;
    rawLines.unshift(`${(m.time / 1000).toFixed(3)}s  ${describeRaw(m.data)}`);
    if (rawLines.length > 150) rawLines.length = 150;
    rawLog.textContent = rawLines.join('\n');
  });
  document.getElementById('hh-test-reset').addEventListener('click', () => { hhTest.n = 0; hhTest.min = null; hhTest.notes.clear(); rawLines.length = 0; rawLog.textContent = ''; renderHhTest(); });

  function renderUnmapped() {
    if (!unmapped.size) { els.unmapped.hidden = true; return; }
    els.unmapped.hidden = false;
    els.unmapped.innerHTML = `Notes the app doesn't recognise yet: ${Array.from(unmapped.entries())
      .map(([n, c]) => `<code>${n}</code>×${c}`).join(', ')}. <a href="#" data-goto="calibrate">Run calibration</a> to map them.`;
  }

  function onCC(ev) {
    const cc = KM.get().hihat.cc;
    if (ev.cc !== cc) return;
    KM.setHihatRaw(ev.value);
    renderHihat();
  }

  function renderHihat() {
    const raw = KM.getHihatRaw();
    const o = KM.openness();
    els.hhFill.style.height = `${(o || 0) * 100}%`;
    els.hhValue.textContent = raw == null ? 'move pedal' : `${pct(o)} open (CC${KM.get().hihat.cc} = ${raw})`;
  }

  // ---------- Calibration ----------
  const calibration = window.DrumCalibration.create(els.calRoot, {
    onSaved() { unmapped.clear(); renderUnmapped(); renderCalBadge(); showTab('live'); },
  });

  function renderCalBadge() {
    const m = KM.get();
    els.calBadge.textContent = m.calibrated ? 'Calibrated' : 'MPS-850 preset';
    els.calBadge.className = 'badge ok';
  }

  // Route every MIDI event: calibration gets it while active, live view always.
  MIDI.on(ev => {
    if (ev.type === 'cc') onCC(ev);
    if (calibration.isActive()) { calibration.handle(ev); return; }
    if (ev.type === 'hit') onHit(ev);
  });

  // ---------- Tabs ----------
  function showTab(name) {
    els.tabs.forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.panel').forEach(p => { p.hidden = p.id !== `panel-${name}`; });
    // Leaving calibration cancels it; opening it refreshes the overview with the saved map.
    if (name !== 'calibrate' || !calibration.isActive()) calibration.reset();
    if (name === 'record' && window.DrumRecorder) window.DrumRecorder.onShow();
    if (name !== 'grooves' && window.DrumGroovesUI) window.DrumGroovesUI.stop();
    if (name === 'grooves' && window.DrumGroovesUI) window.DrumGroovesUI.refresh();
    if (name !== 'record' && window.DrumCoach) window.DrumCoach.stop();
    if (window.DrumExtract) { if (name === 'extract') window.DrumExtract.onShow(); else window.DrumExtract.stop(); }
    if (window.DrumJam) { if (name === 'jam') window.DrumJam.onShow(); else window.DrumJam.stop(); }
  }
  els.tabs.forEach(t => t.addEventListener('click', () => showTab(t.dataset.tab)));
  document.addEventListener('click', e => {
    const a = e.target.closest('[data-goto]');
    if (a) { e.preventDefault(); showTab(a.dataset.goto); }
  });

  // ---------- MIDI connection ----------
  function renderInputs(inputs) {
    const current = els.inputSelect.value || 'all';
    els.inputSelect.innerHTML = `<option value="all">All MIDI inputs</option>` +
      inputs.map(i => `<option value="${i.id}">${i.name}</option>`).join('');
    els.inputSelect.value = inputs.some(i => i.id === current) ? current : 'all';
    const connected = inputs.filter(i => i.state === 'connected');
    if (!connected.length) {
      els.status.textContent = 'No MIDI device found. Plug in the MPS-850 by USB and switch it on.';
      els.status.className = 'status warn';
    } else {
      els.status.textContent = `Connected: ${connected.map(i => i.name).join(', ')}`;
      els.status.className = 'status ok';
    }
  }

  async function connect() {
    try {
      els.status.textContent = 'Asking Chrome for MIDI access…';
      renderInputs(await MIDI.connect(renderInputs));
      els.connectBtn.hidden = true;
    } catch (err) {
      els.status.textContent = `Couldn't open MIDI: ${String(err.message || err).replace(/\.$/, '')}. Click "Connect" and allow MIDI access.`;
      els.status.className = 'status warn';
      els.connectBtn.hidden = false;
    }
  }
  els.connectBtn.addEventListener('click', connect);
  els.inputSelect.addEventListener('change', () => MIDI.selectInput(els.inputSelect.value));

  // ---------- Keyboard test mode (no kit needed) ----------
  const KEYS = { x: 'kick', s: 'snare', r: 'snare_rim', h: 'hh_closed', o: 'hh_open', p: 'hh_pedal',
    1: 'tom1', 2: 'tom2', 3: 'tom3', 4: 'tom4', c: 'crash1', v: 'crash2', d: 'ride', b: 'ride_bell' };
  function noteFor(zoneId) {
    const notes = KM.get().notes;
    const found = Object.keys(notes).find(n => notes[n] === zoneId)
      || (zoneId.startsWith('hh_') && Object.keys(notes).find(n => notes[n] === KM.HIHAT_AUTO))
      || Object.keys(DEFAULT_MAP).find(n => DEFAULT_MAP[n] === zoneId);
    return Number(found);
  }
  let kbPedal = 127;
  document.addEventListener('keydown', e => {
    if (e.target.matches('input, select, textarea') || e.metaKey || e.ctrlKey || e.repeat) return;
    const k = e.key.toLowerCase();
    if (KEYS[k]) {
      MIDI.inject({ type: 'hit', note: noteFor(KEYS[k]), velocity: e.shiftKey ? 127 : 90 });
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      kbPedal = Math.max(0, Math.min(127, kbPedal + (e.key === 'ArrowUp' ? -16 : 16)));
      MIDI.inject({ type: 'cc', cc: KM.get().hihat.cc, value: kbPedal });
    }
  });

  // ---------- Map import / export ----------
  els.exportBtn.addEventListener('click', () => {
    const blob = new Blob([KM.exportJSON()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'mps850-kitmap.json'; a.click();
    URL.revokeObjectURL(a.href);
  });
  els.importInput.addEventListener('change', async () => {
    const f = els.importInput.files[0];
    if (!f) return;
    try { KM.importJSON(await f.text()); renderCalBadge(); calibration.reset(); unmapped.clear(); renderUnmapped(); alertBox('Kit map loaded.'); }
    catch (err) { alertBox(err.message, true); }
    els.importInput.value = '';
  });
  els.resetBtn.addEventListener('click', () => { KM.reset(); renderCalBadge(); calibration.reset(); alertBox('Calibration cleared. Using the generic map.'); });
  els.clearLogBtn.addEventListener('click', () => {
    els.log.innerHTML = ''; firstHitTime = null; hitCount = 0; els.hitCount.textContent = '0';
    unmapped.clear(); renderUnmapped();
  });

  function alertBox(msg, bad) {
    els.status.textContent = msg;
    els.status.className = `status ${bad ? 'warn' : 'ok'}`;
  }

  // ---------- Start ----------
  if (window.DRUM_COACH_VERSION) document.getElementById('app-version').textContent = `version ${window.DRUM_COACH_VERSION}`;
  renderCalBadge();
  renderHihat();
  showTab(KM.get().calibrated ? 'live' : 'calibrate');
  connect();
})();
