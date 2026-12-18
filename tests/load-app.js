// Loads the app's measuring scripts into a fake browser window in Node,
// so the analysis and summary can be run and compared without Chrome.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

function loadApp(files, overrides = {}) {
  const store = {};
  const ctx = { console, Date, Math, JSON, Object, Array, Set, Map, String, Number, RegExp, Error,
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } } };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  files.forEach(f => vm.runInContext(overrides[f] != null ? overrides[f] : fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f }));
  return ctx;
}

const ENGINE_FILES = ['engine/core.js', 'engine/stages/clean.js', 'engine/stages/pulse.js', 'engine/stages/feel.js', 'engine/stages/labels.js', 'engine/stages/pattern.js', 'engine/stages/timing.js', 'engine/transcribe.js'];
module.exports = { loadApp, ENGINE_FILES, ROOT };
