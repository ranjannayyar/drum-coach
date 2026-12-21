// Beat tracking for free playing (no click), e.g. a long jam where the tempo
// changes between grooves. alignFree() fits ONE tempo to a whole take; over a
// few minutes with tempo changes that grid slides off the playing by an 8th or
// more and every groove after the change is read on the wrong beats.
//
// Here the take is cut into overlapping windows (about 8 s). Each window gets its
// own tempo and beat phase from alignFree, each window kept near its neighbour's
// tempo so it can't jump to double or half time. Walking through the take beat by
// beat, the next beat is predicted from the local tempo and pulled towards the
// local beat grid. The result is a list of beat times that follows the player.
//
// warp() then moves every hit into "beat time": the same playing at one steady
// tempo, so the rest of the engine (transcribe, grooves) works as for a take
// played to a click. unwarp() goes back, for playback from a bar.
(function (root) {
  'use strict';
  const E = root.DrumEngine;

  // How fast the beat follows: the windows' tempo (KW), the hits near each beat (KP),
  // and the tempo from those hits (KT). Tuned on Ranjan's jam takes (2026-12-21).
  const KW = 0.1, KP = 0.5, KT = 0.2;
  function median(xs) { const s = xs.slice().sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; }

  function trackBeats(hits, { bpm: guess = 95, windowMs = 8000, hopMs = 3000, minRatio = 0.65, maxRatio = 1.5 } = {}) {
    const hs = hits.filter(h => h && Number.isFinite(h.t)).slice().sort((a, b) => a.t - b.t);
    if (hs.length < 8) return null;
    const t0 = hs[0].t, t1 = hs[hs.length - 1].t;
    // 1. A first guess for the whole take decides the tempo range (avoids double/half time).
    const whole = E.alignFree(hs, { bpm: guess, beatsPerBar: 4, minRatio, maxRatio });
    if (!whole) return null;
    // 2. Window by window, each kept within ±20% of the previous window's tempo.
    const wins = [];
    let prev = whole.bpm;
    for (let s = t0; s < t1; s += hopMs) {
      const inWin = hs.filter(h => h.t >= s && h.t < s + windowMs);
      if (inWin.length < 10) continue;
      const a = E.alignFree(inWin, { bpm: prev, beatsPerBar: 4, minRatio: 0.83, maxRatio: 1.2 });
      if (!a || a.fit < 0.08) continue;
      wins.push({ start: s, end: s + windowMs, mid: s + windowMs / 2, bpm: a.bpm, origin: a.shiftMs, fit: a.fit });
      prev = a.bpm;
    }
    if (!wins.length) wins.push({ start: t0, end: t1, mid: (t0 + t1) / 2, bpm: whole.bpm, origin: whole.shiftMs, fit: whole.fit });
    // 3. Walk beat by beat. A pause (no notes for 2 s or more) starts a new section: the
    //    playing after it may start on any beat, so its "1" is taken from its own window
    //    and the beats across the pause are stretched to land a bar line on it.
    const near = t => wins.reduce((a, w) => (Math.abs(w.mid - t) < Math.abs(a.mid - t) ? w : a));
    const firstAfter = t => { const w = wins.find(x => x.start >= t - 1) || near(t); return w; };
    const sections = [];
    let st = 0;
    for (let i = 1; i <= hs.length; i++) {
      if (i === hs.length || hs[i].t - hs[i - 1].t >= 2000) { sections.push({ from: hs[st].t, to: hs[i - 1].t }); st = i; }
    }
    // The section's bar 1: the window's beat nearest its first note (playing after a
    // pause usually starts on a "1"; the beat scoring below can still move it).
    const startOf = sec => {
      const w = firstAfter(sec.from);
      const wb = 60000 / w.bpm;
      return { t: w.origin + Math.round((sec.from - w.origin) / wb) * wb, ms: wb };
    };
    // Hits near a beat pull the beat towards them (kick and snare most, hi-hats less);
    // hits half a beat away (the "&"s) are too far to count, so the beat can't slide
    // onto them.
    const wOf = h => (/kick/.test(h.zone || h.piece || '') ? 1 : /snare|rim/.test(h.zone || h.piece || '') ? 1 : 0.5) * Math.min(1, (h.velocity || 80) / 80);
    let hi = 0;
    const pullAt = (pred, ms) => {
      const win = 0.18 * ms;
      while (hi < hs.length && hs[hi].t < pred - win) hi++;
      let sw = 0, sd = 0;
      for (let j = hi; j < hs.length && hs[j].t <= pred + win; j++) { const w = wOf(hs[j]); sw += w; sd += w * (hs[j].t - pred); }
      return sw ? sd / sw : 0;
    };
    // Each section is walked on its own, from its first downbeat.
    const walks = sections.map((sec, si) => {
      const s0 = startOf(sec);
      let ms = s0.ms, b = s0.t;
      const out = [b];
      const end = si + 1 < sections.length ? sections[si + 1].from - 1000 : sec.to + 2 * ms;
      hi = 0;
      while (b < end) {
        const w = near(b);
        ms = (1 - KW) * ms + KW * (60000 / w.bpm);   // tempo follows the windows smoothly
        const pred = b + ms;
        const dev = pullAt(pred, ms);
        b = pred + KP * dev;
        ms += KT * dev;                             // and the playing itself
        out.push(b);
        if (out.length > 20000) break;
      }
      return { sec, beats: out, ms };
    });
    // Which beat is the "1"? Per section, the one where the kick lands most (and the
    // backbeat falls on 2 and 4). The window fit alone often puts bar 1 on the snare.
    // Scored on an 8th-note grid, so a section followed on the "&"s (half a beat off)
    // is moved back onto the beat.
    walks.forEach(w => {
      const score = new Array(8).fill(0);
      hs.forEach(h => {
        if (h.t < w.sec.from || h.t > w.sec.to) return;
        const x = 2 * beatOf(w.beats, h.t), k = Math.round(x);
        if (Math.abs(x - k) > 0.3 || k < 0) return;
        const z = h.zone || h.piece || '', loud = (h.velocity || 80) >= 60;
        for (let ph = 0; ph < 8; ph++) {
          const pos = (((k - ph) % 8) + 8) % 8;
          if (/kick/.test(z)) score[ph] += pos === 0 ? 2 : pos === 4 ? 0.5 : pos % 2 ? -0.3 : 0;
          else if (/snare|rim/.test(z) && loud) score[ph] += pos === 2 || pos === 6 ? 1.5 : pos === 0 ? -0.5 : pos % 2 ? -0.5 : 0;
        }
      });
      // The section's first note is usually on a "1", so another beat must score
      // clearly better to take over (a rock kick on 1 and 3 scores the same on 3).
      const bestEven = [2, 4, 6].reduce((a, b) => (score[b] > score[a] ? b : a), 0);
      const better = (x, y) => score[x] > score[y] + Math.max(4, 0.25 * Math.abs(score[y]));
      const bestOdd = [1, 3, 5, 7].reduce((a, b) => (score[b] > score[a] ? b : a));
      const even = better(bestEven, 0) ? bestEven : 0;
      if (score[bestOdd] > score[even] + Math.max(4, 0.15 * Math.abs(score[even]))) {
        const nb = [];
        for (let i = 0; i + 1 < w.beats.length; i++) nb.push((w.beats[i] + w.beats[i + 1]) / 2);
        w.beats = nb;
        w.phase = (bestOdd - 1) / 2;
      } else w.phase = even / 2;
    });
    // Join the sections. Bars are every 4 beats from the first, so the beats across a
    // pause are spaced to land each section's "1" on a bar line.
    const beats = [];
    walks.forEach((w, wi) => {
      if (!wi) {
        const k = (4 - w.phase) % 4;
        for (let j = k; j >= 1; j--) beats.push(w.beats[0] - j * w.ms);
        beats.push(...w.beats);
        return;
      }
      const last = beats[beats.length - 1], first = w.beats[0];
      if (first <= last) { const cut = w.beats.findIndex(t => t > last + w.ms / 2); if (cut < 0) return; w.beats = w.beats.slice(cut); }
      const f = w.beats[0];
      let n = Math.max(1, Math.round((f - last) / w.ms));
      while ((beats.length - 1 + n + w.phase) % 4 !== 0) n++;
      for (let k = 1; k < n; k++) beats.push(last + (k * (f - last)) / n);
      beats.push(...w.beats);
    });
    const bpms = [];
    for (let i = 1; i < beats.length; i++) bpms.push(60000 / (beats[i] - beats[i - 1]));
    return { beats, bpm: median(bpms), windows: wins };
  }

  // Real time (ms) -> beat number (fractional), by straight lines between beats.
  function beatOf(beats, t) {
    const n = beats.length;
    if (t <= beats[0]) return (t - beats[0]) / (beats[1] - beats[0]);
    if (t >= beats[n - 1]) return n - 1 + (t - beats[n - 1]) / (beats[n - 1] - beats[n - 2]);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (beats[m] <= t) lo = m; else hi = m; }
    return lo + (t - beats[lo]) / (beats[hi] - beats[lo]);
  }
  function timeOf(beats, x) {
    const n = beats.length;
    if (x <= 0) return beats[0] + x * (beats[1] - beats[0]);
    if (x >= n - 1) return beats[n - 1] + (x - n + 1) * (beats[n - 1] - beats[n - 2]);
    const i = Math.floor(x);
    return beats[i] + (x - i) * (beats[i + 1] - beats[i]);
  }
  // Hits moved into beat time at a steady `bpm` (beat 0 = time 0).
  function warp(hits, beats, bpm) {
    const beatMs = 60000 / bpm;
    return hits.map(h => Object.assign({}, h, { t: Math.round(beatOf(beats, h.t) * beatMs * 10) / 10 }));
  }
  function unwarp(ms, beats, bpm) { return timeOf(beats, ms / (60000 / bpm)); }

  E.stages.beats = { trackBeats, beatOf, timeOf, warp, unwarp };
  Object.assign(E, { trackBeats, warpHits: warp, unwarpMs: unwarp });
})(typeof window !== 'undefined' ? window : globalThis);
