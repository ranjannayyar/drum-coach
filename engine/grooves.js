// Groove finder: split a long transcribed take into its key grooves.
//
// Input: a transcription from E.transcribe(). Output: the grooves you played
// most (each as a groove in the app's notation, with the bars it covers), plus
// the bars that didn't fit any groove (fills, one-offs).
//
// How it works:
//  1. Each full bar becomes a set of notes (limb + step): right hand (hi-hat, ride,
//     crash), left hand (snare, rim), bass drum, plus toms and hi-hat foot at low
//     weight. Ghost notes count half, so small differences don't split a groove.
//  2. If the playing clearly repeats every 2 bars, bars are taken in pairs.
//  3. Bars are compared with a weighted overlap score. A one-step shift is
//     allowed (with a small penalty) because the bar line can drift by a 16th.
//  4. Similar bars are merged (average linkage) until the closest groups differ
//     by more than THRESHOLD.
//  5. Bars still left over are grouped again with a looser limit (LOOSE), so a
//     groove played with small changes from bar to bar isn't lost.
//  6. A group is a groove if it has at least max(2, 5% of the units) bars;
//     smaller groups are listed as fills. So longer takes can show more grooves.
//  7. A groove's "essence" keeps every note played in at least half of its bars,
//     aligned to its most typical bar (the medoid).
(function (root) {
  'use strict';
  const E = root.DrumEngine;

  const THRESHOLD = 0.18;     // max average distance inside one groove
  const SHIFT_PENALTY = 0.08; // cost of reading a bar one step early/late
  const LOOSE = 0.35;         // second pass: leftover bars this close still make a groove
  const ASSIGN = 0.3;         // max distance from a bar to its groove's essence (missing notes count less)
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

  function features(bars, n) {
    const f = new Map();
    bars.forEach((bar, k) => {
      Object.entries(bar.tracks).forEach(([track, str]) => {
        const t = role(track);
        for (let i = 0; i < str.length; i++) {
          const ch = str[i];
          if (ch === '.' || ch === '-') continue;
          const w = (WEIGHT[t] || 0.5) * (ch === 'g' ? 0.5 : 1);
          const key = t + ':' + (i + k * n);
          f.set(key, Math.max(f.get(key) || 0, w));
        }
      });
    });
    return f;
  }

  // Weighted Jaccard distance, best of shifting b by -1, 0 or +1 steps.
  function dist(a, b, len) {
    let best = { d: 1, shift: 0 };
    for (const shift of [0, -1, 1]) {
      let inter = 0, union = 0;
      const seen = new Set();
      a.forEach((wa, key) => {
        const [t, s] = key.split(':');
        const bk = t + ':' + (((+s - shift) % len) + len) % len;
        const wb = b.get(bk) || 0;
        inter += Math.min(wa, wb); union += Math.max(wa, wb); seen.add(bk);
      });
      b.forEach((wb, key) => { if (!seen.has(key)) union += wb; });
      const d = (union ? 1 - inter / union : 0) + (shift ? SHIFT_PENALTY : 0);
      if (d < best.d) best = { d, shift };
    }
    return best;
  }

  E.extractGrooves = function extractGrooves(tr, opts = {}) {
    const threshold = opts.threshold || THRESHOLD;
    const spb = tr.feel.stepsPerBeat, n = tr.feel.stepsPerBar;
    const beatsPerBar = tr.tempo.beatsPerBar, bpm = tr.tempo.bpm;
    const full = tr.bars.filter(b => b.kind === 'full');
    if (!full.length) return { unitBars: 1, grooves: [], fills: [], units: [], minBars: 2, stepsPerBeat: spb };

    // Do the bars repeat every 2 bars? Compare each bar with the next one and the one after.
    let unitBars = 1;
    if (full.length >= 8 && !opts.unitBars) {
      const f1 = full.map(b => features([b], n));
      let d1 = 0, d2 = 0, c1 = 0, c2 = 0;
      for (let i = 0; i + 1 < full.length; i++) if (full[i + 1].bar === full[i].bar + 1) { d1 += dist(f1[i], f1[i + 1], n).d; c1++; }
      for (let i = 0; i + 2 < full.length; i++) if (full[i + 2].bar === full[i].bar + 2) { d2 += dist(f1[i], f1[i + 2], n).d; c2++; }
      if (c1 && c2 && d2 / c2 < 0.3 && d2 / c2 < 0.6 * (d1 / c1)) unitBars = 2;
    } else if (opts.unitBars) unitBars = opts.unitBars;

    // Units: single bars, or consecutive pairs of full bars.
    const units = [];
    if (unitBars === 1) full.forEach(b => units.push([b]));
    else {
      for (let i = 0; i < full.length; i++) {
        if (i + 1 < full.length && full[i + 1].bar === full[i].bar + 1) { units.push([full[i], full[i + 1]]); i++; }
        else units.push([full[i]]); // a lone bar can't pair up; it will end up as a fill
      }
    }
    const len = n * unitBars;
    const feats = units.map(u => features(u, n));
    const N = units.length;
    const D = Array.from({ length: N }, () => new Float64Array(N));
    const S = Array.from({ length: N }, () => new Int8Array(N));
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
      const r = units[i].length === units[j].length ? dist(feats[i], feats[j], len) : { d: 1, shift: 0 };
      D[i][j] = D[j][i] = r.d; S[i][j] = r.shift; S[j][i] = -r.shift;
    }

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

    // Refine against each group's essence: a bar that just dropped a note still
    // belongs to its groove, but a bar with notes the groove doesn't have is new.
    // Missing notes cost 0.4, extra notes cost 1 (as a share of the essence's weight).
    const voteEssence = (g, ref) => {
      const votes = {};
      g.forEach(i => {
        const shift = i === ref ? 0 : S[ref][i];
        units[i].forEach((bar, k) => Object.entries(bar.tracks).forEach(([track, str]) => {
          for (let s = 0; s < str.length; s++) {
            if (str[s] === '.' || str[s] === '-') continue;
            const key = role(track) + ':' + ((((s + k * n - shift) % len) + len) % len);
            (votes[key] = votes[key] || []).push(str[s]);
          }
        }));
      });
      return votes;
    };
    const essenceFeat = (votes, size) => {
      const f = new Map();
      Object.entries(votes).forEach(([key, chars]) => {
        if (chars.length < size / 2) return;
        const [track, s] = key.split(':');
        const tt = role(track);
        const k2 = tt + ':' + s;
        f.set(k2, Math.max(f.get(k2) || 0, (WEIGHT[tt] || 0.5) * (chars.filter(c => c === 'g').length > chars.length / 2 ? 0.5 : 1)));
      });
      return f;
    };
    const asym = (u, e) => {
      let best = 1e9;
      let total = 0; e.forEach(w => { total += w; });
      if (!total) return 1;
      for (const shift of [0, -1, 1]) {
        let miss = 0, extra = 0;
        const seen = new Set();
        e.forEach((we, key) => {
          const [tt, s] = key.split(':');
          const uk = tt + ':' + ((((+s + shift) % len) + len) % len);
          const wu = u.get(uk) || 0; seen.add(uk);
          if (wu < we) miss += we - wu; else extra += wu - we;
        });
        u.forEach((wu, key) => { if (!seen.has(key)) extra += wu; });
        best = Math.min(best, (0.4 * miss + extra) / total + (shift ? SHIFT_PENALTY : 0));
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
      let ess = seeds.map(g => essenceFeat(voteEssence(g, medoidOf(g)), g.length));
      const sizes = seeds.map(g => g.length);
      // Two essences that are nearly the same are one groove.
      for (let a = 0; a < ess.length; a++) for (let b = ess.length - 1; b > a; b--) {
        // (or a much smaller one is just the bigger groove with a few notes left out)
        if (dist(ess[a], ess[b], len).d < 0.12 || (sizes[b] <= sizes[a] / 3 && asym(ess[b], ess[a]) < 0.15)) { ess.splice(b, 1); sizes.splice(b, 1); }
      }
      const assigned = ess.map(() => []);
      const loose = [];
      units.forEach((u, i) => {
        if (u.length !== unitBars) { loose.push([i]); return; }
        let bi = -1, bd = ASSIGN;
        ess.forEach((e, k) => { const d = asym(feats[i], e); if (d < bd) { bd = d; bi = k; } });
        if (bi >= 0) assigned[bi].push(i); else loose.push([i]);
      });
      const next = assigned.filter(g => g.length).concat(loose);
      const same = next.length === groups.length && next.every(g => groups.some(h => h.length === g.length && h.every(x => g.includes(x))));
      groups = next;
      if (same) break;
    }

    const minBars = opts.minBars || Math.max(2, Math.ceil(0.05 * full.length));

    // Second pass: bars left over after the tight grouping may still be one groove
    // played with small changes from bar to bar (a cymbal hit moved, a kick added).
    // Group the leftovers again with a looser limit; only groups big enough count.
    {
      const lone = groups.filter(g => g.length === 1 && units[g[0]].length === unitBars);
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
      const found = lg.filter(g => g.length * unitBars >= minBars);
      if (found.length) {
        const used = new Set(found.flat());
        groups = groups.filter(g => !(g.length === 1 && used.has(g[0]))).concat(found);
      }
    }
    const barsOf = g => g.reduce((s, i) => s + units[i].length, 0);
    groups.sort((g, h) => barsOf(h) - barsOf(g) || units[g[0]][0].bar - units[h[0]][0].bar);

    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const grooves = [], fills = [];
    const unitLabel = new Array(N);
    groups.forEach(g => {
      const isGroove = barsOf(g) >= minBars && units[g[0]].length === unitBars;
      if (!isGroove) {
        g.forEach(i => { unitLabel[i] = null; fills.push({ bars: units[i].map(b => b.bar) }); });
        return;
      }
      // Medoid: the unit closest to all the others.
      const medoid = medoidOf(g);
      // Essence: notes present in at least half the units, after aligning each to the medoid.
      const tracks = {};
      const votes = {};
      g.forEach(i => {
        const shift = i === medoid ? 0 : S[medoid][i];
        units[i].forEach((bar, k) => {
          Object.entries(bar.tracks).forEach(([track, str]) => {
            for (let s = 0; s < str.length; s++) {
              const ch = str[s];
              if (ch === '.' || ch === '-') continue;
              const pos = (((s + k * n - shift) % len) + len) % len;
              const key = track + ':' + pos;
              (votes[key] = votes[key] || []).push(ch);
            }
          });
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
      // The bar line can drift by a step over a long take. If the essence sits one
      // step off (hits mostly on "e"/"a" instead of on beats and "&"s), slide it back.
      const rot = (str, r) => str.slice(r) + str.slice(0, r);
      if (spb === 4 || spb === 2) {
        const score = r => {
          let s = 0;
          Object.entries(tracks).forEach(([t, arr]) => {
            const str = rot(arr.join(''), r);
            for (let i = 0; i < str.length; i++) if (str[i] !== '.') {
              if (i % spb === 0) s += 1; else if (spb === 4 && i % 2 === 0) s += 0.5;
              if (t === 'kick' && i % n === 0) s += 2;
              if ((t === 'snare' || t === 'snare_rim') && i % (2 * spb) === spb) s += 1.5;
            }
          });
          return s;
        };
        const best = [0, 1, len - 1].reduce((b, r) => score(r) > score(b) + 0.5 ? r : b, 0);
        if (best) Object.keys(tracks).forEach(t => { tracks[t] = rot(tracks[t].join(''), best).split(''); });
      }
      const letter = letters[grooves.length] || '?';
      g.forEach(i => { unitLabel[i] = letter; });
      const order = E.TRACK_ORDER.filter(t => tracks[t]);
      grooves.push({
        letter,
        count: g.length,
        barCount: barsOf(g),
        bars: g.map(i => units[i].map(b => b.bar)).sort((x, y) => x[0] - y[0]),
        typicalBars: units[medoid].map(b => b.bar),
        tightness: g.length > 1 ? 1 - g.reduce((s, i) => s + D[medoid][i], 0) / (g.length - 1) : 1,
        groove: {
          id: 'found-' + letter, name: 'Groove ' + letter, style: 'From your take', bpm: Math.round(bpm),
          beatsPerBar, stepsPerBeat: spb, bars: unitBars, level: 0,
          tracks: Object.fromEntries(order.map(t => [t, tracks[t].join('')])),
        },
      });
    });
    fills.sort((a, b) => a.bars[0] - b.bars[0]);
    return {
      unitBars, stepsPerBeat: spb, minBars, threshold,
      grooves, fills,
      // Bar by bar: which groove each full bar belongs to (null = fill), for the section strip.
      strip: tr.bars.map(b => {
        const u = units.findIndex(unit => unit.includes(b));
        return { bar: b.bar, kind: b.kind, label: u >= 0 ? unitLabel[u] : null };
      }),
    };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
