// AI coach on the Record tab:
//   1. "What I heard": your take written out as a pattern, bar by bar (js/summary.js, no AI).
//   2. Chat about the take with Claude, which reads that same summary.
//   3. "Build on this": Claude suggests small variations of YOUR pattern, shown
//      before/after on the grid, which you can hear, play along with and save.
// The Anthropic API key is entered in Coach settings and kept only in this browser.
(function () {
  'use strict';
  const S = window.DrumSummary;
  const G = window.DrumGrooves;
  const A = window.DrumAudio;
  const $ = s => document.querySelector(s);
  const els = {
    root: $('#coach'), core: $('#coach-core'), coreNote: $('#coach-core-note'), text: $('#coach-text'), playCore: $('#coach-play-core'),
    settingsBtn: $('#coach-settings-btn'), settings: $('#coach-settings'), key: $('#coach-key'), keySave: $('#coach-key-save'),
    keyClear: $('#coach-key-clear'), keyStatus: $('#coach-key-status'), noKey: $('#coach-nokey'),
    log: $('#chat-log'), form: $('#chat-form'), input: $('#chat-input'), send: $('#chat-send'), quick: $('#chat-quick'), clear: $('#chat-clear'),
    buildBtn: $('#coach-build'), focus: $('#coach-focus'), vars: $('#variations'), buildStatus: $('#coach-build-status'),
  };

  const MODEL = 'claude-opus-5-5';
  const KEY_STORE = 'drumcoach.apikey.v1';
  const STORE = 'drumcoach.coach.v1';

  let take = null, summary = null, busy = false;
  let loop = null; // looped playback of a pattern

  // ---------- storage: chat + variations per take ----------
  function loadAll() { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { return {}; } }
  function data() { const all = loadAll(); return all[take.id] || { chat: [], variations: [], pending: '' }; }
  function save(d) {
    const all = loadAll(); all[take.id] = d;
    try { localStorage.setItem(STORE, JSON.stringify(all)); }
    catch (e) { // storage full: drop the oldest takes' coach data
      const ids = Object.keys(all).filter(id => id !== take.id);
      ids.slice(0, Math.ceil(ids.length / 2)).forEach(id => delete all[id]);
      localStorage.setItem(STORE, JSON.stringify(all));
    }
  }

  // ---------- API ----------
  const apiKey = () => localStorage.getItem(KEY_STORE) || '';
  function client() {
    if (!window.Anthropic) throw new Error('The Anthropic library did not load (js/vendor/anthropic-sdk.js).');
    return new window.Anthropic({ apiKey: apiKey(), dangerouslyAllowBrowser: true, maxRetries: 2 });
  }
  function errorText(err) {
    const An = window.Anthropic;
    if (An && err instanceof An.AuthenticationError) return 'Your API key was rejected. Check it in Coach settings.';
    if (An && err instanceof An.PermissionDeniedError) return 'This API key isn\'t allowed to use the model. Check your Console account.';
    if (An && err instanceof An.RateLimitError) return 'Too many requests right now. Wait a minute and try again.';
    if (An && err instanceof An.APIConnectionError) return 'Couldn\'t reach Anthropic. Check your internet connection.';
    if (An && err instanceof An.APIError) {
      const m = (err.error && err.error.error && err.error.error.message) || err.message || '';
      if (/credit balance/i.test(m)) return 'Your Anthropic account is out of credit. Add some under Billing at console.anthropic.com.';
      return `The coach hit an error (${err.status || 'API'}): ${m}`;
    }
    return 'Something went wrong: ' + (err && err.message ? err.message : err);
  }
  // Common request settings. Server-side fallbacks: if the model declines a
  // request, the API retries it on a fallback model in the same call.
  const base = () => ({
    model: MODEL,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    cache_control: { type: 'ephemeral' },
  });

  // Blocks of an assistant reply, kept exactly as returned so the next turn can send them back.
  // After a fallback mid-answer, thinking blocks from before the switch are left out (API rule).
  function replayable(content) {
    const lastFb = content.map(b => b.type).lastIndexOf('fallback');
    return content.filter((b, i) => !(i < lastFb && ['thinking', 'redacted_thinking', 'tool_use'].includes(b.type)));
  }
  const textOf = content => (Array.isArray(content) ? content.filter(b => b.type === 'text').map(b => b.text).join('') : String(content || ''));

  const ROLE = `You are a friendly, expert drum teacher built into a practice app. Your student is an intermediate drummer on an electronic kit (Millenium MPS-850). Their goal is to broaden their styles, especially syncopated hi-hat patterns, which they find hard to understand and play. You coach by reacting to what they actually played and building on it, not by following a curriculum.

What you get: a transcription of one take, made by the app from the kit's MIDI (timing and velocity only; you can't hear it). It shows the player's core pattern and each bar in a step notation, plus timing against the click and loudness. Things to know about the data:
- Steps were snapped to a grid that follows the player's tempo, so a rushed note is still shown on the beat it was meant for, with its timing listed separately.
- "Snare rim" means rimshots. This player plays most backbeats as rimshots on purpose.
- A partial last bar is usually just the hit that ended the take.
- Timing is already corrected for the laptop's latency. Within ±10 ms is tight, beyond ±25 ms is clearly off.
- Some notes may be misread (e.g. a flam split in two). If something looks odd, say so instead of building on it.

How to talk: conversational and encouraging but honest, like a good teacher in the room. Be specific: name the bar and the count ("bar 3, the & of 2"). Give one or two things to focus on, not a list of everything. When useful, suggest a concrete exercise with a tempo. When you show a pattern, use the app's notation, one character per step grouped by beat, e.g. "Hi-hat x.x. x.x. x.x. x.x.". Keep answers short (usually under 150 words) unless the player asks for more. Plain text; a short list or **bold** is fine. Only use facts from the transcription; if it can't answer a question (sound, feel, technique you can't see), say so and suggest how the player could check.`;

  function system() {
    return [{ type: 'text', text: ROLE }, { type: 'text', text: 'THE TAKE YOU ARE DISCUSSING:\n\n' + summary.text }];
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
  function renderKeyState() {
    const k = apiKey();
    els.noKey.hidden = !!k;
    els.keyStatus.textContent = k ? `Key saved in this browser (ends …${k.slice(-4)}).` : 'No key saved yet.';
    els.send.disabled = !k || busy; els.buildBtn.disabled = !k || busy;
  }
  els.settingsBtn.addEventListener('click', () => { els.settings.hidden = !els.settings.hidden; });
  els.keySave.addEventListener('click', () => {
    const k = els.key.value.trim();
    if (!k) return;
    localStorage.setItem(KEY_STORE, k); els.key.value = ''; renderKeyState(); els.settings.hidden = true;
  });
  els.keyClear.addEventListener('click', () => { localStorage.removeItem(KEY_STORE); renderKeyState(); });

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
    const items = d.chat.map(m => m.role === 'user'
      ? `<div class="msg user">${fmt(m.shown != null ? m.shown : textOf(m.content))}</div>`
      : `<div class="msg coach">${fmt(textOf(m.content)) || '<p class="muted">(no answer)</p>'}${m.note ? `<p class="muted small">${esc(m.note)}</p>` : ''}</div>`);
    if (streaming != null) items.push(`<div class="msg coach streaming">${streaming ? fmt(streaming) : '<p class="muted">Thinking…</p>'}</div>`);
    els.log.innerHTML = items.join('') || '<p class="muted small">Ask anything about this take: what was weak, why a bar felt off, what to practise next.</p>';
    els.log.scrollTop = els.log.scrollHeight;
    els.clear.hidden = !d.chat.length;
  }
  function setBusy(b) { busy = b; renderKeyState(); els.input.disabled = b; }

  async function ask(question) {
    if (busy || !question.trim()) return;
    if (!apiKey()) { els.settings.hidden = false; return; }
    const d = data();
    // Variations suggested since the last message ride along with this one, so the chat knows about them.
    const content = [];
    if (d.pending) content.push({ type: 'text', text: d.pending });
    content.push({ type: 'text', text: question.trim() });
    d.chat.push({ role: 'user', content, shown: question.trim() });
    d.pending = '';
    save(d); renderChat('');
    setBusy(true);
    let live = '';
    try {
      const stream = client().beta.messages.stream(Object.assign(base(), {
        max_tokens: 8000,
        output_config: { effort: 'medium' },
        system: system(),
        messages: d.chat.map(m => ({ role: m.role, content: m.content })),
      }));
      stream.on('text', delta => { live += delta; renderChat(live); });
      const msg = await stream.finalMessage();
      const reply = { role: 'assistant', content: replayable(msg.content) };
      if (msg.stop_reason === 'refusal') reply.note = 'The coach declined to answer this one. Try rephrasing the question.';
      else if (msg.stop_reason === 'max_tokens') reply.note = 'The answer was cut off because it got too long.';
      const d2 = data(); d2.chat.push(reply); save(d2);
    } catch (err) {
      // Take the unanswered question back off so the conversation stays valid.
      const d2 = data(); d2.chat.pop(); if (content.length > 1) d2.pending = content[0].text; save(d2);
      els.input.value = question;
      renderChat(); els.log.insertAdjacentHTML('beforeend', `<div class="msg error">${esc(errorText(err))}</div>`);
      setBusy(false); return;
    }
    setBusy(false); renderChat();
  }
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
          required: ['name', 'change', 'why', 'practice', 'stepsPerBeat', 'bars', 'practiceBpm', 'tracks'],
          properties: {
            name: { type: 'string', description: 'Short name, 2-5 words.' },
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
  function reshape(g, spb, bars) {
    if (g.stepsPerBeat === spb && g.bars === bars) return g;
    const k = spb / g.stepsPerBeat;
    if (k !== Math.floor(k)) return null;
    const tracks = {};
    Object.entries(g.tracks).forEach(([t, str]) => {
      const one = G.clean(str).split('').map(c => c + '.'.repeat(k - 1)).join('');
      tracks[t] = one.repeat(bars / g.bars);
    });
    return Object.assign({}, g, { stepsPerBeat: spb, bars, tracks });
  }

  async function build() {
    if (busy) return;
    if (!apiKey()) { els.settings.hidden = false; return; }
    setBusy(true);
    els.buildStatus.textContent = 'The coach is working out variations of your pattern (this can take up to a minute)…';
    const d = data();
    const focus = els.focus.value.trim();
    const chatSoFar = d.chat.slice(-6).map(m => `${m.role === 'user' ? 'Player' : 'Coach'}: ${m.role === 'user' ? (m.shown || textOf(m.content)) : textOf(m.content)}`).join('\n');
    const core = summary.groove;
    const prompt = `Suggest 3 variations that build on the player's own core pattern from this take, so they can try them right away.

Their core pattern as groove tracks (${core.stepsPerBeat} steps per beat, 1 bar of 4/4):
${JSON.stringify(core.tracks)}
${focus ? `\nThe player wants to work on: ${focus}\n` : ''}${chatSoFar ? `\nRecent chat with the player:\n${chatSoFar}\n` : ''}
Rules:
- Start from their pattern. Each variation changes only one or two things, so it still feels like what they played. Order them from easiest to hardest.
- Lean towards their goal (syncopated hi-hats) unless they asked for something else: e.g. move a hi-hat onto an "e" or "a", open the hi-hat on an off-beat, accent the off-beats, add a ghost note or a syncopated kick.
- If the take shows a clear weakness (timing, dynamics), let one variation help with it.
- Keep their sounds: rimshots stay on "snare_rim" if that's what they played.
- Notation per step: x hit, X accent, g ghost, . rest; on hihat also o open, O accented open, h half-open. Only hihat may use o, O or h.
- Each track string has exactly stepsPerBeat × 4 × bars characters, no spaces. Use stepsPerBeat 4 (16ths) when the change needs 16th notes, even if the player used 8ths; spell out the whole pattern at that resolution.
- Include every track that plays in the variation (usually the player's tracks).
- practiceBpm: a tempo they can play it cleanly at first (at or below ${take.bpm}).`;
    try {
      const msg = await client().beta.messages.create(Object.assign(base(), {
        max_tokens: 16000,
        output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
        system: system(),
        messages: [{ role: 'user', content: prompt }],
      }));
      if (msg.stop_reason === 'refusal') throw new Error('The coach declined this request. Try again.');
      if (msg.stop_reason === 'max_tokens') throw new Error('The answer was cut off. Try again.');
      const parsed = JSON.parse(textOf(msg.content));
      const made = [], bad = [];
      (parsed.variations || []).forEach((v, i) => {
        const tracks = Object.fromEntries(Object.entries(v.tracks || {}).filter(([, s]) => s && /[^.\s-]/.test(s)));
        const g = G.normalise({
          id: `coach-${take.id}-${Date.now()}-${i}`, name: v.name, style: 'Built on your take', bpm: v.practiceBpm || take.bpm,
          beatsPerBar: 4, stepsPerBeat: v.stepsPerBeat, bars: v.bars, level: 0, focus: v.change, tracks,
        });
        const errs = G.validate(g);
        if (errs.length) bad.push(`${v.name}: ${errs[0]}`);
        else made.push({ groove: g, change: v.change, why: v.why, practice: v.practice, focus });
      });
      if (!made.length) throw new Error('The suggestions didn\'t come back in a playable form. Try again.' + (bad.length ? ` (${bad[0]})` : ''));
      const d2 = data();
      d2.variations = made.concat(d2.variations).slice(0, 9);
      // Tell the chat about them with the next message.
      d2.pending = `[The app's "Build on this" button just showed me these variations of my pattern:\n${made.map(v => `- ${v.groove.name}: ${v.change} Tracks: ${JSON.stringify(v.groove.tracks)} (${v.groove.stepsPerBeat} steps per beat)`).join('\n')}]`;
      save(d2);
      els.buildStatus.textContent = bad.length ? `${made.length} variation${made.length === 1 ? '' : 's'} ready (${bad.length} came back unplayable and were left out).` : '';
    } catch (err) {
      els.buildStatus.textContent = err instanceof Error && !(window.Anthropic && err instanceof window.Anthropic.APIError) && !(window.Anthropic && err instanceof window.Anthropic.APIConnectionError)
        ? err.message : errorText(err);
    }
    setBusy(false); renderVariations();
  }
  els.buildBtn.addEventListener('click', build);

  function renderVariations() {
    const d = data();
    els.vars.innerHTML = d.variations.map((v, i) => {
      const g = v.groove;
      const before = reshape(summary.groove, g.stepsPerBeat, g.bars);
      return `<div class="var-card" data-i="${i}">
        <div class="var-head"><h4>${esc(g.name)}</h4><span class="muted small">${g.stepsPerBeat === 4 ? '16ths' : g.stepsPerBeat === 3 ? 'triplets' : '8ths'}${g.bars > 1 ? ' · 2 bars' : ''} · start at ${g.bpm} BPM</span></div>
        <p><strong>Change:</strong> ${esc(v.change)}</p>
        <p class="muted">${esc(v.why)}</p>
        <div class="var-view">
          <div class="seg"><button class="seg-btn active" data-view="after">Variation</button><button class="seg-btn" data-view="before">Yours</button></div>
          <span class="key small"><span class="cellkey added"></span>added <span class="cellkey changed"></span>changed <span class="cellkey removed"></span>removed</span>
        </div>
        <div class="ggrid var-grid" data-after>${S.gridHTML(g, { base: before })}</div>
        <div class="ggrid var-grid" data-before hidden>${before ? S.gridHTML(before) : ''}</div>
        <p class="small"><strong>Practise:</strong> ${esc(v.practice)}</p>
        <div class="var-actions">
          <button class="play-btn" data-act="play">▶ Play variation</button>
          <button data-act="play-mine">▶ Play yours</button>
          <label class="small">Tempo <input type="number" class="var-bpm" min="30" max="260" value="${g.bpm}"> BPM</label>
          <label class="small"><input type="checkbox" class="var-click" checked> Click</label>
          <button class="primary" data-act="along">● Play along & record</button>
          <button class="small-btn" data-act="save">Save to Grooves</button>
          <button class="small-btn" data-act="remove" title="Remove this suggestion">✕</button>
        </div>
      </div>`;
    }).join('');
  }

  els.vars.addEventListener('click', e => {
    const card = e.target.closest('.var-card');
    if (!card) return;
    const d = data();
    const v = d.variations[Number(card.dataset.i)];
    const seg = e.target.closest('[data-view]');
    if (seg) {
      card.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('active', b === seg));
      card.querySelector('[data-after]').hidden = seg.dataset.view !== 'after';
      card.querySelector('[data-before]').hidden = seg.dataset.view !== 'before';
      return;
    }
    const act = e.target.closest('[data-act]');
    if (!act || !v) return;
    const bpm = Math.max(30, Math.min(260, Number(card.querySelector('.var-bpm').value) || v.groove.bpm));
    const click = card.querySelector('.var-click').checked;
    if (act.dataset.act === 'play' || act.dataset.act === 'play-mine') {
      const was = loop && loop.btn === act;
      stopLoop();
      if (was) return;
      const mine = act.dataset.act === 'play-mine';
      const g = mine ? reshape(summary.groove, v.groove.stepsPerBeat, v.groove.bars) || summary.groove : v.groove;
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
      d.variations.splice(Number(card.dataset.i), 1); save(d); renderVariations();
    }
  });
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
      const step = Math.floor((el % loop.loopSec) / loop.stepSec);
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
