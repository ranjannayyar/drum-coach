// Jam tab: a coach-style loop.
//   1. Jam: play freely, no click and no tempo. Everything is recorded.
//   2. Review: the grooves you played (engine/grooves.js), each playable, the whole jam
//      to listen back to, a short freestyle report and the coach's take on it.
//   3. Next step: Stretch it (harder variations of a groove, from the AI coach),
//      Refine it (talk about a groove, then loop it with feedback after every pass),
//      or Something new (real grooves from the library, picked for your level).
//   4. Back to Jam: the next round's review compares with this one.
// The jam is saved as a normal take, so it also shows on the Record and Find grooves tabs.
(function () {
  'use strict';
  const A = window.DrumAudio;
  const G = window.DrumGrooves;
  const AN = window.DrumAnalysis;
  const EN = window.DrumEngine;
  const KM = window.DrumKitMap;
  const $ = s => document.querySelector(s);
  const els = { trail: $('#jam-trail'), log: $('#jam-log') };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const COLOURS = ['#58a6ff', '#ffb020', '#3fb950', '#d2a8ff', '#ff7b72', '#39c5cf', '#e3b341', '#f778ba'];
  const HISTORY = 'drumcoach.jams.v1';
  const STEP_TRACKS = ['hihat', 'hh_pedal', 'snare', 'snare_rim', 'kick', 'tom1', 'tom2', 'tom4', 'crash1', 'crash2', 'ride'];
  const NAME = t => (window.DrumSummary && window.DrumSummary.TRACK_NAME[t]) || t;
  const grid = (g, opts) => (window.DrumSummary ? window.DrumSummary.gridHTML(g, opts) : '');
  const mmss = sec => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
  const latency = () => (window.DrumRecorder ? window.DrumRecorder.latencyMs() : 0);

  let round = 1;
  let phase = 'idle';  // idle | jamming | review
  let jam = null;      // the recording in progress
  let session = null;  // the reviewed jam
  let player = null;   // whatever is playing: { bus, clicks, btn, label, timer }
  let practice = null; // a practice loop being recorded
  let busy = false;

  // ---------- the conversation ----------
  const DRUM_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffb020" stroke-width="2" stroke-linecap="round" aria-hidden="true"><ellipse cx="12" cy="15" rx="8" ry="3.5"></ellipse><path d="M4 15v-3c0 1.9 3.6 3.5 8 3.5s8-1.6 8-3.5v3"></path><path d="M7 4l5 8M17 4l-5 8"></path></svg>';
  function coach(html, cls = '') {
    const row = document.createElement('div');
    row.className = 'jam-row';
    row.innerHTML = `<div class="jam-avatar">${DRUM_ICON}</div><div class="jam-col"><div class="jam-bubble ${cls}"><div class="jam-who">Coach</div><div class="jam-text">${html}</div></div></div>`;
    els.log.appendChild(row);
    return row.querySelector('.jam-col');
  }
  function more(col, html, cls = 'jam-card') {
    const d = document.createElement('div'); d.className = cls; d.innerHTML = html; col.appendChild(d); return d;
  }
  function me(text) {
    const d = document.createElement('div'); d.className = 'jam-me'; d.textContent = text; els.log.appendChild(d); return d;
  }
  function scrollDown(el) { (el || els.log.lastElementChild) && (el || els.log.lastElementChild).scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  function trail(step) {
    els.trail.innerHTML = ['Jam', 'Review', 'Next step'].map((l, i) => `<span class="${i === step ? 'on' : i < step ? 'done' : ''}">${l}</span>`).join('');
  }

  // ---------- 1. Jam ----------
  function lastRound() { try { return JSON.parse(localStorage.getItem(HISTORY) || '[]')[0] || null; } catch (e) { return null; } }
  function startScreen() {
    stopAll();
    phase = 'idle'; session = null; els.log.innerHTML = ''; trail(0);
    const prev = lastRound();
    coach(round === 1
      ? 'No click and no tempo this time. Just play whatever feels good, and I\'ll listen and pick out the grooves.'
      : `Round ${round}. Same deal: just play. When you stop, I'll compare it with the last round.`);
    const box = more(els.log, `<button class="jam-big" data-act="start">Start jamming</button>
      <div class="muted small">No click · no tempo · just play. Press Stop (or the space bar) when you're done.${prev && round === 1 ? ` Your last jam was ${esc(prev.when)}.` : ''}</div>`, 'jam-start');
    box.querySelector('[data-act=start]').focus();
  }

  async function startJam() {
    if (window.DrumRecorder && window.DrumRecorder.isBusy()) { coach('The Record tab is recording right now. Stop it first.'); return; }
    stopAll();
    await A.resume();
    jam = { start: performance.now(), hits: [], cc: [], live: null, liveAt: 0 };
    phase = 'jamming'; els.log.innerHTML = ''; trail(0);
    coach(round === 1 ? 'I\'m listening. Play whatever you like.' : `Round ${round}. I'm listening.`);
    jam.box = more(els.log, `<div class="jam-rec"><span class="jam-dot" aria-hidden="true"></span><span class="jam-clock">0:00</span>
        <span class="muted small jam-hits">0 hits</span><span class="grow"></span><button class="primary" data-act="stop">■ Stop</button></div>
      <div class="muted small">Grooves I'm hearing</div><div class="jam-live"><span class="muted small">Play a few bars…</span></div>`, 'jam-card');
    jam.timer = setInterval(jamTick, 500);
  }
  function jamTick() {
    if (!jam) return;
    const sec = (performance.now() - jam.start) / 1000;
    jam.box.querySelector('.jam-clock').textContent = mmss(sec);
    jam.box.querySelector('.jam-hits').textContent = `${jam.hits.length} hits`;
    // Every 10 s, look for grooves in what's been played so far.
    if (sec - jam.liveAt >= 10 && jam.hits.length >= 24) { jam.liveAt = sec; liveGrooves(); }
  }
  function liveGrooves() {
    try {
      const s = process(jam.hits.slice(), jam.cc.slice(), true);
      if (!s || !s.grooves.length) return;
      const lastBar = s.strip.filter(b => b.kind === 'full').pop();
      const now = lastBar && lastBar.label;
      jam.box.querySelector('.jam-live').innerHTML = s.grooves.map(g =>
        `<span class="jam-chip${g.letter === now ? ' on' : ''}">${g.letter} · ${esc(describe(g.groove))}</span>`).join('');
    } catch (e) { /* keep listening */ }
  }
  function stopJam() {
    if (!jam) return;
    clearInterval(jam.timer);
    const hits = jam.hits, cc = jam.cc;
    jam = null;
    if (hits.length < 16) { startScreen(); coach('I didn\'t hear enough to work with. Play for at least a minute or so, then press Stop.'); return; }
    review(hits, cc);
  }

  function onMidi(ev) {
    if (ev.type === 'hit') {
      const target = jam || practice;
      if (!target || (practice && !practice.recording)) return;
      const zero = jam ? jam.start : practice.zeroPerf;
      const openness = KM.openness();
      target.hits.push({ t: Math.round((ev.time - zero) * 10) / 10, note: ev.note, zone: KM.resolve(ev.note), velocity: ev.velocity, openness: openness == null ? null : Math.round(openness * 100) / 100 });
    } else if (ev.type === 'cc' && jam && ev.cc === KM.get().hihat.cc) {
      jam.cc.push({ t: Math.round((ev.time - jam.start) * 10) / 10, value: ev.value });
    }
  }

  // ---------- 2. Review ----------
  // Tempo and bar 1 come from the playing (no click); then the grooves are found as on Find grooves.
  function process(hits, cc, quick) {
    // The beat is followed through the jam (tempo changes, pauses), not fitted once.
    const bt = EN.trackBeats ? EN.trackBeats(hits, { bpm: 95 }) : null;
    if (!bt) return null;
    const bpm = Math.round(bt.bpm * 10) / 10, origin = bt.beats[0];
    const shifted = hits.map(h => Object.assign({}, h, { t: Math.round((h.t - origin) * 10) / 10 }));
    const beats = bt.beats.map(b => Math.round((b - origin) * 10) / 10);
    const fits = bt.windows.map(w => w.fit).sort((x, y) => x - y);
    const take = {
      id: String(Date.now()), createdAt: new Date().toISOString(), bpm, beatsPerBar: 4, countInBeats: 0, latencyMs: 0,
      bars: Math.max(1, Math.ceil(beats.length / 4), Math.ceil((Math.max(...shifted.map(h => h.t)) + 1) / (240000 / bpm))), hits: shifted, cc: cc.map(c => Object.assign({}, c, { t: c.t - origin })), beats,
      free: { setBpm: 95, shiftMs: origin, fit: Math.round((fits[fits.length >> 1] || 0) * 100) / 100, tracked: true }, jam: true,
    };
    const result = AN.analyze(take, { grid: 'auto', latencyMs: 0 });
    if (!result) return null;
    const tr = result.transcription;
    const found = EN.extractGrooves(tr);
    if (quick) return found;
    return { take, result, tr, found };
  }

  // Local tempo of some bars: how fast the hits really moved through the grid.
  // (Real times from the take: the transcription's own times are in steady beat time.)
  function localBpm(tr, barSet, bpm, take, beats) {
    // With a beat map (a jam): the median beat length over those bars.
    if (beats && beats.length > 8) {
      const ds = [];
      barSet.forEach(b => { for (let k = (b - 1) * 4; k < b * 4 && k + 1 < beats.length; k++) if (k >= 0) ds.push(beats[k + 1] - beats[k]); });
      ds.sort((x, y) => x - y);
      if (ds.length >= 4) return 60000 / ds[ds.length >> 1];
    }
    const hs = tr.hits.filter(h => barSet.has(h.bar) && take.hits[h.i]);
    if (hs.length < 8) return bpm;
    const real = h => take.hits[h.i].t;
    const mx = hs.reduce((s, h) => s + h.gridT, 0) / hs.length, my = hs.reduce((s, h) => s + real(h), 0) / hs.length;
    let num = 0, den = 0;
    hs.forEach(h => { num += (h.gridT - mx) * (real(h) - my); den += (h.gridT - mx) ** 2; });
    const slope = den ? num / den : 1;
    return slope > 0.5 && slope < 2 ? bpm / slope : bpm;
  }
  const sd = xs => { if (xs.length < 2) return 0; const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)); };
  const avg = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

  // What one pass of a found groove is: a bar, 2 bars, or a 3-beat cycle.
  function unitWord(g) {
    const d = g.groove || g;
    return d.bars > 1 ? `${d.bars} bars` : d.beatsPerBar !== 4 ? `${d.beatsPerBar}-beat cycle` : 'bar';
  }
  // A few words for a groove: "16th hi-hats, ghost notes, open hi-hat".
  function describe(g) {
    const t = g.tracks, spb = g.stepsPerBeat, n = spb * 4;
    const rh = t.ride ? 'ride' : t.crash1 || t.crash2 ? (t.hihat ? 'hi-hat' : 'crash') : t.hihat ? 'hi-hat' : '';
    const rhStr = (t.ride || t.hihat || t.crash1 || t.crash2 || '');
    // Notes per 4 beats, whatever the length of the groove.
    const notes = ((rhStr.match(/[^.\-]/g) || []).length * n) / Math.max(1, rhStr.length);
    const parts = [];
    if (g.beatsPerBar === 3 && (g.bars || 1) === 1) parts.push(`a 3-beat cycle (${spb === 3 ? '9 triplet counts' : '6 counts of 8ths'}) over 4/4`);
    else if (g.beatsPerBar && g.beatsPerBar !== 4) parts.push(`a ${g.beatsPerBar}-beat cycle`);
    if ((g.bars || 1) === 2) parts.push('2-bar phrase');
    if (rh) parts.push(spb === 3 ? `triplet ${rh}` : notes >= 12 ? `16th ${rh}` : notes >= 7 ? `8th ${rh}` : notes >= 4 ? `quarter ${rh}` : `sparse ${rh}`);
    const back = t.snare_rim || t.snare || '';
    if (/g/.test(back)) parts.push('ghost notes');
    if (/[oOh]/.test(t.hihat || '')) parts.push('open hi-hat');
    const kicks = (t.kick || '').split('').map((c, i) => (c !== '.' ? i : -1)).filter(i => i >= 0);
    if (kicks.some(i => i % spb !== 0)) parts.push('syncopated kick');
    if (!back.replace(/[.\-]/g, '')) parts.push('no backbeat');
    return parts.join(', ') || 'groove';
  }

  function review(hits, cc) {
    phase = 'review'; trail(1);
    els.log.innerHTML = '';
    me('That\'s me done.');
    const s = process(hits, cc, false);
    if (!s) { coach('I couldn\'t find a steady pulse in that. Try a longer jam with a clear kick and backbeat.'); backButton(); return; }
    const { take, tr, found, result } = s;
    if (window.DrumRecorder) window.DrumRecorder.addTake(take);
    const stepMs = 60000 / take.bpm / tr.feel.stepsPerBeat, barMs = 240000 / take.bpm;
    const durationSec = (Math.max(...hits.map(h => h.t)) - Math.min(...hits.map(h => h.t))) / 1000;
    const full = tr.bars.filter(b => b.kind === 'full');
    const grooves = found.grooves.map((g, i) => {
      const barSet = new Set(g.bars.flat());
      const res = tr.hits.filter(h => barSet.has(h.bar)).map(h => h.res).filter(Number.isFinite);
      const bpm = localBpm(tr, barSet, take.bpm, take, result.beats);
      return Object.assign({}, g, { colour: COLOURS[i % COLOURS.length], barSet, bpm: Math.round(bpm), tight: Math.round(sd(res)),
        secs: g.barCount * barMs / 1000, words: describe(g.groove),
        def: Object.assign({}, g.groove, { id: `jam-${take.id}-${g.letter}`, name: `Jam groove ${g.letter}`, bpm: Math.round(bpm) }) });
    });
    // Fills: what happens right after a bar that isn't one of the grooves, on the next "1".
    const label = new Map(found.strip.map(b => [b.bar, b.label]));
    const landings = [];
    tr.bars.forEach(b => {
      if (b.kind !== 'full' || label.get(b.bar) || !label.get(b.bar + 1)) return;
      tr.hits.filter(h => h.bar === b.bar + 1 && h.stepInBar === 0 && ['kick', 'crash1', 'crash2', 'snare'].includes(h.piece)).forEach(h => landings.push(h.res));
    });
    const inGrooves = grooves.reduce((a, g) => a + g.secs, 0);
    const firstBars = new Set(full.slice(0, 4).map(b => b.bar)), lastBars = new Set(full.slice(-4).map(b => b.bar));
    const bpmStart = Math.round(localBpm(tr, firstBars, take.bpm, take, result.beats)), bpmEnd = Math.round(localBpm(tr, lastBars, take.bpm, take, result.beats));
    const tightest = grooves.length ? grooves.reduce((a, b) => (b.tight < a.tight ? b : a)) : null;
    const most = grooves.length ? grooves.reduce((a, b) => (b.barCount > a.barCount ? b : a)) : null;
    const prev = lastRound();
    session = { take, tr, found, result, grooves, durationSec, hits: hits.length, stepMs, barMs, bpmStart, bpmEnd, tightest, most, toTake: result.toTake || (ms => ms),
      fillLand: landings.length >= 2 ? Math.round(avg(landings)) : null, fillCount: landings.length, inGrooves, prev, sel: tightest || most, chat: [] };

    // Coach: headline.
    const n = grooves.length;
    const head = coach(`Nice jam. ${mmss(durationSec)}, ${hits.length.toLocaleString()} hits${n ? `, and you settled into ${n === 1 ? 'one groove' : `${n} grooves`}. Tap one to see it and hear it back.` : ', but nothing repeated long enough to call it a groove. Here\'s the whole jam to listen back to.'}`);
    // Session strip + groove buttons + selected groove.
    const runs = [];
    tr.bars.forEach(b => {
      const l = label.get(b.bar) || null;
      if (runs.length && runs[runs.length - 1].label === l) runs[runs.length - 1].bars.push(b.bar);
      else runs.push({ label: l, bars: [b.bar] });
    });
    const total = tr.bars.length;
    const colourOf = l => (grooves.find(g => g.letter === l) || {}).colour;
    session.card = more(head, `
      <div class="muted small">Your session, start to finish <span class="jam-hint">(click to play from there)</span></div>
      <div class="jam-strip">${runs.map(r => `<button class="jam-seg${r.label ? ' g' : ''}" data-act="seek" data-bar="${r.bars[0]}" style="width:${(r.bars.length / total) * 100}%;${r.label ? `background:${colourOf(r.label)}` : ''}"
        title="${r.label ? `Groove ${r.label}` : 'Fill or free playing'}, bar${r.bars.length > 1 ? `s ${r.bars[0]}–${r.bars[r.bars.length - 1]}` : ` ${r.bars[0]}`}">${r.label && r.bars.length * 100 / total > 3 ? r.label : ''}</button>`).join('')}</div>
      <div class="jam-actions"><button class="small-btn" data-act="playjam">▶ Play the whole jam</button></div>
      ${n ? `<div class="jam-pick">${grooves.map(g => `<button class="jam-gbtn" data-act="pick" data-g="${g.letter}" aria-pressed="false">
          <span class="jam-gletter" style="color:${g.colour}">${g.letter}</span><span class="jam-gname">${esc(g.words)}</span>
          <span class="muted small">${mmss(g.secs)} · ${g.bpm} BPM · ±${g.tight} ms</span></button>`).join('')}</div>
        <div class="jam-sel"></div>` : ''}`);
    if (n) pick(session.sel.letter);

    // Report tiles.
    const tile = (label, value, sub, tone) => `<div class="tile"><div class="tile-label">${label}</div><div class="tile-value">${value}</div><div class="tile-sub ${tone || 'muted'}">${sub}</div></div>`;
    const drift = bpmEnd - bpmStart;
    const fillTone = session.fillLand == null ? '' : Math.abs(session.fillLand) <= 15 ? 'ok' : 'warn';
    more(head, `<div class="muted small">Freestyle report</div><div class="tiles jam-tiles">
      ${tile('Played', mmss(durationSec), `${mmss(inGrooves)} in grooves, ${mmss(Math.max(0, durationSec - inGrooves))} fills and free playing`)}
      ${tile('Tempo', Math.abs(drift) >= 2 ? `${bpmStart} → ${bpmEnd} BPM` : `${bpmStart} BPM`, Math.abs(drift) >= 2 ? `${drift > 0 ? 'Crept up' : 'Slowed down'} ${Math.abs(drift)} BPM` : 'Held steady', Math.abs(drift) >= 4 ? 'warn' : 'ok')}
      ${tightest ? tile('Tightest groove', `${tightest.letter} · ±${tightest.tight} ms`, prev && prev.tightest != null ? (tightest.tight < prev.tightest ? `Tighter than last round (±${prev.tightest} ms)` : `Last round: ±${prev.tightest} ms`) : 'Timing spread against your own pulse', prev && prev.tightest != null && tightest.tight > prev.tightest ? 'muted' : 'ok') : ''}
      ${session.fillLand != null ? tile('Into the next groove', Math.abs(session.fillLand) <= 15 ? 'On the 1' : `${Math.abs(session.fillLand)} ms ${session.fillLand < 0 ? 'early' : 'late'}`, `After ${session.fillCount} fill${session.fillCount === 1 ? '' : 's'}, landing on beat 1`, fillTone) : ''}
    </div>`);

    // Coach observations: rules first, the AI coach's own words if a key is set.
    const obs = more(head, esc(observations()), 'jam-bubble');
    if (window.DrumAI && window.DrumAI.hasKey()) aiObservations(obs);
    more(head, 'Where do you want to go from here?', 'jam-bubble');
    session.choices = more(head, choicesHTML(), 'jam-choices');
    saveRound();
    scrollDown(els.log.firstElementChild);
  }

  function observations() {
    const s = session, out = [];
    if (s.tightest && s.grooves.length > 1) out.push(`Groove ${s.tightest.letter} was your tightest (±${s.tightest.tight} ms)${s.tightest === s.most ? ' and the one you played most' : ''}.`);
    const d = s.bpmEnd - s.bpmStart;
    if (Math.abs(d) >= 3) out.push(`Your tempo ${d > 0 ? 'crept up' : 'slowed down'} from about ${s.bpmStart} to ${s.bpmEnd} BPM over the jam.`);
    if (s.fillLand != null && Math.abs(s.fillLand) > 15) out.push(`Coming out of fills you landed ${Math.abs(s.fillLand)} ms ${s.fillLand < 0 ? 'early' : 'late'} on the next 1, on average.`);
    else if (s.fillLand != null) out.push('Coming out of fills you landed right on the 1.');
    if (s.prev && s.prev.grooves != null) out.push(`Last round you played ${s.prev.grooves} groove${s.prev.grooves === 1 ? '' : 's'}; this time ${s.grooves.length}.`);
    return out.join(' ') || 'Have a listen back and pick a groove to work on.';
  }

  // What the AI coach is told about the jam.
  function jamText() {
    const s = session;
    return `A free jam (no click), ${mmss(s.durationSec)} long, ${s.hits} hits, tempo worked out from the playing: about ${s.bpmStart} BPM at the start and ${s.bpmEnd} at the end.
Grooves found (bars played the same way, as their essence: notes played in at least half their bars; timing spread is against the player's own pulse):
${s.grooves.map(g => `- Groove ${g.letter}: ${g.barCount} bars (${g.ranges.map(([a, b]) => (a === b ? a : `${a}–${b}`)).join(', ')}), about ${g.bpm} BPM, timing spread ±${g.tight} ms, ${g.words}. Tracks (${g.groove.beatsPerBar} beats, ${g.groove.stepsPerBeat} steps per beat, ${g.groove.bars} bar${g.groove.bars > 1 ? "s" : ""}): ${JSON.stringify(g.groove.tracks)}`).join('\n') || '- none'}
${s.fillLand != null ? `Landing on the 1 after fills: ${s.fillLand} ms on average (negative = early), ${s.fillCount} fills.` : ''}
${s.prev ? `Previous round: ${s.prev.grooves} grooves, tightest ±${s.prev.tightest} ms, tempo ${s.prev.bpmStart}→${s.prev.bpmEnd} BPM.` : ''}`;
  }
  const ROLE = 'You are a friendly, expert drum teacher in a practice app, talking to an intermediate drummer on an electronic kit (Millenium MPS-850) who wants to broaden their styles, especially syncopated hi-hat patterns. You only have the MIDI transcription (timing and velocity), not the sound. "Snare rim" means rimshots, which this player uses for most backbeats on purpose. Timing within ±10 ms is tight, beyond ±25 ms is clearly off. Be specific (name the groove letter, bar and count), encouraging but honest, and short. Plain text; **bold** is fine. Only use facts from the data.';

  async function aiObservations(el) {
    try {
      const r = await window.DrumAI.chat([ROLE, 'THE JAM:\n' + jamText()],
        [{ role: 'user', texts: ['In 2 or 3 sentences, tell me the two things that stood out most in this jam (one strength, one thing to work on). No greeting, no list.'] }],
        live => { el.textContent = live; });
      el.textContent = r.text || el.textContent;
    } catch (e) { /* keep the app's own observations */ }
  }

  function choicesHTML() {
    const s = session, g = s.sel;
    if (!g) return `<button class="jam-choice" data-act="new"><b>Something new</b><span>A groove matched to your level, from real drummers.</span></button>`;
    return `<button class="jam-choice" data-act="stretch"><b>Stretch it</b><span>Variations of groove ${g.letter}, each one step harder.</span></button>
      <button class="jam-choice" data-act="refine"><b>Refine it</b><span>Talk groove ${g.letter} through, then loop it with feedback.</span></button>
      <button class="jam-choice" data-act="new"><b>Something new</b><span>A groove matched to your level, from real drummers.</span></button>`;
  }

  function pick(letter) {
    const s = session, g = s.grooves.find(x => x.letter === letter);
    if (!g) return;
    s.sel = g;
    s.card.querySelectorAll('.jam-gbtn').forEach(b => { const on = b.dataset.g === letter; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    s.card.querySelector('.jam-sel').innerHTML = `
      <div class="jam-selhead"><b>Groove ${g.letter}</b> <span class="muted">· ${esc(g.words)} · ${g.bpm} BPM · bars ${esc(g.ranges.map(([a, b]) => (a === b ? a : `${a}–${b}`)).join(', '))}</span><span class="grow"></span>
        <button class="small-btn" data-act="playgroove">▶ Play groove</button>
        <button class="small-btn" data-act="playyours" title="Your own most typical ${unitWord(g)}, with your real timing and dynamics">▶ Your ${unitWord(g)}</button>
        <button class="small-btn" data-act="savegroove">Save to Grooves</button></div>
      <div class="ggrid">${grid(g.def)}</div>`;
    if (s.choices && !s.branch) s.choices.innerHTML = choicesHTML();
  }

  function saveRound() {
    const s = session;
    let list = [];
    try { list = JSON.parse(localStorage.getItem(HISTORY) || '[]'); } catch (e) { list = []; }
    list.unshift({ when: new Date().toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }), takeId: s.take.id, grooves: s.grooves.length,
      tightest: s.tightest ? s.tightest.tight : null, bpmStart: s.bpmStart, bpmEnd: s.bpmEnd, durationSec: Math.round(s.durationSec),
      cores: s.grooves.map(g => g.groove.tracks) });
    localStorage.setItem(HISTORY, JSON.stringify(list.slice(0, 30)));
  }

  // ---------- playback ----------
  function stopPlay() {
    if (!player) return;
    clearTimeout(player.timer);
    player.bus.disconnect(); if (player.clicks) player.clicks.disconnect();
    if (player.btn) { player.btn.textContent = player.label; player.btn.classList.remove('playing'); }
    player = null;
  }
  async function playEvents(btn, events, durMs) {
    stopPlay();
    await A.ready();
    const ctx = await A.resume();
    const bus = A.bus('kit'), t0 = ctx.currentTime + 0.15;
    events.forEach(e => A.play(e.zone, e.velocity, t0 + e.t / 1000, e.openness || 0, bus));
    player = { bus, btn, label: btn ? btn.textContent : '', timer: setTimeout(stopPlay, durMs + 600) };
    if (btn) { btn.textContent = '■ Stop'; btn.classList.add('playing'); }
  }
  function playLoop(btn, def, bpm, loops = 4) {
    if (player && player.btn === btn) { stopPlay(); return; }
    playEvents(btn, G.events(def, { bpm, loops }), (60000 / bpm) * def.beatsPerBar * def.bars * loops);
  }
  function playJamFrom(btn, bar) {
    const s = session;
    if (player && player.btn === btn) { stopPlay(); return; }
    const from = s.toTake((bar - 1) * s.barMs);
    const evs = s.take.hits.filter(h => h.zone && h.t >= from - 20).map(h => ({ zone: h.zone, velocity: h.velocity, openness: h.openness, t: h.t - from + 20 }));
    const end = evs.length ? Math.max(...evs.map(e => e.t)) : 0;
    playEvents(btn, evs, end);
  }
  function playYours(btn) {
    const s = session, g = s.sel;
    if (player && player.btn === btn) { stopPlay(); return; }
    const { events, durMs } = typicalEvents(s.take, s.tr, g, s.toTake);
    if (events.length) playEvents(btn, events, durMs);
  }
  // Your own most typical stretch of a groove (a bar, 2 bars or a 3-beat cycle),
  // twice, with your real timing and dynamics.
  function typicalEvents(take, tr, g, toTake) {
    const n = tr.feel.stepsPerBar, stepMs = 60000 / take.bpm / tr.feel.stepsPerBeat;
    const ty = g.typical || { start: (g.typicalBars[0] - 1) * n, len: n * g.typicalBars.length };
    const a = ty.start * stepMs, b = (ty.start + ty.len) * stepMs;
    const step = h => (h.bar - 1) * n + h.stepInBar;
    const hs = tr.hits.filter(h => h.zone && take.hits[h.i] && step(h) >= ty.start && step(h) < ty.start + ty.len);
    if (!hs.length) return { events: [], durMs: 0 };
    const t0 = toTake(a), unit = toTake(b) - t0;
    const events = [];
    for (let k = 0; k < 2; k++) hs.forEach(h => { const hit = take.hits[h.i]; events.push({ zone: hit.zone, velocity: hit.velocity, openness: hit.openness || 0, t: Math.max(0, hit.t - t0) + k * unit }); });
    return { events, durMs: unit * 2 };
  }

  // ---------- practice loop with feedback (used by all three branches) ----------
  // Count-in, then `loops` passes of the groove with the click; you play all of it.
  // After the last pass, each pass is scored like a play-along take.
  async function practise(def, bpm, col, intro) {
    if (practice) return;
    stopPlay();
    if (window.DrumRecorder && window.DrumRecorder.isBusy()) { more(col, 'The Record tab is recording right now. Stop it first.', 'jam-bubble'); return; }
    const loops = 4;
    const ctx = await A.resume();
    const beatSec = 60 / bpm, loopBeats = def.beatsPerBar * def.bars, countIn = 4;
    const startAudio = ctx.currentTime + 0.3, zeroAudio = startAudio + countIn * beatSec;
    const clicks = A.bus('click');
    for (let b = 0; b < countIn + loops * loopBeats; b++) A.click(startAudio + b * beatSec, b < countIn ? b % 4 === 0 : (b - countIn) % def.beatsPerBar === 0, clicks);
    const box = more(col, `<div class="muted small">${esc(intro)}</div>
      <div class="jam-pstatus"><b>Count-in…</b> <button class="small-btn" data-act="cancelpractice">Cancel</button></div><div class="jam-loops"></div>`, 'jam-card');
    scrollDown(box);
    practice = { def, bpm, loops, hits: [], zeroPerf: A.heardAt(zeroAudio), recording: true, clicks, box, col,
      loopMs: loopBeats * beatSec * 1000 };
    const tick = () => {
      if (!practice) return;
      const now = performance.now() - practice.zeroPerf;
      const k = Math.floor(now / practice.loopMs);
      practice.box.querySelector('.jam-pstatus b').textContent = now < 0 ? `Count-in… ${Math.ceil(-now / (beatSec * 1000))}` : `Loop ${Math.min(loops, k + 1)} of ${loops} · ${practice.hits.length} hits`;
      if (now > loops * practice.loopMs + 400) { finishPractice(); return; }
      practice.raf = requestAnimationFrame(tick);
    };
    tick();
  }
  function cancelPractice() {
    if (!practice) return;
    cancelAnimationFrame(practice.raf); practice.clicks.disconnect();
    practice.box.querySelector('.jam-pstatus').innerHTML = '<span class="muted">Cancelled.</span>';
    practice = null;
  }
  function finishPractice() {
    const p = practice; practice = null;
    cancelAnimationFrame(p.raf); p.clicks.disconnect();
    const def = p.def, stepMs = 60000 / p.bpm / def.stepsPerBeat, lat = latency();
    const info = { id: def.id, name: def.name, loops: 1, mute: [], def };
    const perLoop = [];
    for (let k = 0; k < p.loops; k++) {
      const lo = k * p.loopMs - stepMs / 2, hi = (k + 1) * p.loopMs - stepMs / 2;
      const hs = p.hits.filter(h => h.t >= lo && h.t < hi).map(h => Object.assign({}, h, { t: h.t - k * p.loopMs }));
      const r = hs.length ? AN.analyze({ bpm: p.bpm, beatsPerBar: def.beatsPerBar, bars: def.bars, hits: hs, groove: info }, { latencyMs: lat }) : null;
      perLoop.push(r && r.match ? { pct: Math.round(r.match.score * 100), note: loopNote(r), sd: Math.round(r.sdOff) } : { pct: 0, note: 'Nothing heard in this pass.', sd: null });
    }
    // The whole practice is kept as a play-along take too (Record tab).
    if (p.hits.length && window.DrumRecorder) {
      window.DrumRecorder.addTake({ id: String(Date.now()), createdAt: new Date().toISOString(), bpm: p.bpm, beatsPerBar: def.beatsPerBar, countInBeats: 4, latencyMs: lat,
        bars: p.loops * def.bars, hits: p.hits, cc: [], groove: { id: def.id, name: def.name, loops: p.loops, mute: [], def } });
    }
    const bar = pct => (pct >= 85 ? 'var(--ok)' : 'var(--accent)');
    p.box.querySelector('.jam-pstatus').innerHTML = `<b>${p.loops} loops at ${p.bpm} BPM, click on</b>`;
    p.box.querySelector('.jam-loops').innerHTML = perLoop.map((l, i) => `<div class="jam-loop"><span class="muted small">Loop ${i + 1}</span>
      <div class="jam-meter"><div style="width:${l.pct}%;background:${bar(l.pct)}"></div></div><span class="small">${l.pct}%</span></div>
      <div class="jam-loopnote small">${esc(l.note)}</div>`).join('');
    const first = perLoop[0].pct, last = perLoop[perLoop.length - 1].pct, best = Math.max(...perLoop.map(l => l.pct));
    const verdict = !p.hits.length ? 'I didn\'t hear anything. Is the kit connected?'
      : last >= 90 ? `That's in your hands: ${last}% on the last pass. Next jam, see if it shows up on its own.`
      : last > first ? `Match went from ${first}% to ${last}%. Keep going at this tempo until it's over 90%, then nudge it up.`
      : `Best pass ${best}%. Try it 10 BPM slower and build back up.`;
    const actions = more(p.col, `${esc(verdict)} <div class="jam-actions"><button class="small-btn" data-act="again">↻ Loop it again</button>
      <button class="small-btn" data-act="slower">Again, 10 BPM slower</button></div>`, 'jam-bubble');
    actions.dataset.bpm = p.bpm; actions._def = def;
    showBack();
    scrollDown(actions);
  }
  function loopNote(r) {
    const m = r.match;
    const lines = m.lines.slice(1);
    const missed = {};
    m.missed.forEach(x => { missed[x.piece] = (missed[x.piece] || 0) + 1; });
    if (m.score >= 0.95 && r.sdOff < 20) return `All there, timing ±${Math.round(r.sdOff)} ms.`;
    const bits = [];
    const mk = Object.entries(missed).sort((a, b) => b[1] - a[1])[0];
    if (mk) bits.push(`Missed ${mk[1]} ${mk[0] === 'hihat' ? 'hi-hat' : mk[0]} note${mk[1] > 1 ? 's' : ''}${m.missed.find(x => x.piece === mk[0]) ? ` (first on ${m.missed.find(x => x.piece === mk[0]).pos.replace(/^bar \d+, /, '')})` : ''}.`);
    if (m.extras.length) bits.push(`${m.extras.length} extra hit${m.extras.length > 1 ? 's' : ''}.`);
    const other = lines.find(l => /open|Accents/.test(l));
    if (other) bits.push(other);
    if (r.sdOff >= 20) bits.push(`Timing loose (±${Math.round(r.sdOff)} ms).`);
    return bits.join(' ') || `Timing ±${Math.round(r.sdOff)} ms.`;
  }

  // ---------- 3a. Stretch it ----------
  const SCHEMA = {
    type: 'object', additionalProperties: false, required: ['variations'],
    properties: { variations: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['name', 'level', 'change', 'why', 'stepsPerBeat', 'bars', 'practiceBpm', 'tracks'],
      properties: {
        name: { type: 'string', description: 'Short name, 2-6 words.' },
        level: { type: 'string', enum: ['one step up', 'two steps up', 'three steps up'] },
        change: { type: 'string', description: 'Exactly what changed, by count. One sentence.' },
        why: { type: 'string', description: 'What it teaches and why it suits this player now. One sentence.' },
        stepsPerBeat: { type: 'integer', enum: [2, 3, 4] }, bars: { type: 'integer', enum: [1, 2] }, practiceBpm: { type: 'integer' },
        tracks: { type: 'object', additionalProperties: false, required: [], properties: Object.fromEntries(STEP_TRACKS.map(t => [t, { type: 'string' }])) },
      } } } },
  };
  async function stretch() {
    const s = session, g = s.sel;
    s.branch = 'stretch'; trail(2); s.choices.remove();
    me(`Stretch it. Give me variations of groove ${g.letter}.`);
    if (!window.DrumAI || !window.DrumAI.hasKey()) {
      const c = coach('The variations come from the AI coach, which needs your Gemini key. Add it under <b>Coach settings</b> on the Record tab, then come back. Meanwhile, here are the closest real grooves to play with.');
      s.branchCol = c;
      await libraryCards(c, g.def, g.bpm, 2, 'similar');
      showBack(); return;
    }
    const col = coach(`Here are three ways to push groove ${g.letter}, each a step harder. <b>Highlighted</b> steps are the new or changed notes.`);
    s.branchCol = col;
    const wait = more(col, 'Thinking up variations…', 'jam-bubble muted');
    scrollDown(wait);
    const refs = window.DrumLibrary ? await window.DrumLibrary.find(g.def, 'harder variation', g.bpm, 3) : [];
    const prompt = `Make exactly 3 variations of groove ${g.letter}, each one step harder than the last ("one step up", "two steps up", "three steps up"). Keep every part the player played (each track, rimshots stay on snare_rim, ghost notes stay) and add or move only a few notes. Lean towards syncopated hi-hat ideas where they fit, since that's the player's goal. practiceBpm: about ${Math.max(60, g.bpm - 5)}. Track strings must be exactly stepsPerBeat × ${g.groove.beatsPerBar} × bars characters using x X g . (hihat may also use o O h).${g.groove.beatsPerBar !== 4 ? ` This groove is a ${g.groove.beatsPerBar}-beat cycle played over 4/4 bars (the player counts it as ${g.groove.beatsPerBar * 2} 8th notes): keep that cycle length.` : ''}
GROOVE ${g.letter} TRACKS (${g.groove.beatsPerBar} beats, ${g.groove.stepsPerBeat} steps per beat, ${g.groove.bars} bar${g.groove.bars > 1 ? 's' : ''}): ${JSON.stringify(g.groove.tracks)}
${refs.length ? `Ideas from real drummers (Groove MIDI Dataset) you may borrow from:\n${window.DrumLibrary.describe(refs)}` : ''}`;
    try {
      const out = await window.DrumAI.json([ROLE, 'THE JAM:\n' + jamText()], prompt, SCHEMA);
      wait.remove();
      const vars = (out.variations || []).map((v, i) => makeVar(v, i, g)).filter(Boolean);
      if (!vars.length) throw new Error('The variations didn\'t come back in a playable form.');
      s.vars = vars;
      vars.forEach((v, i) => more(col, `<div class="jam-selhead"><b>${esc(v.def.name)}</b> <span class="muted small">· ${esc(v.level)} · ${v.def.bpm} BPM</span><span class="grow"></span>
          <button class="small-btn" data-act="varplay" data-i="${i}">▶ Play</button>
          <button class="small-btn primary" data-act="varpractise" data-i="${i}">Practise this</button>
          <button class="small-btn" data-act="varsave" data-i="${i}">Save to Grooves</button></div>
        <div class="ggrid">${grid(v.def, { base: v.base })}</div><div class="small">${esc(v.change)} ${esc(v.why)}</div>`, 'jam-card'));
      showBack();
      scrollDown(col);
    } catch (e) {
      wait.textContent = (e && e.message) || 'The coach couldn\'t answer. Try again.';
      wait.classList.remove('muted');
      more(col, '<button class="small-btn" data-act="stretchretry">Try again</button>', 'jam-actions');
    }
  }
  // A variation, checked: playable, same grid as the groove where possible, every part kept.
  function makeVar(v, i, g) {
    const tracks = {};
    Object.entries(v.tracks || {}).forEach(([t, str]) => { if (typeof str === 'string' && /[^.\s-]/.test(str)) tracks[t] = str.replace(/[\s|]/g, ''); });
    const def = G.normalise({ id: `jamvar-${session.take.id}-${Date.now()}-${i}`, name: v.name || `Variation ${i + 1}`, style: `Stretch of jam groove ${g.letter}`,
      bpm: Number(v.practiceBpm) || g.bpm, beatsPerBar: g.groove.beatsPerBar || 4, stepsPerBeat: Number(v.stepsPerBeat) || 4, bars: Number(v.bars) || 1, level: 0, focus: v.change || '', tracks });
    // (A variation of a 3-beat cycle may come back as a 4/4 bar.)
    if (G.validate(def).length && def.beatsPerBar !== 4) def.beatsPerBar = 4;
    if (G.validate(def).length) return null;
    // Any of his parts left out comes back (only when the grid is the same).
    if (def.stepsPerBeat === g.groove.stepsPerBeat && def.bars === g.groove.bars && def.beatsPerBar === g.groove.beatsPerBar) {
      Object.entries(g.groove.tracks).forEach(([t, str]) => { if (!def.tracks[t]) def.tracks[t] = str; });
    }
    const base = def.stepsPerBeat === g.groove.stepsPerBeat && def.bars === g.groove.bars && def.beatsPerBar === g.groove.beatsPerBar ? g.def : null;
    return { def, base, level: v.level || '', change: v.change || '', why: v.why || '' };
  }

  // ---------- 3b. Refine it ----------
  function refine() {
    const s = session, g = s.sel;
    s.branch = 'refine'; trail(2); s.choices.remove();
    me(`Let's refine groove ${g.letter}.`);
    const best = bestBar(g);
    s.best = best;
    const col = coach(`Groove ${g.letter}: ${esc(g.words)}, ${g.barCount} bars at about ${g.bpm} BPM, timing ±${g.tight} ms${g === s.tightest && s.grooves.length > 1 ? ', your tightest of the jam' : ''}. What do you want to work on?`);
    s.branchCol = col;
    more(col, `<div class="jam-selhead"><b>Groove ${g.letter}</b><span class="grow"></span><button class="small-btn" data-act="playgroove">▶ Play groove</button></div><div class="ggrid">${grid(g.def)}</div>`, 'jam-card');
    s.chatBox = more(col, '', 'jam-chat');
    s.chips = more(col, '', 'jam-chips');
    renderChips();
    more(col, `<form class="jam-form"><label class="sr" for="jam-input">Message the coach</label>
      <input id="jam-input" placeholder="Ask the coach about groove ${g.letter}…" autocomplete="off"><button class="primary" type="submit">Send</button></form>`, 'jam-formwrap');
    showBack();
    scrollDown(col);
  }
  function renderChips() {
    const s = session, asked = s.asked || (s.asked = new Set());
    const chips = [
      ['best', 'Which bar was my best?'], ['loose', 'What was loosest?'], ['loop', 'Loop it with feedback'],
    ].filter(([k]) => k === 'loop' || !asked.has(k));
    s.chips.innerHTML = chips.map(([k, q]) => `<button class="jam-chip-btn" data-act="chip" data-k="${k}">${esc(q)}</button>`).join('');
  }
  function bestBar(g) {
    const s = session;
    let best = null;
    g.bars.flat().forEach(b => {
      const r = s.tr.hits.filter(h => h.bar === b).map(h => h.res).filter(Number.isFinite);
      if (r.length < 4) return;
      const v = sd(r);
      if (!best || v < best.sd) best = { bar: b, sd: Math.round(v), sec: s.toTake((b - 1) * s.barMs) / 1000 };
    });
    return best;
  }
  // Bar by bar, only for the groove being refined (a long jam is far too much to send whole).
  function barDetail(g) {
    const s = session;
    return g.bars.flat().slice(0, 32).map(b => {
      const bar = s.tr.bars.find(x => x.bar === b);
      if (!bar) return '';
      const res = s.tr.hits.filter(h => h.bar === b).map(h => h.res).filter(Number.isFinite);
      const tracks = Object.fromEntries(Object.entries(bar.tracks).filter(([, str]) => /[^.\-]/.test(str)));
      return `bar ${b} (±${Math.round(sd(res))} ms): ${JSON.stringify(tracks)}`;
    }).filter(Boolean).join('\n');
  }
  function loosest(g) {
    const s = session, by = {};
    s.tr.hits.filter(h => g.barSet.has(h.bar) && Number.isFinite(h.res)).forEach(h => { (by[h.piece] = by[h.piece] || []).push(h); });
    const rows = Object.entries(by).filter(([, hs]) => hs.length >= 6).map(([p, hs]) => ({ p, sd: sd(hs.map(h => h.res)), mean: avg(hs.map(h => h.res)) }));
    if (!rows.length) return null;
    return rows.reduce((a, b) => (b.sd > a.sd ? b : a));
  }
  async function chip(k) {
    const s = session, g = s.sel, col = s.chatBox;
    s.asked.add(k);
    if (k === 'loop') { me('Loop it with feedback.'); s.chips.remove(); practise(g.def, g.bpm, s.branchCol, `Groove ${g.letter} at ${g.bpm} BPM: 1 bar count-in, then 4 loops with the click. I'll score each pass.`); return; }
    const q = k === 'best' ? 'Which bar was my best?' : 'What was loosest?';
    const d = document.createElement('div'); d.className = 'jam-me'; d.textContent = q; col.appendChild(d);
    let a;
    if (k === 'best') a = s.best ? `Bar ${s.best.bar}, at ${mmss(s.best.sec)} in the jam: every hit within about ±${s.best.sd} ms of your pulse. Click it on the session strip above to hear it.` : 'There weren\'t enough notes per bar to pick one.';
    else { const l = loosest(g); a = l ? `Your ${NAME(l.p === 'hihat' ? 'hihat' : l.p).toLowerCase()} (±${Math.round(l.sd)} ms)${Math.abs(l.mean) >= 8 ? `, and it sat ${Math.round(Math.abs(l.mean))} ms ${l.mean < 0 ? 'ahead of' : 'behind'} the rest` : ''}. When we loop it, keep that part relaxed and listen to the click.` : 'Nothing stood out as loose.'; }
    const b = document.createElement('div'); b.className = 'jam-bubble'; b.textContent = a; col.appendChild(b);
    renderChips(); scrollDown(b);
  }
  async function send(text) {
    const s = session, col = s.chatBox, g = s.sel;
    const d = document.createElement('div'); d.className = 'jam-me'; d.textContent = text; col.appendChild(d);
    const b = document.createElement('div'); b.className = 'jam-bubble'; col.appendChild(b);
    if (!window.DrumAI || !window.DrumAI.hasKey()) { b.textContent = 'To chat, add your Gemini key under Coach settings on the Record tab. The buttons above work without it.'; return; }
    if (busy) return;
    busy = true; b.textContent = '…'; scrollDown(b);
    s.chat.push({ role: 'user', texts: [text] });
    try {
      const r = await window.DrumAI.chat([ROLE, 'THE JAM:\n' + jamText(), `The player is refining groove ${g.letter}. Tracks: ${JSON.stringify(g.groove.tracks)}. Their best bar of it: ${s.best ? `bar ${s.best.bar} (±${s.best.sd} ms)` : 'unknown'}.\nWHAT THEY PLAYED IN EACH BAR OF GROOVE ${g.letter} (same notation; timing spread per bar against their own pulse):\n${barDetail(g)} Keep answers under 120 words. The app has a "Loop it with feedback" button for practising it with the click.`],
        s.chat, live => { b.textContent = live; });
      b.textContent = r.text || b.textContent;
      s.chat.push({ role: 'assistant', text: r.text, raw: r.raw });
    } catch (e) { b.textContent = (e && e.message) || 'The coach couldn\'t answer.'; s.chat.pop(); }
    busy = false; scrollDown(b);
  }

  // ---------- 3c. Something new ----------
  // Real grooves from the library, near his level: about as busy as his busiest groove
  // (up to a step more), near his tempo, using something he didn't play in this jam.
  async function somethingNew() {
    const s = session;
    s.branch = 'new'; trail(2); s.choices.remove();
    me('Show me something new.');
    const lvl = level();
    const col = coach(`Here's where you are: ${esc(lvl.text)} Two picks from real drummers that take you a step further:`);
    s.branchCol = col;
    const picks = await newPicks(lvl);
    if (!picks.length) { more(col, 'The groove library didn\'t load. Open the app through start.command.', 'jam-bubble'); showBack(); return; }
    s.fresh = picks;
    picks.forEach((p, i) => more(col, `<div class="jam-selhead"><b>${esc(p.title)}</b> <span class="muted small">· ${p.def.bpm} BPM to start · ${esc(p.levelText)}</span><span class="grow"></span>
        <button class="small-btn" data-act="newplay" data-i="${i}">▶ Play</button>
        <button class="small-btn primary" data-act="newtry" data-i="${i}">Try it</button>
        <button class="small-btn" data-act="newsave" data-i="${i}">Save to Grooves</button></div>
      <div class="ggrid">${grid(p.def)}</div><div class="small">${esc(p.why)}</div>`, 'jam-card'));
    more(col, '<span class="muted small">Grooves from the Groove MIDI Dataset by Google, CC BY 4.0. Hollow dots are open hi-hat.</span>', 'jam-note');
    showBack();
    scrollDown(col);
  }
  function busyness(tracks, spb) {
    let n = 0; Object.entries(tracks).forEach(([t, str]) => { if (t !== 'hh_pedal') n += (str.slice(0, spb * 4).match(/[^.\-]/g) || []).length; });
    return n * 4 / spb; // notes per bar on a 16th grid
  }
  function level() {
    const s = session, gs = s.grooves;
    const feats = { open: false, ghost: false, sixteenths: false, syncKick: false, ride: false, triplets: false };
    let maxBusy = 0, bpm = s.bpmStart;
    gs.forEach(g => {
      const t = g.groove.tracks;
      if (/[oOh]/.test(t.hihat || '')) feats.open = true;
      if (/g/.test((t.snare || '') + (t.snare_rim || ''))) feats.ghost = true;
      if (/16th/.test(g.words)) feats.sixteenths = true;
      if (/syncopated kick/.test(g.words)) feats.syncKick = true;
      if (t.ride) feats.ride = true;
      if (g.groove.stepsPerBeat === 3) feats.triplets = true;
      maxBusy = Math.max(maxBusy, busyness(t, g.groove.stepsPerBeat));
    });
    if (gs.length) bpm = Math.round(avg(gs.map(g => g.bpm)));
    const has = [feats.sixteenths && '16th hi-hats', feats.ghost && 'ghost notes', feats.open && 'open hi-hats', feats.syncKick && 'syncopated kicks', feats.ride && 'ride patterns'].filter(Boolean);
    const not = [!feats.open && 'open hi-hats', !feats.ghost && 'ghost notes', !feats.syncKick && 'syncopated kicks', !feats.triplets && 'swung or triplet feels'].filter(Boolean);
    const text = `grooves around ${bpm} BPM${has.length ? ` with ${has.join(', ')}` : ''}.${not.length ? ` This jam didn't have ${not.slice(0, 2).join(' or ')}.` : ''}`;
    return { feats, maxBusy: maxBusy || 20, bpm, text };
  }
  async function newPicks(lvl) {
    if (!window.DrumLibrary) return [];
    const L = await window.DrumLibrary.load();
    if (!L) return [];
    const mine = session.grooves.map(g => g.def);
    const sim = g => (mine.length ? Math.max(...mine.map(m => window.DrumLibrary._similarity(Object.assign({ beatsPerBar: 4 }, m), Object.assign({ beatsPerBar: 4 }, g)))) : 0.5);
    const scored = L.grooves.map(g => {
      const busy = busyness(g.tracks, g.stepsPerBeat);
      const sm = sim(g);
      const newThings = [];
      if (!lvl.feats.open && g.stats.opens) newThings.push('open hi-hats');
      if (!lvl.feats.ghost && g.stats.ghosts >= 2) newThings.push('ghost notes');
      if (!lvl.feats.syncKick && g.stats.kickOffbeat >= 0.5) newThings.push('a syncopated kick');
      if (g.stats.timekeeper === 'hihat' && g.stats.timeOffbeat > 0.5 && g.stats.timeNotes < 16 && g.stats.timeNotes > 8) newThings.push('a syncopated hi-hat');
      if (!lvl.feats.triplets && g.feel === 'swung') newThings.push('a swung feel');
      let score = 0;
      score += Math.min(newThings.length, 2) * 0.25;                                   // something new to learn
      score += busy <= lvl.maxBusy * 1.35 && busy >= lvl.maxBusy * 0.8 ? 0.3 : 0;      // about his level, up to a step more
      score += sm >= 0.35 && sm <= 0.75 ? 0.25 : 0;                                    // related, but not what he played
      score += 0.2 * (1 - Math.min(1, Math.abs(g.bpm - lvl.bpm) / 40));
      score += (g.stats.consistent || 0.5) * 0.1;
      if (/syncopated hi-hat/.test(newThings.join())) score += 0.15;                  // his main goal
      return { g, score, newThings, busy, sm };
    }).sort((a, b) => b.score - a.score);
    const out = [], styles = new Set(), files = new Set();
    for (const x of scored) {
      if (out.length >= 2) break;
      if (styles.has(x.g.style) || files.has(x.g.source.file)) continue;
      styles.add(x.g.style); files.add(x.g.source.file); out.push(x);
    }
    return out.map((x, i) => {
      const r = Object.assign({ ref: '' }, x.g);
      const def = window.DrumLibrary.asGroove(r);
      def.bpm = Math.max(60, Math.min(x.g.bpm, lvl.bpm) - 5);
      const style = x.g.style[0].toUpperCase() + x.g.style.slice(1);
      return { def, src: x.g, title: `${style} groove${x.newThings.length ? ` with ${x.newThings[0]}` : ''}`,
        levelText: x.busy > lvl.maxBusy * 1.1 ? 'a step up' : 'your level',
        why: `${x.newThings.length ? `New for you: ${x.newThings.join(', ')}. ` : ''}${Math.round(x.sm * 100)}% like your own grooves, so the hands will feel familiar. Played by ${x.g.drummer.replace('drummer', 'drummer ')} at ${x.g.bpm} BPM, ${x.g.feel}; start at ${def.bpm}.` };
    });
  }

  // Library cards (used when the AI coach isn't set up).
  async function libraryCards(col, def, bpm, n) {
    if (!window.DrumLibrary) return;
    const refs = await window.DrumLibrary.find(def, '', bpm, n);
    session.fresh = refs.map(r => { const d = window.DrumLibrary.asGroove(Object.assign({}, r, { ref: '' })); d.bpm = bpm; return { def: d }; });
    refs.forEach((r, i) => more(col, `<div class="jam-selhead"><b>${esc(r.style[0].toUpperCase() + r.style.slice(1))}</b> <span class="muted small">· ${Math.round(r.similarity * 100)}% like yours · ${r.feel}</span><span class="grow"></span>
        <button class="small-btn" data-act="newplay" data-i="${i}">▶ Play</button><button class="small-btn primary" data-act="newtry" data-i="${i}">Try it</button></div>
      <div class="ggrid">${grid(session.fresh[i].def)}</div>`, 'jam-card'));
  }

  // ---------- 4. Back to Jam ----------
  function showBack() {
    if (!session || session.backShown) return;
    session.backShown = true;
    backButton();
  }
  function backButton() {
    more(els.log, '<button class="jam-big" data-act="back">Back to Jam</button><div class="muted small">Next round\'s review will compare with this one.</div>', 'jam-start');
  }

  // ---------- events ----------
  els.log.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act, s = session, i = Number(btn.dataset.i);
    if (act === 'start') startJam();
    else if (act === 'stop') stopJam();
    else if (act === 'back') { round++; startScreen(); window.scrollTo(0, 0); }
    else if (act === 'pick') pick(btn.dataset.g);
    else if (act === 'seek') { const g = s.grooves.find(x => x.barSet.has(Number(btn.dataset.bar))); if (g) pick(g.letter); playJamFrom(btn, Number(btn.dataset.bar)); }
    else if (act === 'playjam') playJamFrom(btn, 1);
    else if (act === 'playgroove') playLoop(btn, s.sel.def, s.sel.bpm);
    else if (act === 'playyours') playYours(btn);
    else if (act === 'savegroove') { G.addUserGroove(Object.assign({}, s.sel.def, { name: `${s.sel.def.name} (${new Date().toLocaleDateString([], { month: 'short', day: 'numeric' })})`, focus: `From your jam: ${s.sel.words}.` })); btn.textContent = 'Saved'; btn.disabled = true; }
    else if (act === 'stretch') stretch();
    else if (act === 'stretchretry') { btn.closest('.jam-actions').remove(); s.branchCol.closest('.jam-row').remove(); const prevMe = [...els.log.querySelectorAll('.jam-me')].pop(); if (prevMe) prevMe.remove(); s.choices = more(els.log, choicesHTML(), 'jam-choices'); s.branch = null; stretch(); }
    else if (act === 'refine') refine();
    else if (act === 'new') somethingNew();
    else if (act === 'chip') chip(btn.dataset.k);
    else if (act === 'varplay') playLoop(btn, s.vars[i].def, s.vars[i].def.bpm);
    else if (act === 'varpractise') { me(`Practising: ${s.vars[i].def.name}`); practise(s.vars[i].def, s.vars[i].def.bpm, s.branchCol, `${s.vars[i].def.name} at ${s.vars[i].def.bpm} BPM: 1 bar count-in, then 4 loops with the click. I'll score each pass.`); }
    else if (act === 'varsave') { G.addUserGroove(s.vars[i].def); btn.textContent = 'Saved'; btn.disabled = true; }
    else if (act === 'newplay') playLoop(btn, s.fresh[i].def, s.fresh[i].def.bpm);
    else if (act === 'newtry') { me(`Trying: ${s.fresh[i].title || s.fresh[i].def.name}`); practise(s.fresh[i].def, s.fresh[i].def.bpm, s.branchCol, `${s.fresh[i].title || 'This groove'} at ${s.fresh[i].def.bpm} BPM: listen once with ▶ Play first if it's new. 1 bar count-in, then 4 loops with the click.`); }
    else if (act === 'newsave') { G.addUserGroove(Object.assign({}, s.fresh[i].def, { id: 'lib-' + s.fresh[i].src.id })); btn.textContent = 'Saved'; btn.disabled = true; }
    else if (act === 'cancelpractice') cancelPractice();
    else if (act === 'again' || act === 'slower') {
      const holder = btn.closest('.jam-bubble'), def = holder._def, bpm = Number(holder.dataset.bpm) - (act === 'slower' ? 10 : 0);
      me(act === 'slower' ? `Again at ${bpm} BPM.` : 'Again.');
      practise(def, bpm, s.branchCol, `${def.name} at ${bpm} BPM: 1 bar count-in, then 4 loops with the click.`);
    }
  });
  els.log.addEventListener('submit', e => {
    e.preventDefault();
    const input = e.target.querySelector('input');
    const text = input.value.trim();
    if (text) { input.value = ''; send(text); }
  });
  document.addEventListener('keydown', e => {
    if (e.code !== 'Space' || $('#panel-jam').hidden || e.target.matches('input, select, textarea, button')) return;
    if (phase === 'idle') { e.preventDefault(); startJam(); } else if (jam) { e.preventDefault(); stopJam(); }
  });
  window.DrumMidi.on(onMidi);

  function stopAll() { stopPlay(); cancelPractice(); }
  function onShow() { if (phase === 'idle' && !els.log.children.length) startScreen(); }
  window.DrumJam = { onShow, stop: () => { stopPlay(); }, _state: () => ({ phase, session, jam, practice }), _review: (hits) => review(hits, []) };
})();
