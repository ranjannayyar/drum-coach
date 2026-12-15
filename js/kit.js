// Kit definition: the pads the app knows about, and a starting note map.
// The starting map uses common General MIDI drum notes. The calibration step
// replaces it with whatever your MPS-850 actually sends.
(function () {
  'use strict';

  // Each "zone" is something you can hit. Several zones can share one
  // on-screen "piece" (e.g. snare head + snare rim both light the snare).
  const ZONES = [
    { id: 'kick',      piece: 'kick',   label: 'Kick',              prompt: 'Hit the kick pedal a few times.' },
    { id: 'snare',     piece: 'snare',  label: 'Snare (head)',      prompt: 'Hit the middle of the snare head.' },
    { id: 'snare_rim', piece: 'snare',  label: 'Snare (rim)',       prompt: 'Hit the snare rim (rimshot / cross-stick).', optional: true },
    { id: 'hh_closed', piece: 'hihat',  label: 'Hi-hat closed',     prompt: 'Keep the hi-hat pedal pressed down and hit the hi-hat bow and edge.' },
    { id: 'hh_open',   piece: 'hihat',  label: 'Hi-hat open',       prompt: 'Lift your foot so the hi-hat is fully open, then hit the bow and edge.' },
    { id: 'hh_pedal',  piece: 'hihat',  label: 'Hi-hat pedal chick', prompt: 'With sticks down, press the hi-hat pedal sharply a few times (the "chick").', optional: true },
    { id: 'tom1',      piece: 'tom1',   label: 'Tom 1',             prompt: 'Hit tom 1 (the highest rack tom).' },
    { id: 'tom2',      piece: 'tom2',   label: 'Tom 2',             prompt: 'Hit tom 2.' },
    { id: 'tom3',      piece: 'tom3',   label: 'Tom 3',             prompt: 'Hit tom 3.', optional: true },
    { id: 'tom4',      piece: 'tom4',   label: 'Floor tom',         prompt: 'Hit the floor tom.' },
    { id: 'crash1',    piece: 'crash1', label: 'Crash 1',           prompt: 'Hit crash 1 on the bow and the edge.' },
    { id: 'crash2',    piece: 'crash2', label: 'Crash 2',           prompt: 'Hit crash 2 on the bow and the edge.', optional: true },
    { id: 'ride',      piece: 'ride',   label: 'Ride (bow/edge)',   prompt: 'Hit the ride on the bow and the edge.' },
    { id: 'ride_bell', piece: 'ride',   label: 'Ride bell',         prompt: 'Hit the ride bell.', optional: true },
  ];

  // On-screen pieces, positioned on a top-down kit view (percent of the stage).
  // x/y are percent of the stage's width/height; r is percent of its width.
  const PIECES = [
    { id: 'crash1', label: 'Crash 1', x: 14, y: 20, r: 10,  kind: 'cymbal' },
    { id: 'crash2', label: 'Crash 2', x: 58, y: 12, r: 10,  kind: 'cymbal' },
    { id: 'ride',   label: 'Ride',    x: 85, y: 32, r: 11,  kind: 'cymbal' },
    { id: 'hihat',  label: 'Hi-hat',  x: 10, y: 52, r: 9,   kind: 'cymbal' },
    { id: 'tom1',   label: 'Tom 1',   x: 34, y: 34, r: 7,   kind: 'drum' },
    { id: 'tom2',   label: 'Tom 2',   x: 50, y: 36, r: 7,   kind: 'drum' },
    { id: 'tom3',   label: 'Tom 3',   x: 66, y: 46, r: 7.5, kind: 'drum' },
    { id: 'tom4',   label: 'Floor',   x: 74, y: 74, r: 9.5, kind: 'drum' },
    { id: 'snare',  label: 'Snare',   x: 28, y: 64, r: 8.5, kind: 'drum' },
    { id: 'kick',   label: 'Kick',    x: 50, y: 78, r: 11,  kind: 'kick' },
  ];

  // Starting map: Ranjan's calibrated Millenium MPS-850 (also in presets/mps850.json).
  // Calibration overwrites this. 'hihat_auto' = same note open and closed,
  // decided by the hi-hat pedal position.
  const DEFAULT_MAP = {
    36: 'kick',
    38: 'snare', 40: 'snare_rim',
    42: 'hh_closed', 22: 'hihat_auto', 26: 'hihat_auto', 46: 'hihat_auto', 44: 'hh_pedal', // 22/26 = hi-hat edge
    48: 'tom1', 45: 'tom2', 43: 'tom4',
    49: 'crash1', 55: 'crash1',
    51: 'crash2',
    52: 'ride', 57: 'ride',
  };
  const DEFAULT_HIHAT = { cc: 4, closedValue: 77, openValue: 0, openThreshold: 0.5 };


  const zoneById = Object.fromEntries(ZONES.map(z => [z.id, z]));
  const pieceById = Object.fromEntries(PIECES.map(p => [p.id, p]));

  window.DrumKit = { ZONES, PIECES, DEFAULT_MAP, DEFAULT_HIHAT, zoneById, pieceById };
})();
