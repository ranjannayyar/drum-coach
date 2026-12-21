// Node entry point: const DrumEngine = require('./engine');
// (In the browser, load the same files with <script> tags instead.)
require('./core.js');
['clean', 'pulse', 'feel', 'labels', 'pattern', 'timing', 'align', 'beats'].forEach(s => require(`./stages/${s}.js`));
require('./transcribe.js');
require('./grooves.js');
module.exports = globalThis.DrumEngine;
