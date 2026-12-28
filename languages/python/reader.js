// Reading Python projects (Node only). The parsed shape is described in ../reader-tools.js.
const path = require('path'), fs = require('fs');
const { CG, SKIP, walk, has, okType, toPorts, outPorts, docSections, doc: plainDoc } = require('../reader-tools.js');
const { tryType } = CG;
const py = CG.lang('python'), { pkgOf } = py.internals;

function locate(root, g) {
  if (g) { const p = g.packages?.pydir ?? pkgOf(g); return has(root, p || '.') ? { dir: p, name: pkgOf(g) } : null; }
  const dirs = d => fs.existsSync(path.join(root, d)) ? fs.readdirSync(path.join(root, d), { withFileTypes: true }).filter(e => e.isDirectory() && !SKIP.test(e.name) && has(root, path.join(d, e.name, '__init__.py'))).map(e => path.join(d, e.name).split(path.sep).join('/')) : [];
  const cand = [...dirs('.'), ...dirs('src')];
  if (has(root, '__init__.py')) return { dir: '', name: path.basename(path.resolve(root)) };
  if (cand.length) { const best = cand.map(c => [walk(path.join(root, c), '.py').length, c]).sort((a, b) => b[0] - a[0])[0][1]; return { dir: best, name: path.basename(best), others: cand.filter(c => c !== best) }; }
  return walk(root, '.py').some(f => f !== 'setup.py') ? { dir: '', name: '' } : null;
}

function doc(text) {
  const d = String(text || '').trim(), s = docSections(d);
  return { description: s.description, tests: plainDoc(d).tests, errors: s.sec('Raises').map(l => l.split(/[:\s]/)[0]).filter(x => /^[A-Z]\w*$/.test(x)) };
}

function importFiles({ g, files, info, idOf }) {
  const clsBox = new Map();
  for (const f of files) {
    const isEnum = t => t.bases.some(b => /(^|\.)(Int|Str)?(Enum|Flag)$/.test(b)), isAbs = t => t.bases.some(b => /^(abc\.)?ABC$|^(typing\.)?Protocol/.test(b)), clean = t => { const gen = t.bases.map(b => /^(?:typing\.)?(?:Generic|Protocol)\[(.*)\]$/.exec(b)?.[1]).find(Boolean); return { params: gen ? gen.split(',').map(s => s.trim()) : [], super: t.bases.filter(b => !/^(abc\.)?ABC$|^(typing\.)?(Generic|Protocol)(\[|$)|^object$/.test(b) && tryType(b)).join(', ') }; };
    for (const t of f.types) { const base = { name: t.name, lang: 'python', file: f.file, description: doc(t.doc).description, ...clean(t), decorators: t.decorators, fields: t.fields.map(x => ({ ...x, type: okType(x.type) })) }; if (t.alias) g.types.push(CG.newType({ ...base, kind: 'alias', target: okType(t.alias), decorators: null })); else if (t.methods) { const b = CG.newBox({ ...base, kind: 'class' }, 'python'); b.lang = 'python'; g.boxes.push(b); clsBox.set(f.file + ':' + t.name, b); } else if (isEnum(t)) g.types.push(CG.newType({ ...base, kind: 'enum', values: t.values, super: '' })); else g.types.push(CG.newType({ ...base, kind: isAbs(t) && !t.fields.length ? 'abstract' : 'record', mutable: !t.decorators.some(d => /frozen=True/.test(d)) })); }
    const groups = new Map(); f.functions.forEach(x => { const k = x.cls + '.' + x.name; groups.set(k, [...(groups.get(k) || []), x]); });
    for (const l of groups.values()) { const ov = l.filter(x => x.decorators.some(d => /overload$/.test(d))), last = l.at(-1), prop = l.find(x => x.decorators.some(d => /^(functools\.)?(cached_)?property$/.test(d))), use = ov.length ? ov : prop ? [prop] : [last]; const n = CG.newNode({ id: idOf(last), name: last.name, lang: 'python', file: f.file, ...{ description: doc(ov.length ? last.doc || use[0].doc : use[0].doc).description }, decorators: (ov.length ? last : use[0]).decorators, async: last.async, exported: f.all.includes(last.name) }, 'python'); n.methods = use.map((x, i) => { const d = doc(x.doc); return CG.newMethod({ id: 'm' + (i + 1), inputs: [], errors: d.errors, tests: d.tests, status: last.stub ? '' : 'implemented' }); }); n.methods.forEach((m, i) => { m.inputs = toPorts(use[i].inputs, 'i'); m.outputs = outPorts(use[i]); }); if (l[0].cls) n.cls = clsBox.get(f.file + ':' + l[0].cls); g.nodes.push(n); info.push({ n, m: n.methods[0], x: ov.length ? last : use[0], f }); if (prop && l.length > 1) l.filter(x => x !== prop).forEach(x => info.push({ n, m: n.methods[0], x, f, extra: true })); }
  }
}

function resolver(files, info) {
  const byName = new Map(); info.forEach(e => { if (!e.extra) byName.set(e.x.name, [...new Set([...(byName.get(e.x.name) || []), e])]); }); const pyFile = new Map(files.map(f => [f.file.replace(/(^|\/)__init__\.py$/, '').replace(/\.py$/, ''), f])), bases = new Map(); files.forEach(f => f.types.forEach(t => bases.set(t.name, t.bases))); const imps = new Map(files.map(f => [f.file, new Map(f.imports.map(i => [i.bound, i]))])), classes = new Map(); files.forEach(f => f.types.forEach(t => classes.set(t.name, f.file)));
  const modFile = (f, i) => { let parts = i.module ? i.module.split('.') : []; if (i.level) { const d = f.file.split('/').slice(0, -1); parts = [...d.slice(0, d.length - (i.level - 1)), ...parts]; } else for (let k = 0; k < parts.length; k++) if (pyFile.has(parts.slice(k).join('/'))) { parts = parts.slice(k); break; } return parts.join('/'); };
  const top = (file, name, depth = 0, more) => { const hit = (byName.get(name) || []).find(e => e.f.file === file && !e.x.cls); if (hit || depth > 5) return hit; const i = more?.get(name) || imps.get(file)?.get(name); if (i?.name) { const f = pyFile.get(modFile({ file }, i)); if (f) return top(f.file, i.name, depth + 1); } return null; };
  const inClass = (cls, name, d = 0) => { const h = (byName.get(name) || []).find(e => e.x.cls === cls); if (h || d > 8) return h; for (const b of bases.get(cls) || []) { const r = inClass(b.replace(/\[.*$/, '').split('.').at(-1), name, d + 1); if (r) return r; } return null; };
  const R = (e, uncertain) => ({ node: e.n.id, ...(uncertain ? { uncertain: true } : {}) });
  return (e, c) => {
    const f = e.f, inner = e.x.imports?.length ? new Map(e.x.imports.map(i => [i.bound, i])) : null, I = inner ? new Map([...imps.get(f.file), ...inner]) : imps.get(f.file);
    if (!c.recv) { const h = top(f.file, c.name, 0, inner); if (h) return R(h); if (c.ref) return null; const cn = classes.has(c.name) && (classes.get(c.name) === f.file || I.has(c.name)) ? inClass(c.name, '__init__') : null; return cn ? R(cn) : null; }
    if (/^(self|cls)$/.test(c.recv) && e.x.cls) { const h = inClass(e.x.cls, c.name); return h ? R(h) : null; } if (/^super\(/.test(c.recv) && e.x.cls) { for (const b of bases.get(e.x.cls) || []) { const h = inClass(b.split('.').at(-1), c.name); if (h) return R(h); } return null; }
    const root = c.recv.split('.')[0], i = I.get(root); if (i) { let m = modFile(f, i.name ? { ...i, module: [i.module, i.name].filter(Boolean).join('.') } : { ...i, module: i.full || i.module }); const rest = c.recv.split('.').slice(1).join('/'); for (const k of [m, [m, rest].filter(Boolean).join('/'), rest]) { const q = k && pyFile.get(k); if (q) { const h = top(q.file, c.name); if (h) return R(h); } } } if (classes.has(root) && (classes.get(root) === f.file || i)) { const h = inClass(root, c.name); if (h) return R(h); } if (i && !classes.has(root)) return null;
    const typed = e.x.inputs.find(p => p.name === c.recv)?.type?.replace(/\s*\|\s*None|Optional\[|\]/g, ''); if (typed && classes.has(typed)) { const h = inClass(typed, c.name); if (h) return R(h); }
    const l = (byName.get(c.name) || []).filter(x => x.x.cls); return l.length === 1 && !/^(get|set|add|append|update|items|keys|values|join|split|format|copy|pop|close|read|write|run|start|stop)$/.test(c.name) && !/^__/.test(c.name) ? R(l[0], true) : null;
  };
}

// The imports the new code needs, copied from the file as it would be generated.
function addImports({ file: p, generated, added }) {
  const have = new Set([...p.imports.map(i => i.bound), ...p.types.map(t => t.name), ...p.names]), need = generated.imports.filter(i => !have.has(i.bound) && !(i.module === 'typing' && i.name === 'TYPE_CHECKING')), use = need.filter(i => new RegExp(`\\b${i.bound}\\b`).test(added) && i.module !== '__future__'); if (!use.length) return [];
  const at = Math.max(0, ...p.imports.filter(i => !i.typeOnly && !i.nested && i.end <= (p.firstDef ?? Infinity)).map(i => i.end)), rt = use.filter(i => !i.typeOnly).map(i => i.text), ty = use.filter(i => i.typeOnly).map(i => '    ' + i.text), fut = p.imports.some(i => i.module === '__future__'); if (ty.length && !have.has('TYPE_CHECKING')) rt.push('from typing import TYPE_CHECKING'); if (!fut && ty.length) { ty.forEach(x => rt.push(x.trim())); ty.length = 0; }
  return [{ a: at, b: at, t: [...rt, ...(ty.length ? ['', 'if TYPE_CHECKING:', ...ty] : [])].join('\n') + '\n' }];
}

// An imported function with a detailed docstring: change the signature, keep the docstring.
function keepDoc({ g, n, m, x, old, rest, indent: ind }) {
  const was = doc(x.doc).description;
  if (!(was !== String(x.doc || '').trim() && /^(Args|Arguments|Parameters|# Arguments|Examples?)\b/m.test(x.doc))) return undefined;
  const h = py.header(g, n, m, ind), sig = h.slice(0, h.indexOf('"""')).trimEnd(), q = old.search(/[rRuU]?("""|''')/); if (q < 0) return null; let d = old.slice(q); const now = String(m.description || n.description).trim(); if (was && now && was !== now && d.includes(was)) d = d.replace(was, () => now); const dec = n.decorators.map(z => ind + '@' + z + '\n').join(''); return dec + sig + '\n' + ind + '    ' + d + rest;
}

// Reader members: see reader-tools.js for the parsed shape, and CG.addReader in core.js for the check.
//   command       the program that parses: env var that overrides it, its name, its name on Windows
//   locate        where the package is, from the graph or by looking
//   files         source files to read, without the scripts beside a top-level package
//   parse         runs parse.py over [[name, text]]
//   doc           description, tests and errors from a docstring
//   packages      what graph.json remembers about the package
//   sources       what `import` says it looked for
//   importFiles   classes, overloads and properties become boxes and nodes
//   resolver      follows imports, self, super() and type hints to the function called
//   srcDir        the folder on disk that holds the package (it may be src/name)
//   folders       prefixes people type before a file name
//   asTag         x/__init__.py stands for x.py
//   isOverload    @overload stubs, which aren't functions of their own
//   ignore        property setters and the like, which `check` passes over
//   addImports    imports that code added by `sync` needs
//   keepDoc       new signature, hand-written docstring kept
//   joinHead      a rewritten signature and docstring, back on top of the body
module.exports = {
  command: { env: 'CODEGRAPH_PYTHON', program: 'python3', windows: 'python' },
  locate,
  files: (root, where) => walk(path.join(root, where.dir), '.py').filter(f => where.dir || !/^(setup|conftest)\.py$/.test(f)),
  parse: (list, run) => run([path.join(__dirname, 'parse.py')], JSON.stringify(list)),
  doc,
  packages: where => ({ python: where ? where.name : null, pydir: where?.dir ?? '' }),
  sources: 'Python package',
  importFiles,
  resolver,
  srcDir: g => g.packages?.pydir ?? pkgOf(g),
  // With the package in src/, its import name is as likely to be given as its folder.
  folders: g => { const pkg = pkgOf(g), dir = g.packages?.pydir ?? pkg; return !dir ? [] : [dir, ...(path.posix.basename(dir) === pkg ? [pkg] : [])]; },
  asTag: f => f.replace(/\/__init__\.py$/, '.py'),
  isOverload: x => x.decorators.some(d => /overload$/.test(d)),
  ignore: x => x.decorators.some(d => /\.(setter|deleter|getter)$/.test(d)),
  addImports,
  keepDoc,
  joinHead: (head, rest) => head + '\n' + rest
};
