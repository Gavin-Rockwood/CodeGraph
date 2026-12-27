// Node: the model, code generation and every installed language. A new language is one more line here
// (and its <script> tags in index.html).
const fs = require('fs'), path = require('path');
const CG = require('../gen.js');

// Registers the language in `dir`, with its reader (Node only) if it has one.
CG.loadLanguage = dir => {
  const before = CG.langIds().length;
  require(path.resolve(dir, 'language.js'));
  const id = CG.langIds()[before], reader = path.resolve(dir, 'reader.js');
  if (id && fs.existsSync(reader)) CG.lang(id).reader = require(reader);
};

CG.loadLanguage(path.join(__dirname, 'python'));
CG.loadLanguage(path.join(__dirname, 'julia'));
require('./bridges/python-julia.js');

module.exports = CG;
