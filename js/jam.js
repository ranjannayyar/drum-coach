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
  const els = { trail: $('#jam-trail'), log: $('#jam-log'), talk: $('#jam-talk'), side: $('#jam-side') };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const COLOURS = ['#58a6ff', '#ffb020', '#3fb950', '#d2a8ff', '#ff7b72', '#39c5cf', '#e3b341', '#f778ba'];
  const HISTORY = 'drumcoach.jams.v1';
  const TALKS = 'drumcoach.jamtalk.v1'; // each jam's chat, for Past jams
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
  let talk = null;     // the chat about the whole jam: { id, when, takeIds, grooves (all parts), msgs, parts, vars }

  // ---------- the conversation ----------
  const DRUM_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffb020" stroke-width="2" stroke-linecap="round" aria-hidden="true"><ellipse cx="12" cy="15" rx="8" ry="3.5"></ellipse><path d="M4 15v-3c0 1.9 3.6 3.5 8 3.5s8-1.6 8-3.5v3"></path><path d="M7 4l5 8M17 4l-5 8"></path></svg>';
  function coach(html, cls = '') {
    const row = document.createElement('div');
    row.className = 'jam-row';
    row.innerHTML = `<div class="jam-avatar">${DRUM_ICON}</div><div class="jam-col"><div class="jam-bubble ${cls}"><div class="jam-who">Coach</div><div class="jam-text">${html}</div></div></div>`;
    target().appendChild(row);
    return row.querySelector('.jam-col');
  }
  function more(col, html, cls = 'jam-card') {
    const d = document.createElement('div'); d.className = cls; d.innerHTML = html; col.appendChild(d); return d;
  }
  function me(text) {
    const d = document.createElement('div'); d.className = 'jam-me'; d.textContent = text; target().appendChild(d); return d;
  }
  // Where new conversation goes: the part of the jam being worked on (parts sit one under the
  // other in the order they happened), or the log itself before there is one.
  const target = () => (els.cur && els.cur.isConnected ? els.cur : els.log);
  function newPart() { const d = document.createElement('div'); d.className = 'jam-part'; els.log.appendChild(d); els.cur = d; return d; }
  function scrollDown(el) { (el || els.log.lastElementChild) && (el || els.log.lastElementChild).scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  function trail(step) {
    els.trail.innerHTML = ['Jam', 'Review', 'Next step'].map((l, i) => `<span class="${i === step ? 'on' : i < step ? 'done' : ''}">${l}</span>`).join('');
  }

  // ---------- 1. Jam ----------
  function lastRound() { try { return JSON.parse(localStorage.getItem(HISTORY) || '[]')[0] || null; } catch (e) { return null; } }
  function startScreen() {
    stopAll();
    phase = 'idle'; session = null; talk = null; els.talk.hidden = true; els.talk.innerHTML = ''; els.log.innerHTML = ''; els.cur = null; trail(0);
    const prev = lastRound();
    coach(round === 1
      ? 'No click and no tempo this time. Just play whatever feels good, and I\'ll listen and pick out the grooves.'
      : `Round ${round}. Same deal: just play. When you stop, I'll compare it with the last round.`);
    const box = more(els.log, `<button class="jam-big" data-act="start">Start jamming</button>
      <div class="muted small">No click · no tempo · just play. Press Stop (or the space bar) when you're done.${prev && round === 1 ? ` Your last jam was ${esc(prev.when)}.` : ''}</div>`, 'jam-start');
    const past = replayHTML();
    renderSide();
    // (Past jams first, then any other take.)
    if (past) more(els.log, past, 'jam-card');
    box.querySelector('[data-act=start]').focus();
  }

  // cont: Keep jamming from the chat (same jam, same conversation).
  async function startJam(cont) {
    if (window.DrumRecorder && window.DrumRecorder.isBusy()) { coach('The Record tab is recording right now. Stop it first.'); return; }
    if (busy) return;
    stopAll();
    await A.resume();
    cont = !!(cont && talk);
    jam = { start: performance.now(), hits: [], cc: [], live: null, liveAt: 0, cont };
    phase = 'jamming'; trail(0);
    if (cont) jam.partEl = newPart(); else { els.log.innerHTML = ''; els.cur = null; }
    if (cont) { els.talk.hidden = true; me('Keep jamming.'); coach(`I'm listening. Anything new will be groove ${letterAt(talk.grooves.length)} onwards, and it all stays in the same chat.`); jam.partEl.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
    else coach(round === 1 ? 'I\'m listening. Play whatever you like.' : `Round ${round}. I'm listening.`);
    jam.box = more(target(), `<div class="jam-rec"><span class="jam-dot" aria-hidden="true"></span><span class="jam-clock">0:00</span>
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
    const hits = jam.hits, cc = jam.cc, cont = jam.cont;
    jam.box.remove();
    jam = null;
    if (hits.length < 16 && cont) {
      phase = 'review';
      coach('I didn\'t hear enough in that bit to add anything. The chat about your jam is below, and Keep jamming is there when you\'re ready.');
      showTalk(); return;
    }
    if (hits.length < 16) { startScreen(); coach('I didn\'t hear enough to work with. Play for at least a minute or so, then press Stop.'); return; }
    review(hits, cc, { cont });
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
    if (quick) { const a = analyseTake(take); return a && a.found; }
    return analyseTake(take);
  }
  // A saved jam take (with its beat map) read again: the same grooves as when it was played.
  function analyseTake(take) {
    const result = AN.analyze(take, { grid: 'auto', latencyMs: 0 });
    if (!result) return null;
    const tr = result.transcription;
    const found = EN.extractGrooves(tr);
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

  // opts.cont: more playing in the same jam (Keep jamming), so its grooves carry on the letters.
  // opts.take: a saved jam take opened again from Past jams (nothing new is saved).
  function review(hits, cc, opts = {}) {
    phase = 'review'; trail(1);
    // A new jam starts a clean page; more of the same jam goes underneath what's there.
    if (opts.cont && talk) { if (!(els.cur && els.cur.isConnected && els.cur.classList.contains('jam-part') && !els.cur._session)) newPart(); }
    else { els.log.innerHTML = ''; newPart(); }
    const partEl = els.cur;
    if (!opts.take) me(opts.cont ? 'Done, that\'s the next bit.' : 'That\'s me done.');
    const s = opts.take ? analyseTake(opts.take) : process(hits, cc, false);
    if (!s) {
      if (opts.cont && talk) { coach('I couldn\'t find a steady pulse in that bit. The chat about the earlier grooves is still below.'); showTalk(); return; }
      coach('I couldn\'t find a steady pulse in that. Try a longer jam with a clear kick and backbeat.'); backButton(); return;
    }
    const { take, tr, found, result } = s;
    if (opts.take) hits = take.hits;
    else if (window.DrumRecorder) window.DrumRecorder.addTake(take);
    // Letters carry on from the earlier part of the jam (D, E… after A–C).
    const offset = opts.cont && talk ? talk.grooves.length : 0;
    if (offset) {
      const map = {};
      found.grooves.forEach((g, i) => { map[g.letter] = letterAt(offset + i); g.letter = map[g.letter]; });
      found.strip.forEach(b => { if (b.label) b.label = map[b.label] || b.label; });
    }
    const stepMs = 60000 / take.bpm / tr.feel.stepsPerBeat, barMs = 240000 / take.bpm;
    const durationSec = (Math.max(...hits.map(h => h.t)) - Math.min(...hits.map(h => h.t))) / 1000;
    const full = tr.bars.filter(b => b.kind === 'full');
    const grooves = found.grooves.map((g, i) => {
      const barSet = new Set(g.bars.flat());
      const res = tr.hits.filter(h => barSet.has(h.bar)).map(h => h.res).filter(Number.isFinite);
      const bpm = localBpm(tr, barSet, take.bpm, take, result.beats);
      return Object.assign({}, g, { colour: COLOURS[(offset + i) % COLOURS.length], barSet, bpm: Math.round(bpm), tight: Math.round(sd(res)),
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
    const prev = opts.take ? null : lastRound();
    session = { take, tr, found, result, grooves, durationSec, hits: hits.length, stepMs, barMs, bpmStart, bpmEnd, tightest, most, toTake: result.toTake || (ms => ms),
      fillLand: landings.length >= 2 ? Math.round(avg(landings)) : null, fillCount: landings.length, inGrooves, prev, sel: tightest || most, chat: [] };

    // The conversation about the whole jam (all its parts).
    if (!opts.cont || !talk) talk = { id: take.id, when: whenText(take), takeIds: [], grooves: [], msgs: [], parts: [] };
    if (!talk.takeIds.includes(take.id)) talk.takeIds.push(take.id);
    session.partNo = talk.parts.length + 1;
    session.partEl = partEl; partEl._session = session; partEl.dataset.part = session.partNo;
    talk.parts.push(session);
    grooves.forEach(g => { g.part = session; talk.grooves.push(g); });
    const again = grooves.map(g => { const old = talk.grooves.find(o => o.part !== session && sameCore(o, g)); return old ? `${g.letter} has the same kick and snare as ${old.letter}` : ''; }).filter(Boolean);

    // Coach: headline.
    const n = grooves.length;
    const head = session.partNo > 1 ? coach(`Part ${session.partNo} of this jam: ${mmss(durationSec)}, ${hits.length.toLocaleString()} hits${n ? `, and ${n === 1 ? `one new groove, ${grooves[0].letter}` : `${n} new grooves, ${grooves[0].letter} to ${grooves[n - 1].letter}`}${again.length ? ` (${esc(again.join('; '))})` : ''}. Part 1 and what we said about it are above.` : ', but nothing repeated long enough to call it a groove.'}`)
      : coach(`${opts.take ? `Your ${opts.take.jam ? 'jam' : 'take'} from ${esc(talk.when)}` : 'Nice jam'}. ${mmss(durationSec)}, ${hits.length.toLocaleString()} hits${n ? `, and you settled into ${n === 1 ? 'one groove' : `${n} grooves`}. Tap one to see it and hear it back.` : ', but nothing repeated long enough to call it a groove. Here\'s the whole jam to listen back to.'}`);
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
    if ((!opts.take || opts.replay) && window.DrumAI && window.DrumAI.hasKey()) aiObservations(obs);
    more(head, 'Where do you want to go from here? Pick one, or ask me about any groove in the chat below.', 'jam-bubble');
    session.choices = more(head, choicesHTML(), 'jam-choices');
    if (!opts.take) saveRound();
    if (!opts.quiet) { showTalk(); saveTalk(); }
    if (session.partNo > 1) partEl.scrollIntoView({ block: 'start' }); else scrollDown(els.log.firstElementChild);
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
  function jamText(s = session) {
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
    if (player.ph) player.ph();
    player.bus.disconnect(); if (player.clicks) player.clicks.disconnect();
    if (player.btn) { player.btn.textContent = player.label; player.btn.classList.remove('playing'); }
    player = null;
  }
  // ph (optional): { where, stepMs, steps } to show a playhead on the groove's grid while it plays.
  async function playEvents(btn, events, durMs, ph) {
    stopPlay();
    await A.ready();
    const ctx = await A.resume();
    const bus = A.bus('kit'), t0 = ctx.currentTime + 0.15;
    events.forEach(e => A.play(e.zone, e.velocity, t0 + e.t / 1000, e.openness || 0, bus));
    player = { bus, btn, label: btn ? btn.textContent : '', timer: setTimeout(stopPlay, durMs + 600),
      ph: ph && ph.where && window.DrumSummary ? window.DrumSummary.playhead(ph.where, t0, ph.stepMs / 1000, ph.steps, durMs / 1000) : null };
    if (btn) { btn.textContent = '■ Stop'; btn.classList.add('playing'); }
  }
  // The grids that belong with a play button: its card (or the selected-groove panel).
  const gridsNear = btn => (btn && btn.closest('.jam-var, .jam-card, .jam-sel')) || null;
  function playLoop(btn, def, bpm, loops = 4, where) {
    if (player && player.btn === btn) { stopPlay(); return; }
    playEvents(btn, G.events(def, { bpm, loops }), (60000 / bpm) * def.beatsPerBar * def.bars * loops,
      { where: where || gridsNear(btn), stepMs: 60000 / bpm / def.stepsPerBeat, steps: G.steps(def) });
  }
  function playJamFrom(btn, bar) {
    const s = session;
    if (player && player.btn === btn) { stopPlay(); return; }
    const from = s.toTake((bar - 1) * s.barMs);
    const evs = s.take.hits.filter(h => h.zone && h.t >= from - 20).map(h => ({ zone: h.zone, velocity: h.velocity, openness: h.openness, t: h.t - from + 20 }));
    const end = evs.length ? Math.max(...evs.map(e => e.t)) : 0;
    playEvents(btn, evs, end);
  }
  function playYours(btn, g) {
    const s = g.part || session;
    if (player && player.btn === btn) { stopPlay(); return; }
    const { events, durMs } = typicalEvents(s.take, s.tr, g, s.toTake);
    // Your own timing: the playhead moves at the speed you played this stretch. On a card whose
    // Yours view is moved onto another grid (e.g. triplets for a swing version), it follows that grid.
    const card = btn.closest('.jam-var'), tv = card && talk ? talk.vars[Number(card.dataset.vi)] : null;
    if (card) { const yb = card.querySelector('[data-view=before]'); if (yb) yb.click(); }
    const steps = tv && tv.base ? G.steps(tv.base) : G.steps(g.def);
    const perUnit = tv && tv.base ? steps / Math.max(1, tv.base.bars / g.def.bars) : steps; // steps in one pass of yours
    if (events.length) playEvents(btn, events, durMs, { where: card || gridsNear(btn), stepMs: durMs / 2 / perUnit, steps });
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
  async function practise(def, bpm, col, intro, where) {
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
      loopMs: loopBeats * beatSec * 1000,
      ph: where && window.DrumSummary ? window.DrumSummary.playhead(where, zeroAudio, beatSec / def.stepsPerBeat, G.steps(def), loops * loopBeats * beatSec) : null };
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
    cancelAnimationFrame(practice.raf); practice.clicks.disconnect(); if (practice.ph) practice.ph();
    practice.box.querySelector('.jam-pstatus').innerHTML = '<span class="muted">Cancelled.</span>';
    practice = null;
  }
  function finishPractice() {
    const p = practice; practice = null;
    cancelAnimationFrame(p.raf); p.clicks.disconnect(); if (p.ph) p.ph();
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

  // ---------- Talk about the jam ----------
  // One chat under the review that knows every groove of the jam (all its parts, if you kept
  // jamming). Ask for a change to a groove by its letter; the answer comes back as playable
  // cards compared with what you played. Each jam's chat is saved, so it can be opened again.
  const letterAt = i => (i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26) + 1}`);
  const whenText = take => new Date(take.createdAt || Number(take.id) || Date.now()).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  // Same kick and backbeat (by position), whatever the hands do on the cymbals.
  function sameCore(a, b) {
    const x = a.groove, y = b.groove;
    if (x.stepsPerBeat !== y.stepsPerBeat || x.beatsPerBar !== y.beatsPerBar || x.bars !== y.bars) return false;
    const pos = (t, k) => (G.clean(t[k] || '').match(/./g) || []).map(c => (c === '.' || c === '-' || c === 'g' ? '.' : 'x')).join('');
    const back = t => { const s = pos(t, 'snare'), r = pos(t, 'snare_rim'), n = Math.max(s.length, r.length); let o = ''; for (let i = 0; i < n; i++) o += s[i] === 'x' || r[i] === 'x' ? 'x' : '.'; return o; };
    return pos(x.tracks, 'kick') === pos(y.tracks, 'kick') && back(x.tracks) === back(y.tracks) && /x/.test(pos(x.tracks, 'kick') + back(x.tracks));
  }
  const rangesText = g => g.ranges.map(([a, b]) => (a === b ? a : `${a}–${b}`)).join(', ');

  function talkText() {
    return talk.parts.map((p, i) => (talk.parts.length > 1 ? `PART ${i + 1}${i ? ' (the player kept jamming; bar numbers start again at 1 in each part)' : ''}:\n` : '') + jamText(p)).join('\n\n');
  }
  const TALK_RULES = `You are now chatting with the player after this jam. Its grooves are named by letter (A, B, C…) across the whole jam. Answer questions about any of them, by letter.
When the player asks you to change a groove, make a new version of it, or suggest a groove, include each groove you suggest as a fenced block, exactly like this (one block per groove, at most 3):
\`\`\`groove
{"name":"Short name","basedOn":"C","inspiredBy":"R2","borrowed":"What you took from R2, a few words","change":"What changed, by count","why":"What it teaches, one sentence","beatsPerBar":4,"stepsPerBeat":4,"bars":1,"practiceBpm":90,"dropped":[],"tracks":{"hihat":"x.x.x.x.x.x.x.x.","snare_rim":"....x.......x...","kick":"x.......x......."}}
\`\`\`
Rules for groove blocks:
- basedOn is the letter of the player's groove it starts from ("" for a brand-new groove). Start from that groove's tracks as given in THE JAM and change only what was asked.
- Keep every part the player played (each track, rimshots on snare_rim, ghost notes) unless they ask to drop one; then list that track in "dropped".
- Stay close to what they played unless they ask for something bigger: change ONE thing at a time (one voice, or one idea), keep their instruments (if they played ride, keep the ride; don't swap it for hi-hat), and keep their kick and backbeat. A first suggestion should still sound like their groove.
- When an [App note] reads a groove on a card's grid, trust that reading over the groove's own grid: the same notes can look like triplets on one grid and 16ths on another.
- Keep the groove's beatsPerBar and bars (a 3-beat cycle stays 3 beats, a 2-bar phrase stays 2 bars) unless they ask otherwise. bars can be 1 to 8 (e.g. a 6-bar version written out in full). beatsPerBar can be 2 to 8: to write a 3-beat groove out twice as one row counted 1 to 6, use beatsPerBar 6 and bars 1. If they say "6 beats" they mean beats, not bars.
- Each track string has exactly stepsPerBeat × beatsPerBar × bars characters, no spaces: x hit, X accent, g ghost, . rest; hihat may also use o open, O accented open, h half-open. Use stepsPerBeat 3 for swing, shuffle or triplet feels (a straight "&" becomes the third triplet), 4 for 16ths, 2 for 8ths.
- Track names: hihat, hh_pedal, snare, snare_rim, kick, tom1, tom2, tom4, crash1, crash2, ride.
- practiceBpm: a tempo they can play it cleanly at first (at or a little below the groove's tempo).
- When the player asks for a style or feel (funky, jazzy, latin, swung, busier…), make it clearly audible: jazzy or swung usually means a triplet/swing feel (stepsPerBeat 3) and often ghost notes or a ride/hi-hat jazz pattern; funky usually means 16th ghost notes on the snare and syncopated kick. Don't just add one note.
- The app may attach REFERENCE GROOVES (R1, R2…): real grooves from Google's Groove MIDI Dataset, picked for this request. Borrow concrete ideas from them where they fit (where the ghost notes sit, the kick pattern, the hi-hat or ride figure), adapted to the player's groove and its length (the references are single 4/4 bars), and name the one you used in inspiredBy with what you took in borrowed. Use "" if you used none.
- The app shows each block as a playable card next to their groove, so don't spell the pattern out again in your text.
If it isn't clear which groove they mean, ask. Keep your text short (under 100 words). Plain text; **bold** is fine.`;

  function showTalk() {
    if (!talk) { els.talk.hidden = true; return; }
    els.talk.hidden = false;
    const multi = talk.parts.length > 1;
    els.talk.innerHTML = `<div class="jam-talkhead"><div class="jam-avatar">${DRUM_ICON}</div><div><b>Talk about this jam</b>
        <div class="muted small">Ask about any groove by its letter, for example "make groove ${esc((talk.grooves[talk.grooves.length - 1] || { letter: 'A' }).letter)} swing" or "add ghost notes to A". Changes come back as cards you can play, practise and save.</div></div></div>
      ${talk.grooves.length ? `<div class="jam-talkgrooves">${talk.grooves.map(g => `<button class="jam-tg" data-act="talkplay" data-g="${esc(g.letter)}" title="${esc(g.words)} · ${g.bpm} BPM${multi ? ` · part ${g.part.partNo}` : ''} · click to hear it">
          <span class="jam-gletter" style="color:${g.colour}">${esc(g.letter)}</span><span class="small">${esc(g.words)}</span><span class="muted small">${g.bpm} BPM${multi ? ` · part ${g.part.partNo}` : ''}</span></button>`).join('')}</div>` : ''}
      <form class="jam-form jam-talkform"><label class="sr" for="jam-talk-input">Message the coach about this jam</label>
        <input id="jam-talk-input" placeholder="Ask about any groove, e.g. “make groove A a bit funkier”…" autocomplete="off"><button class="primary" type="submit">Send</button></form>
      <div class="jam-actions jam-keep"><button class="small-btn primary" data-act="keepjam">● Keep jamming</button>
        <span class="muted small">Play some more. The new grooves join this chat (${esc(letterAt(talk.grooves.length))}, ${esc(letterAt(talk.grooves.length + 1))}…).</span>
        <span class="grow"></span><button class="small-btn" data-act="back" title="This chat is saved under Past jams">Start a new jam</button></div>`;
    if (!talk.rendered) renderTalk();
  }
  // Each message sits at the end of the part of the jam it was written in, so the page reads in
  // the order things happened (part 1, its chat, part 2, its chat…).
  function renderTalk() {
    els.log.querySelectorAll('.jam-t').forEach(x => x.remove());
    talk.vars = [];
    let part = 1;
    talk.msgs.forEach((m, k) => {
      if (m.part) part = m.part; else if (m.role === 'note' && /^Part (\d+)/.test(m.text)) { part = Number(m.text.match(/^Part (\d+)/)[1]); return; }
      talkBubble(partLog(part), m, refsBefore(k));
    });
    talk.rendered = true;
  }
  const partLog = n => (talk.parts[Math.min(n, talk.parts.length) - 1] || {}).partEl || els.log;
  // The reference grooves sent with the question an answer replies to.
  function refsBefore(k) {
    for (let j = k - 1; j >= 0; j--) if (talk.msgs[j].role === 'user') return talk.msgs[j].refs || [];
    return [];
  }
  function talkBubble(log, m, refs) {
    const d = document.createElement('div');
    if (m.role === 'user') {
      d.className = 'jam-me jam-t'; d.textContent = m.shown || m.texts[0]; log.appendChild(d);
      if (m.compare) { const c = document.createElement('div'); c.className = 'jam-card jam-var jam-cmp jam-t'; c._cmp = m.compare; c.innerHTML = compareHTML(m.compare); log.appendChild(c); }
      return d;
    }
    if (m.role === 'note') { d.className = 'jam-talknote jam-t muted small'; d.textContent = m.text; log.appendChild(d); return d; }
    d.className = 'jam-bubble jam-t';
    d.innerHTML = fmt(stripBlocks(m.text || ''));
    log.appendChild(d);
    talkCards(log, m.text || '', refs || []);
    return d;
  }
  const GROOVE_ASK = /variation|version|groove|pattern|beat|rhythm|style|feel|swing|shuffle|syncopat|jazz|funk|soul|hip.?hop|rock|latin|reggae|afro|gospel|country|blues|samba|bossa|ride|hi.?hat|kick|ghost|fill|make|change|add|busier|simpler|harder|easier|inspired|like a/i;
  const BLOCK = /```groove\s*([\s\S]*?)(```|$)/g;
  const stripBlocks = t => t.replace(BLOCK, '').replace(/\n{3,}/g, '\n\n').trim();
  const fmt = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  function talkCards(log, text, refs) {
    let m; const bad = [];
    BLOCK.lastIndex = 0;
    while ((m = BLOCK.exec(text))) {
      let v = null;
      try { v = JSON.parse(m[1].trim()); } catch (e) { bad.push('one groove came back garbled'); continue; }
      const g = talk.grooves.find(x => x.letter === String(v.basedOn || '').trim().toUpperCase().replace(/^GROOVE\s*/, '')) || null;
      const made = makeVar(v, talk.vars.length, g, g ? `Change to jam groove ${g.letter}` : 'From the jam chat');
      if (!made) { bad.push(`"${v.name || 'a groove'}" didn't fit the grid`); continue; }
      made.from = g;
      const rid = String(v.inspiredBy || '').match(/R\s*(\d+)/i);
      made.ref = rid ? refs.find(r => r.ref === 'R' + rid[1]) || null : null;
      made.borrowed = made.ref ? String(v.borrowed || '') : '';
      talk.vars.push(made);
      const d = document.createElement('div'); d.className = 'jam-card jam-var jam-t'; d.dataset.vi = talk.vars.length - 1;
      d.innerHTML = varCardHTML(made, talk.vars.length - 1);
      log.appendChild(d);
    }
    if (bad.length) { const n = document.createElement('div'); n.className = 'jam-talknote jam-t muted small'; n.textContent = `(${bad.join('; ')}, so I left it out. Ask again if you want it.)`; log.appendChild(n); }
  }
  function varCardHTML(v, i) {
    const d = v.def, g = v.from;
    const grain = d.stepsPerBeat === 4 ? '16ths' : d.stepsPerBeat === 3 ? 'triplets' : '8ths';
    return `<div class="jam-selhead"><b>${esc(d.name)}</b> <span class="muted small">· ${g ? `from groove ${esc(g.letter)} · ` : ''}${grain}${d.bars > 1 ? ` · ${d.bars} bars` : ''}${d.beatsPerBar !== 4 ? (d.bars > 1 ? ` · ${d.beatsPerBar} beats per bar` : ` · ${d.beatsPerBar}-beat cycle`) : ''}</span></div>
      ${v.change ? `<div class="small"><b>Change:</b> ${esc(v.change)}</div>` : ''}
      ${v.kept.length ? `<div class="small muted">The coach left out your ${esc(v.kept.join(' and '))}, so I put ${v.kept.length > 1 ? 'them' : 'it'} back as you played ${v.kept.length > 1 ? 'them' : 'it'}.</div>` : ''}
      ${v.why ? `<div class="small muted">${esc(v.why)}</div>` : ''}
      ${v.ref ? `<div class="small ref-line">Borrowed ${v.borrowed ? `<b>${esc(v.borrowed)}</b> ` : ''}from a real ${esc(v.ref.style)} groove (${esc(v.ref.feel)}, ${v.ref.bpm} BPM, ${esc(String(v.ref.drummer).replace('drummer', 'drummer '))}) in Google's Groove MIDI Dataset. See it under <em>Reference</em>.</div>` : ''}
      ${g || v.ref ? `<div class="var-view"><div class="seg"><button class="seg-btn active" data-act="varview" data-view="after">Variation</button>${g ? `<button class="seg-btn" data-act="varview" data-view="before">Yours (${esc(g.letter)})</button>` : ''}${v.ref ? '<button class="seg-btn" data-act="varview" data-view="ref">Reference</button>' : ''}</div>
        ${v.base ? '<span class="key small"><span class="cellkey added"></span>added <span class="cellkey changed"></span>changed <span class="cellkey removed"></span>removed</span>' : ''}</div>` : ''}
      <div class="ggrid" data-after>${grid(d, v.base ? { base: v.base } : undefined)}</div>
      ${v.ref ? `<div class="ggrid" data-refgrid hidden>${grid(window.DrumLibrary.asGroove(v.ref))}</div>` : ''}
      ${g ? `<div class="ggrid" data-before hidden>${v.base && d.stepsPerBeat !== g.groove.stepsPerBeat ? `<div class="muted small">Yours, moved onto this ${d.stepsPerBeat === 3 ? 'triplet ' : ''}grid to compare. ▶ Play yours plays it as you played it.</div>` : ''}${grid(v.base || g.def)}</div>` : ''}
      <div class="jam-actions">
        <button class="small-btn" data-act="tvplay" data-i="${i}">▶ Play variation</button>
        ${g ? `<button class="small-btn" data-act="tvyours" data-i="${i}">▶ Play yours</button>` : ''}
        ${v.ref ? `<button class="small-btn" data-act="tvref" data-i="${i}">▶ Play reference</button>` : ''}
        <label class="small">Tempo <input type="number" class="jam-vbpm" min="30" max="260" value="${d.bpm}"> BPM</label>
        <button class="small-btn primary" data-act="tvpractise" data-i="${i}">● Play along & score it</button>
        <button class="small-btn" data-act="tvsave" data-i="${i}">Save to Grooves</button>
      </div>`;
  }
  function talkNote(text) {
    if (!talk) return;
    talk.msgs.push({ role: 'note', text, part: talk.parts.length });
  }
  // Letters named in a message: "groove c", or a capital letter that is one of the jam's grooves.
  function lettersIn(text) {
    const known = new Set(talk.grooves.map(g => g.letter)), out = [];
    const add = l => { l = l.toUpperCase(); if (known.has(l) && !out.includes(l)) out.push(l); };
    (text.match(/\bgrooves?\s+([a-z]\d?)\b/gi) || []).forEach(m => add(m.split(/\s+/).pop()));
    (text.match(/\b[A-Z]\d?\b/g) || []).forEach(l => { if (l !== 'I') add(l); });
    return out.slice(0, 3);
  }
  async function talkSend(text) {
    if (!talk) return;
    const log = partLog(talk.parts.length);
    if (!window.DrumAI || !window.DrumAI.hasKey()) {
      talkBubble(log, { role: 'user', texts: [text] });
      talkBubble(log, { role: 'assistant', text: 'To chat, add your Gemini key under Coach settings on the Record tab. Everything else here works without it.' });
      return;
    }
    if (busy) return;
    busy = true;
    // Bar-by-bar detail only for the grooves this message names (once per conversation).
    talk.detail = talk.detail || [];
    const texts = [text], added = lettersIn(text).filter(l => !talk.detail.includes(l));
    added.forEach(l => {
      const g = talk.grooves.find(x => x.letter === l);
      texts.push(`[App note: bar by bar, what the player played in groove ${l} (same notation; timing spread per bar against their own pulse${talk.parts.length > 1 ? `; bars of part ${g.part.partNo}` : ''}):\n${barDetail(g)}]`);
      talk.detail.push(l);
    });
    // Real grooves from the library for requests about grooves, styles or feel (as Build on this does).
    let refs = [];
    if (window.DrumLibrary && GROOVE_ASK.test(text)) {
      const named = lettersIn(text)[0], base = talk.grooves.find(g => g.letter === named) || talk.grooves[0];
      try { refs = base ? await window.DrumLibrary.find(base.def, text, base.bpm, 4) : []; } catch (e) { refs = []; }
      if (refs.length) texts.push(`[REFERENCE GROOVES the app picked from the Groove MIDI Dataset for this request (real drummers; inspiration, not a menu):\n${window.DrumLibrary.describe(refs)}]`);
    }
    // A card named in the message ("I was trying to play Fusion Ride Skip"): read the groove
    // again on that card's grid, show it, and give the coach that reading.
    let compare;
    const low = text.toLowerCase();
    const named = (talk.vars || []).filter(v => v.def && v.def.name && v.def.name.length >= 4 && low.includes(v.def.name.toLowerCase())).pop();
    if (named) {
      const last = talk.parts[talk.parts.length - 1];
      const gl = lettersIn(text).map(l => talk.grooves.find(x => x.letter === l)).filter(Boolean);
      const g = gl[0] || (last && last.grooves.length ? last.grooves.reduce((a, b) => (b.barCount > a.barCount ? b : a)) : null);
      const rr = g ? reRead(g, named.def) : null;
      if (rr) {
        texts.push(compareNote(g, named, rr));
        compare = { letter: g.letter, card: named.def, heard: rr.def, bpm: rr.bpm, lines: rr.lines, otherCymbal: rr.otherCymbal };
      }
    }
    const um = { role: 'user', texts, shown: text, refs: refs.length ? refs : undefined, part: talk.parts.length, compare };
    talk.msgs.push(um);
    talkBubble(log, um);
    const b = document.createElement('div'); b.className = 'jam-bubble jam-t'; b.textContent = '…'; log.appendChild(b);
    scrollDown(b);
    try {
      const history = talk.msgs.filter(m => m.role === 'user' || m.role === 'assistant').map(m => (m.role === 'user' ? { role: 'user', texts: m.texts } : { role: 'assistant', text: m.text, raw: m.raw }));
      const r = await window.DrumAI.chat([ROLE, TALK_RULES, 'THE JAM:\n' + talkText()], history, live => { b.innerHTML = fmt(stripBlocks(live)) || '…'; });
      const am = { role: 'assistant', text: r.text || '', raw: r.raw, part: talk.parts.length };
      talk.msgs.push(am);
      b.remove();
      const shown = talkBubble(log, am, um.refs || []);
      saveTalk();
      scrollDown(shown);
    } catch (e) {
      b.textContent = (e && e.message) || 'The coach couldn\'t answer.';
      talk.msgs.pop();
      talk.detail = talk.detail.filter(l => !added.includes(l));
    }
    busy = false;
  }

  // ---------- Reading a groove on a card's grid ----------
  // The same playing can be read two ways: 12 triplet steps over 4 beats at 120 BPM take exactly
  // the time of 12 sixteenths over 3 beats at 90 BPM. When the player names a card they were
  // trying to play, read the groove again on that card's grid and cycle length, so the coach
  // compares like with like instead of calling it "triplets".
  const RH = ['hihat', 'ride', 'crash1', 'crash2'];
  const roleOf = p => (RH.includes(p) ? 'rh' : p === 'snare_rim' ? 'rim' : p);
  const hitRole = h => (h.zone === 'snare_rim' || h.piece === 'snare_rim' ? 'rim' : roleOf(h.piece));
  const ROLE_W = { kick: 2, rim: 2, snare: 2, rh: 1 };
  function cardRoles(def) {
    const out = {};
    Object.entries(def.tracks).forEach(([t, str]) => {
      if (t === 'hh_pedal') return;
      G.clean(str).split('').forEach((c, i) => { if (c !== '.' && c !== '-') (out[roleOf(t)] = out[roleOf(t)] || new Set()).add(i); });
    });
    return out;
  }
  function reRead(g, card) {
    const s = g.part || session, tr = s.tr, take = s.take;
    const trStep = 60000 / take.bpm / tr.feel.stepsPerBeat;
    const hs = tr.hits.filter(h => g.barSet.has(h.bar) && h.piece && h.piece !== 'hh_pedal' && Number.isFinite(h.t));
    if (hs.length < 8) return null;
    const N = G.steps(card), want = cardRoles(card);
    const first = hs.reduce((a, h) => (h.bar < a.bar || (h.bar === a.bar && h.stepInBar < a.stepInBar) ? h : a));
    const origin = first.gridT - first.stepInBar * trStep;
    let best = null;
    [1, 4 / 3, 3 / 4, 2 / 3, 3 / 2, 1 / 2, 2].forEach(k => {
      const step = trStep * k;
      if (step < 50 || step > 700) return;
      const q = hs.map(h => { const x = (h.t - origin) / step, r = Math.round(x); return { h, idx: r, err: Math.abs(x - r) * step }; });
      const errs = q.map(x => x.err).sort((a, b) => a - b), err = errs[errs.length >> 1];
      if (err > step * 0.2) return;
      const cycles = new Set(q.map(x => Math.floor(x.idx / N))).size;
      for (let o = 0; o < N; o++) {
        const seen = new Set(), count = {};
        q.forEach(x => {
          const pos = ((x.idx + o) % N + N) % N, cyc = Math.floor((x.idx + o) / N), r = hitRole(x.h), key = `${r}|${cyc}|${pos}`;
          if (seen.has(key)) return; seen.add(key);
          (count[r] = count[r] || {})[pos] = (count[r][pos] || 0) + 1;
        });
        const heard = {};
        Object.entries(count).forEach(([r, c]) => Object.entries(c).forEach(([pos, n]) => { if (n >= Math.max(1, cycles * 0.5)) (heard[r] = heard[r] || new Set()).add(Number(pos)); }));
        let hit = 0, total = 0;
        new Set([...Object.keys(heard), ...Object.keys(want)]).forEach(r => {
          const w = ROLE_W[r] || 1, a = heard[r] || new Set(), b = want[r] || new Set();
          a.forEach(p => { if (b.has(p)) hit += 2 * w; }); total += (a.size + b.size) * w;
        });
        const score = (total ? hit / total : 0) - (err / step) * 0.5 + (k === 1 ? 0.02 : 0) + (o === 0 ? 0.01 : 0);
        if (!best || score > best.score) best = { score, step, o, heard, cycles, err, q };
      }
    });
    if (!best) return null;
    // What was heard, as a groove on the card's grid (his cymbal shown as the card's, to line up).
    const rhNames = {};
    hs.forEach(h => { if (RH.includes(h.piece)) rhNames[h.piece] = (rhNames[h.piece] || 0) + 1; });
    const mine = Object.entries(rhNames).sort((a, b) => b[1] - a[1])[0];
    const cardRh = Object.keys(card.tracks).find(t => RH.includes(t) && /[^.\-]/.test(card.tracks[t]));
    const tracks = {};
    Object.entries(best.heard).forEach(([r, set]) => {
      const name = r === 'rh' ? (cardRh || (mine && mine[0]) || 'hihat') : r === 'rim' ? 'snare_rim' : r;
      tracks[name] = Array.from({ length: N }, (_, i) => (set.has(i) ? 'x' : '.')).join('');
    });
    const heardDef = G.normalise({ id: `heard-${g.letter}-${Date.now()}`, name: `Groove ${g.letter} on this grid`, style: '', level: 0, focus: '',
      bpm: Math.round(60000 / (best.step * card.stepsPerBeat)), beatsPerBar: card.beatsPerBar, stepsPerBeat: card.stepsPerBeat, bars: card.bars, tracks });
    const at = i => EN.countName(i % (card.stepsPerBeat * card.beatsPerBar), card.stepsPerBeat).replace(/^(\d+) (\S+)$/, '"$2" of $1');
    const lines = [], VOICE = { rh: cardRh ? NAME(cardRh).toLowerCase() : 'cymbal', rim: 'rimshot', kick: 'kick', snare: 'snare' };
    new Set([...Object.keys(want), ...Object.keys(best.heard)]).forEach(r => {
      const a = best.heard[r] || new Set(), b = want[r] || new Set();
      const same = [...b].filter(p => a.has(p)).sort((x, y) => x - y), missing = [...b].filter(p => !a.has(p)).sort((x, y) => x - y), extra = [...a].filter(p => !b.has(p)).sort((x, y) => x - y);
      if (!b.size && !a.size) return;
      lines.push(!b.size ? `${VOICE[r] || NAME(r).toLowerCase()}: not on the card, you added ${extra.map(at).join(', ')}` : `${VOICE[r] || NAME(r).toLowerCase()}: ${same.length} of ${b.size} notes match${missing.length ? `; missing on ${missing.map(at).join(', ')}` : ''}${extra.length ? `; extra on ${extra.map(at).join(', ')}` : ''}`);
    });
    const otherCymbal = mine && cardRh && mine[0] !== cardRh ? `played on the ${NAME(mine[0]).toLowerCase()} instead of the ${NAME(cardRh).toLowerCase()}` : '';
    return { def: heardDef, err: Math.round(best.err), cycles: best.cycles, lines, otherCymbal, bpm: heardDef.bpm,
      sameTiming: Math.abs(best.step - trStep) < 1 && (card.stepsPerBeat !== g.groove.stepsPerBeat || card.beatsPerBar !== g.groove.beatsPerBar) };
  }
  function compareNote(g, v, rr) {
    return `[App note: the player says they were trying to play the card "${v.def.name}" (${v.def.beatsPerBar} beats, ${v.def.stepsPerBeat} steps per beat, ${v.def.bars} bar${v.def.bars > 1 ? 's' : ''}; tracks ${JSON.stringify(v.def.tracks)}). The app read groove ${g.letter} again on that card's grid and cycle length: it fits with a typical timing error of ±${rr.err} ms over ${rr.cycles} cycles, at about ${rr.bpm} BPM.${rr.sameTiming ? ` Note: on groove ${g.letter}'s own grid it looked like ${g.groove.stepsPerBeat === 3 ? 'triplets' : `${g.groove.stepsPerBeat} steps per beat`} over ${g.groove.beatsPerBar} beats, but that is exactly the same timing as this card's grid at this tempo, so it is NOT evidence of swing or triplets. Use this reading.` : ''}
What they played on the card's grid: ${JSON.stringify(rr.def.tracks)}${rr.otherCymbal ? ` (${rr.otherCymbal})` : ''}.
Compared with the card: ${rr.lines.join('. ')}.]`;
  }
  function compareHTML(c) {
    return `<div class="jam-selhead"><b>Groove ${esc(c.letter)} on the grid of “${esc(c.card.name)}”</b></div>
      <div class="small muted">Your playing read again on the card's grid (${c.card.stepsPerBeat === 4 ? '16ths' : c.card.stepsPerBeat === 3 ? 'triplets' : '8ths'}, ${c.card.beatsPerBar}-beat cycle) at about ${c.bpm} BPM. Coloured cells are where you differ from the card.${c.otherCymbal ? ` You ${esc(c.otherCymbal)}.` : ''}</div>
      <div class="var-view"><div class="seg"><button class="seg-btn active" data-act="varview" data-view="after">What you played</button><button class="seg-btn" data-act="varview" data-view="before">The card</button></div>
        <span class="key small"><span class="cellkey added"></span>extra <span class="cellkey removed"></span>missing</span></div>
      <div class="ggrid" data-after>${grid(c.heard, { base: c.card })}</div>
      <div class="ggrid" data-before hidden>${grid(c.card)}</div>
      <div class="small">${c.lines.map(l => esc(l[0].toUpperCase() + l.slice(1))).join('. ')}.</div>
      <div class="jam-actions"><button class="small-btn" data-act="cmpplay" data-w="heard">▶ Play what you played</button><button class="small-btn" data-act="cmpplay" data-w="card">▶ Play the card</button></div>`;
  }

  // Saved chats, newest first. Takes stay in the Record tab's list (the last 50 takes).
  function talks() { try { return JSON.parse(localStorage.getItem(TALKS) || '[]'); } catch (e) { return []; } }
  function saveTalk() {
    if (!talk) return;
    const entry = { id: talk.id, when: talk.when, takeIds: talk.takeIds.slice(), grooves: talk.grooves.length,
      words: talk.grooves.slice(0, 3).map(g => g.words), msgs: talk.msgs, detail: talk.detail || [] };
    let list = talks().filter(t => t.id !== talk.id);
    list.unshift(entry);
    list = list.slice(0, 20);
    for (let k = 0; k < 3; k++) {
      try { localStorage.setItem(TALKS, JSON.stringify(list)); renderSide(); return; } catch (e) {
        // Too big: drop the provider's raw replies (only needed to carry on smoothly), then old jams.
        if (k === 0) list.forEach((t, i) => { if (i) t.msgs = t.msgs.map(m => Object.assign({}, m, { raw: undefined })); });
        else list = list.slice(0, 5);
      }
    }
  }
  // Past jams, in the sidebar: saved chats, plus jams played before chats were saved.
  function renderSide() {
    if (!els.side) return;
    const saved = talks();
    const inChats = new Set(saved.flatMap(t => t.takeIds));
    const older = (window.DrumRecorder ? window.DrumRecorder.takes() : []).filter(t => t.jam && !inChats.has(t.id))
      .map(t => ({ take: t, at: Number(t.id) || 0 }));
    const rows = saved.map(t => ({ talk: t, at: Number(t.id) || 0 })).concat(older).sort((a, b) => b.at - a.at).slice(0, 40);
    const len = t => mmss((Math.max(...t.hits.map(h => h.t)) - Math.min(...t.hits.map(h => h.t))) / 1000);
    const cur = talk ? talk.id : null;
    els.side.innerHTML = `<button class="jam-pastrow jam-new" data-act="newjam">+ New jam</button><h3>Past jams</h3>
      ${rows.length ? rows.map(r => {
        if (r.take) return `<button class="jam-pastrow${r.take.id === cur ? ' on' : ''}" data-act="replaytake" data-id="${esc(r.take.id)}"><b>${esc(whenText(r.take))}</b><span class="muted small">${len(r.take)} · no chat yet</span></button>`;
        const t = r.talk, n = t.msgs.filter(m => m.role === 'user').length;
        return `<button class="jam-pastrow${t.id === cur ? ' on' : ''}" data-act="openjam" data-id="${esc(t.id)}"><b>${esc(t.when)}</b>
          <span class="muted small">${t.grooves} groove${t.grooves === 1 ? '' : 's'}${t.takeIds.length > 1 ? ` · ${t.takeIds.length} parts` : ''}${n ? ` · ${n} message${n === 1 ? '' : 's'}` : ''}</span></button>`; }).join('')
        : '<div class="muted small">Your jams will show up here.</div>'}`;
  }
  // Any saved take (a jam or a Record tab take) run through the review as if just played.
  function replayHTML() {
    const all = (window.DrumRecorder ? window.DrumRecorder.takes() : []).filter(t => t.hits && t.hits.length >= 16).slice(0, 25);
    if (!all.length) return '';
    const len = t => mmss((Math.max(...t.hits.map(h => h.t)) - Math.min(...t.hits.map(h => h.t))) / 1000);
    return `<div class="jam-past jam-replay"><div class="muted small">Or review any saved take <span class="jam-hint">(jams and Record tab takes, no need to play it again)</span></div>
      <div class="jam-actions"><label class="sr" for="jam-replay">Saved take</label><select id="jam-replay">${all.map(t => `<option value="${esc(t.id)}">${esc(whenText(t))} · ${len(t)} · ${t.jam ? 'jam' : t.groove ? `play-along: ${esc(t.groove.name)}` : `${t.bpm} BPM take`}</option>`).join('')}</select>
      <button class="small-btn primary" data-act="replay">Review this take</button></div></div>`;
  }
  function replay(id) {
    const take = (window.DrumRecorder ? window.DrumRecorder.takes() : []).find(t => t.id === id);
    if (!take) return;
    // Already has a saved chat: open that, so the conversation isn't lost.
    const saved = talks().find(t => t.takeIds[0] === id);
    if (saved) { openJam(saved.id); return; }
    stopAll();
    talk = null;
    review(null, null, { take, replay: true });
  }
  function openJam(id) {
    const t = talks().find(x => x.id === id);
    const all = window.DrumRecorder ? window.DrumRecorder.takes() : [];
    const takes = t ? t.takeIds.map(k => all.find(x => x.id === k)).filter(Boolean) : [];
    if (!t || !takes.length) { coach('That jam\'s recording isn\'t in this browser any more (the Record tab keeps the last 50 takes), so I can\'t open it.'); return; }
    stopAll();
    talk = null;
    takes.forEach((take, i) => review(null, null, { take, cont: i > 0, quiet: true }));
    if (!talk) return;
    talk.id = t.id; talk.when = t.when; talk.msgs = t.msgs || []; talk.detail = t.detail || []; talk.rendered = false;
    if (takes.length < t.takeIds.length) talkNote(`${t.takeIds.length - takes.length} part of this jam is no longer saved, so its grooves are missing.`);
    showTalk();
    renderSide();
    window.scrollTo(0, 0);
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
  // A variation, checked: playable, every part of his groove kept (unless the coach says it
  // dropped one on purpose), and lined up with his groove so the changes can be shown.
  // g: the jam groove it comes from (or null for a brand-new groove).
  function makeVar(v, i, g, style) {
    v = v || {};
    const tracks = {};
    Object.entries(v.tracks || {}).forEach(([t, str]) => { if (STEP_TRACKS.includes(t) && typeof str === 'string' && /[^.\s-]/.test(str)) tracks[t] = str.replace(/[\s|]/g, ''); });
    if (!Object.keys(tracks).length) return null;
    const own = g ? g.groove : null;
    const def = G.normalise({ id: `jamvar-${(g && g.part ? g.part : session).take.id}-${Date.now()}-${i}`, name: v.name || `Variation ${i + 1}`, style: style || (g ? `Stretch of jam groove ${g.letter}` : 'From your jam'),
      bpm: Math.max(30, Math.min(260, Number(v.practiceBpm) || (g ? g.bpm : 90))), beatsPerBar: Number(v.beatsPerBar) || (own && own.beatsPerBar) || 4,
      stepsPerBeat: [2, 3, 4].includes(Number(v.stepsPerBeat)) ? Number(v.stepsPerBeat) : 4, bars: Math.max(1, Math.min(8, Math.round(Number(v.bars)) || 1)), level: 0, focus: v.change || '', tracks });
    // If the lengths don't fit what it says, go by the track length: the number of bars
    // (a 6-bar version), then a 3-beat cycle that came back as 4/4 bars.
    if (G.validate(def).length) {
      const len = Math.max(...Object.values(def.tracks).map(t => G.clean(t).length));
      for (const bpb of [def.beatsPerBar, 4, 3, 6]) {
        const bars = len / (def.stepsPerBeat * bpb);
        if (Number.isInteger(bars) && bars >= 1 && bars <= 8) {
          const d = Object.assign({}, def, { beatsPerBar: bpb, bars });
          if (!G.validate(d).length) { Object.assign(def, d); break; }
        }
      }
    }
    if (G.validate(def).length) return null;
    // His groove on the variation's grid (8ths to 16ths, straight to triplets, 1 bar to 2).
    let base = own && def.beatsPerBar === own.beatsPerBar && def.bars % own.bars === 0 ? Object.assign({}, g.def, reshape(own, def.stepsPerBeat, def.bars)) : null;
    // His groove written out more than once in a longer bar (a 3-beat groove as one 6-beat row).
    if (!base && own && def.bars === own.bars && def.beatsPerBar > own.beatsPerBar && def.beatsPerBar % own.beatsPerBar === 0) {
      const one = reshape(own, def.stepsPerBeat, own.bars), k = def.beatsPerBar / own.beatsPerBar;
      if (own.bars === 1) base = Object.assign({}, g.def, one, { beatsPerBar: def.beatsPerBar, tracks: Object.fromEntries(Object.entries(one.tracks).map(([t, str]) => [t, G.clean(str).repeat(k)])) });
    }
    const kept = [];
    if (base) {
      const dropped = new Set((Array.isArray(v.dropped) ? v.dropped : []).map(String));
      Object.entries(base.tracks).forEach(([t, str]) => { if (!def.tracks[t] && !dropped.has(t) && /[^.\-]/.test(str)) { def.tracks[t] = str; kept.push(NAME(t).toLowerCase()); } });
    }
    return { def, base, kept, level: v.level || '', change: v.change || '', why: v.why || '' };
  }
  // Move a pattern onto another grid and/or repeat it, to compare it with a variation step
  // by step. Going to triplets, a straight "&" lands on the triplet "let" (how a swung 8th is played).
  const STRENGTH = { X: 4, O: 4, x: 3, o: 3, h: 2, g: 1 };
  function reshape(g, spb, bars) {
    if (g.stepsPerBeat === spb && g.bars === bars) return g;
    const from = g.stepsPerBeat, n = spb * g.beatsPerBar * bars, tracks = {};
    Object.entries(g.tracks).forEach(([t, str]) => {
      const src = G.clean(str), out = Array(n).fill('.');
      for (let rep = 0; rep < bars / g.bars; rep++) {
        src.split('').forEach((c, k) => {
          if (c === '.' || c === '-') return;
          const beat = Math.floor(k / from), frac = (k % from) / from;
          const sub = spb === 3 && Math.abs(frac - 0.5) < 1e-6 ? 2 : Math.min(spb - 1, Math.round(frac * spb));
          const j = rep * (src.length / from) * spb + beat * spb + sub;
          if (j < n && (STRENGTH[c] || 0) > (STRENGTH[out[j]] || 0)) out[j] = c;
        });
      }
      tracks[t] = out.join('');
    });
    return Object.assign({}, g, { stepsPerBeat: spb, bars, tracks });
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
    const s = g.part || session;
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
    if (k === 'loop') { me('Loop it with feedback.'); s.chips.remove(); practise(g.def, g.bpm, s.branchCol, `Groove ${g.letter} at ${g.bpm} BPM: 1 bar count-in, then 4 loops with the click. I'll score each pass.`, s.branchCol.querySelector('.jam-card')); return; }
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
    more(target(), '<button class="jam-big" data-act="back">Back to Jam</button><div class="muted small">Next round\'s review will compare with this one.</div>', 'jam-start');
  }

  // ---------- events ----------
  els.side.addEventListener('click', e => onClick(e));
  function onClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    // Buttons in an earlier part of the jam act on that part.
    const partEl = btn.closest('.jam-part');
    if (partEl && partEl._session && partEl._session !== session) { session = partEl._session; els.cur = partEl; }
    else if (partEl && partEl._session) els.cur = partEl;
    const act = btn.dataset.act, s = session, i = Number(btn.dataset.i);
    const card = btn.closest('.jam-var'), tv = card && talk ? talk.vars[Number(card.dataset.vi)] : null;
    const vbpm = () => Math.max(30, Math.min(260, Number(card.querySelector('.jam-vbpm').value) || tv.def.bpm));
    if (act === 'start') startJam();
    else if (act === 'keepjam') startJam(true);
    else if (act === 'newjam') { if (jam || practice) return; round++; startScreen(); window.scrollTo(0, 0); }
    else if (act === 'openjam') { if (!jam && !practice) openJam(btn.dataset.id); }
    else if (act === 'replay') replay($('#jam-replay').value);
    else if (act === 'replaytake') { if (!jam && !practice) { replay(btn.dataset.id); window.scrollTo(0, 0); } }
    else if (act === 'talkplay') { const g = talk.grooves.find(x => x.letter === btn.dataset.g); if (g) playLoop(btn, g.def, g.bpm); }
    else if (act === 'varview' && card) {
      card.querySelectorAll('[data-act=varview]').forEach(b => b.classList.toggle('active', b === btn));
      card.querySelectorAll('[data-after], [data-before], [data-refgrid]').forEach(el => {
        el.hidden = !((el.hasAttribute('data-after') && btn.dataset.view === 'after') || (el.hasAttribute('data-before') && btn.dataset.view === 'before') || (el.hasAttribute('data-refgrid') && btn.dataset.view === 'ref'));
      });
    }
    else if (act === 'tvref' && tv && tv.ref) { const rd = window.DrumLibrary.asGroove(tv.ref); playLoop(btn, rd, tv.ref.bpm); }
    else if (act === 'cmpplay') { const c = btn.closest('.jam-cmp')._cmp, d = btn.dataset.w === 'heard' ? c.heard : c.card; card.querySelector(`[data-view=${btn.dataset.w === 'heard' ? 'after' : 'before'}]`).click(); playLoop(btn, d, c.bpm, 4, card); }
    else if (act === 'tvplay' && tv) playLoop(btn, tv.def, vbpm());
    else if (act === 'tvyours' && tv) playYours(btn, tv.from);
    else if (act === 'tvpractise' && tv) { const bpm = vbpm(); practise(tv.def, bpm, card.parentElement, `${tv.def.name} at ${bpm} BPM: 1 bar count-in, then 4 loops with the click. I'll score each pass.`, card); }
    else if (act === 'tvsave' && tv) { G.addUserGroove(tv.def); btn.textContent = 'Saved'; btn.disabled = true; }
    else if (act === 'stop') stopJam();
    else if (act === 'back') { round++; startScreen(); window.scrollTo(0, 0); }
    else if (act === 'pick') pick(btn.dataset.g);
    else if (act === 'seek') { const g = s.grooves.find(x => x.barSet.has(Number(btn.dataset.bar))); if (g) pick(g.letter); playJamFrom(btn, Number(btn.dataset.bar)); }
    else if (act === 'playjam') playJamFrom(btn, 1);
    else if (act === 'playgroove') playLoop(btn, s.sel.def, s.sel.bpm);
    else if (act === 'playyours') playYours(btn, s.sel);
    else if (act === 'savegroove') { G.addUserGroove(Object.assign({}, s.sel.def, { name: `${s.sel.def.name} (${new Date().toLocaleDateString([], { month: 'short', day: 'numeric' })})`, focus: `From your jam: ${s.sel.words}.` })); btn.textContent = 'Saved'; btn.disabled = true; }
    else if (act === 'stretch') stretch();
    else if (act === 'stretchretry') { btn.closest('.jam-actions').remove(); s.branchCol.closest('.jam-row').remove(); const prevMe = [...target().querySelectorAll('.jam-me')].pop(); if (prevMe) prevMe.remove(); s.choices = more(target(), choicesHTML(), 'jam-choices'); s.branch = null; stretch(); }
    else if (act === 'refine') refine();
    else if (act === 'new') somethingNew();
    else if (act === 'chip') chip(btn.dataset.k);
    else if (act === 'varplay') playLoop(btn, s.vars[i].def, s.vars[i].def.bpm);
    else if (act === 'varpractise') { me(`Practising: ${s.vars[i].def.name}`); practise(s.vars[i].def, s.vars[i].def.bpm, s.branchCol, `${s.vars[i].def.name} at ${s.vars[i].def.bpm} BPM: 1 bar count-in, then 4 loops with the click. I'll score each pass.`, btn.closest('.jam-card')); }
    else if (act === 'varsave') { G.addUserGroove(s.vars[i].def); btn.textContent = 'Saved'; btn.disabled = true; }
    else if (act === 'newplay') playLoop(btn, s.fresh[i].def, s.fresh[i].def.bpm);
    else if (act === 'newtry') { me(`Trying: ${s.fresh[i].title || s.fresh[i].def.name}`); practise(s.fresh[i].def, s.fresh[i].def.bpm, s.branchCol, `${s.fresh[i].title || 'This groove'} at ${s.fresh[i].def.bpm} BPM: listen once with ▶ Play first if it's new. 1 bar count-in, then 4 loops with the click.`, btn.closest('.jam-card')); }
    else if (act === 'newsave') { G.addUserGroove(Object.assign({}, s.fresh[i].def, { id: 'lib-' + s.fresh[i].src.id })); btn.textContent = 'Saved'; btn.disabled = true; }
    else if (act === 'cancelpractice') cancelPractice();
    else if (act === 'again' || act === 'slower') {
      const holder = btn.closest('.jam-bubble'), def = holder._def, bpm = Number(holder.dataset.bpm) - (act === 'slower' ? 10 : 0);
      if (holder.parentElement === s.branchCol) me(act === 'slower' ? `Again at ${bpm} BPM.` : 'Again.');
      practise(def, bpm, holder.parentElement, `${def.name} at ${bpm} BPM: 1 bar count-in, then 4 loops with the click.`);
    }
  }
  els.log.addEventListener('click', onClick);
  els.talk.addEventListener('click', onClick);
  function onSubmit(e) {
    e.preventDefault();
    const input = e.target.querySelector('input');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    if (e.target.classList.contains('jam-talkform')) talkSend(text); else send(text);
  }
  els.log.addEventListener('submit', onSubmit);
  els.talk.addEventListener('submit', onSubmit);
  document.addEventListener('keydown', e => {
    if (e.code !== 'Space' || $('#panel-jam').hidden || e.target.matches('input, select, textarea, button')) return;
    if (phase === 'idle') { e.preventDefault(); startJam(); } else if (jam) { e.preventDefault(); stopJam(); }
  });
  window.DrumMidi.on(onMidi);

  function stopAll() { stopPlay(); cancelPractice(); }
  function onShow() { if (phase === 'idle' && !els.log.children.length) startScreen(); else renderSide(); }
  window.DrumJam = { onShow, stop: () => { stopPlay(); }, _state: () => ({ phase, session, jam, practice }), _review: (hits, opts) => review(hits, [], opts), _talk: () => talk };
})();
