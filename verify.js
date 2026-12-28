// After a rebuild: did the code change where the plan said, and nowhere else?
const fs = require('fs'), os = require('os'), path = require('path');
const { CG, scan, locate, check } = require('./project.js');

// The text of every file the project reader reads: { language: { file: text } }, files as the graph names them.
function snapshot(root, g) {
  const where = locate(root, g), parsed = scan(root, where);
  const files = {};
  for (const [lang, list] of Object.entries(parsed)) files[lang] = Object.fromEntries(list.map(f => [f.file, f.text]));
  return { files };
}

// Parse the texts as they were, in a folder of their own.
function parseOld(texts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-rebuild-'));
  try {
    const where = {};
    for (const [lang, files] of Object.entries(texts)) {
      if (!Object.keys(files).length) continue;
      where[lang] = { dir: lang, pkg: '', name: '' };
      for (const [file, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, lang, file)), { recursive: true });
        fs.writeFileSync(path.join(dir, lang, file), text);
      }
    }
    return scan(dir, where);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const labelOf = x => (x.cls ? x.cls + '.' : '') + x.name;

// A parsed file in pieces: each function and type heading by name, and everything else, as one string and as lines.
function pieces(f) {
  const functions = new Map(), types = new Map();
  if (!f) return { functions, types, rest: '', lines: [] };
  const cut = new Set(), seen = {};
  const take = (a, b) => { for (let i = a; i < b; i++) cut.add(i); return f.cp.slice(a, b).join('').trimEnd(); };
  for (const x of f.functions) {
    const name = labelOf(x);
    seen[name] = (seen[name] || 0) + 1;   // methods of one name are told apart by their order
    functions.set(name + '#' + seen[name], { name, text: take(x.start, x.end) });
  }
  for (const t of f.types) types.set(t.name, { name: t.name, text: take(t.start, t.headEnd) });
  const left = f.cp.filter((c, i) => !cut.has(i)).join('');
  return { functions, types, rest: left.replace(/\s+/g, ' ').trim(), lines: left.split('\n').map(l => l.trim()).filter(Boolean) };
}

// True if the only new lines are ones that load a new planned file, which has to be done from somewhere.
function onlyLoads(before, after, names) {
  let i = 0;
  const added = after.filter(line => !(line === before[i] && ++i));
  const mentions = (line, name) => new RegExp(`(^|[^\\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`).test(line);
  return i === before.length && added.every(line => names.some(name => mentions(line, name)));
}

// Files the generator owns may be rewritten, as long as they now say exactly what it would write.
function generatedMatch(g) {
  const F = CG.generate(g);
  // a reader can say its source folder is really elsewhere on disk (a package under src/)
  const moved = CG.langIds().flatMap(l => (CG.lang(l).reader?.srcDir ? [[CG.lang(l).folder(g), CG.lang(l).reader.srcDir(g)]] : []));
  const real = f => {
    const [dir, disk] = moved.find(([dir]) => dir && f.startsWith(dir + '/')) || [];
    return dir ? path.posix.join(disk, f.slice(dir.length + 1)) : f;
  };
  return new Map(CG.generatedOnly(g, F).map(f => [real(f), F[f]]));
}

// Changes to the code that the plan doesn't account for, one line each.
function outsideChanges(root, snap, parsed, target, scope) {
  const where = locate(root, target), generated = generatedMatch(target);
  const changed = [], old = {}, created = [];   // planned files that are new
  for (const lang of new Set([...Object.keys(snap.files), ...Object.keys(parsed)])) {
    const before = snap.files[lang] || {}, now = new Map((parsed[lang] || []).map(f => [f.file, f]));
    old[lang] = {};
    created.push(...[...now.keys()].filter(file => !(file in before) && scope.files.has(file)).map(file => path.posix.basename(file)));
    for (const file of new Set([...Object.keys(before), ...now.keys()])) {
      const f = now.get(file), full = path.posix.join(where[lang]?.dir || '', file);
      if (f && f.text === before[file]) continue;
      if (f?.error) throw new Error(`${full} can’t be parsed, so the rebuild can’t be checked: ${f.error}. Fix it, then call again`);
      if (f && generated.get(full) === f.text) continue;
      if (file in before) old[lang][file] = before[file];
      changed.push({ lang, file, full, f });
    }
  }
  if (!changed.length) return [];

  const was = parseOld(old), lines = [];
  const allowed = name => scope.main.has(name) || scope.ripple.has(name);
  for (const { lang, file, full, f } of changed) {
    const o = (was[lang] || []).find(x => x.file === file);
    if (o?.error) { if (!scope.files.has(file)) lines.push(`${full} changed, and it didn’t parse when the rebuild was submitted`); continue; }
    const a = pieces(o), b = pieces(f);
    for (const kind of ['functions', 'types']) {
      for (const key of new Set([...a[kind].keys(), ...b[kind].keys()])) {
        const x = a[kind].get(key), y = b[kind].get(key);
        if (x?.text === y?.text) continue;
        const name = (y || x).name;
        // The file counts too: another file may have a function of the same name.
        if (allowed(name) && scope.files.has(file)) continue;
        lines.push(`${name} was ${!x ? 'added' : !y ? 'removed' : 'changed'} (${full})`);
      }
    }
    if (a.rest !== b.rest && !scope.files.has(file) && !onlyLoads(a.lines, b.lines, created)) lines.push(`${full}: something outside its functions changed, such as an import or a constant`);
  }
  return [...new Set(lines)];
}

const unitLabel = (g, n) => (CG.classOf(g, n) ? CG.classOf(g, n).name + '.' : '') + n.name;
const typesOf = g => [...g.types, ...g.boxes.filter(b => b.kind === 'class')];

// Names the plan took away (removed or renamed) that the code still has in the same file.
function stillThere(base, target, parsed) {
  const found = [];
  const files = Object.values(parsed).flat();
  const kept = new Set(CG.units(target).map(u => unitLabel(target, u.n) + ' ' + CG.fileOf(target, u.n, u.m)));
  for (const { n, m } of CG.units(base)) {
    const name = unitLabel(base, n), file = CG.fileOf(base, n, m);
    if (kept.has(name + ' ' + file)) continue;
    if (files.some(f => f.file === file && f.functions.some(x => labelOf(x) === name))) found.push(name);
  }
  const names = new Set(typesOf(target).map(t => t.name));
  for (const t of typesOf(base)) if (!names.has(t.name) && files.some(f => f.types.some(x => x.name === t.name))) found.push(t.name);
  return [...new Set(found)];
}

// Calls the plan added that the code doesn't make yet, as check words them.
function newCallNotes(base, target) {
  const before = new Map(CG.units(base).map(u => [u.n.id + ' ' + u.m.id, new Set(u.m.calls.map(c => c.node))]));
  return new Set(CG.units(target).flatMap(u => u.m.calls
    .filter(c => !c.uncertain && !before.get(u.n.id + ' ' + u.m.id)?.has(c.node))
    .map(c => `${CG.methodLabel(target, u.n, u.m)} doesn’t call ${CG.nodeOf(target, c.node).name} yet`)));
}

// Throws if the planned code isn't there at all. Otherwise says what was left undone and what else changed.
function verify(root, snap, base, target) {
  const scope = CG.changeScope(base, target);
  const parsed = scan(root, locate(root, target));
  const outside = outsideChanges(root, snap, parsed, target, scope);

  const result = check(target, root);
  const planned = new Set(CG.changes(CG.changeBase(base), target).items
    .filter(i => i.kind === 'function' && (i.mark === 'added' || i.mark === 'changed')).map(i => i.id));
  const unwritten = [];
  for (const u of CG.units(target).filter(u => planned.has(u.n.id))) {
    const who = CG.methodLabel(target, u.n, u.m);
    if (result.status[u.id] === '' || result.errors.some(e => e.startsWith(who + ' is missing from'))) unwritten.push(who);
  }
  if (unwritten.length) throw new Error(`Not written yet (missing, or still a placeholder):\n${unwritten.map(x => '- ' + x).join('\n')}\nWrite these, then call again.`);

  const about = (line, name) => line.startsWith(name + ' ') || line.startsWith(name + '(');
  const left = result.errors.filter(e => [...scope.main].some(name => about(e, name)));
  const calls = newCallNotes(base, target);
  left.push(...result.notes.filter(n => calls.has(n)));
  // Not a refusal on its own: an alias can be written in a form the reader doesn’t see.
  const had = new Set(typesOf(base).map(t => t.id)), written = new Set(Object.values(parsed).flat().flatMap(f => f.types.map(t => t.name)));
  left.push(...typesOf(target).filter(t => !had.has(t.id) && !written.has(t.name)).map(t => `The type ${t.name} isn’t in the code`));
  for (const name of stillThere(base, target, parsed)) if (!left.some(e => about(e, name))) left.push(`${name} is still in the code`);
  return { left, outside };
}

module.exports = { snapshot, verify };
