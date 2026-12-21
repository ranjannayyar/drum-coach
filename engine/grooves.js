// Groove finder: split a long transcribed take into its key grooves.
//
// Input: a transcription from E.transcribe(). Output: the grooves you played
// most (each as a groove in the app's notation, with the bars it covers), plus
// the bars that didn't fit any groove (fills, one-offs).
//
// How it works:
//  1. The take is cut into units: the stretch that the playing repeats. Normally a
//     bar; a 2-bar unit where every other bar matches (a steady bar and an answering
//     bar); a 3-beat unit where bars don't repeat but 3 beats do (a 6-count or 6/8
//     cycle played over 4/4). This is decided region by region, so one take can have
//     all three.
//  2. Each unit becomes a set of notes (limb + step): right hand (hi-hat, ride,
//     crash), left hand (snare, rim), bass drum, plus toms and hi-hat foot at low
//     weight. Ghost notes count half, so small differences don't split a groove.
//  3. Units are compared with a weighted overlap score. A one-step shift is
//     allowed (with a small penalty) because the bar line can drift by a 16th; a
//     3-beat cycle has no fixed "1", so any rotation of it is allowed.
//  4. Similar units are merged (average linkage) until the closest groups differ
//     by more than THRESHOLD, then refined against each group's essence.
//  5. Units still left over are grouped again with a looser limit (LOOSE), so a
//     groove played with small changes from bar to bar isn't lost.
//  6. A small group that is a bigger groove with a note or two changed on the kick
//     or backbeat is folded into it (a variation, not a new groove).
//  7. A group is a groove if it has at least max(2, 5% of the bars) bars; smaller
//     groups are listed as fills. So longer takes can show more grooves.
//  8. A groove's "essence" keeps every note played in at least half of its units,
//     aligned to its most typical unit (the medoid).
(function (root) {
  'use strict';
  const E = root.DrumEngine;

  const THRESHOLD = 0.18;     // max average distance inside one groove
  const SHIFT_PENALTY = 0.08; // cost of reading a bar one step early/late
  const LOOSE = 0.35;         // second pass: leftover bars this close still make a groove
  const ASSIGN = 0.3;
         // max distance from a bar to its groove's essence (missing notes count less)
  // A groove is judged by what each limb plays, not by which drum or cymbal it hits:
  // right hand (hi-hat, ride, crash), left hand (snare, rim) and bass drum.
  // So switching hi-hat to ride, a crash on the 1 or an open hi-hat doesn't make a new groove.
  const ROLE = {
    hihat: 'rh', ride: 'rh', ride_bell: 'rh', crash1: 'rh', crash2: 'rh',
    snare: 'lh', snare_rim: 'lh', kick: 'kick', hh_pedal: 'foot',
    tom1: 'tom', tom2: 'tom', tom3: 'tom', tom4: 'tom',
  };
  const WEIGHT = { kick: 2, lh: 2, rh: 0.5, tom: 0.5, foot: 0.2 };
  const role = t => ROLE[t] || t;

  // Weighted Jaccard distance, best of shifting b by -1, 0 or +1 steps. A cycle that
  // isn't whole bars (e.g. 3 beats) has no fixed "1", so `shifts` can list every
  // rotation of it ({shift: penalty}).
  const NEAR = { 0: 0, '-1': SHIFT_PENALTY, 1: SHIFT_PENALTY };
  function dist(a, b, len, shifts = NEAR) {
    let best = { d: 1, shift: 0 };
    for (const sh of Object.keys(shifts)) {
      const shift = +sh;
      let inter = 0, union = 0;
      const seen = new Set();
      a.forEach((wa, key) => {
        const [t, s] = key.split(':');
        const bk = t + ':' + (((+s - shift) % len) + len) % len;
        const wb = b.get(bk) || 0;
        inter += Math.min(wa, wb); union += Math.max(wa, wb); seen.add(bk);
      });
      b.forEach((wb, key) => { if (!seen.has(key)) union += wb; });
      const d = (union ? 1 - inter / union : 0) + shifts[sh];
      if (d < best.d) best = { d, shift };
    }
    return best;
  }

  // Features of a stretch of steps (any length) from a set of track strings.
  // `fine`: open hi-hats count as their own sound (used only to spot a 2-bar phrase,
  // where an open hat every other bar is often the whole difference).
  function featuresOf(tracks, from, len, fine) {
    const f = new Map();
    Object.entries(tracks).forEach(([track, str]) => {
      for (let i = 0; i < len; i++) {
        const ch = str[from + i];
        if (!ch || ch === '.' || ch === '-') continue;
        const t = fine && track === 'hihat' && /[oOh]/.test(ch) ? 'open' : role(track);
        const w = (t === 'open' ? 1 : WEIGHT[t] || 0.5) * (ch === 'g' ? 0.5 : 1);
        const key = t + ':' + i;
        f.set(key, Math.max(f.get(key) || 0, w));
      }
    });
    return f;
  }

  // Cut one stretch of consecutive full bars into units: the length that the playing
  // actually repeats at. 4/4 bars by default, but a groove that cycles every 3 beats
  // (6 counts of 8ths), or a phrase that only repeats every 2 bars, gets units of that
  // length, decided region by region.
  function tile(seg, n, spb, beatsPerBar, opts) {
    const L = seg.len, T = 0.45;
    const base = [n];
    if (beatsPerBar === 4 && !opts.unitBars) base.push(3 * spb);   // 3 beats (a 6/8 or 6-count cycle)
    const memo = new Map();
    const feat = (p, P) => { const k = p + ':' + P; if (!memo.has(k)) memo.set(k, featuresOf(seg.tracks, p, P)); return memo.get(k); };
    const d = (p, q, P) => dist(feat(p, P), feat(q, P), P).d;
    // How far the playing keeps repeating at period P from step p (one odd unit, e.g.
    // a fill at the end of a phrase, may be skipped). Returns the number of units.
    const run = (p, P) => {
      let k = 0;
      const ok = j => p + (j + 1) * P <= L;
      if (!ok(1)) return 0;
      if (!(d(p, p + P, P) < T || (ok(2) && d(p, p + 2 * P, P) < T))) return 0;
      k = 1;
      while (ok(k + 1)) {
        const nx = p + (k + 1) * P;
        if (d(nx, p + k * P, P) < T || (k >= 1 && d(nx, p + (k - 1) * P, P) < T)) k++;
        else if (ok(k + 2) && d(p + (k + 2) * P, p + k * P, P) < T) k += 2;
        else break;
      }
      return k + 1;
    };
    const units = [];
    let p = 0, fillFrom = -1;
    const flushFill = to => { if (fillFrom >= 0 && to > fillFrom) units.push({ from: fillFrom, len: to - fillFrom, fill: true }); fillFrom = -1; };
    while (p < L) {
      const fixed = opts.unitBars ? n * opts.unitBars : 0;
      // Whole bars first (only from a bar line); only if bars don't repeat, a 3-beat
      // cycle (from any beat). A 2-bar phrase is found from the bars, below.
      const order = fixed ? [fixed] : base;
      let best = null;
      for (const P of order) {
        if (P % n === 0 && p % n !== 0) continue;
        const m = run(p, P);
        if (m >= 2) { best = { P, m }; break; }
      }
      if (!best) {
        // Nothing repeats from here: it's part of a fill. Try again from the next beat,
        // and close the fill at a bar line.
        if (fillFrom < 0) fillFrom = p;
        p += spb;
        if (p % n === 0 || p - fillFrom >= n) flushFill(p);
        continue;
      }
      flushFill(p);
      let { P, m } = best;
      // Repeating every unit, or every other unit? (A, B, A, B is a 2-unit phrase.)
      if (!fixed && m >= 4 && P === n) {
        // A 2-bar phrase often has one bar that stays the same and an answering bar
        // that changes: then every other bar matches closely, even if the others don't.
        // A pair counts when its first bar matches the first bar of the pair before or
        // after it, and its second bar clearly differs from its first. Four such pairs
        // in a row make a 2-bar stretch.
        const df = (a, b) => dist(featuresOf(seg.tracks, a, P, true), featuresOf(seg.tracks, b, P, true), P).d;
        const at = k => p + k * P;
        const stretches = [0, 1].map(q => {
          const okPair = [];
          for (let k = q; k + 1 < m; k += 2) {
            const near = (k + 2 < m && df(at(k), at(k + 2)) < 0.36) || (k >= 2 && df(at(k), at(k - 2)) < 0.36);
            okPair.push({ k, ok: near && df(at(k), at(k + 1)) > 0.25 });
          }
          const out = [];
          let cur = [];
          okPair.concat([{ ok: false }]).forEach(x => { if (x.ok) cur.push(x.k); else { if (cur.length >= 4) out.push(cur); cur = []; } });
          return out;
        });
        const covered = q => stretches[q].reduce((s2, r) => s2 + r.length, 0);
        const q = covered(1) > covered(0) ? 1 : 0;
        if (covered(q)) {
          const starts = new Set(stretches[q].flat());
          for (let k = 0; k < m; k++) {
            if (starts.has(k)) { units.push({ from: at(k), len: 2 * P }); k++; }
            else units.push({ from: at(k), len: P });
          }
          p += m * P;
          continue;
        }
      }
      for (let k = 0; k < m; k++) units.push({ from: p + k * P, len: P });
      p += m * P;
    }
    flushFill(L);
    return units;
  }

  E.extractGrooves = function extractGrooves(tr, opts = {}) {
    const threshold = opts.threshold || THRESHOLD;
    const spb = tr.feel.stepsPerBeat, n = tr.feel.stepsPerBar;
    const beatsPerBar = tr.tempo.beatsPerBar, bpm = tr.tempo.bpm;
    const full = tr.bars.filter(b => b.kind === 'full');
    if (!full.length) return { unitBars: 1, grooves: [], fills: [], units: [], minBars: 2, stepsPerBeat: spb, strip: [] };

    // Stretches of consecutive full bars, each as one long row of steps per track.
    const segs = [];
    full.forEach(b => {
      let s = segs[segs.length - 1];
      if (!s || b.bar !== s.lastBar + 1) { s = { firstBar: b.bar, lastBar: b.bar - 1, len: 0, tracks: {} }; segs.push(s); }
      const names = new Set(Object.keys(s.tracks).concat(Object.keys(b.tracks)));
      names.forEach(t => { s.tracks[t] = (s.tracks[t] || '.'.repeat(s.len)) + (b.tracks[t] || '.'.repeat(n)).slice(0, n).padEnd(n, '.'); });
      s.len += n; s.lastBar = b.bar;
    });
    // Units: pieces of the take that are compared with each other. `start` counts steps
    // from the start of bar 1; `bars` lists the bars a unit overlaps.
    const units = [];
    segs.forEach(seg => tile(seg, n, spb, beatsPerBar, opts).forEach(u => {
      const tracks = {};
      Object.entries(seg.tracks).forEach(([t, str]) => { const piece = str.substr(u.from, u.len); if (/[^.\-]/.test(piece)) tracks[t] = piece; });
      const start = (seg.firstBar - 1) * n + u.from;
      const bars = [];
      for (let b = Math.floor(start / n) + 1; b <= Math.floor((start + u.len - 1) / n) + 1; b++) bars.push(b);
      units.push({ start, len: u.len, tracks, bars, fill: !!u.fill });
    }));
    const lens = {};
    units.forEach(u => { if (!u.fill) lens[u.len] = (lens[u.len] || 0) + u.len; });
    const mainLen = +(Object.keys(lens).sort((a, b) => lens[b] - lens[a])[0] || n);
    const unitBars = mainLen / n;
    // In a 2-bar unit the second bar is usually the one that changes (an answering
    // bar), so it counts half when units are compared.
    const answerHalf = (f, len) => {
      if (len !== 2 * n) return f;
      f.forEach((w, key) => { if (+key.split(':')[1] >= n) f.set(key, w / 2); });
      return f;
    };
    const feats = units.map(u => answerHalf(featuresOf(u.tracks, 0, u.len), u.len));
    // Rotations allowed when comparing two units of this length (see dist()).
    const shiftCache = {};
    const shiftsFor = len => {
      if (len % n === 0) return NEAR;
      if (!shiftCache[len]) {
        const o = {}, half = spb === 4 ? 2 : spb;
        for (let r = -Math.floor((len - 1) / 2); r <= Math.floor(len / 2); r++) o[r] = r % half === 0 ? 0 : SHIFT_PENALTY;
        shiftCache[len] = o;
      }
      return shiftCache[len];
    };
    const N = units.length;
    const D = Array.from({ length: N }, () => new Float64Array(N));
    const S = Array.from({ length: N }, () => new Int8Array(N));
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
      const r = units[i].len === units[j].len ? dist(feats[i], feats[j], units[i].len, shiftsFor(units[i].len)) : { d: 1, shift: 0 };
      D[i][j] = D[j][i] = r.d; S[i][j] = r.shift; S[j][i] = -r.shift;
    }
    const wrap = (x, len) => ((x % len) + len) % len;

    // Average-linkage clustering.
    let groups = units.map((_, i) => [i]);
    const avg = (g, h) => { let s = 0; g.forEach(a => h.forEach(b => { s += D[a][b]; })); return s / (g.length * h.length); };
    while (groups.length > 1) {
      let best = null;
      for (let a = 0; a < groups.length; a++) for (let b = a + 1; b < groups.length; b++) {
        const d = avg(groups[a], groups[b]);
        if (!best || d < best.d) best = { a, b, d };
      }
      if (best.d > threshold) break;
      groups[best.a] = groups[best.a].concat(groups[best.b]);
      groups.splice(best.b, 1);
    }

    // Refine against each group's essence: a unit that just dropped a note still
    // belongs to its groove, but a unit with notes the groove doesn't have is new.
    // Missing notes cost 0.4, extra notes cost 1 (as a share of the essence's weight).
    const voteEssence = (g, ref) => {
      const votes = {}, len = units[ref].len;
      g.forEach(i => {
        const shift = i === ref ? 0 : S[ref][i];
        Object.entries(units[i].tracks).forEach(([track, str]) => {
          for (let s = 0; s < str.length; s++) {
            if (str[s] === '.' || str[s] === '-') continue;
            const key = role(track) + ':' + wrap(s - shift, len);
            (votes[key] = votes[key] || []).push(str[s]);
          }
        });
      });
      return votes;
    };
    const essenceFeat = (votes, size, len) => {
      const f = new Map();
      Object.entries(votes).forEach(([key, chars]) => {
        if (chars.length < size / 2) return;
        const [track, s] = key.split(':');
        const tt = role(track);
        const k2 = tt + ':' + s;
        f.set(k2, Math.max(f.get(k2) || 0, (WEIGHT[tt] || 0.5) * (chars.filter(c => c === 'g').length > chars.length / 2 ? 0.5 : 1)));
      });
      return answerHalf(f, len);
    };
    const asym = (u, e, len) => {
      let best = 1e9;
      let total = 0; e.forEach(w => { total += w; });
      if (!total) return 1;
      const shifts = shiftsFor(len);
      for (const sh of Object.keys(shifts)) {
        const shift = +sh;
        let miss = 0, extra = 0;
        const seen = new Set();
        e.forEach((we, key) => {
          const [tt, s] = key.split(':');
          const uk = tt + ':' + wrap(+s + shift, len);
          const wu = u.get(uk) || 0; seen.add(uk);
          if (wu < we) miss += we - wu; else extra += wu - we;
        });
        u.forEach((wu, key) => { if (!seen.has(key)) extra += wu; });
        best = Math.min(best, (0.4 * miss + extra) / total + shifts[sh]);
      }
      return best;
    };
    const medoidOf = g => {
      let m = g[0], bs = Infinity;
      g.forEach(i => { const s = g.reduce((acc, j) => acc + D[i][j], 0); if (s < bs) { bs = s; m = i; } });
      return m;
    };
    for (let iter = 0; iter < 3; iter++) {
      const seeds = groups.filter(g => g.length >= 2).sort((g, h) => h.length - g.length);
      if (!seeds.length) break;
      const ess = seeds.map(g => ({ f: essenceFeat(voteEssence(g, medoidOf(g)), g.length, units[g[0]].len), len: units[g[0]].len, size: g.length }));
      // Two essences that are nearly the same are one groove
      // (or a much smaller one is just the bigger groove with a few notes left out).
      for (let a = 0; a < ess.length; a++) for (let b = ess.length - 1; b > a; b--) {
        if (ess[a].len !== ess[b].len) continue;
        if (dist(ess[a].f, ess[b].f, ess[a].len, shiftsFor(ess[a].len)).d < 0.12 || (ess[b].size <= ess[a].size / 3 && asym(ess[b].f, ess[a].f, ess[a].len) < 0.15)) ess.splice(b, 1);
      }
      const assigned = ess.map(() => []);
      const loose = [];
      units.forEach((u, i) => {
        let bi = -1, bd = ASSIGN;
        ess.forEach((e, k) => { if (e.len !== u.len) return; const d = asym(feats[i], e.f, u.len); if (d < bd) { bd = d; bi = k; } });
        if (bi >= 0) assigned[bi].push(i); else loose.push([i]);
      });
      const next = assigned.filter(g => g.length).concat(loose);
      const same = next.length === groups.length && next.every(g => groups.some(h => h.length === g.length && h.every(x => g.includes(x))));
      groups = next;
      if (same) break;
    }

    const minBars = opts.minBars || Math.max(2, Math.ceil(0.05 * full.length));
    const barsOf = g => g.reduce((s, i) => s + units[i].len, 0) / n;

    // Second pass: units left over after the tight grouping may still be one groove
    // played with small changes from bar to bar (a cymbal hit moved, a kick added).
    // Group the leftovers again with a looser limit; only groups big enough count.
    {
      const lone = groups.filter(g => g.length === 1);
      let lg = lone.map(g => g.slice());
      while (lg.length > 1) {
        let best = null;
        for (let a = 0; a < lg.length; a++) for (let b = a + 1; b < lg.length; b++) {
          const d = avg(lg[a], lg[b]);
          if (!best || d < best.d) best = { a, b, d };
        }
        if (best.d > (opts.loose || LOOSE)) break;
        lg[best.a] = lg[best.a].concat(lg[best.b]);
        lg.splice(best.b, 1);
      }
      const found = lg.filter(g => g.length >= 2 && barsOf(g) >= minBars);
      if (found.length) {
        const used = new Set(found.flat());
        groups = groups.filter(g => !(g.length === 1 && used.has(g[0]))).concat(found);
      }
    }
    groups.sort((g, h) => barsOf(h) - barsOf(g) || units[g[0]].start - units[h[0]].start);
    // A small groove that is a bigger one with a note or two changed on the kick or
    // backbeat (a pickup, a kick left out) is a variation of it, not a groove of its
    // own. What the right hand does doesn't count here at all.
    {
      const isG = g => g.length >= 2 && barsOf(g) >= minBars;
      const core = g => {
        const f = essenceFeat(voteEssence(g, medoidOf(g)), g.length, 0), c = new Set();
        f.forEach((w, key) => { const t = key.split(':')[0]; if ((t === 'kick' || t === 'lh' || t === 'tom') && w >= WEIGHT[t]) c.add(key); });
        // Toms count only in a groove played on the toms (a stray fill note doesn't).
        const toms = [...c].filter(k => k.startsWith('tom:'));
        if (toms.length < 3) toms.forEach(k => c.delete(k));
        return c;
      };
      const diff = (a, b, len) => {
        let best = Infinity;
        Object.keys(shiftsFor(len)).forEach(sh => {
          let d = 0;
          const moved = new Set([...b].map(k => { const [t, s2] = k.split(':'); return t + ':' + wrap(+s2 + +sh, len); }));
          a.forEach(k => { if (!moved.has(k)) d++; });
          moved.forEach(k => { if (!a.has(k)) d++; });
          best = Math.min(best, d);
        });
        return best;
      };
      const cores = groups.map(g => (isG(g) ? core(g) : null));
      for (let b = groups.length - 1; b > 0; b--) {
        if (!cores[b] || !cores[b].size) continue;
        const len = units[groups[b][0]].len;
        for (let a = 0; a < b; a++) {
          if (!cores[a]) continue;
          const lenA = units[groups[a][0]].len;
          let d;
          // Two 2-bar grooves with the same steady bar are one phrase with different answers.
          const firstBar = c => new Set([...c].filter(k => +k.split(':')[1] < n));
          if (lenA === len && len === 2 * n) d = diff(firstBar(cores[a]), firstBar(cores[b]), n);
          else if (lenA === len) d = diff(cores[a], cores[b], len);
          else if (lenA === 2 * len) {
            // Single bars of a 2-bar groove: compare with each half of it.
            d = Math.min(...[0, 1].map(h => diff(new Set([...cores[a]].map(k => k.split(':')).filter(([, s2]) => Math.floor(+s2 / len) === h).map(([t, s2]) => t + ':' + (+s2 - h * len))), cores[b], len)));
          } else continue;
          const ratio = groups[a].length * lenA / (groups[b].length * len);
          if ((d <= 1 && ratio >= 1.5) || (d <= 2 && ratio >= 3)) {
            groups[a] = groups[a].concat(groups[b]); groups.splice(b, 1); cores.splice(b, 1);
            break;
          }
        }
      }
    }
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const grooves = [], fills = [];
    const unitLabel = new Array(N);
    groups.forEach(all => {
      const isGroove = all.length >= 2 && barsOf(all) >= minBars;
      if (!isGroove) {
        all.forEach(i => { unitLabel[i] = null; fills.push({ bars: units[i].bars }); });
        return;
      }
      // Single bars folded into a 2-bar groove count as its bars, but its essence
      // comes from the full-length units.
      const len = Math.max(...all.map(i => units[i].len));
      const g = all.filter(i => units[i].len === len);
      // Medoid: the unit closest to all the others.
      const medoid = medoidOf(g);
      // Essence: notes present in at least half the units, after aligning each to the medoid.
      const tracks = {};
      const votes = {};
      g.forEach(i => {
        const shift = i === medoid ? 0 : S[medoid][i];
        Object.entries(units[i].tracks).forEach(([track, str]) => {
          for (let s = 0; s < str.length; s++) {
            const ch = str[s];
            if (ch === '.' || ch === '-') continue;
            const key = track + ':' + wrap(s - shift, len);
            (votes[key] = votes[key] || []).push(ch);
          }
        });
      });
      // One limb, one step: count the votes for the limb (e.g. right hand on hi-hat in
      // some bars, crash in others) and write down the drum it played most often there.
      const together = {};
      Object.entries(votes).forEach(([key, chars]) => {
        const [t, s] = key.split(':');
        const rk = role(t) + ':' + s;
        together[rk] = together[rk] || { count: 0, best: null };
        together[rk].count += chars.length;
        if (!together[rk].best || chars.length > votes[together[rk].best].length) together[rk].best = key;
      });
      // A crash on the 1 is an accent, not the groove: unless the crash is what the
      // right hand mostly plays, write those steps on the main right-hand cymbal.
      const rhUse = {};
      Object.entries(votes).forEach(([key, chars]) => { const t = key.split(':')[0]; if (role(t) === 'rh') rhUse[t] = (rhUse[t] || 0) + chars.length; });
      const mainRh = Object.keys(rhUse).sort((a, b) => rhUse[b] - rhUse[a])[0];
      const isCrash = t => /^crash/.test(t);
      Object.entries(votes).forEach(([key, chars]) => {
        const [t, s] = key.split(':');
        const tg = together[role(t) + ':' + s];
        if (tg.best !== key || tg.count < g.length / 2) return;
        let tt = t, ch;
        if (isCrash(t) && mainRh && !isCrash(mainRh)) { tt = mainRh; ch = 'x'; }
        else {
          const counts = {};
          chars.forEach(c => { counts[c] = (counts[c] || 0) + 1; });
          ch = Object.entries(counts).sort((x, y) => y[1] - x[1])[0][0];
        }
        tracks[tt] = tracks[tt] || Array(len).fill('.');
        tracks[tt][+s] = ch;
      });
      // Where does the groove start? For whole bars the bar line is kept (it may have
      // drifted a step, so a one-step slide back onto the beats is allowed). For a cycle
      // that isn't whole bars (e.g. 3 beats), the "1" is the kick that comes after the
      // longest gap, the way the kick pattern sounds like it starts.
      const rot = (str, r) => str.slice(r) + str.slice(0, r);
      const whole = len % n === 0;
      let best = 0;
      if (whole && (spb === 4 || spb === 2)) {
        const score = r => {
          let sc = 0;
          Object.entries(tracks).forEach(([t, arr]) => {
            const str = rot(arr.join(''), r);
            for (let i = 0; i < str.length; i++) if (str[i] !== '.') {
              if (i % spb === 0) sc += 1; else if (spb === 4 && i % 2 === 0) sc += 0.5;
              if (t === 'kick' && i % n === 0) sc += 2;
              if ((t === 'snare' || t === 'snare_rim') && i % (2 * spb) === spb) sc += 1.5;
            }
          });
          return sc;
        };
        best = [0, 1, len - 1].reduce((b, r) => score(r) > score(b) + 0.5 ? r : b, 0);
        // The bar line itself may sit a beat or two off after a tempo change: move it
        // only if the kick lands clearly better on the 1 (and the backbeat on 2 and 4).
        for (let r = spb === 4 ? 2 : spb; r < n; r += spb === 4 ? 2 : spb) if (score(r) > score(best) + 1 + len / n) best = r;
      } else if (!whole && tracks.kick) {
        const ks = tracks.kick.map((c, i) => (c !== '.' ? i : -1)).filter(i => i >= 0);
        if (ks.length) {
          let gapBest = -1;
          ks.forEach((k, j) => {
            const prev = ks[(j + ks.length - 1) % ks.length];
            const gap = wrap(k - prev, len) || len;
            if (gap > gapBest || (gap === gapBest && k % spb === 0 && best % spb !== 0)) { gapBest = gap; best = k; }
          });
        }
      }
      if (best) Object.keys(tracks).forEach(t => { tracks[t] = rot(tracks[t].join(''), best).split(''); });
      const letter = letters[grooves.length] || '?';
      all.forEach(i => { unitLabel[i] = letter; });
      const order = E.TRACK_ORDER.filter(t => tracks[t]);
      const mu = units[medoid];
      grooves.push({
        letter,
        count: all.length,
        barCount: Math.round(barsOf(all)),
        steps: len,
        bars: all.map(i => units[i].bars).sort((x, y) => x[0] - y[0]),
        // The same as runs of bar numbers, for showing: [[1, 3], [6, 13]].
        ranges: [...new Set(all.flatMap(i => units[i].bars))].sort((x, y) => x - y)
          .reduce((r, b) => { const last = r[r.length - 1]; if (last && b === last[1] + 1) last[1] = b; else r.push([b, b]); return r; }, []),
        typicalBars: mu.bars,
        // The most typical stretch, in steps from the start of bar 1 (for "Your bar").
        typical: { start: mu.start + best, len },
        tightness: g.length > 1 ? 1 - g.reduce((s, i) => s + D[medoid][i], 0) / (g.length - 1) : 1,
        groove: {
          id: 'found-' + letter, name: 'Groove ' + letter, style: 'From your take', bpm: Math.round(bpm),
          beatsPerBar: whole ? beatsPerBar : len / spb, stepsPerBeat: spb, bars: whole ? len / n : 1, level: 0,
          tracks: Object.fromEntries(order.map(t => [t, tracks[t].join('')])),
        },
      });
    });
    fills.sort((a, b) => a.bars[0] - b.bars[0]);
    // Bar by bar: which groove covers most of each bar (null = fill), for the section strip.
    const cover = new Map();
    units.forEach((u, i) => {
      for (let s = u.start; s < u.start + u.len; s++) {
        const bar = Math.floor(s / n) + 1;
        const c = cover.get(bar) || {};
        const k = unitLabel[i] || '';
        c[k] = (c[k] || 0) + 1;
        cover.set(bar, c);
      }
    });
    return {
      unitBars, stepsPerBeat: spb, minBars, threshold,
      grooves, fills,
      strip: tr.bars.map(b => {
        const c = cover.get(b.bar);
        const top = c ? Object.entries(c).sort((x, y) => y[1] - x[1])[0] : null;
        return { bar: b.bar, kind: b.kind, label: top && top[0] && top[1] * 2 >= n ? top[0] : null };
      }),
    };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
