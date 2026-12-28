// Reading and writing real projects: import, check and sync. Used by cli.js.
const fs = require('fs'), path = require('path');
const at = f => { const a = path.join(__dirname, f); return fs.existsSync(a) ? a : path.join(__dirname, '..', f); };
const CG = require(at('languages/index.js'));
const tools = require(at('languages/reader-tools.js'));
const { read, okType } = tools;
const { T, tryType, canon, names, inputsOf, langOf, classOf, fileOf, nodeOf, clone } = CG;

// ---------- read ----------
const readerOf = l => CG.lang(l).reader;
// A language with no reader.js can be designed and generated, but its code can't be read.
function readable(g) { for (const l of CG.languages(g)) if (!readerOf(l)) throw new Error(`${CG.lang(l).label} code can’t be read: languages/${l} has no reader.js`); }
function parseTexts(lang, list) {          // [[name, text]] -> parsed files (see languages/reader-tools.js)
  if (!list.length) return [];
  const r = readerOf(lang), run = (args, input) => tools.run(r.command, CG.lang(lang).label, args, input);
  return tools.complete(r.parse(list, run), list);
}
const within = (file, folder) => file === folder || file.startsWith(folder + '/');
function locate(root, g) {                 // where each language's sources are
  return Object.fromEntries(CG.langIds().map(l => {
    let at = readerOf(l)?.locate(root, g) || null;
    // a graph of one folder never reads outside it, wherever the reader would look
    if (g?.source && readerOf(l) && !(at && within(at.dir, g.source))) at = fs.existsSync(path.join(root, g.source)) ? { dir: g.source, name: at?.name || '' } : null;
    return [l, at];
  }));
}
// The same for a graph of one folder, when looking for code to import: paths stay relative to the project folder.
function locateIn(root, source) {
  const under = d => path.posix.join(source, d);
  return Object.fromEntries(CG.langIds().map(l => {
    const at = readerOf(l)?.locate(path.join(root, source), undefined, root);
    return [l, at ? { ...at, dir: under(at.dir), ...(at.others ? { others: at.others.map(under) } : {}) } : null];
  }));
}
// the folder on disk that holds what a language's code is generated into
function diskDir(g, l) {
  const d = readerOf(l)?.srcDir ? readerOf(l).srcDir(g) : CG.lang(l).folder(g);
  return g.source && !within(d, g.source) ? g.source : d;
}
// Where a generated file really goes. Two languages may generate into one folder, so the file's own extension decides first.
function placer(g) {
  const folders = new Map(CG.langIds().map(l => [l, CG.lang(l).folder(g)])), disk = new Map(CG.langIds().map(l => [l, diskDir(g, l)]));
  const real = f => {
    const own = CG.langOfFile(f);
    // a package with no name generates into '', so its paths start with a slash
    for (const [l, d] of [...(own ? [[own, folders.get(own)]] : []), ...folders]) if (typeof d === 'string' && f.startsWith(d + '/')) return path.posix.join(disk.get(l), f.slice(d.length + 1));
    return f.replace(/^\//, '');
  };
  return { real, disk };
}
function scan(root, where) {
  const P = {};
  for (const l of CG.langIds()) {
    P[l] = []; const at = where[l]; if (!at) continue;
    const r = readerOf(l), d = path.join(root, at.dir), list = r.files ? r.files(root, at) : tools.walk(d, CG.lang(l).ext);
    P[l] = parseTexts(l, list.map(f => [f, read(d, f)])); r.link?.(P[l], at);
  }
  return P;
}
const everyFile = P => Object.values(P).flat();
// (entry, call) -> the node called, asking the reader of the caller's language
function resolvers(P, info) {
  const made = new Map(), of = e => CG.langOfFile(e.f.file);   // by the language the code is in
  return (e, c) => { const l = of(e); if (!made.has(l)) made.set(l, (readerOf(l).resolver || tools.resolver)(P[l], info.filter(x => of(x) === l))); return made.get(l)(e, c); };
}

// ---------- import ----------
function importProject(root, source = '') {
  const ids = CG.langIds(), where = source ? locateIn(root, source) : locate(root), P = scan(root, where), warn = []; for (const l of ids) P[l] = P[l].filter(f => !/Generated from (graph|codegraph_.*?)\.json\. Do not edit/.test(f.text.slice(0, 200)) || f.types.length);
  if (source && !ids.some(l => P[l].length)) throw new Error(`There’s no ${CG.orList(ids.filter(readerOf).map(l => CG.lang(l).label))} code in ${source} to show`);
  if (!ids.some(l => P[l].length)) throw new Error(`No ${CG.orList(ids.filter(readerOf).map(l => readerOf(l).sources || CG.lang(l).label + ' sources'))} found in ${root}`);
  for (const l of ids) if (where[l]?.others?.length) warn.push(`Read the package ${where[l].name}; skipped ${where[l].others.join(', ')}`);
  const count = l => P[l].reduce((a, f) => a + f.functions.length, 0), lang = ids.reduce((best, l) => count(l) > count(best) ? l : best), g = CG.blank(where[lang]?.name || where[ids[0]]?.name || path.basename(path.resolve(root)), lang);
  if (source) g.source = source;
  g.packages = Object.assign({}, ...ids.filter(l => readerOf(l) && (where[l] || CG.lang(l).rules.reservedEverywhere)).map(l => readerOf(l).packages ? readerOf(l).packages(where[l]) : { [l]: where[l]?.name || '' }), { imported: true }); const taken = new Set(), idOf = x => { const i = (x.node || '').split('/')[0]; if (!i || taken.has(i)) return undefined; taken.add(i); return i; }, info = [];
  for (const f of everyFile(P)) if (f.error) warn.push(`${f.file}: ${f.error}`);
  for (const l of ids) if (where[l]) (readerOf(l).importFiles || tools.importFiles)({ g, lang: l, files: P[l], where: where[l], root, warn: m => warn.push(m), info, idOf });
  // a parameterised type written without its parameters is fine; anything unknown is external
  const own = new Set([...g.types.map(t => t.name), ...g.boxes.map(b => b.name)]), builtin = new Set([...Object.keys(CG.PRIM), ...Object.keys(CG.CONTAINER), ...Object.keys(CG.ABSTRACT)]), ext = new Set(); const look = (s, vars) => { const t = tryType(s); if (t) names(t).forEach(n => { if (!own.has(n) && !builtin.has(n) && !n.includes('.') && !vars.has(n)) ext.add(n); }); };
  for (const n of g.nodes) for (const m of n.methods) { const v = new Set([...m.params, ...(n.cls?.params || [])].map(p => CG.parseParam(p).name)); [...m.inputs, ...m.outputs].forEach(p => look(p.type, v)); m.params.forEach(p => look(CG.parseParam(p).bound, v)); } for (const t of [...g.types, ...g.boxes]) { const v = new Set((t.params || []).map(p => CG.parseParam(p).name)); t.fields.forEach(f => look(f.type, v)); look(t.target, v); String(t.super || '').split(/,(?![^\[{]*[\]}])/).forEach(s => look(s, v)); } g.externals = [...ext].sort();
  const R = resolvers(P, info); for (const e of info) { for (const c of e.x.calls) { const r = R(e, c); if (r && !(r.node === e.n.id && c.ref) && r.node !== e.n.id) { const o = e.m.calls.find(q => q.node === r.node); if (!o) e.m.calls.push(r); else if (!r.uncertain) delete o.uncertain; } } if (!e.extra && e.x.outline.length) { const ps = new Set(e.m.inputs.map(p => p.name)); e.m.outline = conv(g, e, e.x.outline, R); const f = e.m.outline[0]; if (e.m.outline.length === 1 && f.call && !f.out.match(/\w/) | f.kind === 'return' && Object.values(f.args).length && Object.values(f.args).every(v => ps.has(v))) f.pass = true; } }
  layout(g); g.nodes.forEach(n => { delete n.cls; delete n.mod; }); const h = CG.normalize(g); h.packages.known = CG.validate(h).filter(p => p.level === 'error').map(p => p.msg); return { graph: h, warnings: warn };
}
function conv(g, e, list, R) { return list.map(s => { const o = CG.newStep({ kind: s.kind, text: s.text, body: [], orelse: [] }), c = s.callInfo; if (c) { const r = R(e, c); if (r) { const t = g.nodes.find(n => n.id === r.node), ps = t.methods[0].inputs.filter(p => !p.kw && !p.star), all = [...ps]; const args = {}; c.args.forEach((a, i) => { if (all[i] && !/^\*/.test(a)) args[all[i].name] = a; }); Object.assign(args, c.kwargs); if (t.cls && c.recv) args.self = c.recv; o.call = t.id; o.args = args; if (s.kind === 'step') { o.kind = 'call'; o.text = ''; o.out = s.out || ''; } } } o.body = conv(g, e, s.body || [], R); o.orelse = conv(g, e, s.orelse || [], R); return o; }); }
function layout(g) {                       // tidy first arrangement: files in blocks, classes and modules boxed
  const GAP = 40, pack = (items, W) => { let x = 0, y = 0, h = 0, w = 0; for (const i of items) { if (x && x + i.w > W) { x = 0; y += h + GAP; h = 0; } i.x = x; i.y = y; x += i.w + GAP; h = Math.max(h, i.h); w = Math.max(w, x - GAP); } return { w, h: y + h }; }; const move = (i, dx, dy) => i.set(dx, dy);
  const col = (ns, max = 900) => { const cols = [[]]; let h = 0; for (const n of ns) { const s = CG.shownH(g, n) + 16; if (h && h + s > max) { cols.push([]); h = 0; } cols.at(-1).push(n); h += s; } let H = 0; cols.forEach((c, k) => { let y = 0; c.forEach(n => { n.rx = k * (CG.NODE_W + 30); n.ry = y; y += CG.shownH(g, n) + 16; }); H = Math.max(H, y); }); return { w: cols.length * (CG.NODE_W + 30) - 30, h: H, set: (dx, dy) => ns.forEach(n => { n.x = n.rx + dx; n.y = n.ry + dy; }) }; };
  const classItem = b => { const c = col(g.nodes.filter(n => n.cls === b), 1200); b.w = Math.max(340, c.w + 50); b.h = c.h + 70; return { w: b.w, h: b.h, set: (x, y) => { b.x = x; b.y = y; c.set(x + 25, y + 44); } }; };
  const files = (ns, bs) => { const m = new Map(), at = f => m.get(f) || m.set(f, { n: [], b: [] }).get(f); ns.forEach(n => at(n.file).n.push(n)); bs.forEach(b => at(b.file).b.push(b)); return [...m].sort((a, b) => a[0] < b[0] ? -1 : 1).flatMap(([, v]) => [...v.b.map(classItem), ...(v.n.length ? [col(v.n)] : [])]); };
  const mods = [...new Set(g.nodes.filter(n => n.mod).flatMap(n => n.mod.split('.').map((_, i, a) => a.slice(0, i + 1).join('.'))))];
  const mod = p => { const kids = mods.filter(m => m.startsWith(p ? p + '.' : '') && m !== p && !m.slice(p ? p.length + 1 : 0).includes('.')).map(m => { const c = mod(m), b = CG.newBox({ kind: 'module', name: m.split('.').at(-1), lang: g.nodes.find(n => n.mod === m || n.mod?.startsWith(m + '.'))?.lang }); g.boxes.push(b); return { w: c.w + 60, h: c.h + 90, set: (x, y) => { b.x = x; b.y = y; b.w = c.w + 60; b.h = c.h + 90; c.set(x + 30, y + 50); } }; }); const items = [...files(g.nodes.filter(n => !n.cls && (n.mod || '') === p), p ? [] : g.boxes.filter(b => b.kind === 'class')), ...kids]; const area = items.reduce((a, i) => a + (i.w + GAP) * (i.h + GAP), 0), s = pack(items, Math.max(1400, Math.sqrt(area) * 1.5)); return { ...s, set: (x, y) => items.forEach(i => i.set(i.x + x, i.y + y)) }; };
  mod('').set(0, 0);
}

// ---------- match code to graph ----------
const spell = (s, l) => CG.lang(l).type(T(okType(s))).replace(/\s+/g, '');       // as this language writes it, so index equals int
const portSig = (p, l) => [p.star || '', p.kw && !p.star ? 'kw' : '', CG.lang(l).rules.untypedKwargs && p.star === '**' ? '' : spell(p.type, l), !!p.default].join('|');
const sameTypes = (a, b, l) => a.length === b.length && a.every((p, i) => portSig(p, l) === portSig(b[i], l));
const rulesOf = (g, n) => CG.lang(langOf(g, n)).rules;
// the inputs as the code writes them: methods inside a class leave out the instance
const written = (g, n, m) => rulesOf(g, n).classes === 'scope' ? m.inputs : inputsOf(g, n, m);
const isOver = (x, l) => !!readerOf(l)?.isOverload?.(x);
function match(g, P) {                     // graph method -> parsed function
  const all = Object.entries(P).flatMap(([lang, files]) => files.flatMap(f => f.functions.map(x => ({ x, f, lang })))), M = new Map(), used = new Set(), take = (k, e) => { M.set(k, e); used.add(e); }; const U = CG.units(g).filter(u => rulesOf(g, u.n).methods === 'dispatch' || u.m === u.n.methods[0]);
  for (const u of U) { const l = langOf(g, u.n), e = all.find(e => !used.has(e) && !isOver(e.x, e.lang) && e.lang === l && (e.x.node === u.id || (e.x.node === u.n.id && u.m === u.n.methods[0]))); if (e) take(u.id, e); }
  const ids = new Set(g.nodes.map(n => n.id)), stale = e => !e.x.node || !ids.has(e.x.node.split('/')[0]);
  for (const u of U) { if (M.has(u.id)) continue; const l = langOf(g, u.n), { classes, methods } = CG.lang(l).rules, scope = classes === 'scope', dispatch = methods === 'dispatch', c = scope ? classOf(g, u.n)?.name || '' : '', md = CG.modulesOf(g, u.n).map(b => b.name).join('.'), want = written(g, u.n, u.m); let c1 = all.filter(e => !used.has(e) && stale(e) && !isOver(e.x, e.lang) && e.lang === l && e.x.name === u.n.name && (scope ? e.x.cls === c : e.x.module === md)); const f = fileOf(g, u.n, u.m), score = e => (e.f.file === f ? 4 : 0) + (!dispatch && e.x.decorators.join() === u.n.decorators.join() ? 1 : 0) + (sameTypes(e.x.inputs, want, l) ? 2 : 0); c1 = c1.map(e => [score(e), e]).filter(([s]) => !dispatch || s >= 2 || u.n.methods.length === 1).sort((a, b) => b[0] - a[0]); if (c1.length) take(u.id, c1[0][1]); }
  return { M, U, extra: all.filter(e => !used.has(e) && !isOver(e.x, e.lang)) };
}
function differs(g, u, e) {                // compare meaning, so untouched imported code is left alone
  const l = langOf(g, u.n), x = e.x, want = written(g, u.n, u.m), D = []; if (x.name !== u.n.name) D.push(`is called ${x.name}`); if (CG.lang(l).rules.methods === 'overloads' && u.n.methods.length > 1) return D; const ord = l => [...l.filter(p => !p.kw && !p.star), ...l.filter(p => p.star === '*'), ...l.filter(p => p.kw && !p.star), ...l.filter(p => p.star === '**')];
  const a = ord(x.inputs.map(p => ({ ...p, star: p.star || '', kw: !!p.kw }))), b = ord(want); if (!sameTypes(a, b, l) || a.some((p, i) => p.name !== b[i].name && !/_2$/.test(b[i].name))) D.push(`takes (${a.map(p => p.star + p.name + ': ' + (p.type || 'Any')).join(', ')}) instead of (${b.map(p => p.star + p.name + ': ' + canon(p.type)).join(', ')})`);
  if (x.returns && x.name !== '__init__') { const w = u.m.outputs.length === 0 ? 'None' : u.m.outputs.length === 1 ? u.m.outputs[0].type : `tuple[${u.m.outputs.map(o => o.type).join(', ')}]`; if (spell(x.returns, l) !== spell(w, l)) D.push(`returns ${x.returns} instead of ${w}`); } return D;
}

// ---------- check ----------
function check(g, root) {
  readable(g);
  const P = scan(root, locate(root, g)), { M, U, extra } = match(g, P), E = [], N = [], status = {}, F = CG.generate(g), info = [], imported = g.packages?.imported; for (const f of everyFile(P)) if (f.error) E.push(`${f.file} can’t be parsed: ${f.error}`);
  for (const u of U) { const e = M.get(u.id), who = CG.methodLabel(g, u.n, u.m); if (!e) { E.push(`${who} is missing from ${fileOf(g, u.n, u.m)}`); continue; } info.push({ n: u.n, m: u.m, x: e.x, f: e.f, u }); if (e.f.file !== fileOf(g, u.n, u.m) && (readerOf(langOf(g, u.n)).asTag?.(e.f.file) ?? e.f.file) !== fileOf(g, u.n, u.m)) E.push(`${who} is in ${e.f.file} instead of ${fileOf(g, u.n, u.m)}`); differs(g, u, e).forEach(d => E.push(`${who} ${d} (${e.f.file}:${e.x.line})`)); status[u.id] = e.x.stub ? '' : u.m.status || 'implemented'; }
  const R = resolvers(P, info); for (const e of info) { if (e.x.stub) continue; const listed = new Set(e.m.calls.map(c => c.node)), called = new Set(e.x.calls.map(c => R(e, c)).filter(r => r && !r.uncertain && r.node !== e.n.id).map(r => r.node)); const who = CG.methodLabel(g, e.n, e.m); called.forEach(id => { if (!listed.has(id)) E.push(`${who} calls ${nodeOf(g, id).name}, which its node doesn’t list (${e.f.file}:${e.x.line})`); }); e.m.calls.forEach(c => { const t = nodeOf(g, c.node); if (!called.has(c.node) && !c.uncertain && langOf(g, t) === langOf(g, e.n)) N.push(`${who} doesn’t call ${t.name} yet`); }); }
  // generated files as each language names them, without its source folder
  const only = CG.generatedOnly(g, F), gen = new Map(CG.languages(g).map(l => { const d = new RegExp(`^${CG.lang(l).folder(g)}/`); return [l, new Set(only.map(f => f.replace(d, '')))]; }));
  for (const e of extra) { if (gen.get(e.lang)?.has(e.f.file)) continue; if (/^_/.test(e.x.name) || readerOf(e.lang).ignore?.(e.x)) continue; E.push(`${e.x.cls ? e.x.cls + '.' : ''}${e.x.name} is in the code but not in the graph (${e.f.file}:${e.x.line})`); }
  if (!imported) for (const f of CG.generatedOnly(g, F)) { if (['graph.json', 'AGENTS.md'].includes(f)) continue; const p = path.join(root, f); if (!fs.existsSync(p)) E.push(`${f} is missing`); else if (fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n') !== F[f]) E.push(`${f} was edited or is out of date`); }
  const done = U.filter(u => status[u.id]).length; return { errors: E, notes: N, status, done, total: U.length };
}

// ---------- sync ----------
function sync(g, root, { dry = false } = {}) {
  readable(g);
  const F = CG.generate(g), where = locate(root, g), P = scan(root, where), { M, U } = match(g, P), log = [], out = new Map(), imported = g.packages?.imported, used = CG.languages(g); const bad = everyFile(P).filter(f => f.error); if (bad.length) throw new Error(`Fix these files first, they can’t be parsed: ${bad.map(f => `${f.file} (${f.error})`).join('; ')}`);
  const { real, disk } = placer(g);
  // a graph of one folder writes only there, apart from the notes for agents
  const covered = f => !g.source || ['AGENTS.md', 'CODEGRAPH.md'].includes(f) || within(path.posix.normalize(f), g.source);
  const exists = f => fs.existsSync(path.join(root, f)), put = (f, t, why) => { if (!covered(f)) return void log.push(`note: ${f} is outside ${g.source}/, so it wasn’t written`); if (exists(f) && read(root, f) === t) return; out.set(f, t); log.push(`${exists(f) ? 'update' : 'create'} ${f}${why ? ': ' + why : ''}`); };
  const genOnly = new Set(CG.generatedOnly(g, F)), unitFiles = new Set(), typeFiles = new Set(); U.forEach(u => unitFiles.add(CG.outPath(g, u.n, u.m, F)));
  for (const l of used) CG.allTypes(g, l).forEach(t => typeFiles.add(CG.lang(l).typePath(g, t, F)));
  // true when a reader would rather tell the person what to change than write the file
  const noted = (f, r) => CG.langIds().some(l => readerOf(l)?.includeNotes?.({ g, file: f, target: r, files: P[l], planned: [...unitFiles, ...typeFiles], exists, note: m => log.push(`note: ${m}`) }));
  for (const [f, t] of Object.entries(F)) { const r = real(f); if (f === 'graph.json' || unitFiles.has(f) || typeFiles.has(f)) continue; if (f === 'AGENTS.md') { if (imported && U.every(u => M.get(u.id) && !M.get(u.id).x.stub) && !exists('CODEGRAPH.md')) continue; const mine = !exists(r) || /instructions for the coding agent/.test(read(root, r)); put(mine ? r : 'CODEGRAPH.md', t); continue; } if (genOnly.has(f)) { if (imported && (exists(r) || g.source) && noted(f, r)) continue; put(r, t); continue; } if (!exists(r) && !(imported && used.some(l => CG.lang(l).scaffold(f)))) put(r, t); }
  // function and type files: rewrite only the parts the graph changed
  const onDisk = (l, f) => path.posix.join(disk.get(l) || '.', f), parsed = new Map(Object.entries(P).flatMap(([lang, files]) => files.map(f => [onDisk(lang, f.file), { f, lang }]))), edits = new Map(), edit = (file, a, b, text) => { if (!edits.has(file)) edits.set(file, []); edits.get(file).push({ a, b, text }); }, pathOf = e => onDisk(e.lang, e.f.file), slice = (e, a, b) => e.f.cp.slice(a, b).join('');
  const indentOf = l => readerOf(l).indent ?? '    ', indent = n => rulesOf(g, n).classes === 'scope' && classOf(g, n) ? indentOf(langOf(g, n)) : '';
  const fresh = u => CG.lang(langOf(g, u.n)).fn(g, u.n, u.m, indent(u.n)), shared = u => rulesOf(g, u.n).methods === 'overloads' && u.n.methods.length > 1;
  // the marker, signature and doc comment of a new function; none when several methods share one body
  const header = u => { if (shared(u)) return null; const L = CG.lang(langOf(g, u.n)), t = fresh(u), h = L.header(g, u.n, u.m, indent(u.n)); return t.slice(0, t.indexOf(h) + h.length); };
  const joinHead = (l, head, rest) => readerOf(l).joinHead ? readerOf(l).joinHead(head, rest) : head + (/^\s*\n/.test(rest) ? '' : '\n') + rest;
  const add = new Map(), addTo = (f, u, text) => { if (!add.has(f)) add.set(f, []); add.get(f).push({ u, text }); };
  for (const u of U) {
    const key = CG.outPath(g, u.n, u.m, F), target = real(key), e = M.get(u.id), who = CG.methodLabel(g, u.n, u.m), l = langOf(g, u.n), r = readerOf(l); if (!e) { if (exists(target)) { addTo(target, u, fresh(u)); log.push(`add ${who} to ${target}`); } continue; } const here = pathOf(e), marked = !!e.x.node;
    if (CG.lang(l).rules.methods === 'overloads' && here === target) {               // overload stubs sit just above the function that implements them
      const sib = e.f.functions.filter(x => x !== e.x && x.name === e.x.name && x.cls === e.x.cls && isOver(x, l)), many = u.n.methods.length > 1; if (many || sib.some(x => x.node)) { const full = fresh(u), a = Math.min(e.x.start, ...sib.map(x => x.start)), cut = full.lastIndexOf(indent(u.n) + CG.gen.mark(l, u.n) + '\n'), now = slice(e, a, e.x.start), want = many ? full.slice(0, cut) : ''; if (e.x.stub) { if (slice(e, a, e.x.end).trimEnd() !== full.trimEnd()) { edit(here, a, e.x.end, full.replace(/\n$/, '') + (slice(e, a, e.x.end).endsWith('\n') ? '\n' : '')); log.push(`update ${u.n.name} in ${here}`); } continue; } if (sib.every(x => x.node) && now.trim() !== want.trim()) { edit(here, a, e.x.start, want); log.push(`update the overloads of ${u.n.name} in ${here}` + (sib.length ? '' : '. Widen its own signature by hand')); } if (many) continue; }
    }
    let head = header(u), body = null; const cur = slice(e, e.x.start, e.x.headEnd); if (e.x.stub) { const t = fresh(u); if (!shared(u)) body = t; } else { const d = differs(g, u, e), dp = (r.doc || tools.doc)(e.x.doc), descr = String(u.m.description || u.n.description).trim(), changed = marked ? head !== null && cur.trimEnd() !== head.trimEnd() : d.length || (descr && descr !== dp.description && descr !== u.n.name && !(u.n.methods.length > 1 && !u.m.description && !dp.description)); if (changed) { const rest = slice(e, e.x.headEnd, e.x.end); if (e.x.inline) { const whole = r.expandInline?.({ x: e.x, head, rest }); if (whole != null) body = whole; else log.push(`skip ${who}: it’s a one-line function, so change it by hand`); } else if (head === null) log.push(`skip ${who}: it has overloads, so change its signature by hand`); else { const kept = marked ? undefined : r.keepDoc?.({ g, n: u.n, m: u.m, x: e.x, old: cur, rest, indent: indent(u.n) }); body = kept !== undefined ? kept : joinHead(l, head, rest); } } }
    if (here !== target) { const text = body ?? slice(e, e.x.start, e.x.end) + '\n'; edit(here, e.x.start, Math.min(e.x.end + 1, e.f.length), ''); addTo(target, u, text.endsWith('\n') ? text : text + '\n'); log.push(`move ${who} from ${here} to ${target}. Check its imports`); }
    else if (body !== null) { const t = body.replace(/\n$/, ''), old = slice(e, e.x.start, e.x.end).replace(/\n$/, ''); if (t !== old) { edit(here, e.x.start, e.x.end, t + (slice(e, e.x.start, e.x.end).endsWith('\n') ? '\n' : '')); log.push(`update ${who} in ${here}`); } }
  }
  const tseen = Object.entries(P).flatMap(([lang, files]) => files.flatMap(f => f.types.map(t => ({ t, f, lang }))));
  for (const l of used) for (const t of CG.sortedTypes(g, l).list) {
    const L = CG.lang(l), scope = L.rules.classes === 'scope', inside = t.kind === 'class' && scope, f = inside ? fileOf(g, t) : CG.typeFile(g, t, l), target = real(L.typePath(g, t, F)), e = tseen.find(x => x.lang === l && x.t.node === t.id) || tseen.find(x => x.lang === l && !x.t.node && x.t.name === t.name && x.f.file === f) || tseen.find(x => x.lang === l && !x.t.node && x.t.name === t.name); const ms = g.nodes.filter(n => classOf(g, n) === t), text = L.typeDef(g, t, ms);
    if (!e) { if (exists(target)) { const methods = () => ms.flatMap(n => (L.rules.methods === 'dispatch' ? n.methods : [n.methods[0]]).map(m => L.fn(g, n, m, indentOf(l)))).join('\n'); edit(target, -1, -1, { text: text + (inside ? '\n' + methods() : ''), lang: l }); if (t.kind === 'class' && add.has(target)) add.set(target, add.get(target).filter(a => classOf(g, a.u.n) !== t)); log.push(`add ${t.name} to ${target}`); } continue; }
    const cur = e.f.cp.slice(e.t.start, e.t.headEnd).join(''), fk = x => x.map(y => y.name + ':' + spell(y.type, l)).join(), same = e.t.node ? cur.trimEnd() === text.trimEnd() : e.t.name === t.name && fk(e.t.fields) === fk(t.fields || []) && (t.kind !== 'enum' || e.t.values.join() === t.values.join()), there = target === pathOf(e); if (!same && there) { edit(target, e.t.start, e.t.headEnd, text.trimEnd() + (cur.endsWith('\n') ? '\n' : '')); log.push(`update ${t.name} in ${target}`); } else if (!there) log.push(`note: move ${t.name} to ${target} by hand`);
  }
  const G = {}; for (const f of new Set([...unitFiles, ...typeFiles])) { const r = real(f); if (!exists(r)) { let t = F[f]; for (const a of add.get(r) || []) { const s = fresh(a.u); if (t.includes(s)) t = t.replace(s, () => a.text); } put(r, t); } else if (edits.has(r) || add.has(r)) G[f] = r; }
  for (const f of edits.keys()) if (exists(f) && !Object.values(G).includes(f)) G['\0' + f] = f;
  // what each file would be if generated fresh, for readers that copy imports from it
  const genParsed = new Map(used.flatMap(l => readerOf(l).addImports ? parseTexts(l, Object.keys(G).filter(f => f.endsWith(CG.lang(l).ext) && F[f]).map(f => [f, F[f]])) : []).map(p => [p.file, p]));
  for (const [key, r] of Object.entries(G)) {
    const p = parsed.get(r).f, l = parsed.get(r).lang, scope = CG.lang(l).rules.classes === 'scope', gap = '\n'.repeat(CG.lang(l).gap), L = (edits.get(r) || []).filter(e => e.a >= 0).sort((a, b) => b.a - a.a), cp = p.cp.slice(); const adds = add.get(r) || [], types = (edits.get(r) || []).filter(e => e.a < 0); const ops = [...L.map(e => ({ a: e.a, b: e.b, t: e.text }))];
    for (const [c, list] of adds.reduce((m, a) => { const c = scope ? classOf(g, a.u.n)?.name || '' : ''; return m.set(c, [...(m.get(c) || []), a]); }, new Map())) { const cls = c && p.types.find(t => t.name === c), pos = cls ? cls.end : p.cp.length, pre = cls ? '\n' : (p.text.endsWith('\n') || !p.text ? '' : '\n') + gap; ops.push({ a: pos, b: pos, t: pre + list.map(a => a.text).join(cls ? '\n' : gap) }); }
    if (types.length) { const at = Math.min(...[...p.functions, ...p.types].map(x => x.start), p.cp.length); ops.push({ a: at, b: at, t: types.map(t => t.text.text).join(gap) + gap }); }
    if (genParsed.has(key)) ops.push(...readerOf(l).addImports({ g, file: p, generated: genParsed.get(key), added: L.map(e => e.text).concat(adds.map(a => a.text), types.map(t => t.text.text)).join('\n') }));
    ops.sort((a, b) => b.a - a.a || b.b - a.b); let last = Infinity; for (const o of ops) { if (o.b > last) throw new Error(`Overlapping changes in ${r}`); cp.splice(o.a, o.b - o.a, ...Array.from(o.t)); last = o.a; } const text = cp.join(''); if (text !== p.text) out.set(r, text);
  }
  // never write a file that no longer parses
  for (const l of CG.langIds().filter(readerOf)) { const t = parseTexts(l, [...out].filter(([f]) => f.endsWith(CG.lang(l).ext) && exists(f))); const e = t.filter(f => f.error); if (e.length) throw new Error(`Nothing was written: ${e.map(f => f.file + ' would not parse (' + f.error + ')').join('; ')}`); }
  for (const f of out.keys()) if (path.relative(root, path.resolve(root, f)).split(path.sep)[0] === '..') throw new Error(`Nothing was written: ${f} is outside the project`);   // a graph from elsewhere can name any path
  for (const f of out.keys()) if (!covered(f)) throw new Error(`Nothing was written: ${f} is outside ${g.source}/`);
  if (!dry) for (const [f, t] of out) { const p = path.join(root, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); } return { log: [...new Set(log)], files: [...out.keys()] };
}
module.exports = { CG, importProject, check, sync, scan, locate, placer, diskDir, read };
