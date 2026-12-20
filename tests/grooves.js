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
process.exit(fail ? 1 : 0);
