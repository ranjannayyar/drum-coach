// The saved mapping from MIDI notes to kit zones, plus hi-hat pedal calibration.
// Stored in the browser's localStorage so it survives restarts.
(function () {
  'use strict';
  const { DEFAULT_MAP, DEFAULT_HIHAT, zoneById } = window.DrumKit;
  const KEY = 'drumcoach.kitmap.v1';
  const HIHAT_AUTO = 'hihat_auto'; // same note for open and closed: decide by pedal position

  function defaults() {
    return {
      version: 1,
      calibrated: false,
      notes: Object.fromEntries(Object.entries(DEFAULT_MAP).map(([n, z]) => [String(n), z])),
      hihat: Object.assign({}, DEFAULT_HIHAT),
      savedAt: null,
    };
  }

  let map = load();
  let hihatRaw = null; // last raw CC value seen

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === 1 && parsed.notes && parsed.hihat) {
          // Notes the built-in MPS-850 preset knows but this saved map doesn't
          // (e.g. the hi-hat edge, note 22) are filled in from the preset.
          Object.entries(DEFAULT_MAP).forEach(([n, z]) => { if (!(String(n) in parsed.notes)) parsed.notes[String(n)] = z; });
          return parsed;
        }
      }
    } catch (e) { console.warn('Could not read saved kit map', e); }
    return defaults();
  }

  function save(next) {
    map = Object.assign({}, next, { savedAt: new Date().toISOString() });
    localStorage.setItem(KEY, JSON.stringify(map));
    return map;
  }

  function reset() { localStorage.removeItem(KEY); map = defaults(); return map; }

  // 0 = fully closed, 1 = fully open. null if the pedal hasn't moved yet.
  function openness(raw = hihatRaw) {
    if (raw == null) return null;
    const { closedValue, openValue } = map.hihat;
    if (closedValue === openValue) return 0;
    const t = (raw - closedValue) / (openValue - closedValue);
    return Math.max(0, Math.min(1, t));
  }

  // Turn a MIDI note into a zone id (or null if unknown).
  // `o` lets a recorded take resolve with the pedal position it was played with.
  function resolve(note, o = openness()) {
    const z = map.notes[String(note)];
    if (!z) return null;
    if (z === HIHAT_AUTO) {
      return o != null && o >= map.hihat.openThreshold ? 'hh_open' : 'hh_closed';
    }
    return zoneById[z] ? z : null;
  }

  window.DrumKitMap = {
    HIHAT_AUTO,
    get: () => map,
    save, reset, resolve, openness,
    setHihatRaw(v) { hihatRaw = v; },
    getHihatRaw: () => hihatRaw,
    exportJSON: () => JSON.stringify(map, null, 2),
    importJSON(text) {
      const parsed = JSON.parse(text);
      if (!parsed || parsed.version !== 1 || !parsed.notes || !parsed.hihat) throw new Error('That file is not a drum-coach kit map.');
      return save(parsed);
    },
  };
})();
