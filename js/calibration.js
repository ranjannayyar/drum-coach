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
    // Things that can be recalibrated on their own. The pedal range is one item (two steps).
    const ITEMS = [];
    steps.forEach((st, i) => {
      if (st === PEDAL_OPEN) return;
      if (st === PEDAL_CLOSED) ITEMS.push({ label: 'Hi-hat pedal range', steps: [i, steps.indexOf(PEDAL_OPEN)], pedal: true });
      else ITEMS.push({ label: st.label, steps: [i], zone: st.id, optional: st.optional });
    });

    let order = [];  // step indices being run, in order
    let single = false; // true = only recalibrating some items, merge into the saved map
    let pos = -1;    // -1 = overview screen, order.length = summary
    // Per step: note captures (Map note -> {count, maxVel}) or cc reading {cc, value}
    let captures = steps.map(() => new Map());
    let ccReadings = steps.map(() => null);
    let lastCC = {}; // cc number -> { value, time }
    const cur = () => order[pos];
    const running = () => pos >= 0 && pos < order.length;

    function start(stepIndices, isSingle) {
      order = stepIndices; single = isSingle; pos = 0;
      captures = steps.map(() => new Map()); ccReadings = steps.map(() => null);
      render();
    }

    function handle(ev) {
      if (!running()) return;
      const i = cur(), step = steps[i];
      if (ev.type === 'hit' && step.kind === 'note') {
        const c = captures[i].get(ev.note) || { count: 0, maxVel: 0 };
        c.count += 1; c.maxVel = Math.max(c.maxVel, ev.velocity);
        captures[i].set(ev.note, c);
        render();
      } else if (ev.type === 'cc') {
        lastCC[ev.cc] = { value: ev.value, time: ev.time };
        if (step.kind === 'cc') {
          // Prefer CC4 (standard hi-hat pedal); otherwise take whichever CC moves.
          const cc = lastCC[4] ? 4 : ev.cc;
          ccReadings[i] = { cc, value: lastCC[cc].value };
          render();
        }
      }
    }

    function shares(i) {
      let total = 0;
      captures[i].forEach(c => { total += c.count; });
      return Array.from(captures[i].entries()).map(([note, c]) => ({ note: String(note), share: c.count / total }));
    }
    const HH = new Set(['hh_closed', 'hh_open', KM.HIHAT_AUTO]);
    const hhPair = (a, b) => a !== b && HH.has(a) && HH.has(b) && (a !== 'hh_pedal' && b !== 'hh_pedal');

    // Full calibration: build the map from scratch.
    // A note heard on several pads (e.g. a rimshot also triggers the snare head
    // note, or crosstalk) goes to the pad where it made up the biggest share of
    // that step's hits; ties go to the earlier step. The one exception is the
    // hi-hat: one note heard both closed and open becomes "decide by pedal".
    function computeFull() {
      const candidates = {}; // note -> [{ zone, share, i }]
      order.forEach(i => {
        if (steps[i].kind !== 'note') return;
        shares(i).forEach(({ note, share }) => {
          (candidates[note] = candidates[note] || []).push({ zone: steps[i].id, share, i });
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
        conflicts.push(`note ${note} → ${label(best.zone)} (also heard on ${Array.from(zones).filter(z => z !== best.zone).map(label).join(', ')})`);
      });
      return { notes, conflicts };
    }

    // Single-pad recalibration: start from the saved map and only change the pads redone.
    // A note that already belongs to another pad moves only if it was the main
    // note of this pad (at least half the hits); a minority note is treated as bleed.
    function computeSingle() {
      const notes = Object.assign({}, KM.get().notes);
      const conflicts = [];
      order.forEach(i => {
        const zone = steps[i].id;
        if (steps[i].kind !== 'note') return;
        Object.keys(notes).forEach(n => {
          if (notes[n] === zone) delete notes[n];
          else if (notes[n] === KM.HIHAT_AUTO && (zone === 'hh_closed' || zone === 'hh_open')) {
            notes[n] = zone === 'hh_closed' ? 'hh_open' : 'hh_closed';
          }
        });
        shares(i).forEach(({ note, share }) => {
          const existing = notes[note];
          if (!existing || existing === zone) notes[note] = zone;
          else if (hhPair(existing, zone)) notes[note] = KM.HIHAT_AUTO;
          else if (share >= 0.5) { conflicts.push(`note ${note} moved from ${label(existing)} to ${label(zone)}`); notes[note] = zone; }
          else conflicts.push(`note ${note} also heard, but left on ${label(existing)} (looked like bleed)`);
        });
      });
      return { notes, conflicts };
    }

    function compute() {
      const { notes, conflicts } = single ? computeSingle() : computeFull();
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

    function notesFor(zone) {
      const notes = KM.get().notes;
      return Object.keys(notes).filter(n => notes[n] === zone || (notes[n] === KM.HIHAT_AUTO && (zone === 'hh_closed' || zone === 'hh_open')));
    }

    function render() {
      if (pos < 0) {
        const m = KM.get();
        const rows = ITEMS.map((it, k) => {
          const now = it.pedal ? `CC${m.hihat.cc}: closed ${m.hihat.closedValue}, open ${m.hihat.openValue}`
            : (notesFor(it.zone).join(', ') || '<span class="muted">none</span>');
          return `<tr><td>${esc(it.label)}</td><td>${now}</td><td><button class="small-btn" data-act="redo" data-item="${k}">Redo</button></td></tr>`;
        }).join('');
        root.innerHTML = `
          <div class="cal-card">
            <h2>Calibrate your kit</h2>
            <p>This teaches the app which pad sends which MIDI note, and how far your hi-hat pedal travels.
               A full calibration takes about two minutes (${steps.length} steps; optional ones can be skipped).</p>
            <p class="muted">${m.calibrated ? `Last calibrated ${new Date(m.savedAt).toLocaleString()}.` : 'Not calibrated on this computer yet: using the built-in MPS-850 preset.'}</p>
            <div class="row"><button class="primary" data-act="start">${m.calibrated ? 'Redo full calibration' : 'Start calibration'}</button></div>
            <h3 class="cal-sub">Or redo just one pad</h3>
            <p class="muted small">Only that pad changes; everything else keeps its current setting.</p>
            <table class="map-table pads-table"><thead><tr><th>Pad</th><th>Notes now</th><th></th></tr></thead><tbody>${rows}</tbody></table>
          </div>`;
      } else if (pos >= order.length) {
        const { notes, hihat, conflicts } = compute();
        const changedZones = new Set(order.map(i => steps[i].id));
        const rows = Object.entries(notes).sort((a, b) => a[0] - b[0])
          .map(([n, z]) => `<tr class="${single && (changedZones.has(z) || (z === KM.HIHAT_AUTO && (changedZones.has('hh_closed') || changedZones.has('hh_open')))) ? 'changed' : ''}"><td>${n}</td><td>${esc(label(z))}</td></tr>`).join('');
        const missing = ZONES.filter(z => !z.optional && !Object.values(notes).some(v => v === z.id || (v === KM.HIHAT_AUTO && z.id.startsWith('hh_'))));
        root.innerHTML = `
          <div class="cal-card">
            <h2>Check and save</h2>
            ${conflicts.length ? `<p class="warn">Some notes were heard on more than one pad: ${conflicts.map(esc).join('; ')}. If that looks wrong, go back and remove the stray note.</p>` : ''}
            ${missing.length ? `<p class="warn">Nothing captured for: ${missing.map(z => esc(z.label)).join(', ')}.</p>` : ''}
            ${single ? '<p class="muted small">Rows you just recalibrated are highlighted.</p>' : ''}
            <table class="map-table"><thead><tr><th>MIDI note</th><th>Pad</th></tr></thead><tbody>${rows || '<tr><td colspan="2">No notes captured.</td></tr>'}</tbody></table>
            <p>Hi-hat pedal: CC${hihat.cc}, closed = ${hihat.closedValue}, open = ${hihat.openValue}</p>
            <div class="row">
              <button data-act="back">Back</button>
              <button data-act="cancel">Cancel</button>
              <button class="primary" data-act="save" ${Object.keys(notes).length ? '' : 'disabled'}>Save calibration</button>
            </div>
          </div>`;
      } else {
        const i = cur(), s = steps[i];
        let body;
        if (s.kind === 'note') {
          const saved = KM.get().notes;
          const elsewhere = note => {
            if (single) {
              const z = saved[note];
              return z && z !== s.id && !hhPair(z, s.id) ? [label(z)] : [];
            }
            return order.slice(0, pos).filter(j => steps[j].kind === 'note' && captures[j].has(note)).map(j => steps[j].label);
          };
          const chips = Array.from(captures[i].entries()).map(([note, c]) => {
            const seen = elsewhere(note);
            return `<button class="chip${seen.length ? ' seen' : ''}" data-act="remove" data-note="${note}" title="Click to remove (e.g. crosstalk from another pad)">note ${note} · ${c.count} hit${c.count > 1 ? 's' : ''} · max vel ${c.maxVel}${seen.length ? ` · also on ${esc(seen.join(', '))}` : ''} ✕</button>`;
          }).join('');
          body = `<div class="chips">${chips || '<span class="muted">Waiting for hits…</span>'}</div>
                  <p class="muted small">Every note heard is listed. If a stray note shows up from another pad (crosstalk), click it to remove it.</p>`;
        } else {
          const r = ccReadings[i];
          body = `<div class="cc-reading">${r ? `CC${r.cc} = <strong>${r.value}</strong>` : '<span class="muted">Waiting for pedal movement…</span>'}</div>`;
        }
        root.innerHTML = `
          <div class="cal-card">
            <div class="progress"><div style="width:${(pos / order.length) * 100}%"></div></div>
            <p class="muted">${single ? 'Recalibrating · ' : ''}Step ${pos + 1} of ${order.length}${s.optional ? ' · optional' : ''}</p>
            <h2>${esc(s.label)}</h2>
            <p class="prompt">${esc(s.prompt)}</p>
            ${body}
            <div class="row">
              <button data-act="back" ${pos === 0 ? 'disabled' : ''}>Back</button>
              ${s.kind === 'note' ? '<button data-act="clear">Clear</button>' : ''}
              ${s.optional && !single ? '<button data-act="skip">Skip (my kit doesn\'t have this)</button>' : ''}
              <button data-act="cancel">Cancel</button>
              <button class="primary" data-act="next" ${stepIsDone(i) ? '' : 'disabled'}>Next</button>
            </div>
          </div>`;
      }
    }

    root.addEventListener('click', e => {
      const b = e.target.closest('[data-act]');
      if (!b || b.disabled) return;
      const act = b.dataset.act;
      if (act === 'start') start(steps.map((_, i) => i), false);
      else if (act === 'redo') start(ITEMS[Number(b.dataset.item)].steps, true);
      else if (act === 'next') { pos++; render(); }
      else if (act === 'skip') { captures[cur()].clear(); pos++; render(); }
      else if (act === 'back') { pos = Math.max(0, pos - 1); render(); }
      else if (act === 'cancel') { pos = -1; render(); }
      else if (act === 'clear') { captures[cur()].clear(); render(); }
      else if (act === 'remove') { captures[cur()].delete(Number(b.dataset.note)); render(); }
      else if (act === 'save') {
        const { notes, hihat } = compute();
        const saved = KM.save({ version: 1, calibrated: true, notes, hihat });
        pos = -1; render();
        onSaved && onSaved(saved);
      }
    });

    render();
    return { handle, isActive: running, reset() { pos = -1; render(); } };
  }

  window.DrumCalibration = { create };
})();
