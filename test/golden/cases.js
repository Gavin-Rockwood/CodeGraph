// Pins today's behaviour exactly: what is generated, validated, converted, imported and synced.
// Three test files share these cases, so that the slow Julia ones run side by side.
// Expected results live in expected/. Only UPDATE_GOLDEN=1 rewrites them; read the diff afterwards.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { CG, importProject, check, sync } = require('../../project.js');
const { tempDir, hasCommand } = require('../helpers.js');

const DIR = __dirname, UPDATE = process.env.UPDATE_GOLDEN === '1';
const python = !hasCommand(process.env.CODEGRAPH_PYTHON || 'python3') && 'python3 is not installed';
const julia = !hasCommand(process.env.CODEGRAPH_JULIA || 'julia') && 'julia is not installed';
const needs = (...langs) => ({ skip: (langs.includes('python') && python) || (langs.includes('julia') && julia) });

const cases = [], add = (...args) => cases.push(args);   // the name ends in ": fixture"
const plain = x => JSON.parse(JSON.stringify(x));
const lines = files => Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.split('\n')]));
function golden(name, value) {
  const file = path.join(DIR, 'expected', name + '.json'), got = plain(value);
  if (UPDATE) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(got, null, 1) + '\n'); return; }
  assert.ok(fs.existsSync(file), `No expected result ${path.relative(__dirname, file)}. Run with UPDATE_GOLDEN=1 to record it`);
  assert.deepStrictEqual(got, JSON.parse(fs.readFileSync(file, 'utf8')), `${name} changed`);
}
const fixture = name => CG.normalize(JSON.parse(fs.readFileSync(path.join(DIR, name + '.json'), 'utf8')));
const textsIn = dir => lines(Object.fromEntries(fs.readdirSync(dir, { recursive: true }).map(f => f.split(path.sep).join('/')).sort()
  .filter(f => fs.statSync(path.join(dir, f)).isFile()).map(f => [f, fs.readFileSync(path.join(dir, f), 'utf8')])));
const checked = (g, dir) => { const { errors, notes, status, done, total } = check(g, dir); return { errors, notes, status, done, total }; };

// ---------- generate, validate, convert ----------
const FIXTURES = { python: ['julia'], julia: ['python'], 'mixed-python': ['julia', 'python'], 'mixed-julia': ['python', 'julia'], 'broken-python': ['julia'], 'broken-julia': ['python'], fits: ['julia'] };

for (const [name, targets] of Object.entries(FIXTURES)) {
  add(`generate: ${name}`, () => golden(`${name}.generate`, lines(CG.generate(fixture(name)))));
  add(`validate: ${name}`, () => golden(`${name}.validate`, CG.validate(fixture(name))));
  add(`convert: ${name}`, () => golden(`${name}.convert`, Object.fromEntries(targets.map(lang => {
    const { graph, notes } = CG.convert(fixture(name), lang);
    return [lang, { notes, graph: { ...graph, uuid: '' } }];
  }))));
}

// ---------- write a graph into an empty folder, then check it ----------
for (const [name, langs] of Object.entries({ python: ['python'], julia: ['julia'], 'mixed-python': ['python', 'julia'], 'mixed-julia': ['python', 'julia'] })) {
  add(`sync into an empty folder, then check: ${name}`, needs(...langs), t => {
    const dir = tempDir(t), g = fixture(name), { log, files } = sync(g, dir);
    golden(`${name}.sync`, { log, files, written: textsIn(dir), check: checked(g, dir), again: sync(g, dir, { dry: true }).log });
  });
}

// ---------- change a graph whose code we wrote ourselves ----------
// Functions and types now carry "# node" markers, which sync treats differently from imported code.
const OWN = {
  python: { langs: ['python'], stubs: ['area', 'total_score'], edits: g => [
    rename(g, 'total_score', { scale: 'factor' }),
    { op: 'set_description', function: 'load_trees', description: 'Read every tree on disk.' },
    { op: 'update_function', function: 'area', method: 'm2', outputs: [port('square_m', 'float')] },
    { op: 'add_method', function: 'area', inputs: [port('shape', 'Soil')], outputs: [port('a', 'float')], description: 'Area of a patch.' },
    { op: 'add_method', function: 'dist', inputs: [port('a', 'Coord')], outputs: [port('d', 'float')] },
    { op: 'update_function', function: 'Store.fetch', outputs: [port('tree', 'Tree')] },
    addField(g, 'Tree', '', port('row', 'int', { default: '0' })),
    { op: 'add_function', name: 'thin', file: 'grading.py', inputs: [port('tree', 'Tree'), port('kind', 'Kind')], outputs: [port('soil', 'Soil')] },
    { op: 'set_file', function: 'print_line', file: 'grading.py' },
  ] },
  julia: { langs: ['julia'], stubs: ['rms'], edits: g => [
    rename(g, 'normalize_peak', { peak: 'top' }),
    { op: 'set_description', function: 'rms', description: 'The root of the mean square.' },
    { op: 'update_function', function: 'generate', method: 'm2', outputs: [port('y', 'Samples')] },
    { op: 'add_method', function: 'generate', inputs: [port('w', 'Window')], outputs: [port('x', 'Samples')] },
    addField(g, 'Noise', '', port('colour', 'str', { default: '"white"' })),
    { op: 'set_file', function: 'report', file: 'stats.jl' },
  ] },
  'mixed-python': { langs: ['python', 'julia'], stubs: ['calibrate'], edits: g => [
    rename(g, 'calibrate', { gain: 'factor' }),
    rename(g, 'finish', { signal: 'source' }),
    addField(g, 'Tone', '', port('phase', 'float')),
    { op: 'add_function', name: 'spectrum', file: 'dsp.jl', inputs: [port('probe', 'Probe')], outputs: [port('at', 'index')] },
  ] },
};
// Write a body into every placeholder except the ones named, so sync meets both written and unwritten code.
function implement(dir, stubs) {
  for (const file of fs.readdirSync(dir, { recursive: true }).filter(f => /\.(py|jl)$/.test(f)).map(f => path.join(dir, f))) {
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^( *)(?:raise NotImplementedError\("|error\("not implemented: )[\w/-]+:? (.+?)"\)$/gm,
      (line, indent, fn) => stubs.includes(fn) ? line : `${indent}result = ${file.endsWith('.jl') ? 'nothing' : 'None'}\n${indent}return result`));
  }
}

for (const [name, { langs, stubs, edits }] of Object.entries(OWN)) {
  add(`change the graph after writing it, then sync: ${name}`, needs(...langs), t => {
    const dir = tempDir(t), g = fixture(name); sync(g, dir);
    implement(dir, stubs);
    const changed = edit(g, edits(g)), before = check(changed, dir), { log, files } = sync(changed, dir);
    // random ids only come from what the edits added
    golden(`${name}.resync`, stable(changed, { errorsBefore: before.errors, log, files, written: textsIn(dir), check: checked(changed, dir) }, true, idsOf(g)));
  });
}

// ---------- import real-looking code, change the graph, sync it back ----------
// Ids are random: number them in the order they appear in the graph, everywhere they occur.
function stable(graph, value, keepUuid, keep = new Set()) {
  const ids = new Map();
  JSON.stringify(graph, (k, v) => { if (k === 'id' && typeof v === 'string' && !/^(m\d{1,2}|self)$/.test(v) && !keep.has(v) && !ids.has(v)) ids.set(v, `ID${ids.size + 1}`); return v; });
  const any = ids.size && new RegExp(`(?<![A-Za-z0-9])(${[...ids.keys()].join('|')})(?![A-Za-z0-9])`, 'g');
  const text = s => { if (!keepUuid) s = s.split(graph.uuid).join(''); return any ? s.replace(any, id => ids.get(id)) : s; };
  const walk = v => typeof v === 'string' ? text(v) : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k), walk(x)])) : v;
  return walk(plain(value));
}

const idsOf = g => { const s = new Set(); JSON.stringify(g, (k, v) => { if (k === 'id') s.add(v); return v; }); return s; };

// New methods get random ids, and today the order of a function's methods in the output follows those ids
// (build order breaks ties by id). Number them by position so the order is the same every run.
const edit = (g, ops) => { const h = CG.apply(g, ops); for (const n of h.nodes) n.methods.forEach((m, i) => { m.id = 'm' + (i + 1); }); return h; };

// Edit helpers. `who` is a function name, or Class.name.
const find = (g, who) => { const [a, b] = who.split(/\.(?=[^.]*$)/); return g.nodes.find(n => n.name === who) || g.nodes.find(n => n.name === b && g.boxes.some(x => x.id === n.parent && x.name === a)); };
const rename = (g, who, names, method) => {
  const n = find(g, who), m = n.methods.find(m => m.id === method) || n.methods[0];
  return { op: 'update_function', function: n.id, method: m.id, inputs: m.inputs.map(p => ({ ...p, name: names[p.name] || p.name })) };
};
const addField = (g, type, lang, field) => {
  const t = g.types.find(t => t.name === type && t.lang === lang);
  return { op: 'update_type', type: t.id, fields: [...t.fields, field] };
};
const port = (name, type, extra) => ({ name, type, ...extra });

const PACKAGES = {
  'src-python': {
    langs: ['python'],
    edits: g => [
      rename(g, 'count_by_grade', { inventory: 'stock' }),
      rename(g, 'grade', { tree: 'sapling' }),
      { op: 'set_description', function: find(g, 'grade').id, description: 'Say how good one tree is.' },
      { op: 'set_description', function: find(g, 'totals').id, description: 'Count the trees and average their age.' },
      { op: 'update_function', function: 'build_report', outputs: [port('text', 'str'), port('count', 'int')] },
      rename(g, 'ColdStore.__init__', { degrees: 'celsius' }),
      { op: 'set_description', function: 'widest', description: 'The last column in use.' },
      { op: 'add_type', name: 'Season', kind: 'enum', file: 'models.py', values: ['spring', 'autumn'], language: 'python' },
      { op: 'add_type', name: 'Weather', kind: 'enum', file: 'models.py', values: ['dry', 'wet'], language: 'python' },
      { op: 'add_type', name: 'Shift', kind: 'enum', file: 'inventory.py', values: ['day', 'night'], language: 'python' },
      { op: 'add_type', name: 'Bin', file: 'report.py', language: 'python', description: 'A bin of fruit.', fields: [port('grade', 'Grade'), port('fruit', 'list[Tree]', { default: '[]' })] },
      { op: 'add_function', name: 'prune', file: 'report.py', description: 'Cut one tree back.', inputs: [port('tree', 'Tree'), port('spot', 'Spot'), port('crate', 'Crate[str]'), port('when', 'Season')], outputs: [port('grade', 'Grade')], errors: ['PruneError'] },
      { op: 'add_function', name: 'ripeness', file: 'ripening.py', description: 'How ripe.', inputs: [port('tree', 'Tree'), port('readings', 'array[float, 1]')], outputs: [port('score', 'float')] },
      { op: 'add_function', name: 'clear', class: 'ColdStore', description: 'Take everything out.', outputs: [port('removed', 'int')] },
      { op: 'add_method', function: 'Inventory.add', inputs: [port('item', 'str'), port('count', 'int')], outputs: [port('result', 'int')], description: 'Add by species.' },
      { op: 'add_method', function: 'save', inputs: [port('inventory', 'Inventory')], description: 'Save to the usual place.' },
      { op: 'set_file', function: '_mean', file: 'stats.py' },
      addField(g, 'Tree', 'python', port('row', 'int', { default: '0' })),
      addField(g, 'Spot', 'python', port('seen', 'dict[str, int]', { default: '{}' })),
    ]
  },
  'src-julia': {
    langs: ['julia'],
    edits: g => [
      rename(g, 'highest', { times: 'ts' }),
      rename(g, 'height', { t: 'hours' }, 'm1'),
      rename(g, 'clamp01', { x: 'value' }),
      rename(g, 'strongest', { list: 'items' }),
      { op: 'set_description', function: 'fit', description: 'Fit amplitudes by least squares.' },
      { op: 'update_function', function: 'design', outputs: [port('A', 'array[float, 2]')] },
      { op: 'add_function', name: 'residual', file: 'core.jl', description: 'What is left over.', inputs: [port('measured', 'Series'), port('station', 'Station')], outputs: [port('rest', 'Series')] },
      { op: 'add_function', name: 'phase_lag', file: 'phases.jl', description: 'Lag between two.', inputs: [port('a', 'Constituent[float]'), port('b', 'Constituent[float]')], outputs: [port('lag', 'float')], errors: ['ValueError', 'NoLag'] },
      { op: 'add_method', function: 'amplitude', inputs: [port('x', 'Series')], outputs: [port('a', 'float')], description: 'Half the range.' },
      { op: 'add_method', function: 'height', inputs: [port('s', 'Station'), port('ts', 'Series')], outputs: [port('h', 'Series')] },
      { op: 'add_type', name: 'Gauge', file: 'types.jl', language: 'julia', fields: [port('id', 'int'), port('history', 'Series')] },
      { op: 'add_type', name: 'Phase', kind: 'enum', file: 'extra.jl', language: 'julia', values: ['flood', 'ebb'] },
      addField(g, 'Station', 'julia', port('offset', 'float', { default: '0.0' })),
      { op: 'set_file', function: 'design', file: 'linalg.jl' },
      // one method changes its signature and moves at once; another narrows an abstract type to a concrete one
      { op: 'update_function', function: 'amplitude', method: 'm2', inputs: [port('c', 'Forcing')] },
      { op: 'set_file', function: 'amplitude', method: 'm2', file: 'amp.jl' },
      { op: 'update_function', function: 'predict!', inputs: find(g, 'predict!').methods[0].inputs.map(p => p.name === 'times' ? { ...p, type: 'list[T]' } : p) },
    ]
  },
  'src-mixed': {
    langs: ['python', 'julia'],
    edits: g => [
      rename(g, 'parse_row', { row: 'cells' }),
      { op: 'set_description', function: 'read_samples', description: 'Load every sample in a CSV file.' },
      { op: 'add_function', name: 'run_all', file: 'readers.py', description: 'Read then smooth.', inputs: [port('path', 'str')], outputs: [port('smoothed', 'list[float]')], outline: [{ call: 'smooth', args: { values: 'path' }, out: 'smoothed' }] },
      { op: 'add_type', name: 'Run', file: 'records.py', language: 'python', fields: [port('samples', 'list[Sample]', { default: '[]' })] },
      { op: 'add_function', name: 'detrend', file: 'filters.jl', description: 'Remove the mean.', inputs: [port('values', 'list[float]')], outputs: [port('flat', 'list[float]')], calls: ['parse_row'] },
      { op: 'add_method', function: 'smooth', inputs: [port('samples', 'list[Sample]')], outputs: [port('values', 'list[float]')] },
      rename(g, 'spread', { samples: 'data' }),
      addField(g, 'Sample', 'julia', port('channel', 'index')),
      addField(g, 'Sample', 'python', port('channel', 'index', { default: '0' })),
    ]
  }
};

for (const [name, { langs, edits }] of Object.entries(PACKAGES)) {
  add(`import, check and sync: ${name}`, needs(...langs), t => {
    const dir = path.join(tempDir(t), 'project');
    fs.cpSync(path.join(DIR, name), dir, { recursive: true });
    const toml = path.join(dir, 'Project.toml'), own = fs.existsSync(toml) ? fs.readFileSync(toml, 'utf8') : '';
    const { graph, warnings } = importProject(dir), keep = own.includes(graph.uuid);
    golden(`${name}.import`, stable(graph, { warnings, graph, check: checked(graph, dir) }, keep));

    const changed = edit(graph, edits(graph)), before = check(changed, dir), { log, files } = sync(changed, dir);
    golden(`${name}.sync`, stable(changed, { errorsBefore: before.errors, notesBefore: before.notes, log, files, written: textsIn(dir), check: checked(changed, dir), again: sync(changed, dir, { dry: true }).log }, keep));
  });
}

module.exports = fixtures => cases.filter(([name]) => fixtures.test(name.split(': ')[1])).forEach(c => test(...c));
