// Reference groove library: real grooves from Google's Groove MIDI Dataset (CC BY 4.0),
// converted to the app's groove notation by tools/build-library.js. When you ask the
// coach for a variation, the grooves closest to your take (and to what you asked for)
// are handed to the coach as inspiration. The coach still writes its own variation
// built on your pattern; it isn't limited to the library.
(function () {
  'use strict';
  const URL_ = 'library/gmd-grooves.json';
  let lib = null, loading = null;

  function load() {
    if (lib) return Promise.resolve(lib);
    if (!loading) loading = fetch(URL_).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(j => (lib = j)).catch(e => { loading = null; console.warn('Groove library not loaded', e); return null; });
    return loading;
  }

  // Words in a request → dataset styles. Labels come from the dataset and aren't
  // always right (e.g. some "jazz" is straight), so feel is matched separately.
  const STYLE_WORDS = [
    [/jazz|bebop|be-bop|bossa/i, ['jazz']], [/funk/i, ['funk', 'neworleans']], [/soul|motown|r&b|rnb/i, ['soul', 'funk']],
    [/hip.?hop|boom.?bap|rap|trap/i, ['hiphop']], [/rock/i, ['rock']], [/pop\b/i, ['pop']], [/punk/i, ['punk']],
    [/latin|salsa|samba|songo|mambo/i, ['latin', 'afrocuban']], [/afro.?cuban|clave|cuban/i, ['afrocuban', 'latin']],
    [/afrobeat|afro.?beat|fela/i, ['afrobeat']], [/highlife/i, ['highlife', 'afrobeat']], [/reggae|ska|dub\b/i, ['reggae']],
    [/new.?orleans|second.?line|nola/i, ['neworleans']], [/gospel/i, ['gospel']], [/country|train beat/i, ['country']],
    [/dance|disco|house|four.?on.?the.?floor/i, ['dance']], [/middle.?eastern|arabic/i, ['middleeastern']], [/blues/i, ['blues', 'rock']],
  ];

  // Onsets of a groove on a 12-ticks-per-beat grid, by group (kick / backbeat / time).
  // The right hand keeping time can be on hi-hat, ride or crash.
  const GROUPS = { kick: ['kick'], back: ['snare', 'snare_rim'], time: ['hihat', 'ride', 'ride_bell', 'crash1', 'crash2'] };
  const WEIGHT = { kick: 0.4, back: 0.35, time: 0.25, open: 0.15 };
  function onsets(g) {
    const per = 12 / g.stepsPerBeat, out = {};
    Object.entries(GROUPS).forEach(([k, tracks]) => {
      const set = new Set();
      tracks.forEach(t => {
        const s = (g.tracks[t] || '').replace(/[\s|]/g, '');
        const barLen = g.stepsPerBeat * (g.beatsPerBar || 4);
        for (let i = 0; i < Math.min(s.length, barLen); i++) if (s[i] !== '.' && s[i] !== '-') set.add(Math.round(i * per));
      });
      out[k] = [...set];
    });
    // Open hi-hats, as a small extra: they give a groove much of its character.
    const hh = (g.tracks.hihat || '').replace(/[\s|]/g, '');
    out.open = [];
    for (let i = 0; i < Math.min(hh.length, g.stepsPerBeat * (g.beatsPerBar || 4)); i++) if (/[oOh]/.test(hh[i])) out.open.push(Math.round(i * 12 / g.stepsPerBeat));
    return out;
  }
  // How alike two grooves are, 0..1. A straight "&" (tick 6) and a swung "let" (tick 8) count as the same note.
  function similarity(a, b) {
    let total = 0, wsum = 0;
    Object.keys(WEIGHT).forEach(k => {
      const x = a[k] || [], y = b[k] || [];
      if (!x.length && !y.length) return;
      const used = new Set();
      let m = 0;
      x.forEach(p => { const j = y.findIndex((q, i) => !used.has(i) && Math.abs(q - p) <= 2); if (j >= 0) { used.add(j); m++; } });
      total += WEIGHT[k] * (2 * m / (x.length + y.length)); wsum += WEIGHT[k];
    });
    return wsum ? total / wsum : 0;
  }

  // What the request asks for, as a score for one library groove (0..1).
  function wants(text) {
    const t = text || '';
    return {
      styles: [...new Set(STYLE_WORDS.filter(([re]) => re.test(t)).flatMap(([, s]) => s))],
      swung: /swing|swung|shuffle|jazz|triplet|half.?time shuffle|blues/i.test(t),
      straight: /straight/i.test(t),
      sync: /syncopat|off.?beat|upbeat|funky|broken/i.test(t),
      open: /open/i.test(t),
      ghost: /ghost/i.test(t),
      ride: /ride/i.test(t),
      simpler: /simple|easy|easier|basic/i.test(t),
      busier: /busy|busier|harder|complex|advanced/i.test(t),
    };
  }
  function requestScore(g, w) {
    let s = 0, n = 0;
    const add = (want, v) => { if (want) { s += v; n++; } };
    add(w.swung, g.feel === 'swung' ? 1 : 0);
    add(w.straight, g.feel === 'straight' ? 1 : 0);
    add(w.sync, Math.min(1, (g.stats.timeOffbeat > 0.5 ? 0.5 : 0) + g.stats.kickOffbeat * 0.7 + (g.stats.opens ? 0.2 : 0)));
    add(w.open, g.stats.opens ? 1 : 0);
    add(w.ghost, Math.min(1, g.stats.ghosts / 3));
    add(w.ride, g.stats.timekeeper === 'ride' ? 1 : 0);
    add(w.simpler, g.stats.timeNotes <= 8 && g.stats.ghosts <= 1 ? 1 : 0);
    add(w.busier, Math.min(1, (g.stats.timeNotes / 16) + g.stats.ghosts / 6));
    return n ? s / n : null;
  }

  // The library grooves to hand the coach: close to your pattern, matching the request.
  async function find(yours, request, bpm, count = 4) {
    const L = await load();
    if (!L) return [];
    const w = wants(request);
    let pool = L.grooves;
    if (w.styles.length) {
      const styled = pool.filter(g => w.styles.includes(g.style));
      if (styled.length) pool = styled;
    }
    const mine = onsets(Object.assign({ beatsPerBar: 4 }, yours));
    const scored = pool.map(g => {
      const sim = similarity(mine, onsets(Object.assign({ beatsPerBar: 4 }, g)));
      const req = requestScore(g, w);
      const tempo = 1 - Math.min(1, Math.abs(g.bpm - bpm) / 60);
      // With no request, prefer the same feel: a straight groove for a 16ths/8ths pattern, swung for triplets.
      const feel = (g.feel === 'swung') === (yours.stepsPerBeat === 3) ? 1 : 0;
      const score = req == null ? 0.8 * sim + 0.1 * tempo + 0.1 * feel : 0.45 * sim + 0.45 * req + 0.1 * tempo;
      return { g, sim, req, score };
    }).sort((a, b) => b.score - a.score);
    // One groove per recording, so the references aren't four takes of the same thing.
    // ...and from different drummers where possible.
    const out = [], files = new Set(), drummers = new Set();
    [true, false].forEach(firstPass => {
      for (const s of scored) {
        if (out.length >= count) break;
        if (files.has(s.g.source.file) || (firstPass && drummers.has(s.g.drummer))) continue;
        if (firstPass && s.score < scored[0].score * 0.75) break;
        files.add(s.g.source.file); drummers.add(s.g.drummer); out.push(s);
      }
    });
    out.sort((a, b) => b.score - a.score);
    return out.map((s, i) => Object.assign({ ref: 'R' + (i + 1), similarity: Math.round(s.sim * 100) / 100 }, s.g));
  }

  const FEEL = g => (g.feel === 'swung' ? `swung (swing ratio ${g.swingRatio})` : 'straight');
  const GRID = spb => (spb === 3 ? 'triplets' : spb === 2 ? '8ths' : '16ths');
  function describe(refs) {
    return refs.map(r => `${r.ref}: dataset label "${r.style}${r.sub && !/^groove\d+$/.test(r.sub) ? ' / ' + r.sub : ''}", measured feel ${FEEL(r)}, ${r.bpm} BPM, ${GRID(r.stepsPerBeat)} (${r.stepsPerBeat} steps per beat), played by ${r.drummer}, ${Math.round(r.similarity * 100)}% like the player's pattern. Tracks: ${JSON.stringify(r.tracks)}`).join('\n');
  }
  // As a playable groove for the app.
  const asGroove = r => ({
    id: r.id, name: `${r.ref ? r.ref + ' · ' : ''}${r.style[0].toUpperCase() + r.style.slice(1)}, ${r.feel}, ${r.bpm} BPM (${r.drummer.replace('drummer', 'drummer ')})`, style: `Reference · ${r.style}`,
    bpm: r.bpm, beatsPerBar: 4, stepsPerBeat: r.stepsPerBeat, bars: 1, level: 0,
    focus: `Real groove from the Groove MIDI Dataset (Google, CC BY 4.0), ${r.source.file}, bars ${r.source.bars}.`, tracks: r.tracks,
  });

  window.DrumLibrary = { load, find, describe, asGroove, wants, _similarity: (a, b) => similarity(onsets(a), onsets(b)) };
})();
