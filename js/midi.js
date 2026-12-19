// Thin wrapper around the Web MIDI API.
// Emits normalised events: { type: 'hit' | 'cc' | 'aftertouch', note, velocity, cc, value, time, input }
(function () {
  'use strict';

  const listeners = new Set();
  const rawListeners = new Set(); // every message, including ones the app ignores (troubleshooting)
  let access = null;
  let selectedInputId = 'all';

  function emit(ev) { listeners.forEach(fn => fn(ev)); }

  function onMessage(e) {
    const [status, d1 = 0, d2 = 0] = e.data;
    const cmd = status & 0xf0;
    const channel = (status & 0x0f) + 1;
    const time = e.timeStamp; // ms, same clock as performance.now()
    const input = e.currentTarget && e.currentTarget.name;
    if (selectedInputId !== 'all' && e.currentTarget && e.currentTarget.id !== selectedInputId) return;
    if (rawListeners.size) rawListeners.forEach(fn => fn({ data: Array.from(e.data), time, input }));

    if (cmd === 0x90 && d2 > 0) {
      emit({ type: 'hit', note: d1, velocity: d2, channel, time, input });
    } else if (cmd === 0xb0) {
      emit({ type: 'cc', cc: d1, value: d2, channel, time, input });
    } else if (cmd === 0xa0) {
      // Polyphonic aftertouch: e-kits use this for cymbal chokes.
      emit({ type: 'aftertouch', note: d1, value: d2, channel, time, input });
    }
    // Note-offs (0x80, or 0x90 with velocity 0) are ignored: drums only care about the strike.
  }

  function wireInputs() {
    if (!access) return;
    access.inputs.forEach(input => { input.onmidimessage = onMessage; });
  }

  async function connect(onStateChange) {
    if (!navigator.requestMIDIAccess) {
      throw new Error('This browser has no Web MIDI. Please use Google Chrome.');
    }
    access = await navigator.requestMIDIAccess({ sysex: false });
    wireInputs();
    access.onstatechange = () => { wireInputs(); onStateChange && onStateChange(listInputs()); };
    return listInputs();
  }

  function listInputs() {
    if (!access) return [];
    return Array.from(access.inputs.values()).map(i => ({ id: i.id, name: i.name, manufacturer: i.manufacturer, state: i.state }));
  }

  window.DrumMidi = {
    connect,
    listInputs,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    onRaw(fn) { rawListeners.add(fn); return () => rawListeners.delete(fn); },
    selectInput(id) { selectedInputId = id; },
    // Lets the keyboard test mode (and automated tests) inject events.
    inject(ev) { emit(Object.assign({ time: performance.now(), input: 'keyboard' }, ev)); },
  };
})();
