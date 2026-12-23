// AI coach on the Record tab:
//   1. "What I heard": your take written out as a pattern, bar by bar (js/summary.js, no AI).
//   2. Chat about the take with the AI (Gemini or Claude, see js/ai.js), which reads that same summary.
//   3. "Build on this": the AI suggests small variations of YOUR pattern, shown
//      before/after on the grid, which you can hear, play along with and save.
// The API key is entered in Coach settings and kept only in this browser.
(function () {
  'use strict';
  const S = window.DrumSummary;
  const G = window.DrumGrooves;
  const A = window.DrumAudio;
  const $ = s => document.querySelector(s);
  const els = {
    root: $('#coach'), core: $('#coach-core'), coreNote: $('#coach-core-note'), text: $('#coach-text'), playCore: $('#coach-play-core'),
    settingsBtn: $('#coach-settings-btn'), settings: $('#coach-settings'), key: $('#coach-key'), keySave: $('#coach-key-save'),
    provider: $('#coach-provider'), model: $('#coach-model'), modelRow: $('#coach-model-row'), keyHelp: $('#coach-key-help'), who: $('#coach-who'),
    keyClear: $('#coach-key-clear'), keyStatus: $('#coach-key-status'), noKey: $('#coach-nokey'),
    log: $('#chat-log'), form: $('#chat-form'), input: $('#chat-input'), send: $('#chat-send'), quick: $('#chat-quick'), clear: $('#chat-clear'),
    buildBtn: $('#coach-build'), focus: $('#coach-focus'), vars: $('#variations'), buildStatus: $('#coach-build-status'),
  };

  const STORE = 'drumcoach.coach.v1';

  let take = null, summary = null, busy = false;
  let loop = null; // looped playback of a pattern

  // ---------- storage: chat + variations per take ----------
  function loadAll() { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { return {}; } }
  function data() {
    const all = loadAll();
    const d = all[take.id] || { chat: [], variations: [], pending: '' };
    // Suggestions saved before "keep every part you played" get the missing parts put back once.
    let changed = false;
    const fix = v => { if (v && v.groove && !v.checked) { restoreParts(v, []); changed = true; } };
    d.variations.forEach(fix);
    d.chat.forEach(m => (m.grooves || []).forEach(fix));
    if (changed) { all[take.id] = d; try { localStorage.setItem(STORE, JSON.stringify(all)); } catch (e) { /* full */ } }
    return d;
  }
  function save(d) {
    const all = loadAll(); all[take.id] = d;
    try { localStorage.setItem(STORE, JSON.stringify(all)); }
    catch (e) { // storage full: drop the oldest takes' coach data
      const ids = Object.keys(all).filter(id => id !== take.id);
      ids.slice(0, Math.ceil(ids.length / 2)).forEach(id => delete all[id]);
      localStorage.setItem(STORE, JSON.stringify(all));
    }
  }

  const AI = window.DrumAI;
  const textOf = m => (m.role === 'user' ? (m.shown != null ? m.shown : m.texts.join('\n')) : m.text || '');

  const ROLE = `You are a friendly, expert drum teacher built into a practice app. Your student is an intermediate drummer on an electronic kit (Millenium MPS-850). Their goal is to broaden their styles, especially syncopated hi-hat patterns, which they find hard to understand and play. You coach by reacting to what they actually played and building on it, not by following a curriculum.

What you get: a transcription of one take, made by the app from the kit's MIDI (timing and velocity only; you can't hear it). It shows the player's core pattern and each bar in a step notation, plus timing against the click and loudness. Things to know about the data:
- Steps were snapped to a grid that follows the player's tempo, so a rushed note is still shown on the beat it was meant for, with its timing listed separately.
- "Snare rim" means rimshots. This player plays most backbeats as rimshots on purpose.
- A partial last bar is usually just the hit that ended the take.
- Timing is already corrected for the laptop's latency. Within ±10 ms is tight, beyond ±25 ms is clearly off.
- Some notes may be misread (e.g. a flam split in two). If something looks odd, say so instead of building on it.

How to talk: conversational and encouraging but honest, like a good teacher in the room. Be specific: name the bar and the count ("bar 3, the & of 2"). Give one or two things to focus on, not a list of everything. When useful, suggest a concrete exercise with a tempo. When you show a pattern, use the app's notation, one character per step grouped by beat, e.g. "Hi-hat x.x. x.x. x.x. x.x.". Keep answers short (usually under 150 words) unless the player asks for more. Plain text; a short list or **bold** is fine. Only use facts from the transcription; if it can't answer a question (sound, feel, technique you can't see), say so and suggest how the player could check.

Reference grooves: with a request for a groove or variation, the app may attach REFERENCE GROOVES (R1, R2, ...): real grooves played by professional drummers, from Google's Groove MIDI Dataset, picked because they're close to the player's pattern and to what they asked for. Each has the dataset's style label (not always accurate), the feel the app measured (straight or swung), tempo and tracks in the app's notation. Use them as inspiration and as evidence of how real drummers play a style, not as a menu: still build your variation on the player's own pattern, and borrow ideas (a ride pattern, a hi-hat placement, a kick figure, ghost notes) from the references where they fit. Say which reference an idea came from (e.g. "the skip on the ride comes from R2"), and set "inspiredBy" in the groove block to that reference. The app shows the references with play buttons, so you can suggest listening to one. If none of them fits the request, say so briefly and use your own knowledge.

Writing grooves: when the player asks you to create, write, show or vary a groove (e.g. "give me a jazz-inspired syncopated hi-hat variation"), put each groove in a fenced block like this, and the app draws it on a grid they can play, hear and play along with:
\`\`\`groove
{"name": "Short name", "change": "What changed from their pattern, by count.", "why": "What it teaches.", "practice": "How to practise it.", "stepsPerBeat": 4, "bars": 1, "practiceBpm": 80, "inspiredBy": "R2", "tracks": {"hihat": "x.x.x.x.x.x.x.x.", "snare_rim": "....x.......x...", "kick": "x.......x.x....."}}
\`\`\`
Rules for groove blocks: valid JSON on one line. stepsPerBeat is 2 (8ths), 3 (triplets, e.g. swing or jazz feel) or 4 (16ths); bars is 1 or 2; 4/4 time. Each track string has exactly stepsPerBeat × 4 × bars characters, no spaces: x hit, X accent, g ghost, . rest; only "hihat" may also use o (open), O (accented open) or h (half-open). Track names: hihat, hh_pedal, snare, snare_rim, kick, tom1, tom2, tom4, crash1, crash2, ride. Build on their own core pattern: keep EVERY part they played (each track, including kick, rim notes and ghost notes) and change only what the request needs, unless they explicitly ask to drop or replace a part; if they do, list the dropped track names in "dropped" (e.g. "dropped": ["kick"]). Keep their sounds (rimshots stay on snare_rim). If you change the grid (e.g. to triplets for swing), move their notes onto the new grid (straight & becomes the triplet "let") rather than leaving them out. The change, why and practice text must describe exactly the notes in the block. "inspiredBy" is the reference it borrows from, or "" if none. Give at most 3 grooves per answer. Around the block, write a sentence or two about what to listen for; don't repeat the pattern in text, the app shows it.`;

  function system() {
    return [ROLE, 'THE TAKE YOU ARE DISCUSSING:\n\n' + summary.text + `\n\nCORE PATTERN AS GROOVE TRACKS (${summary.groove.stepsPerBeat} steps per beat, 1 bar): ${JSON.stringify(summary.groove.tracks)}`];
  }

  // ---------- 1. What I heard ----------
  function show(t, result) {
    stopLoop();
    take = t;
    summary = t && result ? S.build(t, result) : null;
    els.root.hidden = !summary;
    if (!summary) return;
    els.core.innerHTML = S.gridHTML(summary.groove);
    const f = summary.full.length, same = summary.full.filter(b => b.matchesCore).length;
    els.coreNote.textContent = `Your core pattern: each note you played in at least half of the ${f} full bar${f === 1 ? '' : 's'} (${same} of ${f} bar${f === 1 ? '' : 's'} match it exactly). Read as ${summary.analysis.gridLabel}.`;
    els.text.textContent = summary.text;
    renderKeyState(); renderChat(); renderVariations();
  }

  // ---------- settings ----------
  const KEY_HELP = {
    gemini: 'Paste a Gemini API key from <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> (Create API key). Usage counts against that Google account.',
    claude: 'Paste an API key from <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a> (billed to that account, separately from claude.ai).',
  };
  function renderKeyState() {
    const p = AI.provider(), k = AI.key();
    const list = AI.geminiModels().slice();
    if (!list.some(m => m.id === AI.settings.geminiModel)) list.unshift({ id: AI.settings.geminiModel, label: AI.settings.geminiModel });
    els.model.innerHTML = list.map((m, i) => `<option value="${esc(m.id)}">${esc(m.label)}${AI.settings.geminiList && i === 0 ? ' (best answers)' : ''}</option>`).join('');
    els.provider.value = p; els.model.value = AI.settings.geminiModel; els.modelRow.hidden = p !== 'gemini';
    els.keyHelp.innerHTML = KEY_HELP[p] + ' The key is kept only in this browser on this Mac.';
    els.noKey.hidden = !!k;
    els.who.textContent = k ? `Coach: ${AI.label()}` : '';
    els.keyStatus.textContent = k ? `${p === 'gemini' ? 'Gemini' : 'Anthropic'} key saved in this browser (ends …${k.slice(-4)}).` : `No ${p === 'gemini' ? 'Gemini' : 'Anthropic'} key saved yet.`;
    els.send.disabled = !k || busy; els.buildBtn.disabled = !k || busy;
  }
  els.settingsBtn.addEventListener('click', () => {
    els.settings.hidden = !els.settings.hidden;
    if (!els.settings.hidden && AI.provider() === 'gemini') AI.refreshGeminiModels().then(renderKeyState);
  });
  els.provider.addEventListener('change', () => { AI.set({ provider: els.provider.value }); renderKeyState(); });
  els.model.addEventListener('change', () => { AI.set({ geminiModel: els.model.value }); renderKeyState(); });
  els.keySave.addEventListener('click', () => {
    const k = els.key.value.trim();
    if (!k) return;
    AI.setKey(AI.provider(), k); els.key.value = ''; renderKeyState(); els.settings.hidden = true;
  });
  els.keyClear.addEventListener('click', () => { AI.setKey(AI.provider(), ''); renderKeyState(); });
  els.key.addEventListener('keydown', e => e.stopPropagation());

  // ---------- 2. Chat ----------
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // Light formatting: **bold**, `code`, bullet lines, paragraphs; patterns stay monospaced.
  function fmt(text) {
    const lines = esc(text).split('\n');
    let html = '', list = false;
    lines.forEach(l => {
      let x = l.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
      x = x.replace(/((?:[xXgoOh.]{2,6} ){2,}[xXgoOh.]{2,6})/g, '<code>$1</code>');
      const m = x.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)/);
      if (m) { if (!list) { html += '<ul>'; list = true; } html += `<li>${m[1]}</li>`; return; }
      if (list) { html += '</ul>'; list = false; }
      html += x.trim() ? `<p>${x}</p>` : '';
    });
    return html + (list ? '</ul>' : '');
  }
  function renderChat(streaming) {
    const d = data();
    const items = d.chat.map((m, mi) => {
      if (m.role === 'user') return `<div class="msg user">${fmt(textOf(m))}</div>`;
      let j = 0;
      const parts = textOf(m).split(/```groove\s*[\s\S]*?```/);
      const html = parts.map((p, k) => fmt(p) + (k < parts.length - 1 ? grooveSlot(m, mi, j++) : '')).join('');
      const refs = (d.chat[mi - 1] || {}).refs;
      return `<div class="msg coach${(m.grooves && m.grooves.length) || refs ? ' wide' : ''}">${html || '<p class="muted">(no answer)</p>'}${m.note ? `<p class="muted small">${esc(m.note)}</p>` : ''}${refsHTML(refs, mi)}</div>`;
    });
    if (streaming != null) {
      // Hide a groove block while it's still being written.
      const shown = streaming.replace(/```groove[\s\S]*?(```|$)/g, (x, end) => (end ? '\n[groove]\n' : '\n[writing a groove…]\n'));
      items.push(`<div class="msg coach streaming">${shown ? fmt(shown) : '<p class="muted">Thinking…</p>'}</div>`);
    }
    els.log.innerHTML = items.join('') || '<p class="muted small">Ask anything about this take: what was weak, why a bar felt off, what to practise next.</p>';
    els.log.scrollTop = els.log.scrollHeight;
    els.clear.hidden = !d.chat.length;
  }
  function grooveSlot(m, mi, j) {
    const v = (m.grooves || [])[j];
    if (!v || v.error) return `<p class="small warn">This groove didn't come back in a playable form${v && v.error ? ` (${esc(v.error)})` : ''}. Ask the coach to write it again.</p>`;
    return cardHTML(v, `chat:${mi}:${j}`, false);
  }
  function setBusy(b) { busy = b; renderKeyState(); els.input.disabled = b; }

  async function ask(question) {
    if (busy || !question.trim()) return;
    if (!AI.hasKey()) { els.settings.hidden = false; return; }
    setBusy(true);
    const d = data();
    // Variations suggested since the last message ride along with this one, so the chat knows about them.
    const texts = [];
    if (d.pending) texts.push(d.pending);
    // A request for a groove brings reference grooves from the library along with it.
    let refs = [];
    if (GROOVE_REQUEST.test(question) && window.DrumLibrary) {
      refs = await window.DrumLibrary.find(summary.groove, question, take.bpm, 4);
      if (refs.length) texts.push(refText(refs));
    }
    texts.push(question.trim());
    d.chat.push({ role: 'user', texts, shown: question.trim(), refs: refs.length ? refs : undefined });
    d.pending = '';
    save(d); stopLoop(); renderChat('');
    try {
      const r = await AI.chat(system(), d.chat, live => renderChat(live));
      const grooves = groovesIn(r.text, refs);
      const d2 = data(); d2.chat.push({ role: 'assistant', text: r.text, raw: r.raw, note: r.note || undefined, grooves: grooves.length ? grooves : undefined }); save(d2);
    } catch (err) {
      // Take the unanswered question back off so the conversation stays valid.
      const d2 = data(); d2.chat.pop(); if (texts.length > 1) d2.pending = texts[0]; save(d2);
      els.input.value = question;
      renderChat(); els.log.insertAdjacentHTML('beforeend', `<div class="msg error">${esc(errorText(err))}</div>`);
      setBusy(false); return;
    }
    setBusy(false); renderChat();
  }
  const GROOVE_REQUEST = /variation|groove|pattern|beat|rhythm|style|feel|swing|shuffle|syncopat|jazz|funk|soul|hip.?hop|rock|latin|reggae|afro|gospel|country|blues|samba|bossa|ride|hi.?hat|kick|ghost|fill|create|make|write|give me|show me|suggest|inspired|like a|sound/i;
  const refText = refs => `[REFERENCE GROOVES the app picked from the Groove MIDI Dataset for this request (inspiration, not a menu):\n${window.DrumLibrary.describe(refs)}]`;
  const errorText = err => (err instanceof AI.CoachError ? err.message : 'Something went wrong: ' + (err && err.message ? err.message : err));
  els.form.addEventListener('submit', e => {
    e.preventDefault();
    const q = els.input.value; els.input.value = ''; ask(q);
  });
  els.input.addEventListener('keydown', e => {
    e.stopPropagation(); // keep the space bar from starting a recording while typing
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); els.form.requestSubmit(); }
  });
  els.focus.addEventListener('keydown', e => e.stopPropagation());
  els.quick.addEventListener('click', e => { const b = e.target.closest('[data-q]'); if (b) ask(b.dataset.q); });
  els.clear.addEventListener('click', () => { const d = data(); d.chat = []; d.pending = ''; save(d); renderChat(); });

  // ---------- 3. Build on this ----------
  const STEP_TRACKS = ['hihat', 'hh_pedal', 'snare', 'snare_rim', 'kick', 'tom1', 'tom2', 'tom4', 'crash1', 'crash2', 'ride'];
  const SCHEMA = {
    type: 'object', additionalProperties: false, required: ['variations'],
    properties: {
      variations: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false,
          required: ['name', 'change', 'why', 'practice', 'stepsPerBeat', 'bars', 'practiceBpm', 'tracks', 'dropped', 'inspiredBy'],
          properties: {
            name: { type: 'string', description: 'Short name, 2-5 words.' },
            inspiredBy: { type: 'string', description: 'The reference groove (R1, R2, ...) an idea came from, or "" if none.' },
            dropped: { type: 'array', items: { type: 'string' }, description: 'Tracks of the player\'s pattern deliberately left out. Usually empty.' },
            change: { type: 'string', description: 'Exactly what changed from the player\'s pattern, by count. One or two sentences.' },
            why: { type: 'string', description: 'What it teaches and how it builds on this take. One or two sentences.' },
            practice: { type: 'string', description: 'How to practise it: what to listen for, how to build up. One or two sentences.' },
            stepsPerBeat: { type: 'integer', enum: [2, 3, 4] },
            bars: { type: 'integer', enum: [1, 2] },
            practiceBpm: { type: 'integer' },
            tracks: {
              type: 'object', additionalProperties: false, required: [],
              properties: Object.fromEntries(STEP_TRACKS.map(t => [t, { type: 'string' }])),
            },
          },
        },
      },
    },
  };

  // Stretch a pattern to a finer grid (8ths to 16ths) and/or repeat it, for before/after.
  // Move a pattern onto another grid (8ths to 16ths, or straight to triplets) and/or repeat it,
  // so it can be compared with a variation step by step. Going to triplets, a straight
  // "&" lands on the triplet "let" (how a swung 8th is played); "e" lands on "trip".
  const STRENGTH = { X: 4, O: 4, x: 3, o: 3, h: 2, g: 1 };
  function reshape(g, spb, bars) {
    if (g.stepsPerBeat === spb && g.bars === bars) return g;
    const from = g.stepsPerBeat, n = spb * g.beatsPerBar * bars;
    const tracks = {};
    Object.entries(g.tracks).forEach(([t, str]) => {
      const src = G.clean(str), out = Array(n).fill('.');
      for (let rep = 0; rep < bars / g.bars; rep++) {
        src.split('').forEach((c, i) => {
          if (c === '.' || c === '-') return;
          const beat = Math.floor(i / from), frac = (i % from) / from;
          let k;
          if (spb === 3 && Math.abs(frac - 0.5) < 1e-6) k = 2;
          else k = Math.min(spb - 1, Math.round(frac * spb));
          const j = rep * src.length * spb / from + beat * spb + k;
          if ((STRENGTH[c] || 0) > (STRENGTH[out[j]] || 0)) out[j] = c;
        });
      }
      tracks[t] = out.join('');
    });
    return Object.assign({}, g, { stepsPerBeat: spb, bars, tracks });
  }

  async function build() {
    if (busy) return;
    if (!AI.hasKey()) { els.settings.hidden = false; return; }
    setBusy(true);
    els.buildStatus.textContent = 'The coach is working out variations of your pattern (this can take up to a minute)…';
    const d = data();
    const focus = els.focus.value.trim();
    const chatSoFar = d.chat.slice(-6).map(m => `${m.role === 'user' ? 'Player' : 'Coach'}: ${textOf(m)}`).join('\n');
    const core = summary.groove;
    const refs = window.DrumLibrary ? await window.DrumLibrary.find(core, [focus, d.chat.filter(m => m.role === 'user').slice(-3).map(textOf).join(' ')].join(' '), take.bpm, 4) : [];
    const prompt = `Suggest 3 variations that build on the player's own core pattern from this take, so they can try them right away.

Their core pattern as groove tracks (${core.stepsPerBeat} steps per beat, 1 bar of 4/4):
${JSON.stringify(core.tracks)}
${focus ? `\nThe player wants to work on: ${focus}\n` : ''}${refs.length ? `\nREFERENCE GROOVES from real drummers (Groove MIDI Dataset), close to the player's pattern and request. Borrow ideas where they fit and name the one you used in inspiredBy (or "" if none):\n${window.DrumLibrary.describe(refs)}\n` : ''}${chatSoFar ? `\nRecent chat with the player:\n${chatSoFar}\n` : ''}
Rules:
- Start from their pattern. Each variation changes only one or two things, so it still feels like what they played. Order them from easiest to hardest.
- At least two of the 3 variations must borrow a concrete idea from one of the REFERENCE GROOVES (if any are given) and name it in inspiredBy ("R1", "R2", ...), saying in why what was borrowed. Still build on the player's pattern.
- Lean towards their goal (syncopated hi-hats) unless they asked for something else: e.g. move a hi-hat onto an "e" or "a", open the hi-hat on an off-beat, accent the off-beats, add a ghost note or a syncopated kick.
- If the take shows a clear weakness (timing, dynamics), let one variation help with it.
- Keep their sounds: rimshots stay on "snare_rim" if that's what they played.
- Notation per step: x hit, X accent, g ghost, . rest; on hihat also o open, O accented open, h half-open. Only hihat may use o, O or h.
- Each track string has exactly stepsPerBeat × 4 × bars characters, no spaces. Use stepsPerBeat 4 (16ths) when the change needs 16th notes, even if the player used 8ths; spell out the whole pattern at that resolution.
- Keep every part the player played (each of their tracks, with their ghost notes and rim notes) unless the variation is specifically about changing it. If you change the grid, move their notes onto it.
- The change, why and practice text must describe exactly the notes in the tracks.
- practiceBpm: a tempo they can play it cleanly at first (at or below ${take.bpm}).`;
    try {
      const parsed = await AI.json(system(), prompt, SCHEMA);
      const made = [], bad = [];
      (parsed.variations || []).forEach((v, i) => {
        const r = makeVariation(v, i, focus, refs);
        if (r.error) bad.push(r.error); else made.push(r);
      });
      if (!made.length) throw new AI.CoachError('The suggestions didn\'t come back in a playable form. Try again.' + (bad.length ? ` (${bad[0]})` : ''));
      const d2 = data();
      d2.variations = made.concat(d2.variations).slice(0, 9);
      d2.buildRefs = refs;
      // Tell the chat about them with the next message.
      d2.pending = `[The app's "Build on this" button just showed me these variations of my pattern:\n${made.map(v => `- ${v.groove.name}: ${v.change} Tracks: ${JSON.stringify(v.groove.tracks)} (${v.groove.stepsPerBeat} steps per beat)`).join('\n')}]`;
      save(d2);
      const notes = [];
      if (bad.length) notes.push(`${bad.length} came back unplayable and were left out`);
      if (!refs.length) notes.push('the reference groove library didn\'t load, so these use the coach\'s own knowledge only');
      else if (!made.some(v => v.ref)) notes.push('the coach didn\'t borrow from any of the real grooves this time');
      els.buildStatus.textContent = notes.length ? `${made.length} new variation${made.length === 1 ? '' : 's'} at the top (${notes.join('; ')}).` : `${made.length} new variations at the top.`;
    } catch (err) {
      els.buildStatus.textContent = err instanceof Error && err.message ? err.message : errorText(err);
    }
    setBusy(false); renderVariations();
  }
  els.buildBtn.addEventListener('click', build);

  // A suggested groove (from "Build on this" or from the chat) checked and made playable.
  function makeVariation(v, i, focus, refs) {
    v = v || {};
    const refId = String(v.inspiredBy || '').match(/R\s*(\d+)/i);
    const ref = refId && refs ? refs.find(r => r.ref === 'R' + refId[1]) : null;
    const tracks = Object.fromEntries(Object.entries(v.tracks || {}).filter(([, s]) => typeof s === 'string' && /[^.\s-]/.test(s)).map(([t, s]) => [t, s.replace(/\s|\|/g, '')]));
    const g = G.normalise({
      id: `coach-${take.id}-${Date.now()}-${i}`, name: v.name || 'Variation', style: 'Built on your take', bpm: Number(v.practiceBpm) || take.bpm,
      beatsPerBar: 4, stepsPerBeat: Number(v.stepsPerBeat) || 4, bars: Number(v.bars) || 1, level: 0, focus: v.change || '', tracks,
    });
    const errs = Object.keys(tracks).length ? G.validate(g) : ['no tracks'];
    if (errs.length) return { error: `${g.name}: ${errs[0]}` };
    const out = { groove: g, change: v.change || '', why: v.why || '', practice: v.practice || '', focus: focus || '', ref: ref || undefined };
    restoreParts(out, Array.isArray(v.dropped) ? v.dropped : []);
    return out;
  }
  // Any part of the player's own pattern the coach left out (without saying so) is put back.
  function restoreParts(v, droppedList) {
    const g = v.groove, dropped = new Set(droppedList);
    const mine = reshape(summary.groove, g.stepsPerBeat, g.bars);
    v.kept = v.kept || [];
    Object.entries(mine.tracks).forEach(([t, str]) => {
      if (!g.tracks[t] && !dropped.has(t)) { g.tracks[t] = str; v.kept.push(S.TRACK_NAME[t].toLowerCase()); }
    });
    v.checked = true;
  }
  // Groove blocks in a chat answer.
  const GROOVE_BLOCK = /```groove\s*([\s\S]*?)```/g;
  function groovesIn(text, refs) {
    const out = [];
    let m, i = 0;
    while ((m = GROOVE_BLOCK.exec(text))) {
      let v = null;
      try { v = JSON.parse(m[1].trim()); } catch (e) { out.push({ error: 'a groove came back garbled' }); continue; }
      out.push(makeVariation(v, i++, '', refs));
    }
    GROOVE_BLOCK.lastIndex = 0;
    return out;
  }

  function cardHTML(v, src, removable) {
      const g = v.groove;
      const before = reshape(summary.groove, g.stepsPerBeat, g.bars);
      return `<div class="var-card" data-src="${src}">
        <div class="var-head"><h4>${esc(g.name)}</h4><span class="muted small">${g.stepsPerBeat === 4 ? '16ths' : g.stepsPerBeat === 3 ? 'triplets' : '8ths'}${g.bars > 1 ? ` · ${g.bars} bars` : ''} · start at ${g.bpm} BPM</span></div>
        ${v.change ? `<p><strong>Change:</strong> ${esc(v.change)}</p>` : ''}
        ${v.kept && v.kept.length ? `<p class="small muted">The coach left out your ${esc(v.kept.join(' and '))}, so I put ${v.kept.length > 1 ? 'them' : 'it'} back as you played ${v.kept.length > 1 ? 'them' : 'it'}.</p>` : ''}
        ${v.why ? `<p class="muted">${esc(v.why)}</p>` : ''}
        ${v.ref ? `<p class="small ref-line">Inspired by <strong>${esc(v.ref.ref)}</strong>: a real ${esc(v.ref.style)} groove (${esc(v.ref.feel)}, ${v.ref.bpm} BPM) from the Groove MIDI Dataset. See it under <em>Reference</em>.</p>` : ''}
        <div class="var-view">
          <div class="seg"><button class="seg-btn active" data-view="after">${v.isRef ? 'Reference' : 'Variation'}</button><button class="seg-btn" data-view="before">Yours</button>${v.ref ? '<button class="seg-btn" data-view="ref">Reference</button>' : ''}</div>
          <span class="key small"><span class="cellkey added"></span>added <span class="cellkey changed"></span>changed <span class="cellkey removed"></span>removed</span>
        </div>
        <div class="ggrid var-grid" data-after>${S.gridHTML(g, { base: before })}</div>
        ${v.ref ? `<div class="ggrid var-grid" data-refgrid hidden>${S.gridHTML(window.DrumLibrary.asGroove(v.ref))}</div>` : ''}
        <div class="ggrid var-grid" data-before hidden>${before ? (g.stepsPerBeat % summary.groove.stepsPerBeat ? `<p class="muted small">Yours, moved onto this ${g.stepsPerBeat === 3 ? 'triplet' : ''} grid so you can compare (a straight "&" becomes the "let"). ▶ Play yours plays it as you played it.</p>` : '') + S.gridHTML(before) : `<p class="muted small">Yours is in ${summary.groove.stepsPerBeat === 2 ? '8ths' : summary.groove.stepsPerBeat === 4 ? '16ths' : 'triplets'} and this is in ${g.stepsPerBeat === 3 ? 'triplets' : g.stepsPerBeat === 2 ? '8ths' : '16ths'}, so they can't be lined up step by step. Press ▶ Play yours to hear it.</p>${S.gridHTML(summary.groove)}`}</div>
        ${v.practice ? `<p class="small"><strong>Practise:</strong> ${esc(v.practice)}</p>` : ''}
        <div class="var-actions">
          <button class="play-btn" data-act="play">▶ Play ${v.isRef ? 'reference' : 'variation'}</button>
          <button data-act="play-mine">▶ Play yours</button>
          ${v.ref ? '<button data-act="play-ref">▶ Play reference</button>' : ''}
          <label class="small">Tempo <input type="number" class="var-bpm" min="30" max="260" value="${g.bpm}"> BPM</label>
          <label class="small"><input type="checkbox" class="var-click" checked> Click</label>
          <button class="primary" data-act="along">● Play along & record</button>
          <button class="small-btn" data-act="save">Save to Grooves</button>
          ${removable ? '<button class="small-btn" data-act="remove" title="Remove this suggestion">✕</button>' : ''}
        </div>
      </div>`;
  }
  // The real grooves handed to the coach, shown under its answer so you can hear them too.
  function refCard(r) {
    return { groove: window.DrumLibrary.asGroove(r), isRef: true,
      why: `${r.ref}: played by ${r.drummer} in Google's Groove MIDI Dataset · labelled "${r.style}" · measured ${r.feel === 'swung' ? `swung (ratio ${r.swingRatio})` : 'straight'} · ${Math.round(r.similarity * 100)}% like your pattern` };
  }
  function refsHTML(refs, mi) {
    if (!refs || !refs.length) return '';
    return `<details class="refs"><summary class="small">Real grooves the coach looked at (${refs.length})</summary>
      ${refs.map((r, j) => cardHTML(refCard(r), `ref:${mi}:${j}`, false)).join('')}</details>`;
  }
  function renderVariations() {
    const d = data();
    els.vars.innerHTML = (d.buildRefs && d.buildRefs.length ? refsHTML(d.buildRefs, 'b').replace('Real grooves the coach looked at', 'Real grooves the coach looked at for the newest suggestions') : '')
      + d.variations.map((v, i) => cardHTML(v, 'var:' + i, true)).join('');
  }

  function onCardClick(e) {
    const card = e.target.closest('.var-card');
    if (!card) return;
    const d = data();
    const src = card.dataset.src.split(':');
    let v;
    if (src[0] === 'var') v = d.variations[Number(src[1])];
    else if (src[0] === 'ref') {
      const list = src[1] === 'b' ? d.buildRefs : (d.chat[Number(src[1]) - 1] || {}).refs;
      const r = (list || [])[Number(src[2])]; v = r && refCard(r);
    }
    else v = ((d.chat[Number(src[1])] || {}).grooves || [])[Number(src[2])];
    const seg = e.target.closest('[data-view]');
    if (seg) {
      card.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('active', b === seg));
      card.querySelector('[data-after]').hidden = seg.dataset.view !== 'after';
      card.querySelector('[data-before]').hidden = seg.dataset.view !== 'before';
      const rg = card.querySelector('[data-refgrid]');
      if (rg) rg.hidden = seg.dataset.view !== 'ref';
      return;
    }
    const act = e.target.closest('[data-act]');
    if (!act || !v) return;
    const bpm = Math.max(30, Math.min(260, Number(card.querySelector('.var-bpm').value) || v.groove.bpm));
    const click = card.querySelector('.var-click').checked;
    if (act.dataset.act === 'play-ref' && v.ref) {
      const was = loop && loop.btn === act;
      stopLoop();
      if (was) return;
      card.querySelector('[data-view=ref]').click();
      const rg = window.DrumLibrary.asGroove(v.ref);
      startLoop(rg, rg.bpm, click, act, card.querySelector('[data-refgrid]'));
    } else if (act.dataset.act === 'play' || act.dataset.act === 'play-mine') {
      const was = loop && loop.btn === act;
      stopLoop();
      if (was) return;
      const mine = act.dataset.act === 'play-mine';
      // Yours always sounds as you played it; if the variation is on another kind of grid
      // (e.g. triplets), the grid shows yours moved onto it but playback stays straight.
      const sameKind = v.groove.stepsPerBeat % summary.groove.stepsPerBeat === 0;
      const g = mine ? (sameKind ? reshape(summary.groove, v.groove.stepsPerBeat, v.groove.bars) : summary.groove) : v.groove;
      if (mine) { card.querySelector('[data-view=before]').click(); } else { card.querySelector('[data-view=after]').click(); }
      startLoop(g, bpm, click, act, card.querySelector(mine ? '[data-before]' : '[data-after]'));
    } else if (act.dataset.act === 'along') {
      stopLoop();
      window.DrumRecorder.playAlong({ groove: v.groove, bpm, loops: 4, mute: Object.keys(v.groove.tracks) });
    } else if (act.dataset.act === 'save') {
      G.addUserGroove(Object.assign({}, v.groove, { bpm }));
      act.textContent = 'Saved'; act.disabled = true;
    } else if (act.dataset.act === 'remove') {
      stopLoop();
      d.variations.splice(Number(src[1]), 1); save(d); renderVariations();
    }
  }
  els.vars.addEventListener('click', onCardClick);
  els.log.addEventListener('click', onCardClick);
  els.playCore.addEventListener('click', () => {
    const was = loop && loop.btn === els.playCore;
    stopLoop();
    if (!was) startLoop(summary.groove, take.bpm, true, els.playCore, els.core);
  });

  // ---------- looped playback of a pattern ----------
  async function startLoop(g, bpm, withClick, btn, gridEl) {
    const ctx = await A.resume();
    const loopSec = (60 / bpm) * g.beatsPerBar * g.bars;
    loop = { g, bpm, loopSec, evs: G.events(g, { bpm, loops: 1 }), start: ctx.currentTime + 0.15, next: 0, kit: A.bus('kit'), clicks: A.bus('click'),
      stepSec: 60 / bpm / g.stepsPerBeat, withClick, btn, gridEl, label: btn.textContent };
    loop.timer = setInterval(schedule, 25); schedule();
    btn.textContent = '■ Stop'; btn.classList.add('playing');
    tick();
  }
  function schedule() {
    const ctx = A.get();
    while (loop.start + loop.next * loop.loopSec < ctx.currentTime + 0.25) {
      const t0 = loop.start + loop.next * loop.loopSec;
      loop.evs.forEach(e => A.play(e.zone, e.velocity, t0 + e.t / 1000, e.openness, loop.kit));
      if (loop.withClick) for (let b = 0; b < loop.g.beatsPerBar * loop.g.bars; b++) A.click(t0 + b * (60 / loop.bpm), b % loop.g.beatsPerBar === 0, loop.clicks);
      loop.next++;
    }
  }
  function tick() {
    if (!loop) return;
    const el = A.get().currentTime - loop.start;
    if (el >= 0) {
      // The grid may show the pattern on another grid (yours moved onto triplets): place by time.
      const n = loop.gridEl.querySelectorAll('.gcount[data-step]').length || Math.round(loop.loopSec / loop.stepSec);
      const step = Math.floor(((el % loop.loopSec) / loop.loopSec) * n);
      loop.gridEl.querySelectorAll('.now').forEach(x => x.classList.remove('now'));
      loop.gridEl.querySelectorAll(`[data-step="${step}"]`).forEach(x => x.classList.add('now'));
    }
    loop.raf = requestAnimationFrame(tick);
  }
  function stopLoop() {
    if (!loop) return;
    clearInterval(loop.timer); cancelAnimationFrame(loop.raf);
    loop.kit.disconnect(); loop.clicks.disconnect();
    loop.btn.textContent = loop.label; loop.btn.classList.remove('playing');
    loop.gridEl.querySelectorAll('.now').forEach(x => x.classList.remove('now'));
    loop = null;
  }

  window.DrumCoach = { show, stop: stopLoop, summary: () => summary, _ask: ask, _build: build };
  // The report may have shown a take before this file loaded.
  const cur = window.DrumReport && window.DrumReport.current();
  if (cur) show(cur.take, cur.result);
})();
