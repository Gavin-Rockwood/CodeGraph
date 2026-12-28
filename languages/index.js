// Node: the model, code generation and every installed language. A new language is one more line here
// (and its <script> tags in index.html).
const fs = require('fs'), path = require('path');
const CG = require('../gen.js');

// A language folder that is still somewhere else writes its requires as it will once it sits in languages/.
const SHARED = { '../../gen.js': '../gen.js', '../reader-tools.js': './reader-tools.js' }, outside = new Set();
function allowOutside(dir) {
  if (!outside.size) {
    const Module = require('module'), resolve = Module._resolveFilename;
    Module._resolveFilename = function (request, parent, ...rest) {
      if (SHARED[request] && parent?.filename && outside.has(path.dirname(parent.filename))) return path.join(__dirname, SHARED[request]);
      return resolve.call(this, request, parent, ...rest);
    };
  }
  outside.add(dir);
}

// Registers the language in `dir`, with its reader (Node only) if it has one.
CG.loadLanguage = dir => {
  const real = fs.existsSync(dir) && fs.realpathSync(dir);
  if (real && path.dirname(real) !== __dirname) allowOutside(real);
  const before = CG.langIds().length;
  require(path.resolve(dir, 'language.js'));
  const id = CG.langIds()[before], reader = path.resolve(dir, 'reader.js');
  if (id && fs.existsSync(reader)) CG.addReader(id, require(reader));
};

CG.loadLanguage(path.join(__dirname, 'python'));
CG.loadLanguage(path.join(__dirname, 'julia'));
require('./bridges/python-julia.js');

module.exports = CG;
