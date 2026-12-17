// Slice 4: grooves as plain JSON, plus a starter library focused on hi-hat patterns.
//
// Groove format (simple enough for the AI coach to write later):
// {
//   "id": "rock-8ths", "name": "Basic rock beat", "style": "Rock", "level": 1,
//   "bpm": 90, "beatsPerBar": 4, "stepsPerBeat": 4,   // 4 = 16ths, 2 = 8ths, 3 = triplets
//   "bars": 1, "focus": "What to listen for",
//   "tracks": { "hihat": "x.x. x.x. x.x. x.x.", "snare": "....x.......x...", "kick": "x.......x.x....." }
// }
// One character per step; spaces and | are ignored.
//   Any drum:  x = hit, X = accent, g = ghost note, . or - = rest
//   hihat:     x/X/g = closed, o/O = open, h = half-open
// Track names: kick, snare, snare_rim, hihat, hh_pedal, tom1-tom4, crash1, crash2, ride, ride_bell.
(function () {
  'use strict';
  const { zoneById } = window.DrumKit;

  const VEL = { x: 92, X: 120, g: 42, o: 95, O: 120, h: 92 };
  const TRACK_ZONES = new Set(['kick', 'snare', 'snare_rim', 'hihat', 'hh_pedal', 'tom1', 'tom2', 'tom3', 'tom4', 'crash1', 'crash2', 'ride', 'ride_bell']);

  const B = (name, o) => Object.assign({ beatsPerBar: 4, stepsPerBeat: 4, bars: 1 }, o, { name });
  const BACKBEAT = '.... x... .... x...';
  const LIBRARY = [
    B('Basic rock beat', { id: 'rock-8ths', style: 'Rock', level: 1, bpm: 90,
      focus: 'Steady 8th notes on the hi-hat. Keep every hi-hat note the same volume.',
      tracks: { hihat: 'x.x. x.x. x.x. x.x.', snare: BACKBEAT, kick: 'x... .... x.x. ....' } }),
    B('Rock beat, accents on the beat', { id: 'rock-8ths-accents', style: 'Rock', level: 1, bpm: 90,
      focus: 'Loud hi-hat on 1 2 3 4, soft on the "&"s. Listen for a clear loud-soft pulse.',
      tracks: { hihat: 'X.x. X.x. X.x. X.x.', snare: BACKBEAT, kick: 'x... .... x.x. ....' } }),
    B('Hi-hat on the off-beats', { id: 'offbeat-8ths', style: 'Dance', level: 1, bpm: 100,
      focus: 'Hi-hat only on the "&"s, kick on every beat. Don\'t let the hi-hat drift onto the beat.',
      tracks: { hihat: '..x. ..x. ..x. ..x.', snare: BACKBEAT, kick: 'x... x... x... x...' } }),
    B('Open hi-hat on the "&" of 4', { id: 'open-and-of-4', style: 'Rock', level: 1, bpm: 90,
      focus: 'Open the hi-hat on the last "&", then close it with your foot exactly on beat 1.',
      tracks: { hihat: 'x.x. x.x. x.x. x.o.', snare: BACKBEAT, kick: 'x... .... x.x. ....' } }),
    B('Open hi-hats on every off-beat', { id: 'disco-opens', style: 'Disco', level: 2, bpm: 105,
      focus: 'Closed on the beat, open on the "&". Your foot closes the hi-hat on every beat.',
      tracks: { hihat: 'x.o. x.o. x.o. x.o.', snare: BACKBEAT, kick: 'x... x... x... x...' } }),
    B('Open on the "&" of 2 and 4', { id: 'open-and-of-2-4', style: 'Rock', level: 2, bpm: 90,
      focus: 'Two openings per bar, both landing with the snare\'s "&". Close cleanly on 3 and 1.',
      tracks: { hihat: 'x.x. x.o. x.x. x.o.', snare: BACKBEAT, kick: 'x... .... x.x. ....' } }),
    B('Straight 16ths', { id: 'straight-16ths', style: 'Pop', level: 2, bpm: 80,
      focus: 'Four even hi-hat notes per beat, with a slight accent on each beat.',
      tracks: { hihat: 'Xxxx Xxxx Xxxx Xxxx', snare: BACKBEAT, kick: 'x... ..x. x... ....' } }),
    B('16ths, accent on the "&"', { id: '16ths-accent-and', style: 'Pop', level: 2, bpm: 80,
      focus: 'The loud note is the "&", not the beat. Keep the other three soft.',
      tracks: { hihat: 'xxXx xxXx xxXx xxXx', snare: BACKBEAT, kick: 'x... ..x. x... ....' } }),
    B('Shuffle (triplets)', { id: 'triplet-shuffle', style: 'Blues', level: 2, bpm: 85, stepsPerBeat: 3,
      focus: 'Hi-hat on the 1st and 3rd triplet of each beat: "long-short" swing feel.',
      tracks: { hihat: 'x.x x.x x.x x.x', snare: '... x.. ... x..', kick: 'x.. ..x x.. ...' } }),
    B('16ths, accents on "e" and "a"', { id: '16ths-accent-e-a', style: 'Funk', level: 3, bpm: 75,
      focus: 'Accents on the in-between 16ths. This is the hard one: the accents fight the beat.',
      tracks: { hihat: 'xXxX xXxX xXxX xXxX', snare: BACKBEAT, kick: 'x... ..x. x... ....' } }),
    B('Funk skip: "1 & a"', { id: 'funk-skip', style: 'Funk', level: 3, bpm: 85,
      focus: 'Hi-hat plays 1, &, a of every beat, skipping the "e". Keep the gap even.',
      tracks: { hihat: 'x.xx x.xx x.xx x.xx', snare: '.... x..g .g.. x...', kick: 'x..x ..x. ..x. ....' } }),
    B('Open on the "a"', { id: 'open-on-a', style: 'Funk', level: 3, bpm: 80,
      focus: '16ths with an open hi-hat on the "a" of 1 and 3, closing on the next beat.',
      tracks: { hihat: 'xxxo xxxx xxxo xxxx', snare: BACKBEAT, kick: 'x... ..x. x... ....' } }),
    B('3-3-2 hi-hat', { id: 'three-three-two', style: 'Latin / Pop', level: 3, bpm: 85,
      focus: 'Hi-hat groups of 3, 3 and 2 sixteenths across each half-bar, over a straight backbeat.',
      tracks: { hihat: 'X..X ..X. X..X ..X.', snare: BACKBEAT, kick: 'x... .... x... ....' } }),
    B('Foot hi-hat on 2 and 4 with ride', { id: 'ride-foot-hat', style: 'Jazz / Rock', level: 3, bpm: 90,
      focus: 'Ride plays 8ths while your hi-hat foot chicks on 2 and 4 with the snare.',
      tracks: { ride: 'x.x. x.x. x.x. x.x.', hh_pedal: '.... x... .... x...', snare: BACKBEAT, kick: 'x... .... x.x. ....' } }),
    B('Hi-hat on "e" and "a" only', { id: 'e-and-a-only', style: 'Funk', level: 4, bpm: 70,
      focus: 'No hi-hat on the beat or the "&". Count "1 e & a" out loud and play only e and a.',
      tracks: { hihat: '.x.x .x.x .x.x .x.x', snare: BACKBEAT, kick: 'x... ..x. x... ....' } }),
  ];

  const clean = s => String(s || '').replace(/[\s|]/g, '');
  const steps = g => g.beatsPerBar * g.stepsPerBeat * g.bars;

  function validate(g) {
    const errs = [];
    if (!g || typeof g !== 'object') return ['Not a groove object.'];
    if (!g.name) errs.push('Missing "name".');
    if (!(g.bpm >= 30 && g.bpm <= 260)) errs.push('"bpm" must be between 30 and 260.');
    if (!g.tracks || typeof g.tracks !== 'object') errs.push('Missing "tracks".');
    const n = steps(Object.assign({ beatsPerBar: 4, stepsPerBeat: 4, bars: 1 }, g));
    Object.entries(g.tracks || {}).forEach(([k, v]) => {
      if (!TRACK_ZONES.has(k)) errs.push(`Unknown track "${k}".`);
      const c = clean(v);
      if (c.length !== n) errs.push(`Track "${k}" has ${c.length} steps; expected ${n}.`);
      if (/[^xXgoOh.\-]/.test(c)) errs.push(`Track "${k}" has characters other than x X g o O h . -`);
    });
    return errs;
  }

  function normalise(g) {
    return Object.assign({ beatsPerBar: 4, stepsPerBeat: 4, bars: 1, level: 1, style: '', focus: '' }, g,
      { id: g.id || 'groove-' + Date.now() });
  }

  // Note events for `loops` repetitions, in ms from beat 1. Muted tracks are left out.
  function events(g, { bpm = g.bpm, loops = 1, mute = new Set() } = {}) {
    const stepMs = 60000 / bpm / g.stepsPerBeat;
    const n = steps(g);
    const out = [];
    for (let loop = 0; loop < loops; loop++) {
      Object.entries(g.tracks).forEach(([track, str]) => {
        if (mute.has(track)) return;
        clean(str).split('').forEach((ch, i) => {
          if (ch === '.' || ch === '-') return;
          let zone = track, openness = 0;
          if (track === 'hihat') {
            zone = ch === 'o' || ch === 'O' ? 'hh_open' : ch === 'h' ? 'hh_open' : 'hh_closed';
            openness = ch === 'o' || ch === 'O' ? 1 : ch === 'h' ? 0.45 : 0;
          }
          const step = loop * n + i;
          out.push({ t: step * stepMs, step, zone, track, piece: zoneById[zone].piece, velocity: VEL[ch] || 92, openness, accent: ch === 'X' || ch === 'O', ghost: ch === 'g' });
        });
      });
    }
    return out.sort((a, b) => a.t - b.t);
  }

  // User grooves (imported files, and later the AI coach's) live next to the library.
  const STORE = 'drumcoach.grooves.v1';
  function userGrooves() { try { return JSON.parse(localStorage.getItem(STORE) || '[]'); } catch (e) { return []; } }
  function addUserGroove(g) {
    const list = userGrooves().filter(x => x.id !== g.id);
    list.unshift(g); localStorage.setItem(STORE, JSON.stringify(list)); return g;
  }
  function removeUserGroove(id) { localStorage.setItem(STORE, JSON.stringify(userGrooves().filter(x => x.id !== id))); }

  window.DrumGrooves = {
    LIBRARY: LIBRARY.map(normalise), all: () => userGrooves().map(g => Object.assign({ user: true }, normalise(g))).concat(LIBRARY.map(normalise)),
    validate, normalise, events, steps, clean, addUserGroove, removeUserGroove,
  };
})();
