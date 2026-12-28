// Reading Toy projects (Node only). The parsed shape is described in ../reader-tools.js;
// everything left out here (importing, resolving calls, ...) uses the shared default.
const fs = require('fs'), path = require('path');
const { CG, walk, has, docSections, doc: plainDoc } = require('../reader-tools.js');

// Where the sources are: from the graph, or by looking around.
function locate(root, g) {
  const name = () => g?.packages?.toy || (has(root, 'toy.json') ? JSON.parse(fs.readFileSync(path.join(root, 'toy.json'), 'utf8')).name : '');
  if (g) return has(root, 'toy') ? { dir: 'toy', name: name() || CG.snake(g.name) } : null;
  if (has(root, 'toy') && walk(path.join(root, 'toy'), '.toy').length) return { dir: 'toy', name: name() };
  return walk(root, '.toy').length ? { dir: '', name: name() } : null;
}

// As the shared doc(), plus the errors listed under "Raises:".
function doc(text) {
  const errors = docSections(String(text || '')).sec('Raises').map(l => l.replace(/^- /, ''));
  return { ...plainDoc(text), errors };
}

// `use` lines that code added by `sync` needs, copied from the file as it would be generated.
function addImports({ file, generated }) {
  const have = new Set(file.imports.map(i => i.module));
  const missing = generated.imports.filter(i => !have.has(i.module));
  if (!missing.length) return [];
  const at = Math.max(0, ...file.imports.map(i => i.end));
  return [{ a: at, b: at, t: missing.map(i => i.text + '\n').join('') }];
}

module.exports = {
  command: { env: 'CODEGRAPH_TOY', program: 'node' },
  locate,
  parse: (list, run) => run([path.join(__dirname, 'parse.js')], JSON.stringify(list)),
  doc,
  addImports
};
