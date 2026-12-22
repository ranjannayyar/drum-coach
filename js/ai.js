// The AI behind the coach. Two providers with the same small interface:
//   chat(system, history, onText) -> { text, raw, note }   (streams the answer)
//   json(system, prompt, schema)  -> parsed object         (structured output)
// history items: { role: 'user', texts: [...] } or { role: 'assistant', text, raw: { provider, data } }.
// `raw` keeps the provider's own reply parts so they can be sent back unchanged next turn.
// Keys are kept only in this browser (localStorage).
(function () {
  'use strict';
  const PROVIDER_STORE = 'drumcoach.aiprovider.v1';
  const KEYS = { gemini: 'drumcoach.apikey.gemini.v1', claude: 'drumcoach.apikey.v1' };
  const GEMINI_MODELS = [
    { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon (best answers)' },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (faster, cheaper)' },
  ];
  const settings = Object.assign({ provider: 'gemini', geminiModel: 'gemini-4-carbon' },
    (() => { try { return JSON.parse(localStorage.getItem(PROVIDER_STORE) || '{}'); } catch (e) { return {}; } })());
  // Gemini 4 Argon was retired (Dec 2026); Google's replacement is Gemini 4 Carbon.
  if (settings.geminiModel === 'gemini-4-argon') settings.geminiModel = 'gemini-4-carbon';
  const saveSettings = () => localStorage.setItem(PROVIDER_STORE, JSON.stringify(settings));
  const key = (p = settings.provider) => localStorage.getItem(KEYS[p]) || '';

  class CoachError extends Error {}

  // ---------------- Gemini (Google AI Studio key) ----------------
  const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';

  function geminiContents(history) {
    return history.map(m => m.role === 'user'
      ? { role: 'user', parts: m.texts.map(text => ({ text })) }
      : { role: 'model', parts: m.raw && m.raw.provider === 'gemini' ? m.raw.data : [{ text: m.text || '' }] });
  }
  async function geminiError(res) {
    let msg = '', status = '';
    try { const j = await res.json(); msg = (j.error && j.error.message) || ''; status = (j.error && j.error.status) || ''; } catch (e) { /* not JSON */ }
    if (/API_KEY_INVALID|API key not valid/i.test(msg) || res.status === 401) return new CoachError('Your Gemini API key was rejected. Check it in Coach settings.');
    if (res.status === 429 || status === 'RESOURCE_EXHAUSTED') return new CoachError(`Gemini says you're over your quota or rate limit${settings.geminiModel !== 'gemini-3.8-flash' ? '. Wait a minute, or switch the model to Gemini 3.8 Flash in Coach settings' : '. Wait a minute and try again'}. (${msg})`);
    if (res.status === 404) return new CoachError(`Gemini couldn't find the model "${settings.geminiModel}", and couldn't list the models your key can use. Check your key in Coach settings.`);
    if (res.status === 403) return new CoachError(`This Gemini key isn't allowed to do that: ${msg}`);
    return new CoachError(`Gemini returned an error (${res.status}): ${msg}`);
  }
  function geminiBody(system, contents, extra) {
    return Object.assign({ systemInstruction: { parts: system.map(text => ({ text })) }, contents }, extra || {});
  }
  function geminiNote(finish, blocked) {
    if (blocked) return `Gemini blocked this request (${blocked}). Try rephrasing.`;
    if (finish === 'MAX_TOKENS') return 'The answer was cut off because it got too long.';
    if (finish && !['STOP', 'FINISH_REASON_UNSPECIFIED'].includes(finish)) return `Gemini stopped early (${finish}). Try rephrasing.`;
    return '';
  }
  async function geminiFetch(path, body, retried) {
    let res;
    try {
      res = await fetch(GEMINI_URL + encodeURIComponent(settings.geminiModel) + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key('gemini') }, body: JSON.stringify(body),
      });
    } catch (e) { throw new CoachError('Couldn\'t reach Gemini. Check your internet connection.'); }
    // Google retires model names now and then: ask it which models this key can use,
    // switch to the best one (of the same kind: best answers or fast) and try again.
    if (res.status === 404 && !retried) {
      const wasFast = /flash/i.test(settings.geminiModel);
      const list = await geminiModels().catch(() => []);
      const pick = (wasFast && list.find(m => m.kind === 'fast')) || list[0];
      if (pick && pick.id !== settings.geminiModel) { settings.geminiModel = pick.id; saveSettings(); return geminiFetch(path, body, true); }
    }
    if (!res.ok) throw await geminiError(res);
    return res;
  }
  // The Gemini models this key can use for chat, best first: newest version, then Pro before
  // Flash before Flash-Lite, then stable before preview. Kept in settings for the Coach settings list.
  async function geminiModels() {
    const out = [];
    let page = '';
    for (let k = 0; k < 5; k++) {
      const res = await fetch(GEMINI_URL.replace(/\/$/, '') + '?pageSize=1000' + (page ? '&pageToken=' + encodeURIComponent(page) : ''), { headers: { 'x-goog-api-key': key('gemini') } });
      if (!res.ok) throw await geminiError(res);
      const j = await res.json();
      (j.models || []).forEach(m => out.push(m));
      page = j.nextPageToken; if (!page) break;
    }
    const models = out.filter(m => (m.supportedGenerationMethods || []).includes('generateContent') && /^models\/gemini-/.test(m.name)
      && !/image|tts|audio|live|embed|vision|robotics|computer-use|nano|veo|imagen|banana/i.test(m.name + ' ' + (m.displayName || '')))
      .map(m => {
        const id = m.name.slice(7), v = (id.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1];
        const tier = /lite/i.test(id) ? 1 : /flash/i.test(id) ? 2 : /pro|ultra|argon|carbon/i.test(id) ? 3 : 0;
        return { id, label: m.displayName || id, version: v ? Number(v) : 0, tier, stable: !/preview|exp|latest/i.test(id), kind: tier === 2 ? 'fast' : tier === 3 ? 'best' : 'other' };
      })
      .sort((a, b) => b.version - a.version || b.tier - a.tier || b.stable - a.stable || a.id.localeCompare(b.id));
    if (models.length) { settings.geminiList = models.map(m => ({ id: m.id, label: m.label, kind: m.kind })); saveSettings(); }
    return models;
  }

  const gemini = {
    async chat(system, history, onText) {
      const res = await geminiFetch(':streamGenerateContent?alt=sse', geminiBody(system, geminiContents(history), { generationConfig: { maxOutputTokens: 8000 } }));
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = '', text = '', finish = '', blocked = '';
      const parts = [];
      const handle = line => {
        if (!line.startsWith('data:')) return;
        let j; try { j = JSON.parse(line.slice(5)); } catch (e) { return; }
        if (j.promptFeedback && j.promptFeedback.blockReason) blocked = j.promptFeedback.blockReason;
        const c = j.candidates && j.candidates[0];
        if (!c) return;
        if (c.finishReason) finish = c.finishReason;
        ((c.content && c.content.parts) || []).forEach(p => {
          parts.push(p); // kept as received, thought signatures included
          if (p.text && !p.thought) { text += p.text; onText(text); }
        });
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, i).trim()); buf = buf.slice(i + 1); }
      }
      handle(buf.trim());
      return { text, raw: { provider: 'gemini', data: parts.length ? parts : [{ text }] }, note: geminiNote(finish, blocked) };
    },
    async json(system, prompt, schema) {
      const res = await geminiFetch(':generateContent', geminiBody(system, [{ role: 'user', parts: [{ text: prompt }] }], {
        generationConfig: { maxOutputTokens: 16000, responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } },
      }));
      const j = await res.json();
      const c = j.candidates && j.candidates[0];
      const note = geminiNote(c && c.finishReason, j.promptFeedback && j.promptFeedback.blockReason);
      const out = c && c.content ? c.content.parts.filter(p => p.text && !p.thought).map(p => p.text).join('') : '';
      if (!out) throw new CoachError(note || 'Gemini returned an empty answer. Try again.');
      try { return JSON.parse(out); } catch (e) { throw new CoachError(note || 'Gemini\'s answer wasn\'t valid JSON. Try again.'); }
    },
  };

  // ---------------- Claude (Anthropic Console key) ----------------
  // Server-side fallbacks: if the model declines a request, the API retries it on a fallback model in the same call.
  const claudeBase = () => ({ model: 'claude-opus-5-5', betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', cache_control: { type: 'ephemeral' } });
  function claudeClient() {
    if (!window.Anthropic) throw new CoachError('The Anthropic library did not load (js/vendor/anthropic-sdk.js).');
    return new window.Anthropic({ apiKey: key('claude'), dangerouslyAllowBrowser: true, maxRetries: 2 });
  }
  // After a fallback mid-answer, thinking blocks from before the switch are left out (API rule).
  function replayable(content) {
    const lastFb = content.map(b => b.type).lastIndexOf('fallback');
    return content.filter((b, i) => !(i < lastFb && ['thinking', 'redacted_thinking', 'tool_use'].includes(b.type)));
  }
  const claudeText = content => content.filter(b => b.type === 'text').map(b => b.text).join('');
  function claudeError(err) {
    const An = window.Anthropic;
    if (err instanceof CoachError) return err;
    if (An && err instanceof An.AuthenticationError) return new CoachError('Your Anthropic API key was rejected. Check it in Coach settings.');
    if (An && err instanceof An.PermissionDeniedError) return new CoachError('This Anthropic key isn\'t allowed to use the model.');
    if (An && err instanceof An.RateLimitError) return new CoachError('Too many requests right now. Wait a minute and try again.');
    if (An && err instanceof An.APIConnectionError) return new CoachError('Couldn\'t reach Anthropic. Check your internet connection.');
    if (An && err instanceof An.APIError) {
      const m = (err.error && err.error.error && err.error.error.message) || err.message || '';
      if (/credit balance/i.test(m)) return new CoachError('Your Anthropic account is out of credit. Add some under Billing at console.anthropic.com.');
      return new CoachError(`Claude returned an error (${err.status || 'API'}): ${m}`);
    }
    return err;
  }
  const claude = {
    async chat(system, history, onText) {
      try {
        const stream = claudeClient().beta.messages.stream(Object.assign(claudeBase(), {
          max_tokens: 8000, output_config: { effort: 'medium' },
          system: system.map(text => ({ type: 'text', text })),
          messages: history.map(m => m.role === 'user'
            ? { role: 'user', content: m.texts.map(text => ({ type: 'text', text })) }
            : { role: 'assistant', content: m.raw && m.raw.provider === 'claude' ? m.raw.data : [{ type: 'text', text: m.text || '(no answer)' }] }),
        }));
        let text = '';
        stream.on('text', d => { text += d; onText(text); });
        const msg = await stream.finalMessage();
        const note = msg.stop_reason === 'refusal' ? 'The coach declined to answer this one. Try rephrasing the question.'
          : msg.stop_reason === 'max_tokens' ? 'The answer was cut off because it got too long.' : '';
        return { text: claudeText(msg.content), raw: { provider: 'claude', data: replayable(msg.content) }, note };
      } catch (err) { throw claudeError(err); }
    },
    async json(system, prompt, schema) {
      try {
        const msg = await claudeClient().beta.messages.create(Object.assign(claudeBase(), {
          max_tokens: 16000, output_config: { effort: 'high', format: { type: 'json_schema', schema } },
          system: system.map(text => ({ type: 'text', text })), messages: [{ role: 'user', content: prompt }],
        }));
        if (msg.stop_reason === 'refusal') throw new CoachError('The coach declined this request. Try again.');
        if (msg.stop_reason === 'max_tokens') throw new CoachError('The answer was cut off. Try again.');
        return JSON.parse(claudeText(msg.content));
      } catch (err) { throw claudeError(err); }
    },
  };

  const PROVIDERS = { gemini, claude };
  window.DrumAI = {
    settings, GEMINI_MODELS, CoachError,
    // The models Google says this key can use (asked when Coach settings open), else the built-in list.
    geminiModels: () => (settings.geminiList && settings.geminiList.length ? settings.geminiList : GEMINI_MODELS),
    refreshGeminiModels: () => (key('gemini') ? geminiModels().catch(() => []) : Promise.resolve([])),
    provider: () => settings.provider,
    label: () => (settings.provider === 'claude' ? 'Claude Opus 5.5' : (GEMINI_MODELS.concat(settings.geminiList || []).find(m => m.id === settings.geminiModel) || { label: settings.geminiModel }).label.replace(/ \(.*/, '')),
    hasKey: () => !!key(),
    key, setKey(p, k) { k ? localStorage.setItem(KEYS[p], k) : localStorage.removeItem(KEYS[p]); },
    set(s) { Object.assign(settings, s); saveSettings(); },
    chat: (...a) => PROVIDERS[settings.provider].chat(...a),
    json: (...a) => PROVIDERS[settings.provider].json(...a),
  };
})();
