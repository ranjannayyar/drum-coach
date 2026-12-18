// Synthetic takes with a known answer: a written groove "played" by a
// simulated drummer (timing wobble, tempo drift, loudness wobble, double
// triggers, rim bleed). Deterministic: the same seed gives the same take.
'use strict';

function rng(seed) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  next.normal = () => { let u = 0, v = 0; while (!u) u = next(); while (!v) v = next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  return next;
}

// How a simulated player plays. Times in ms.
const PROFILES = {
  tight:  { jitter: 4,  driftPerBar: 0,   vel: 4,  bias: { kick: 2, snare: 0, hihat: -2 }, doubles: 0,    bleed: false, latency: 0 },
  human:  { jitter: 10, driftPerBar: -6,  vel: 8,  bias: { kick: 6, snare: 3, hihat: -4 }, doubles: 0.02, bleed: false, latency: 20 },
  sloppy: { jitter: 18, driftPerBar: 14,  vel: 12, bias: { kick: 10, snare: -6, hihat: -8 }, doubles: 0.06, bleed: true, latency: 0 },
};

const VEL = { x: 92, X: 120, g: 42, o: 95, O: 120, h: 92 };
const PIECE = { kick: 'kick', snare: 'snare', snare_rim: 'snare', hihat: 'hihat', hh_pedal: 'hihat', tom1: 'tom1', tom2: 'tom2', tom3: 'tom3', tom4: 'tom4', crash1: 'crash1', crash2: 'crash2', ride: 'ride', ride_bell: 'ride' };
const clean = s => String(s || '').replace(/[\s|]/g, '');

// groove: app groove format. Returns { take, truth }.
// truth.notes: [{ bar, step, track, char, off }] (off = intended timing error vs the click)
function perform(groove, { profile = 'human', bars = 4, seed = 1, bpm = groove.bpm } = {}) {
  const P = PROFILES[profile];
  const R = rng(seed);
  const spb = groove.stepsPerBeat, bpb = groove.beatsPerBar || 4;
  const stepsPerLoop = spb * bpb * (groove.bars || 1);
  const stepMs = 60000 / bpm / spb, barMs = stepMs * spb * bpb;
  const hits = [], notes = [];
  const loops = Math.ceil(bars / (groove.bars || 1));
  for (let loop = 0; loop < loops; loop++) {
    Object.entries(groove.tracks).forEach(([track, str]) => {
      clean(str).split('').forEach((ch, i) => {
        if (ch === '.' || ch === '-') return;
        const step = loop * stepsPerLoop + i;
        const bar = Math.floor(step / (spb * bpb)) + 1;
        if (bar > bars) return;
        let zone = track, openness = 0;
        if (track === 'hihat') { zone = /[oO]/.test(ch) ? 'hh_open' : 'hh_closed'; openness = /[oO]/.test(ch) ? 1 : ch === 'h' ? 0.35 : 0; }
        const piece = PIECE[track];
        const off = (bar - 1 + (step % (spb * bpb)) / (spb * bpb)) * P.driftPerBar + (P.bias[piece] || 0) + R.normal() * P.jitter;
        const t = step * stepMs + off + P.latency;
        const velocity = Math.max(1, Math.min(127, Math.round((VEL[ch] || 92) + R.normal() * P.vel)));
        hits.push({ t: Math.round(t * 10) / 10, zone, velocity, openness, _note: notes.length });
        notes.push({ bar, step: step % (spb * bpb), track, char: ch, off, hit: null });
        if (R() < P.doubles) hits.push({ t: Math.round((t + 4 + R() * 10) * 10) / 10, zone, velocity: Math.max(1, velocity - 30), openness });
        if (P.bleed && track === 'snare_rim') hits.push({ t: Math.round((t + 2) * 10) / 10, zone: 'snare', velocity: Math.max(1, velocity - 40), openness: 0 });
      });
    });
  }
  hits.sort((a, b) => a.t - b.t);
  hits.forEach((h, k) => { if (h._note != null) notes[h._note].hit = k; delete h._note; });
  const take = { id: `synth-${groove.id}-${profile}-${seed}`, createdAt: '2026-01-01T00:00:00.000Z', bpm, beatsPerBar: bpb, bars, countInBeats: 4, hits };
  return { take, truth: { groove, notes, latencyMs: P.latency, bpmPlayed: bpm / (1 + P.driftPerBar / barMs), stepsPerBeat: spb } };
}

module.exports = { perform, PROFILES, rng };
