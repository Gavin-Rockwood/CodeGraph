// Helpers shared by the readers (Node only), and the defaults for the reader members that are optional.
//
// PARSED SHAPE. A reader's parse() returns one object per [name, text] it was given, in the same order.
// Every field that shared code reads is listed here. "req" must be given; the others may be left out
// and get the default shown (filled in by complete(), below, and nowhere else).
// All offsets (start, headEnd, end, length, firstDef) count CODE POINTS from the start of the file,
// not UTF-16 units or bytes.
//
//   file      { file (the name given), functions [], types [], imports [], all [] (exported names),
//               names [] (other top-level names), includes [], error '' or errors [] (why it can't be parsed),
//               root '' (module the file declares), length (of the whole text), firstDef null }
//             complete() adds text and cp (the text as an array of code points).
//   function  { name req, start req, headEnd req, end req, line 1,
//               node '' (the id in a "node ID" or "node ID/METHOD" comment just above; start includes it),
//               cls '' (enclosing class), module '' (enclosing module path, dotted), inputs [], params [] (type parameters),
//               returns '', hasReturn false (returns a value though no return type is written), doc '', decorators [],
//               async false, stub false (still a generated placeholder; ignored without `node`),
//               calls [], outline [], imports [] (inside the body), inline false (one-line form) }
//             headEnd is the end of the signature and doc comment: the part `sync` may rewrite.
//   input     { name req, type '', default '', kw false, star '' ('*' or '**') }. Leave out the instance of a method when
//             rules.classes is 'scope'; with 'argument' it is an ordinary first input named self.
//   type      { name req, start req, headEnd req, end req, line 1, node '', module '',
//               kind 'record' ('record', 'class', 'abstract', 'enum' or 'alias'), fields [] ({ name req, type '', default '' }),
//               values [] (enum), target '' (alias), super '', params [], bases [], mutable false, decorators [],
//               doc '', methods 0, alias '', bare false }
//   import    { bound '', module '', name '', level 0, full '', typeOnly false, nested false, end 0, text '' }
//   step      (outline) { kind 'step' ('step', 'call', 'if', 'for', 'while' or 'return'), text '', body [], orelse [],
//               out '' (names that receive the result), callInfo (optional, a placed call) }
//   callInfo  { name req, recv '' (what it is called on), args [] (as written), kwargs {} }
//   call      (calls) { name req, recv '', ref false (the name is only mentioned, not called) }
//
// WHAT READER MEMBERS ARE GIVEN. Only command, locate and parse are required.
//   locate(root, g, project)  g is the graph, or nothing when looking for code to import -> { dir, name, others? } or null
//                           project is given when root is one folder of a project being graphed on its own:
//                           it is the project folder, for things like its manifest. A reader may ignore it.
//   parse(list, run)        list is [[name, text]]; run(args, input) starts `command` and reads its JSON
//   files(root, where)      -> file names relative to where.dir            link(files, where)   after a whole scan
//   doc(text)               -> { description, tests, errors }             packages(where)      -> strings to save in g.packages
//   importFiles(ctx)        ctx: { g, lang, files, where, root, warn(msg), info, idOf(x) }
//   resolver(files, info)   -> (entry, call) -> { node, uncertain? } or null
//                           info entries: { n (graph node), m (method), x (parsed function), f (its file), extra? }
//   srcDir(g), folders(g)   the package folder on disk; prefixes people type       asTag(file)   the file tag for a path
//   indent                  of methods inside a class ('    ')
//   isOverload(x), ignore(x)  parsed functions that aren't their own method; that `check` passes over
//   joinHead(head, rest)    -> a rewritten header on top of the rest of the old function
//   keepDoc({ g, n, m, x, old, rest, indent })    -> new text, null to leave it, undefined to carry on as usual;
//                           only for functions without a marker
//   expandInline({ x, head, rest })               -> new text, or null if it can't be done
//   addImports({ g, file, generated, added })     -> [{ a, b, t }] replacements in file.cp
//   includeNotes({ g, file, target, files, planned, exists, note(msg) })   -> true to leave `target` alone
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const CG = require('../gen.js');
const { tryType } = CG;

// ---------- files and programs ----------
const SKIP = /^(\.|_to_delete|node_modules|__pycache__|venv|env|build|dist|site-packages|docs?|examples?|benchmarks?|tests?|deps|ext)$|^\.|\.egg-info$/;
function walk(dir, ext, base = dir, out = []) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (e.isDirectory()) { if (!SKIP.test(e.name)) walk(path.join(dir, e.name), ext, base, out); } else if (e.isFile() && e.name.endsWith(ext) && !e.name.startsWith('.')) out.push(path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')); } return out.sort(); }
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8').replace(/\r\n/g, '\n');
const has = (root, p) => fs.existsSync(path.join(root, p));

// Runs a language's parser program, which prints JSON. `command` is the reader's.
function run(command, what, args, input) {
  const cmd = process.env[command.env] || command.program;
  const r = spawnSync(cmd, args, { input, encoding: 'utf8', maxBuffer: 1 << 30 });
  if (r.error) throw new Error(r.error.code === 'ENOENT' ? `${what} files need \`${cmd}\` to be installed, so they can be parsed. Set ${command.env} if it lives elsewhere` : r.error.message);
  if (r.status !== 0) throw new Error(`The ${what} parser failed: ${r.stderr.slice(-800)}`);
  return JSON.parse(r.stdout);
}

// ---------- the parsed shape ----------
const DEFAULTS = {
  file: () => ({ functions: [], types: [], imports: [], all: [], names: [], includes: [], error: '', root: '', firstDef: null }),
  function: () => ({ line: 1, node: '', cls: '', module: '', inputs: [], params: [], returns: '', hasReturn: false, doc: '', decorators: [], async: false, stub: false, calls: [], outline: [], imports: [], inline: false }),
  input: () => ({ type: '', default: '', kw: false, star: '' }),
  type: () => ({ line: 1, node: '', module: '', kind: 'record', fields: [], values: [], target: '', super: '', params: [], bases: [], mutable: false, decorators: [], doc: '', methods: 0, alias: '', bare: false }),
  field: () => ({ type: '', default: '' }),
  import: () => ({ bound: '', module: '', name: '', level: 0, full: '', typeOnly: false, nested: false, end: 0, text: '' }),
  step: () => ({ kind: 'step', text: '', body: [], orelse: [], out: '' }),
  callInfo: () => ({ recv: '', args: [], kwargs: {} }),
  call: () => ({ recv: '', ref: false })
};
// Adds what is missing, in place.
function fill(o, what) { for (const [k, v] of Object.entries(DEFAULTS[what]())) if (o[k] === undefined) o[k] = v; return o; }
function fillStep(s) { fill(s, 'step'); if (s.callInfo) fill(s.callInfo, 'callInfo'); s.body.forEach(fillStep); s.orelse.forEach(fillStep); }
function complete(files, list) {
  files.forEach((f, i) => {
    f.file ??= list[i][0];
    fill(f, 'file');
    f.text = list[i][1];
    f.cp = Array.from(f.text);
    f.length ??= f.cp.length;
    if (f.errors?.length) f.error = f.errors.join('; ');
    for (const x of f.functions) {
      fill(x, 'function');
      x.stub = x.stub && !!x.node;   // only our own placeholders count as unwritten
      x.inputs.forEach(p => fill(p, 'input'));
      x.calls.forEach(c => fill(c, 'call'));
      x.outline.forEach(fillStep);
    }
    for (const t of f.types) { fill(t, 'type'); t.fields.forEach(p => fill(p, 'field')); }
    f.imports.forEach(p => fill(p, 'import'));
  });
  return files;
}

// ---------- types and ports ----------
const okType = s => { s = String(s || '').trim(); if (!s) return 'Any'; const t = tryType(s); return t ? CG.show(t) : '`' + s.replace(/`/g, "'") + '`'; };
const toPorts = (l, pre) => { const seen = new Set(); return l.map(p => { let n = p.name, k = 2; while (seen.has(n)) n = p.name + '_' + k++; seen.add(n); return CG.newPort(pre, { ...p, kw: !!p.kw && !p.star, name: n, type: okType(p.type) }); }); };
const outPorts = f => { const r = f.returns; if (!r) return f.hasReturn && f.name !== '__init__' ? [CG.newPort('o', { name: 'result', type: 'Any' })] : []; const t = tryType(r); if (t?.n === 'None') return []; if (t?.n === 'tuple' && t.a.length && !t.a.some(x => x.n === '...')) return t.a.map((x, i) => CG.newPort('o', { name: `out${i + 1}`, type: CG.show(x) })); return [CG.newPort('o', { name: 'result', type: okType(r) })]; };

// ---------- doc comments ----------
const SECT = /^(Args|Arguments|Parameters|Returns|Raises|Yields|Acceptance|Examples?|Notes?|# (Arguments|Returns|Throws|Acceptance|Examples?))\b.*$/m;
// The description of a doc comment, and ways to read its sections. `ours`: it looks like one we generated.
function docSections(d) {
  const cut = SECT.exec(d), ours = /^(Acceptance:|# Acceptance|Returns:|# Returns|Args:|Raises:|# Throws)$/m.test(d);
  const sec = n => { const m = new RegExp(`^(?:# )?${n}:?\\s*\\n([\\s\\S]*?)(?=\\n\\S|$(?![\\s\\S]))`, 'm').exec(d); return m ? m[1].split('\n').map(l => l.trim()).filter(Boolean) : []; };   // "Name:" and indented lines
  const list = n => { const m = new RegExp(`^# ${n}\\s*\\n((?:- .*\\n?)*)`, 'm').exec(d); return m ? m[1].split('\n').map(l => l.replace(/^- /, '').trim()).filter(Boolean) : []; };   // "# Name" and "- " lines
  return { description: (cut ? d.slice(0, cut.index) : d).trim(), ours, sec, list };
}

// ---------- defaults for optional reader members ----------
function doc(text) {
  const s = docSections(String(text || '').trim());
  return { description: s.description, tests: s.ours ? s.sec('Acceptance').map(l => l.replace(/^- /, '')) : [], errors: [] };
}

// Adds a node for every parsed function, and a type or class box for every parsed type.
// ctx is the one given to importFiles; `options` lets a reader leave things out.
function importFiles({ g, lang, files, info, idOf }, { type = () => true, decorators = d => d, params = p => p } = {}) {
  const L = CG.lang(lang), describe = L.reader.doc || doc, exported = new Set(files.flatMap(f => f.all)), seen = new Map(), boxes = new Map();
  for (const f of files) {
    for (const t of f.types) {
      if (!type(t)) continue;
      const q = { ...t, lang, file: f.file, description: describe(t.doc).description, super: okType(t.super) === 'Any' ? '' : okType(t.super), target: okType(t.target), fields: t.fields.map(x => ({ ...x, type: okType(x.type) })), decorators: t.decorators.length ? t.decorators : null };
      if (t.kind === 'class') { const b = CG.newBox({ ...q, kind: 'class' }, lang); g.boxes.push(b); boxes.set(t.name, b); } else g.types.push(CG.newType(q));
    }
    for (const x of f.functions) {
      const key = [x.module, x.cls, x.name].join(':'), d = describe(x.doc);
      let n = seen.get(key);
      if (!n) {
        n = CG.newNode({ id: idOf(x), name: x.name, lang, file: f.file, description: d.description, decorators: decorators(x.decorators), async: x.async, exported: exported.has(x.name) }, lang);
        n.methods = []; n.mod = x.module; if (x.cls) n.cls = boxes.get(x.cls);
        seen.set(key, n); g.nodes.push(n);
      } else if (L.rules.methods !== 'dispatch') { info.push({ n, m: n.methods[0], x, f, extra: true }); continue; }
      else if (!n.description && d.description) n.description = d.description;
      const m = CG.newMethod({ id: 'm' + (n.methods.length + 1), description: n.description !== d.description ? d.description : '', params: params(x.params), errors: d.errors, tests: d.tests, file: f.file === n.file ? '' : f.file, status: x.stub ? '' : 'implemented' });
      m.inputs = toPorts(x.inputs, 'i'); m.outputs = outPorts(x); n.methods.push(m); info.push({ n, m, x, f });
    }
  }
}

// Matches by name alone: one candidate, or the one in the caller's file.
function resolver(files, info) {
  const byName = new Map();
  info.forEach(e => { if (!e.extra) byName.set(e.x.name, [...(byName.get(e.x.name) || []), e]); });
  return (e, c) => {
    const l = byName.get(c.name) || [], ids = new Set(l.map(x => x.n.id));
    if (!l.length) return null;
    if (c.recv) return ids.size === 1 && !c.ref ? { node: l[0].n.id, uncertain: true } : null;
    const here = l.find(x => x.f.file === e.f.file);
    return here ? { node: here.n.id } : ids.size === 1 ? { node: l[0].n.id } : null;
  };
}

module.exports = { CG, SKIP, walk, read, has, run, fill, complete, okType, toPorts, outPorts, SECT, docSections, doc, importFiles, resolver };
