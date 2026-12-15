// Calibration wizard: walks through each pad, listens for which MIDI notes it
// sends, and learns the hi-hat pedal's CC range. Produces a kit map.
(function () {
  'use strict';
  const { ZONES, zoneById } = window.DrumKit;
  const KM = window.DrumKitMap;

  const PEDAL_CLOSED = { id: '_pedal_closed', kind: 'cc', label: 'Hi-hat pedal: closed',
    prompt: 'Press the hi-hat pedal fully down and hold it there. Wiggle it a little so the module sends a reading, then click Next while still holding it down.' };
  const PEDAL_OPEN = { id: '_pedal_open', kind: 'cc', label: 'Hi-hat pedal: open',
    prompt: 'Now take your foot fully off the pedal (hi-hat fully open). Click Next once the reading below has settled.' };

  function buildSteps() {
    const z = id => Object.assign({ kind: 'note' }, zoneById[id]);
    return [
      z('kick'), z('snare'), z('snare_rim'),
      PEDAL_CLOSED, PEDAL_OPEN,
      z('hh_closed'), z('hh_open'), z('hh_pedal'),
      z('tom1'), z('tom2'), z('tom3'), z('tom4'),
      z('crash1'), z('crash2'), z('ride'), z('ride_bell'),
    ];
  }

  function create(root, { onSaved }) {
    const steps = buildSteps();
    let idx = -1; // -1 = intro screen, steps.length = summary
    // Per step: note captures (Map note -> {count, maxVel}) or cc reading {cc, value}
    let captures = steps.map(() => new Map());
    let ccReadings = steps.map(() => null);
    let lastCC = {}; // cc number -> { value, time }

    function start() { idx = 0; captures = steps.map(() => new Map()); ccReadings = steps.map(() => null); render(); }

    function handle(ev) {
      if (idx < 0 || idx >= steps.length) return;
      const step = steps[idx];
      if (ev.type === 'hit' && step.kind === 'note') {
        const c = captures[idx].get(ev.note) || { count: 0, maxVel: 0 };
        c.count += 1; c.maxVel = Math.max(c.maxVel, ev.velocity);
        captures[idx].set(ev.note, c);
        render();
      } else if (ev.type === 'cc') {
        lastCC[ev.cc] = { value: ev.value, time: ev.time };
        if (step.kind === 'cc') {
          // Prefer CC4 (standard hi-hat pedal); otherwise take whichever CC moves.
          const cc = lastCC[4] ? 4 : ev.cc;
          ccReadings[idx] = { cc, value: lastCC[cc].value };
          render();
        }
      }
    }

    // Build the final map from all step captures, in step order.
    // Build the final map from all step captures.
    // A note heard on several pads (e.g. a rimshot also triggers the snare head
    // note, or crosstalk) goes to the pad where it made up the biggest share of
    // that step's hits; ties go to the earlier step. The one exception is the
    // hi-hat: one note heard both closed and open becomes "decide by pedal".
    function compute() {
      const candidates = {}; // note -> [{ zone, share, i }]
      steps.forEach((step, i) => {
        if (step.kind !== 'note') return;
        let total = 0;
        captures[i].forEach(c => { total += c.count; });
        captures[i].forEach((c, note) => {
          (candidates[note] = candidates[note] || []).push({ zone: step.id, share: c.count / total, i });
        });
      });
      const notes = {};
      const conflicts = [];
      Object.entries(candidates).forEach(([note, list]) => {
        const zones = new Set(list.map(c => c.zone));
        if (zones.size === 1) { notes[note] = list[0].zone; return; }
        if (zones.size === 2 && zones.has('hh_closed') && zones.has('hh_open')) { notes[note] = KM.HIHAT_AUTO; return; }
        const best = list.slice().sort((a, b) => (b.share - a.share) || (a.i - b.i))[0];
        notes[note] = best.zone;
        conflicts.push({ note, zones: Array.from(zones), kept: best.zone });
      });
      const closed = ccReadings[steps.indexOf(PEDAL_CLOSED)];
      const open = ccReadings[steps.indexOf(PEDAL_OPEN)];
      const current = KM.get().hihat;
      const hihat = {
        cc: (closed && closed.cc) || (open && open.cc) || current.cc,
        closedValue: closed ? closed.value : current.closedValue,
        openValue: open ? open.value : current.openValue,
        openThreshold: current.openThreshold,
      };
      return { notes, hihat, conflicts };
    }

    function stepIsDone(i) {
      const s = steps[i];
      return s.kind === 'note' ? captures[i].size > 0 : ccReadings[i] != null;
    }

    function label(zoneId) {
      if (zoneId === KM.HIHAT_AUTO) return 'Hi-hat (open/closed by pedal)';
      return (zoneById[zoneId] || {}).label || zoneId;
    }

    function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

    function render() {
      if (idx < 0) {
        const m = KM.get();
        root.innerHTML = `
          <div class="cal-card">
            <h2>Calibrate your kit</h2>
            <p>This teaches the app which pad sends which MIDI note, and how far your hi-hat pedal travels.
               It takes about two minutes. You'll go through ${steps.length} steps; optional ones can be skipped.</p>
            <p class="muted">${m.calibrated ? `Last calibrated ${new Date(m.savedAt).toLocaleString()}.` : 'Not calibrated yet: the app is using a generic guess.'}</p>
            <div class="row">
              <button class="primary" data-act="start">Start calibration</button>
            </div>
          </div>`;
      } else if (idx >= steps.length) {
        const { notes, hihat, conflicts } = compute();
        const rows = Object.entries(notes).sort((a, b) => a[0] - b[0])
          .map(([n, z]) => `<tr><td>${n}</td><td>${esc(label(z))}</td></tr>`).join('');
        const missing = ZONES.filter(z => !z.optional && !Object.values(notes).some(v => v === z.id || (v === KM.HIHAT_AUTO && z.id.startsWith('hh_'))));
        root.innerHTML = `
          <div class="cal-card">
            <h2>Check and save</h2>
            ${conflicts.length ? `<p class="warn">Some notes were heard on more than one pad, so each was given to the pad that sent it most: ${conflicts.map(c => `note ${c.note} → ${esc(label(c.kept))} (also heard on ${c.zones.filter(z => z !== c.kept).map(z => esc(label(z))).join(', ')})`).join('; ')}. If that looks wrong, go back and remove the stray note.</p>` : ''}
            ${missing.length ? `<p class="warn">Nothing captured for: ${missing.map(z => esc(z.label)).join(', ')}.</p>` : ''}
            <table class="map-table"><thead><tr><th>MIDI note</th><th>Pad</th></tr></thead><tbody>${rows || '<tr><td colspan="2">No notes captured.</td></tr>'}</tbody></table>
            <p>Hi-hat pedal: CC${hihat.cc}, closed = ${hihat.closedValue}, open = ${hihat.openValue}</p>
            <div class="row">
              <button data-act="back">Back</button>
              <button class="primary" data-act="save" ${Object.keys(notes).length ? '' : 'disabled'}>Save calibration</button>
            </div>
          </div>`;
      } else {
        const s = steps[idx];
        let body;
        if (s.kind === 'note') {
          const earlier = note => steps.slice(0, idx).filter((st, j) => st.kind === 'note' && captures[j].has(note)).map(st => st.label);
          const chips = Array.from(captures[idx].entries()).map(([note, c]) => {
            const seen = earlier(note);
            return `<button class="chip${seen.length ? ' seen' : ''}" data-act="remove" data-note="${note}" title="Click to remove (e.g. crosstalk from another pad)">note ${note} · ${c.count} hit${c.count > 1 ? 's' : ''} · max vel ${c.maxVel}${seen.length ? ` · also on ${esc(seen.join(', '))}` : ''} ✕</button>`;
          }).join('');
          body = `<div class="chips">${chips || '<span class="muted">Waiting for hits…</span>'}</div>
                  <p class="muted small">Every note heard is listed. If a stray note shows up from another pad (crosstalk), click it to remove it.</p>`;
        } else {
          const r = ccReadings[idx];
          body = `<div class="cc-reading">${r ? `CC${r.cc} = <strong>${r.value}</strong>` : '<span class="muted">Waiting for pedal movement…</span>'}</div>`;
        }
        root.innerHTML = `
          <div class="cal-card">
            <div class="progress"><div style="width:${(idx / steps.length) * 100}%"></div></div>
            <p class="muted">Step ${idx + 1} of ${steps.length}${s.optional ? ' · optional' : ''}</p>
            <h2>${esc(s.label)}</h2>
            <p class="prompt">${esc(s.prompt)}</p>
            ${body}
            <div class="row">
              <button data-act="back" ${idx === 0 ? 'disabled' : ''}>Back</button>
              ${s.kind === 'note' ? '<button data-act="clear">Clear</button>' : ''}
              ${s.optional ? '<button data-act="skip">Skip (my kit doesn\'t have this)</button>' : ''}
              <button class="primary" data-act="next" ${stepIsDone(idx) ? '' : 'disabled'}>Next</button>
            </div>
          </div>`;
      }
    }

    root.addEventListener('click', e => {
      const b = e.target.closest('[data-act]');
      if (!b || b.disabled) return;
      const act = b.dataset.act;
      if (act === 'start') start();
      else if (act === 'next') { idx++; render(); }
      else if (act === 'skip') { captures[idx].clear(); idx++; render(); }
      else if (act === 'back') { idx = Math.max(0, idx - 1); render(); }
      else if (act === 'clear') { captures[idx].clear(); render(); }
      else if (act === 'remove') { captures[idx].delete(Number(b.dataset.note)); render(); }
      else if (act === 'save') {
        const { notes, hihat } = compute();
        const saved = KM.save({ version: 1, calibrated: true, notes, hihat });
        idx = -1; render();
        onSaved && onSaved(saved);
      }
    });

    render();
    return { handle, isActive: () => idx >= 0 && idx < steps.length, reset() { idx = -1; render(); } };
  }

  window.DrumCalibration = { create };
})();
