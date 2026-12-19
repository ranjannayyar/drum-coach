// Shared AudioContext, a synthesised drum kit, and the click.
// Sounds are generated with Web Audio (no sample files): good enough to
// recognise a groove. Real samples can replace them later.
(function () {
  'use strict';

  let ctx = null;
  let master = null;
  let noise = null;
  let kitGain = null;
  let clickGain = null;
  let openHat = null; // the ringing open hi-hat, so a closed hit can choke it

  function get() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
      // The kit plays about as loud as the demo clips Ranjan picked it from, with a
      // limiter that only catches the loudest peaks so the balance between drums is kept.
      const makeup = ctx.createGain(); makeup.gain.value = 2.8;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.002; limiter.release.value = 0.1;
      kitGain = ctx.createGain(); kitGain.gain.value = 0.8; kitGain.connect(makeup); makeup.connect(limiter); limiter.connect(master);
      clickGain = ctx.createGain(); clickGain.gain.value = 0.6; clickGain.connect(master);
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return ctx;
  }

  async function resume() { const c = get(); if (c.state !== 'running') await c.resume(); return c; }

  // performance.now() time at which audio scheduled for `audioTime` is actually heard.
  function heardAt(audioTime) {
    const c = get();
    const ts = c.getOutputTimestamp ? c.getOutputTimestamp() : null;
    if (ts && ts.performanceTime > 0) return ts.performanceTime + (audioTime - ts.contextTime) * 1000;
    return performance.now() + (audioTime - c.currentTime) * 1000 + (c.outputLatency || c.baseLatency || 0) * 1000;
  }
  // Inverse: the audio-clock time that will be heard at performance time `perf`.
  function audioTimeFor(perf) { return get().currentTime + (perf - heardAt(get().currentTime)) / 1000; }

  // ---------- building blocks ----------
  function env(t, peak, decay, attack = 0.001) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    return g;
  }
  function noiseSrc(t, dur) {
    const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true;
    s.start(t); s.stop(t + dur + 0.05); return s;
  }
  function filter(type, freq, q = 0.7) { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f; }
  function chain(...nodes) { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes[nodes.length - 1]; }

  // Six detuned square waves: the classic analogue "metal" for cymbals.
  function metal(t, dur, base) {
    const out = ctx.createGain(); out.gain.value = 0.25;
    [2, 3, 4.16, 5.43, 6.79, 8.21].forEach(r => {
      const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = base * r;
      o.connect(out); o.start(t); o.stop(t + dur + 0.05);
    });
    return out;
  }

  const TOM_PITCH = { tom1: 230, tom2: 180, tom3: 145, tom4: 105 };

  // ---------- the kit ----------
  function synthPlay(zone, velocity = 100, when = 0, openness = 0, dest = null) {
    const c = get();
    const t = Math.max(when || 0, c.currentTime);
    const v = Math.pow(Math.max(1, velocity) / 127, 1.4);
    const out = dest || kitGain;

    if (zone === 'kick') {
      const o = c.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.13);
      chain(o, env(t, 1.0 * v, 0.42), out); o.start(t); o.stop(t + 0.5);
      chain(noiseSrc(t, 0.02), filter('highpass', 1500), env(t, 0.25 * v, 0.015), out);
    } else if (zone === 'snare') {
      chain(noiseSrc(t, 0.25), filter('highpass', 1200), env(t, 0.7 * v, 0.2), out);
      const o = c.createOscillator(); o.type = 'triangle';
      o.frequency.setValueAtTime(240, t); o.frequency.exponentialRampToValueAtTime(170, t + 0.08);
      chain(o, env(t, 0.6 * v, 0.1), out); o.start(t); o.stop(t + 0.2);
    } else if (zone === 'snare_rim') {
      chain(noiseSrc(t, 0.08), filter('bandpass', 2600, 2), env(t, 0.9 * v, 0.06), out);
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = 480;
      chain(o, env(t, 0.6 * v, 0.05), out); o.start(t); o.stop(t + 0.1);
    } else if (TOM_PITCH[zone]) {
      const f = TOM_PITCH[zone];
      const o = c.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(f * 1.5, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.12);
      const decay = 0.3 + (230 - f) / 400;
      chain(o, env(t, 0.9 * v, decay), out); o.start(t); o.stop(t + decay + 0.1);
      chain(noiseSrc(t, 0.05), filter('lowpass', 3000), env(t, 0.15 * v, 0.04), out);
    } else if (zone === 'hh_closed' || zone === 'hh_open' || zone === 'hh_pedal') {
      // Any new hi-hat sound chokes a ringing open hi-hat.
      if (openHat) { openHat.gain.cancelScheduledValues(t); openHat.gain.setTargetAtTime(0.0001, t, 0.01); openHat = null; }
      const open = zone === 'hh_open';
      const decay = zone === 'hh_pedal' ? 0.04 : open ? 0.18 + 0.5 * Math.max(0.3, openness || 1) : 0.05;
      const peak = (zone === 'hh_pedal' ? 0.35 : 0.6) * v;
      const g = env(t, peak, decay);
      chain(metal(t, decay + 0.05, 40), filter('bandpass', 10000, 1), filter('highpass', 7000), g, out);
      if (open) openHat = g;
    } else if (zone === 'crash1' || zone === 'crash2') {
      const dur = 1.6;
      const base = zone === 'crash1' ? 42 : 47;
      chain(metal(t, dur, base), filter('highpass', 4500), env(t, 0.55 * v, dur), out);
      chain(noiseSrc(t, dur), filter('highpass', 5000), env(t, 0.35 * v, dur * 0.8), out);
    } else if (zone === 'ride') {
      chain(metal(t, 0.9, 52), filter('bandpass', 7000, 1.2), env(t, 0.45 * v, 0.8), out);
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = 3200;
      chain(o, env(t, 0.06 * v, 0.6), out); o.start(t); o.stop(t + 0.7);
    } else if (zone === 'ride_bell') {
      [780, 1170, 1640].forEach((f, i) => {
        const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f;
        chain(o, env(t, (0.35 - i * 0.08) * v, 0.9), out); o.start(t); o.stop(t + 1);
      });
    }
  }

  // ---------- sampled kit ("Naked Drums" by Wilkinson Audio, CC BY 4.0, see samples/README.md) ----------
  // Most sounds are a list of recordings ordered softest to loudest ("ranked"), picked the same
  // way as the demo clips Ranjan chose the kit from.
  let samples = null;      // { name: { gain, peak, ranked: [AudioBuffer] } or { ..., layers: [{ lo, hi, buffers, next }] } }
  let samplesState = 'idle';
  let lastPlayed = null; // what the last sampled hit actually played (shown in Sound check)
  const SAMPLE_FOR = {
    kick: 'kick', snare: 'snare', snare_rim: 'snare_rim',
    tom1: 'tom1', tom2: 'tom2', tom3: 'tom3', tom4: 'tom4',
    crash1: 'crash1', crash2: 'crash2', ride: 'ride', ride_bell: 'ride_bell',
    hh_closed: 'hh_closed', hh_pedal: 'hh_pedal', hh_open: 'hh_open',
  };
  // Naked Drums has no rimshot recording, so a rimshot plays the same snare a bit harder (Ranjan's choice).
  const FALLBACK = { snare_rim: ['snare', 6] };
  let hatVoice = null;

  let loading = null;     // promise of the sample load, so playback can wait for it
  let loadErrors = [];    // files that could not be fetched or decoded
  function loadSamples(base = 'samples/') {
    if (!loading) loading = doLoad(base);
    return loading;
  }
  async function doLoad(base) {
    samplesState = 'loading';
    try {
      const c = get();
      // ?v= makes the browser fetch fresh files after every update.
      const bust = '?v=' + encodeURIComponent(window.DRUM_COACH_VERSION || Date.now());
      const manifest = await (await fetch(base + 'manifest.json' + bust, { cache: 'no-store' })).json();
      const peak = manifest.peak || 0.9;
      const out = {};
      // A file that fails is skipped (and reported) instead of losing the whole kit.
      const decode = async f => {
        try {
          const r = await fetch(base + f + bust, { cache: 'no-store' });
          if (!r.ok) throw new Error('HTTP ' + r.status);
          const b = await c.decodeAudioData(await r.arrayBuffer()); b.file = f; return b;
        } catch (e) { loadErrors.push(`${f}: ${e.message || e}`); return null; }
      };
      const ok = list => list.filter(Boolean);
      await Promise.all(Object.entries(manifest.sounds).map(async ([name, snd]) => {
        if (snd.ranked) {
          const ranked = ok(await Promise.all(snd.ranked.map(decode)));
          if (ranked.length) out[name] = { gain: snd.gain || 1, peak, last: -1, soften: !!snd.soften, ranked };
        } else {
          const layers = (await Promise.all(snd.layers.map(async l => ({
            lo: l.lo, hi: l.hi, next: 0, buffers: ok(await Promise.all(l.files.map(decode))),
          })))).filter(l => l.buffers.length);
          if (layers.length) out[name] = { gain: snd.gain || 1, peak, layers };
        }
      }));
      if (!Object.keys(out).length) throw new Error(loadErrors[0] || 'no sounds');
      samples = out; samplesState = 'ready';
      if (loadErrors.length) console.warn('Some drum samples failed to load:', loadErrors);
    } catch (e) {
      console.warn('Drum samples could not be loaded; using synthesised sounds.', e);
      if (!loadErrors.length) loadErrors.push(String(e.message || e));
      samplesState = 'failed';
    }
    return samplesState;
  }

  function hatSample(zone, openness) {
    if (zone === 'hh_pedal') return 'hh_pedal';
    if (openness == null || openness === 0) return zone === 'hh_open' ? 'hh_open' : 'hh_closed';
    if (openness < 0.2) return 'hh_closed';
    if (openness < 0.6) return 'hh_half';
    return 'hh_open';
  }

  function samplePlay(zone, velocity, when, openness, dest) {
    let name = SAMPLE_FOR[zone];
    if (!name) return false;
    if (zone.startsWith('hh_')) name = hatSample(zone, openness);
    let snd = samples[name], boost = 0;
    if (!snd && FALLBACK[zone]) { snd = samples[FALLBACK[zone][0]]; boost = FALLBACK[zone][1]; }
    if (!snd) return false;
    const c = get();
    const t = Math.max(when || 0, c.currentTime);
    const vel = Math.max(1, Math.min(127, Math.round(velocity + boost)));
    let buffer;
    if (snd.ranked) {
      // Recordings are ordered softest to loudest. Like the demo clips: go to the spot that
      // matches the velocity and pick one of the three nearest, never the same one twice running.
      const n = snd.ranked.length, pos = Math.round((vel / 127) * (n - 1));
      const near = [pos - 1, pos, pos + 1].filter(i => i >= 0 && i < n && i !== snd.last);
      const i = near[Math.floor(Math.random() * near.length)];
      snd.last = i; buffer = snd.ranked[i];
    } else {
      const layer = snd.layers.find(l => vel >= l.lo && vel <= l.hi) || snd.layers[snd.layers.length - 1];
      buffer = layer.buffers[layer.next++ % layer.buffers.length];
    }
    // Same velocity curve as the demo clips Ranjan picked the kit from.
    const target = 0.75 * snd.gain * Math.pow(vel / 127, 1.4);
    const src = c.createBufferSource(); src.buffer = buffer;
    const g = c.createGain(); g.gain.value = Math.min(6, target / snd.peak);
    lastPlayed = { zone, sound: snd === samples[name] ? name : FALLBACK[zone][0], file: buffer.file, velocity: vel,
      gainDb: Math.round(20 * Math.log10(Math.min(6, target / snd.peak)) * 10) / 10,
      filterHz: snd.soften ? Math.round(6000 + 12000 * Math.pow(vel / 127, 2)) : null };
    if (snd.soften) {
      // Quieter hits a little darker, like a real drum played softly (ghost notes).
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.5;
      lp.frequency.value = 6000 + 12000 * Math.pow(vel / 127, 2);
      src.connect(lp); lp.connect(g);
    } else src.connect(g);
    g.connect(dest || kitGain);
    // A new hi-hat sound cuts off the previous one, like a real hi-hat closing.
    if (zone.startsWith('hh_')) {
      if (hatVoice) { hatVoice.gain.setTargetAtTime(0, t, 0.012); }
      hatVoice = g;
    }
    src.start(t);
    return true;
  }

  function play(zone, velocity = 100, when = 0, openness = 0, dest = null) {
    if (samples && samplePlay(zone, velocity, when, openness, dest)) return;
    synthPlay(zone, velocity, when, openness, dest);
  }

  function click(when, accent, dest = null) {
    const c = get();
    const o = c.createOscillator(); o.type = 'square';
    o.frequency.value = accent ? 1760 : 1180;
    chain(o, filter('lowpass', 4000), env(when, accent ? 0.5 : 0.3, 0.03), dest || clickGain);
    o.start(when); o.stop(when + 0.06);
  }

  window.DrumAudio = {
    get, resume, heardAt, audioTimeFor, play, click, loadSamples,
    samplesState: () => samplesState,
    lastPlayed: () => lastPlayed,
    loadErrors: () => loadErrors.slice(),
    // Resolves once the recorded kit is ready (or failed), so playback never starts on stand-in sounds.
    ready: () => loadSamples(),
    // A disposable bus for scheduled playback: disconnect() it to silence everything queued on it.
    bus(kind) { get(); const b = ctx.createGain(); b.connect(kind === 'click' ? clickGain : kitGain); return b; },
    setKitVolume(x) { get(); kitGain.gain.value = x; },
    setClickVolume(x) { get(); clickGain.gain.value = x; },
  };
})();
