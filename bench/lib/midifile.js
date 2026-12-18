// Minimal Standard MIDI File reader: note-ons and controller changes, in ms,
// following the file's tempo changes. Enough for drum performances.
'use strict';

function readMidi(buf) {
  let p = 0;
  const u32 = () => { const v = buf.readUInt32BE(p); p += 4; return v; };
  const u16 = () => { const v = buf.readUInt16BE(p); p += 2; return v; };
  const vlq = () => { let v = 0, b; do { b = buf[p++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
  if (buf.toString('ascii', 0, 4) !== 'MThd') throw new Error('Not a MIDI file');
  p = 4; const hlen = u32(); u16(); const ntrk = u16(); const div = u16(); p = 8 + hlen;
  if (div & 0x8000) throw new Error('SMPTE time not supported');
  const raw = []; // { tick, kind, ... }
  for (let k = 0; k < ntrk; k++) {
    if (buf.toString('ascii', p, p + 4) !== 'MTrk') throw new Error('Bad track');
    p += 4; const len = u32(); const end = p + len;
    let tick = 0, status = 0;
    while (p < end) {
      tick += vlq();
      let b = buf[p];
      if (b & 0x80) { status = b; p++; } else if (!status) throw new Error('Running status without status');
      const type = status & 0xf0;
      if (status === 0xff) { const mt = buf[p++]; const ml = vlq(); if (mt === 0x51) raw.push({ tick, kind: 'tempo', usPerBeat: (buf[p] << 16) | (buf[p + 1] << 8) | buf[p + 2] }); p += ml; status = 0; }
      else if (status === 0xf0 || status === 0xf7) { p += vlq(); status = 0; }
      else if (type === 0x90 || type === 0x80) { const note = buf[p++], vel = buf[p++]; if (type === 0x90 && vel > 0) raw.push({ tick, kind: 'note', note, velocity: vel }); }
      else if (type === 0xb0) { const cc = buf[p++], val = buf[p++]; raw.push({ tick, kind: 'cc', cc, value: val }); }
      else if (type === 0xc0 || type === 0xd0) p += 1;
      else p += 2;
    }
    p = end;
  }
  raw.sort((a, b) => a.tick - b.tick || (a.kind === 'tempo' ? -1 : 0));
  let usPerBeat = 500000, lastTick = 0, ms = 0, firstTempo = null;
  const events = [];
  raw.forEach(e => {
    ms += ((e.tick - lastTick) * usPerBeat) / div / 1000; lastTick = e.tick;
    if (e.kind === 'tempo') { usPerBeat = e.usPerBeat; if (firstTempo == null) firstTempo = 60e6 / usPerBeat; }
    else events.push(Object.assign({ t: ms }, e));
  });
  return { events, bpm: firstTempo };
}

module.exports = { readMidi };
