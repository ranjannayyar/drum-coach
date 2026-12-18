// Answer key for "is this recording swung?" on the Groove MIDI Dataset.
// The dataset doesn't say, so a recording only gets an answer when two
// independent signals agree:
//   1. its style label (jazz swing, shuffles, blues -> swung; rock, funk,
//      pop, soul, ... -> straight), and
//   2. where its off-beat notes sit against the click over the whole
//      recording: near 2/3 of the beat (swung) or near 1/2 (straight).
// Recordings where they disagree, or the timing is in between, get no
// answer and are left out of the swing scores.
'use strict';

const SWING_STYLES = new Set(['jazz', 'jazz/swing', 'jazz/mediumfast', 'jazz/fast', 'blues', 'blues/shuffle', 'rock/shuffle', 'funk/purdieshuffle', 'neworleans/shuffle']);
const UNSURE_STYLES = new Set(['jazz/funk', 'jazz/fusion', 'jazz/march', 'jazz/linear', 'jazz/klezmer', 'neworleans', 'neworleans/funk', 'neworleans/secondline', 'neworleans/chacha', 'reggae', 'afrocuban', 'latin', 'dance']);

// notes: [{ t }] in ms from the first downbeat; bpm: the click.
function timingSwing(notes, bpm) {
  const beat = 60000 / bpm;
  const ph = notes.map(n => (((n.t / beat) % 1) + 1) % 1).filter(p => p > 0.4 && p < 0.72);
  if (ph.length < 16) return null;
  return ph.filter(p => p > 0.583).length / ph.length; // share closer to 2/3 than to 1/2
}

function swingLabel(style, notes, bpm) {
  const s = timingSwing(notes, bpm);
  if (s == null) return null;
  if (SWING_STYLES.has(style)) return s >= 0.7 ? 'swing' : null;
  if (UNSURE_STYLES.has(style) || /shuffle|swing/.test(style)) return null;
  return s <= 0.3 ? 'straight' : null;
}

module.exports = { swingLabel, timingSwing, SWING_STYLES };
