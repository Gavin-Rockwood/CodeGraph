#!/usr/bin/env node
// Checks that a language does what Code Graph needs of it.
//   node languages/check.js              every installed language
//   node languages/check.js <id>         one of them
//   node languages/check.js <folder>     one that isn't installed yet
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
const CG = require('./index.js');
const tools = require('./reader-tools.js');
const { sync, check, importProject, scan, locate } = require('../project.js');

const ROOT = path.join(__dirname, '..');
const copy = x => JSON.parse(JSON.stringify(x));
const must = (ok, why) => { if (!ok) throw new Error(why); };
const none = (list, why) => must(!list.length, `${why}: ${list.slice(0, 4).join('; ')}`);
const list = dir => fs.readdirSync(dir, { recursive: true }).map(f => f.split(path.sep).join('/'));
const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8');
const errorsIn = g => CG.validate(g).filter(p => p.level === 'error').map(p => p.msg);

// ---------- a small graph that uses every kind the language has ----------
function sampleGraph(id) {
  const has = kind => !!CG.lang(id).nodes[kind], rules = CG.lang(id).rules;
  const port = (name, type, extra) => ({ name, type, ...extra });
  const ports = (prefix, l) => l.map((p, i) => ({ id: prefix + (i + 1), ...p }));
  const method = (inputs, outputs, extra) => ({ inputs: ports('i', inputs), outputs: ports('o', outputs), ...extra });
  let x = 0;
  const node = (name, inputs, outputs, extra = {}) => ({ id: 'n_' + name, name, lang: id, description: `The ${name} function.`, x: (x += 400), y: 0, ...method(inputs, outputs), ...extra });
  const types = [{ id: 't_point', name: 'Point', kind: 'record', lang: id, description: 'A point.', super: has('abstract') ? 'Shape' : '', fields: [port('x', 'float'), port('tags', 'list[str]'), port('y', 'float', { default: '0' })] }];
  types.push({ id: 't_blank', name: 'Blank', kind: 'record', lang: id, description: 'No fields.', fields: [] });
  if (has('enum')) types.push({ id: 't_mode', name: 'Mode', kind: 'enum', lang: id, values: ['fast', 'slow'] });
  if (has('abstract')) types.push({ id: 't_shape', name: 'Shape', kind: 'abstract', lang: id });
  if (has('alias')) types.push({ id: 't_span', name: 'Span', kind: 'alias', lang: id, target: 'tuple[float, float]' });
  const nodes = [
    node('double', [port('x', 'float')], [port('y', 'float')], { description: 'Twice x.', tests: ['doubles'] }),
    node('scale', [port('value', 'float'), port('factor', 'float', { default: '2' })], [port('result', 'float')]),
    node('halve', [port('x', 'float')], [port('half', 'float')], { file: 'helpers' }),
    node('describe', [port('point', 'Point'), port('mode', has('enum') ? 'Mode | None' : 'str | None'), port('label', 'str', { default: '"p"' }), port('count', 'int', { default: '2' })],
      [port('text', 'str'), port('values', 'list[float]')],
      { errors: ['ValueError'], calls: ['n_double', 'n_halve'], outline: [{ id: 's1', kind: 'call', call: 'n_double', args: { x: 'count' }, out: 'y' }, { id: 's2', kind: 'if', text: 'y > 0', body: [{ id: 's3', kind: 'for', text: 'i in values', body: [{ id: 's4', text: 'add i' }] }] }] })
  ];
  if (rules.methods !== 'none') nodes.push({ id: 'n_area', name: 'area', lang: id, description: 'An area.', x: (x += 400), y: 0, methods: [{ id: 'm1', ...method([port('shape', 'Point')], [port('a', 'float')]) }, { id: 'm2', ...method([port('side', 'float')], [port('a', 'float')]) }] });
  const boxes = [];
  if (has('class')) {
    boxes.push({ id: 'b_counter', kind: 'class', name: 'Counter', lang: id, description: 'Counts.', fields: [port('total', 'int')], x: 0, y: 1000, w: 400, h: 500 });
    nodes.push(node('bump', [port('by', 'int', { default: '1' })], [port('total', 'int')], { x: 25, y: 1044 }));
  }
  if (has('module')) {
    boxes.push({ id: 'b_tools', kind: 'module', name: 'tools', lang: id, x: 1000, y: 1000, w: 400, h: 500 });
    nodes.push(node('inside', [port('x', 'float')], [port('y', 'float')], { file: 'tools', x: 1025, y: 1044 }));
  }
  return { version: 2, uuid: '00000000-0000-4000-8000-000000000000', name: 'check sample', language: id, description: 'A sample.', types, boxes, nodes, edges: [{ id: 'e1', from: { node: 'n_double', port: 'o1' }, to: { node: 'n_scale', port: 'i1' } }] };
}

// ---------- comparing what was read with what the graph says ----------
const spell = (id, s) => CG.lang(id).type(CG.T(tools.okType(s))).replace(/\s+/g, '');
const written = (g, u) => CG.lang(u.n.lang).rules.classes === 'scope' ? u.m.inputs : CG.inputsOf(g, u.n, u.m);
const inputSig = (id, inputs) => inputs.map(p => `${p.star || ''}${p.kw && !p.star ? 'key ' : ''}${p.name}: ${spell(id, p.type)}${p.default ? ' = ' + p.default : ''}`).join(', ');
const resultType = outputs => outputs.length === 1 ? outputs[0].type : `tuple[${outputs.map(o => o.type).join(', ')}]`;

// Remembers what was parsed, so a slow parser is started as few times as possible.
function memoise(reader) {
  const parse = reader.parse, seen = new Map();
  reader.parse = (files, run) => {
    const todo = files.filter(f => !seen.has(f.join('\0')));
    if (todo.length) parse(todo, run).forEach((r, i) => seen.set(todo[i].join('\0'), JSON.stringify(r)));
    return files.map(f => JSON.parse(seen.get(f.join('\0'))));
  };
  return () => { reader.parse = parse; };
}

// ---------- structure ----------
const scripts = () => [...read(ROOT, 'index.html').matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(m => m[1]);
const luminance = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

function structure(L, dir, installed, test) {
  const id = L.id, nodes = Object.entries(L.nodes), parser = L.parser || 'parse' + L.ext;
  test(`the folder is named after the id “${id}”`, () => must(path.basename(dir) === id, `rename the folder ${path.basename(dir)} to ${id}, or change "id"`));
  test(`the folder holds language.js, reader.js and ${parser}`, () => none(['language.js', 'reader.js', parser].filter(f => !fs.existsSync(path.join(dir, f))), 'add these files (name the parser with "parser" if it is called something else)'));
  test('the reader is registered', () => must(L.reader, `add reader.js to ${dir}, exporting { command, locate, parse }`));
  test('ext and tag are its own', () => none(CG.langIds().filter(o => o !== id).flatMap(o => ['ext', 'tag'].filter(k => CG.lang(o)[k] === L[k]).map(k => `${k} is also ${o}’s`)), 'choose another'));
  test('comment is a line comment', () => must(/^\S+$/.test(L.comment), 'set "comment" to what starts a line comment, like \'#\' or \'//\''));
  test('function and record are on the toolbar', () => none(['function', 'record'].filter(k => !L.nodes[k]?.tool), 'list these under "nodes" with tool: true'));
  test('node labels are sentence case, at most two words', () => none(nodes.filter(([, n]) => !/^[A-Z][a-z]*( [a-z]+)?$/.test(n.label)).map(([k, n]) => `nodes.${k}.label is “${n.label}”`), 'write them like “Abstract type”, with no full stop'));
  test('each "as" starts with a or an', () => none(nodes.filter(([, n]) => !/^(a|an) \S/.test(n.as)).map(([k, n]) => `nodes.${k}.as is “${n.as}”`), 'it completes “a record is …”, like “a struct”'));
  test('help texts are sentences', () => none(nodes.filter(([, n]) => n.help !== undefined && !/^[A-Z].*\.$/s.test(n.help)).map(([k]) => `nodes.${k}.help`), 'start with a capital and end with a full stop'));
  test('colours are readable on light and dark cards', () => none([['light', '#ffffff'], ['dark', '#212327']].filter(([k, card]) => !/^#[0-9a-f]{6}$/i.test(L.color[k]) || contrast(L.color[k], card) < 3).map(([k, card]) => `color.${k} is ${L.color[k]} on ${card}`), 'use 6-digit hex with a contrast of at least 3:1'));
  test('keywords are refused as names', () => {
    must(L.names.keywords.length, 'list the reserved words in names.keywords');
    const g = CG.normalize({ version: 2, name: 'k', language: id, nodes: L.names.keywords.map((name, i) => ({ id: 'n_k' + i, name, lang: id })) });
    const refused = new Set(CG.validate(g).filter(p => /is a reserved word|isn’t a valid/.test(p.msg)).map(p => p.id));
    none(L.names.keywords.filter((_, i) => !refused.has('n_k' + i)), 'validate lets these through');
  });
  test('names.valid accepts fit_one and refuses an empty or spaced name', () => must(L.names.valid('fit_one') && !L.names.valid('') && !L.names.valid('a b'), 'names.valid should be true for "fit_one" and false for "" and "a b"'));
  test('words are all filled in', () => none(Object.entries(L.words).filter(([, v]) => !String(v).trim()).map(([k]) => 'words.' + k), 'these are labels and placeholders in the editor, so give them text'));
  test('rules.reservedEverywhere is left out', () => must(!L.rules.reservedEverywhere || ['python', 'julia'].includes(id), 'it would change what other projects generate; remove it'));
  if (installed) test('index.html loads it before views.js', () => {
    const page = scripts(), at = page.indexOf(`languages/${id}/language.js`);
    must(at > page.indexOf('gen.js') && at < page.indexOf('views.js'), `add <script src="languages/${id}/language.js"></script> to index.html, after gen.js and before views.js`);
  });
  test('language.js runs in a browser', () => {
    const page = scripts(), before = page.slice(0, page.indexOf('views.js')), own = `languages/${id}/language.js`;
    const files = (installed && before.includes(own) ? before : [...before, own]).map(f => f === own ? path.join(dir, 'language.js') : path.join(ROOT, f));
    const context = vm.createContext({});
    try {
      for (const f of files) vm.runInContext(fs.readFileSync(f, 'utf8'), context, { filename: f });
      vm.runInContext(`CG.generate(CG.normalize(${JSON.stringify(sampleGraph(id))}))`, context);
    } catch (e) { must(false, `${e.message}. The page has no require, module or process: use only CG and CG.gen`); }
  });
}

// ---------- behaviour ----------
function behaviour(L, tmp, test) {
  const id = L.id, graph = () => CG.normalize(sampleGraph(id));
  const g = graph(), units = CG.units(g);
  let n = 0;
  const folder = from => { const dir = path.join(tmp, 'p' + ++n, 'project'); fs.mkdirSync(dir, { recursive: true }); if (from) fs.cpSync(from, dir, { recursive: true }); return dir; };
  const change = edit => { const h = copy(g); edit(h); return CG.normalize(h); };
  const parsed = (h, dir) => scan(dir, locate(dir, h))[id];
  const functions = (h, dir) => parsed(h, dir).flatMap(f => { must(!f.error, `${f.file} can’t be parsed: ${f.error}`); return f.functions; });
  const functionOf = (all, u) => all.find(x => x.node === u.id) || (u.n.methods.length === 1 ? all.find(x => x.node === u.n.id) : undefined);
  const clean = (h, dir) => none(check(h, dir).errors, 'check reports');

  if (!test('the parser runs', () => { tools.complete(L.reader.parse([['empty' + L.ext, '']], (args, input) => tools.run(L.reader.command, L.label, args, input)), [['empty' + L.ext, '']]); })) return;

  test('type() spells every neutral type, the same each time', () => {
    const types = ['float', 'int', 'index', 'str', 'bool', 'None', 'complex', 'bytes', 'Any', 'Callable', 'list[float]', 'set[int]', 'dict[str, float]', 'tuple[float, int]', 'array[float, 2]', 'float | str', 'float | None', 'Own', '`raw T`'];
    none(types.filter(s => { const a = L.type(CG.parseType(s)), b = L.type(CG.parseType(s)); return typeof a !== 'string' || !a.trim() || a !== b; }), 'type() should return the same non-empty text for');
  });
  test('the sample graph has no validation errors', () => none(errorsIn(g), 'validate reports'));

  let F;
  if (!test('generate() writes files inside the project', () => {
    F = CG.generate(g);
    none(Object.keys(F).filter(f => path.isAbsolute(f) || f.split('/').includes('..')), 'these paths leave the project');
  })) return;
  test('each function and type is where outPath and typePath say, with its marker', () => {
    const missing = [];
    for (const u of units) { const f = L.outPath(g, u.n, u.m, F); if (!F[f]?.includes(CG.gen.mark(id, u.n, u.m))) missing.push(`${u.n.name} in ${f}`); }
    for (const t of CG.allTypes(g, id)) { const f = L.typePath(g, t, F); if (!F[f]?.includes(CG.gen.mark(id, t))) missing.push(`${t.name} in ${f}`); }
    none(missing, 'the file is missing or lacks CG.gen.mark(...) for');
  });
  test('file tags with .. are never written outside the project', () => {
    const h = change(h => [...h.nodes, ...h.types, ...h.boxes.filter(b => b.kind === 'class')].forEach(i => { i.file = '../../escape' + L.ext; }));
    none(Object.keys(CG.generate(h)).filter(f => path.isAbsolute(f) || f.split('/').includes('..')), 'these paths leave the project');
    const dir = folder();
    sync(h, dir);
    must(fs.readdirSync(path.dirname(dir)).length === 1, 'sync wrote outside the project folder');
  });

  const base = folder();
  if (!test('sync into an empty folder, then check, gives no errors', () => { sync(g, base); clean(g, base); })) return;
  test('the parser finds every function, with its inputs and result, as a stub', () => {
    const all = functions(g, base), wrong = [];
    for (const u of units) {
      const x = functionOf(all, u), who = u.n.name;
      if (!x) { wrong.push(`${who} isn’t found (its node comes from the "${L.comment} node ID" comment above it)`); continue; }
      const want = inputSig(id, written(g, u)), got = inputSig(id, x.inputs);
      if (x.name !== who) wrong.push(`${who} is read as ${x.name}`);
      if (got !== want) wrong.push(`${who} takes (${got}), not (${want})`);
      const out = u.m.outputs.length ? spell(id, resultType(u.m.outputs)) : '';
      const back = x.returns && spell(id, x.returns) !== spell(id, 'None') ? spell(id, x.returns) : '';
      if (back !== out) wrong.push(`${who} returns ${x.returns || 'nothing'}, not ${out || 'nothing'}`);
      if (!x.stub) wrong.push(`${who} isn’t marked as a stub`);
    }
    none(wrong, 'parse() disagrees with the graph');
  });
  test('graph.json keeps what packages() returns', () => {
    if (!L.reader.packages) return;
    const got = L.reader.packages(locate(base)[id]);
    const kept = JSON.parse(JSON.stringify(CG.normalize(copy({ ...g, packages: { ...got, imported: true } })).packages));
    const again = CG.normalize(copy(CG.pack({ ...g, packages: kept }))).packages;
    none(Object.entries(got).filter(([k, v]) => v !== '' && v !== null && v !== undefined && (kept[k] !== v || again[k] !== v)).map(([k]) => k), 'only strings are saved, and “imported” and “known” are taken; these are lost');
  });
  test('a second sync writes nothing', () => none(sync(g, base).files, 'these were written again'));

  // Writes `emptyBody` where the placeholder of `double` is. Returns the file.
  const target = units.find(u => u.n.id === 'n_double');
  const fill = dir => {
    const file = L.outPath(g, target.n, target.m, F), lines = read(dir, file).split('\n');
    const hits = lines.flatMap((l, i) => l.includes(target.n.id) && !l.trim().startsWith(L.comment) ? [i] : []);
    must(hits.length === 1, `fn() should write its placeholder as one statement that names the node id; ${file} has ${hits.length} such lines`);
    lines[hits[0]] = lines[hits[0]].match(/^\s*/)[0] + L.emptyBody;
    fs.writeFileSync(path.join(dir, file), lines.join('\n'));
    return file;
  };
  const filled = folder(base);
  if (!test('a written body is kept and counted as implemented', () => {
    const file = fill(filled), before = read(filled, file);
    sync(g, filled);
    must(read(filled, file) === before, 'sync changed a file that has a written body');
    const r = check(g, filled);
    none(r.errors, 'check reports');
    must(r.status[target.id] === 'implemented', `with emptyBody (“${L.emptyBody}”) as its body, double still counts as not written`);
  })) return;

  const edited = h => {
    const d = h.nodes.find(q => q.id === 'n_double');
    d.description = 'Three times x.';
    d.methods[0].inputs.push({ id: 'i9', name: 'extra', type: 'int', default: '1' });
  };
  test('a changed description and input update the header and keep the body', () => {
    const h = change(edited), dir = folder(filled), file = L.outPath(g, target.n, target.m, F);
    sync(h, dir);
    const text = read(dir, file), x = functionOf(functions(h, dir), target);
    must(text.includes('Three times x.'), `the new description isn’t in ${file}`);
    must(x?.inputs.some(p => p.name === 'extra'), `the new input isn’t in ${file}`);
    must(text.includes(L.emptyBody) && !x.stub, `the body of double was lost from ${file}`);
    clean(h, dir);
  });
  // As above, in code a person has touched: a comment after the signature, and a function of their own.
  test('after a change, a second sync of hand-edited code writes nothing', () => {
    const h = change(edited), dir = folder(filled), file = L.outPath(g, target.n, target.m, F), x = functionOf(functions(g, dir), target);
    const chars = Array.from(read(dir, file)), head = chars.slice(x.start, x.headEnd).join('').split('\n');
    const at = head.findLastIndex(l => !l.trim().startsWith(L.comment) && l.includes(target.n.name + '('));
    if (at >= 0) head[at] += `  ${L.comment} by hand`;
    const other = units.find(u => u.n.id === 'n_halve'), own = L.fn(g, other.n, other.m, '').replace(CG.gen.mark(id, other.n, other.m) + '\n', '').replace(/halve/g, 'by_hand');
    fs.writeFileSync(path.join(dir, file), chars.slice(0, x.start).join('') + head.join('\n') + chars.slice(x.headEnd).join('') + '\n'.repeat(L.gap) + own);
    sync(h, dir);
    const text = read(dir, file);
    none(sync(h, dir).files, 'the second sync wrote these again');
    must(text.includes(own.trimEnd()), `sync changed a function that isn’t in the graph, in ${file}`);
    must(text.includes(L.emptyBody), `the body of double was lost from ${file}`);
  });
  const added = h => {
    h.nodes.push({ id: 'n_later', name: 'later', lang: id, description: 'Added later.', x: 4000, y: 0, inputs: [{ id: 'i1', name: 'x', type: 'float' }], outputs: [] });
    h.types.push({ id: 't_extra', name: 'Extra', kind: 'record', lang: id, fields: [{ name: 'size', type: 'int' }], x: 0, y: 3000 });
  };
  test('a function and a type added to the graph land in their files', () => {
    const h = change(added), dir = folder(filled);
    sync(h, dir);
    const files = parsed(h, dir);
    must(files.some(f => f.functions.some(x => x.node === 'n_later')), 'the new function isn’t in the code');
    must(files.some(f => f.types.some(t => t.node === 't_extra')), 'the new type isn’t in the code');
    clean(h, dir);
    none(sync(h, dir).files, 'a second sync wrote these again');
  });
  test('offsets count code points, not bytes or UTF-16 units', () => {
    const h = change(h => { edited(h); added(h); }), plain = folder(filled), marked = folder(filled), prefix = `${L.comment} é 🎉🎉\n`;
    const sources = [...new Set([...units.map(u => L.outPath(g, u.n, u.m, F)), ...CG.allTypes(g, id).map(t => L.typePath(g, t, F))])];
    for (const f of sources) fs.writeFileSync(path.join(marked, f), prefix + read(marked, f));
    const hint = 'with an emoji in a comment above, sync edits the wrong places (give start, headEnd and end in code points)';
    try { sync(h, plain); sync(h, marked); } catch (e) { must(false, `${hint}: ${e.message}`); }
    none(sources.filter(f => read(marked, f).replace(prefix, '') !== read(plain, f)), hint + ' in');
  });
  test('importing the generated project finds the same functions and types', () => {
    const dir = folder(base);
    for (const f of ['graph.json', 'AGENTS.md']) fs.rmSync(path.join(dir, f), { force: true });
    const h = importProject(dir).graph, wrong = [];
    for (const u of units) {
      const found = h.nodes.find(q => q.name === u.n.name);
      if (!found) { wrong.push(`${u.n.name} is missing`); continue; }
      const sig = (inputs, outputs) => `(${inputSig(id, inputs)}) -> ${outputs.map(o => spell(id, o.type)).join(', ')}`;
      const want = sig(written(g, u), u.m.outputs), got = found.methods.map(m => sig(m.inputs, m.outputs));
      if (!got.includes(want)) wrong.push(`${u.n.name} is ${got.join(' / ')}, not ${want}`);
    }
    for (const t of CG.allTypes(g, id)) {
      const found = [...h.types, ...h.boxes].find(q => q.name === t.name);
      if (!found) { wrong.push(`${t.name} is missing`); continue; }
      const shape = q => t.kind === 'enum' ? (q.values || []).join() : t.kind === 'record' || t.kind === 'class' ? q.fields.map(f => `${f.name}: ${spell(id, f.type)}`).join() : '';
      if (shape(found) !== shape(t)) wrong.push(`${t.name} has (${shape(found)}), not (${shape(t)})`);
    }
    none(wrong, 'import disagrees with the graph');
  });
  test('a syntax error is reported by check', () => {
    const dir = folder(base), file = L.outPath(g, target.n, target.m, F);
    fs.appendFileSync(path.join(dir, file), '\n)(\n');
    let errors;
    try { errors = check(g, dir).errors; } catch (e) { must(false, `the parser crashed on a broken file instead of returning { file, error }: ${e.message.slice(0, 200)}`); }
    must(errors.some(e => e.includes('can’t be parsed')), `after adding “)(” to ${file}, check doesn’t say it can’t be parsed: parse() should return "error"`);
  });
}

// What the other languages generate, to see that a new one leaves them alone.
const demoSource = () => {
  const file = path.join(ROOT, 'docs', 'demo', 'graph.json');
  return JSON.stringify(CG.pack(fs.existsSync(file) ? CG.normalize(JSON.parse(fs.readFileSync(file, 'utf8'))) : CG.example()));
};
const output = source => JSON.stringify(CG.generate(CG.normalize(JSON.parse(source))));

// Every check of one language, as [{ group, what, ok, why }]. `id` may be left out when `dir` holds a
// language that isn't installed yet.
function checkLanguage(registry, id, { dir } = {}) {
  must(registry === CG, 'checkLanguage works with the CG of languages/index.js');
  const results = [];
  let group = 'Structure';
  const test = (what, f) => {
    try { f(); results.push({ group, what, ok: true, why: '' }); return true; } catch (e) { results.push({ group, what, ok: false, why: e.message }); return false; }
  };
  dir = path.resolve(dir || path.join(__dirname, id));
  let unchanged = null;
  if (!CG.langIds().includes(id)) {
    const source = demoSource(), before = output(source), count = CG.langIds().length;
    if (!test('the folder loads', () => { CG.loadLanguage(dir); must(CG.langIds().length > count, `${dir}/language.js didn’t call CG.addLanguage with a new id`); })) return results;
    id = CG.langIds()[count];
    unchanged = () => must(output(source) === before, 'loading this language changes what Python and Julia generate: don’t change shared objects, and leave out rules.reservedEverywhere');
  }
  const L = CG.lang(id), installed = dir === path.join(__dirname, id);
  structure(L, dir, installed, test);
  group = 'Behaviour';
  if (L.reader) {
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cg-check-'))), restore = memoise(L.reader);
    try { behaviour(L, tmp, test); } catch (e) { results.push({ group, what: 'the checks could run', ok: false, why: e.message }); } finally { restore(); fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  if (unchanged) test('Python and Julia generate what they did before', unchanged);
  return results;
}

function report(title, results) {
  console.log(title);
  for (const group of ['Structure', 'Behaviour']) {
    const own = results.filter(r => r.group === group);
    if (own.length) console.log(group);
    for (const r of own) console.log(`  ${r.ok ? '✓' : '✗'} ${r.what}${r.ok ? '' : '\n      ' + r.why.replace(/\n/g, '\n      ')}`);
  }
  const failed = results.filter(r => !r.ok).length;
  console.log(failed ? `${failed} of ${results.length} checks failed\n` : `All ${results.length} checks passed\n`);
  return failed;
}

function main(arg) {
  let targets = CG.langIds().map(id => [id]);
  if (arg && fs.existsSync(path.join(arg, 'language.js'))) {
    const dir = fs.realpathSync(arg), id = CG.langIds().find(l => dir === path.join(fs.realpathSync(__dirname), l));
    targets = [id ? [id] : [null, dir]];
  } else if (arg) targets = [[CG.lang(arg).id]];
  let failed = 0;
  for (const [id, dir] of targets) failed += report(id ? CG.lang(id).label : dir, checkLanguage(CG, id, { dir }));
  process.exitCode = failed ? 1 : 0;
}

module.exports = { checkLanguage };
if (require.main === module) {
  try { main(process.argv[2]); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
