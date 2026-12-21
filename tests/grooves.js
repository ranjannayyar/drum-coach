// Groove finder check: synthetic long takes built from known grooves, played with
// timing jitter and 5% dropped notes, must come back as the same grooves.
// Run: node tests/grooves.js
const E = require('../engine');
let seed = 7;
const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const G = {
  A: { h: 'x.x.x.x.x.x.x.x.', s: '....x.......x...', k: 'x.......x.x.....' },
  B: { h: 'x.xxx.xxx.xxx.xx', s: '....x..g.g..x...', k: 'x..x..x...x.....' },
  C: { h: 'x.o.x.o.x.o.x.o.', s: '....x.......x...', k: 'x...x...x...x...' },
  D: { h: 'x.x.x.x.x.x.x.x.', s: '....x.......x...', k: 'x.....x...x.....' },
  // One groove played with a cymbal hit and a kick moved from bar to bar.
  E: { h: 'x.x.x.x.x...x...', s: '...x..x..x..x...', k: 'x....x..x..x....' },
  F: { h: 'x.x.x.x...x.x.x.', s: '...x..x..x..x...', k: 'x....x.....x....' },
  // Groove A with the right hand on the ride, and with a crash on the 1.
  R: { h: 'x.x.x.x.x.x.x.x.', s: '....x.......x...', k: 'x.......x.x.....', on: 'ride' },
  X: { h: 'x.x.x.x.x.x.x.x.', s: '....x.......x...', k: 'x.......x.x.....', crash: true },
};
function run(seq, drop = 0.05) {
  const hits = [], bpm = 100, st = 60000 / bpm / 4;
  seq.split('').forEach((L, b) => {
    const g = G[L];
    [['h', g.on || 'hh_closed', g.on ? 51 : 42], ['s', 'snare', 38], ['k', 'kick', 36]].forEach(([key, zone, note]) => g[key].split('').forEach((c, i) => {
      if (c === '.' || rand() < drop) return;
      const z = g.crash && key === 'h' && i === 0 ? 'crash1' : c === 'o' ? 'hh_open' : zone;
      hits.push({ t: (b * 16 + i) * st + (rand() - 0.5) * 20, note, zone: z, velocity: c === 'g' ? 40 : 90, openness: c === 'o' ? 1 : 0 });
    }));
    if (b % 8 === 7) [12, 13, 14, 15].forEach(i => hits.push({ t: (b * 16 + i) * st, note: 48, zone: 'tom1', velocity: 100 }));
  });
  hits.sort((a, b) => a.t - b.t);
  const tr = E.transcribe({ hits, tempo: { bpm, beatsPerBar: 4 }, bars: seq.length, latencyMs: 0, grid: 'auto' });
  return E.extractGrooves(tr);
}
let fail = 0;
// A found groove's track on the 16th grid (a take with only 8th notes comes back on 8ths).
const at16 = (g, t) => { const str = g.groove.tracks[t] || ''; return g.groove.stepsPerBeat === 2 ? str.split('').map(c => c + '.').join('') : str; };
function expect(name, seq, want) {
  const r = run(seq);
  const got = r.grooves.length;
  // Each wanted groove's essence must be found (by kick + snare + hi-hat pattern).
  const missing = want.filter(L => !r.grooves.some(g => g.groove.bars === 1 && g.groove.tracks.kick === G[L].k && g.groove.tracks.hihat === G[L].h));
  const ok = got === want.length && !missing.length;
  if (!ok) fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${got} grooves${missing.length ? `, missing ${missing.join(',')}` : ''}  ${r.strip.map(s => s.label || '.').join('')}`);
}
expect('three grooves', 'AAAAAAAABBBBBBBBAAAACCCCCCCCAAAA', ['A', 'B', 'C']);
expect('four grooves, one kick note apart', 'AAAAAAAADDDDDDDDCCCCCCCCBBBBBBBBAAAAAAAACCCCCCCCDDDDDDDDBBBBBBBB', ['A', 'B', 'C', 'D']);
// Bars that vary a little from bar to bar must still make one groove (no dropped
// notes here: two bars are too few to average them out).
const ef = run('AAAAAAAAEFBBBBBBBB', 0);
const efG = ef.grooves.find(g => g.bars.every(b => b[0] >= 9 && b[0] <= 12));
const okEf = ef.grooves.length === 3 && efG && efG.barCount === 2;
if (!okEf) fail++;
console.log(`${okEf ? 'ok  ' : 'FAIL'} varied bars: ${ef.grooves.length} grooves  ${ef.strip.map(s => s.label || '.').join('')}`);
// Same hands and feet on another cymbal, or with a crash on the 1, is the same groove.
const rx = run('AAAAXAAARRRRXRRRBBBBBBBB');
const rxA = rx.grooves.find(g => g.groove.tracks.kick === G.A.k);
const okRx = rx.grooves.length === 2 && rxA && rxA.barCount >= 14;
if (!okRx) fail++;
console.log(`${okRx ? 'ok  ' : 'FAIL'} ride / crash: ${rx.grooves.length} grooves  ${rx.strip.map(s => s.label || '.').join('')}`);
const two = run('ABABABABABABABABCCCCCCCC');
const okTwo = two.unitBars === 2 && two.grooves.length === 2;
if (!okTwo) fail++;
console.log(`${okTwo ? 'ok  ' : 'FAIL'} 2-bar pattern: unit ${two.unitBars} bars, ${two.grooves.length} grooves`);

// Free playing with tempo changes: one stretch at 100 BPM, a pause, then the same
// groove at 90 BPM with the first beat of the next bar played early. The beat
// tracker must keep the backbeat on 2 and 4 in both, so it's one groove.
function free(parts) {
  const hits = [];
  let t = 1000;
  parts.forEach(({ bars, bpm, g, pauseMs = 0 }) => {
    t += pauseMs;
    const st = 60000 / bpm / 4;
    for (let b = 0; b < bars; b++) {
      [['h', 'hh_closed', 42], ['s', 'snare', 38], ['k', 'kick', 36]].forEach(([key, zone, note]) => G[g][key].split('').forEach((c, i) => {
        if (c === '.' || rand() < 0.03) return;
        hits.push({ t: t + (b * 16 + i) * st + (rand() - 0.5) * 16, note, zone, velocity: 90, openness: 0 });
      }));
    }
    t += bars * 16 * st;
  });
  hits.sort((a, b) => a.t - b.t);
  const bt = E.trackBeats(hits, { bpm: 95 });
  const bpm = Math.round(bt.bpm * 10) / 10;
  const hs = E.warpHits(hits, bt.beats, bpm);
  const tr = E.transcribe({ hits: hs, tempo: { bpm, beatsPerBar: 4 }, bars: Math.ceil(Math.max(...hs.map(h => h.t)) / (240000 / bpm)) + 1, latencyMs: 0, grid: 'auto' });
  return E.extractGrooves(tr);
}
const tempo = free([{ bars: 12, bpm: 100, g: 'A' }, { bars: 12, bpm: 90, g: 'A', pauseMs: 2600 }]);
const okTempo = tempo.grooves.length === 1 && tempo.grooves[0].barCount >= 20 && at16(tempo.grooves[0], 'kick') === G.A.k && at16(tempo.grooves[0], 'snare') === G.A.s;
if (!okTempo) fail++;
console.log(`${okTempo ? 'ok  ' : 'FAIL'} tempo change + pause: ${tempo.grooves.length} grooves, ${tempo.grooves.map(g => g.barCount + ' bars').join(', ')}  ${tempo.strip.map(s => s.label || '.').join('')}`);

// A 6-count cycle (3 beats: hi-hat 8ths, snare on count 4, kick on counts 1 and 3)
// played across 4/4 bars after a 4/4 groove: it must come back as a 3-beat groove.
G.S = { h: 'x.x.x.x.x.x.', s: '......x.....', k: 'x...x.......' };
function cycle(seq4, cycles) {
  const hits = [], bpm = 110, st = 60000 / bpm / 4;
  let step = 0;
  const put = (g, len) => [['h', 'hh_closed', 42], ['s', 'snare', 38], ['k', 'kick', 36]].forEach(([key, zone, note]) => g[key].slice(0, len).split('').forEach((c, i) => {
    if (c === '.' || rand() < 0.03) return;
    hits.push({ t: (step + i) * st + (rand() - 0.5) * 16, note, zone, velocity: 90, openness: 0 });
  }));
  seq4.split('').forEach(L => { put(G[L], 16); step += 16; });
  for (let c = 0; c < cycles; c++) { put(G.S, 12); step += 12; }
  hits.sort((a, b) => a.t - b.t);
  const tr = E.transcribe({ hits, tempo: { bpm, beatsPerBar: 4 }, bars: Math.ceil(step / 16), latencyMs: 0, grid: 'auto' });
  return E.extractGrooves(tr);
}
const six = cycle('AAAAAAAA', 32);
const sixG = six.grooves.find(g => g.groove.beatsPerBar === 3);
const okSix = six.grooves.length === 2 && sixG && at16(sixG, 'kick') === G.S.k && at16(sixG, 'snare') === G.S.s && sixG.barCount >= 20;
if (!okSix) fail++;
console.log(`${okSix ? 'ok  ' : 'FAIL'} 6-count cycle: ${six.grooves.map(g => `${g.letter} ${g.groove.beatsPerBar}/4 ${g.barCount} bars`).join(', ')}  ${six.strip.map(s => s.label || '.').join('')}`);

// A 2-bar phrase in the middle of a take: a steady bar, then an answering bar that
// changes each time (open hi-hat, extra snare notes). Only that part is 2 bars long.
G.P = { h: 'x.x.x.x.x.x.x.x.', s: '....x.......x...', k: 'x.....x...x.....' };
G.Q = { h: 'x.x.x.x.x.o.x.x.', s: '....x..x....x.x.', k: 'x.....x.........' };
G.U = { h: 'x.x.x.x.x.x.o.o.', s: '....x..x....x.xx', k: 'x.....x.........' };
G.V = { h: 'x.x.x.o.x.x.x.x.', s: '....x..x..x.x...', k: 'x.........x.....' };
const phrase = run('AAAAAAAAPQPUPVPQPUPVCCCCCCCC', 0);
const phG = phrase.grooves.find(g => g.groove.bars === 2);
const okPhrase = phrase.grooves.length === 3 && phG && at16(phG, 'kick').slice(0, 16) === G.P.k && phG.barCount >= 10;
if (!okPhrase) fail++;
console.log(`${okPhrase ? 'ok  ' : 'FAIL'} 2-bar phrase inside a take: ${phrase.grooves.map(g => `${g.letter} ${g.groove.bars} bar${g.groove.bars > 1 ? 's' : ''}`).join(', ')}  ${phrase.strip.map(s => s.label || '.').join('')}`);
process.exit(fail ? 1 : 0);
