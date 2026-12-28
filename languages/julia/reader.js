// Reading Julia projects (Node only). The parsed shape is described in ../reader-tools.js.
const path = require('path');
const { CG, walk, read, has, docSections, importFiles: addAll } = require('../reader-tools.js');
const { tryType } = CG;
const { moduleName } = CG.lang('julia').internals;

const srcDir = g => g.packages?.jldir ?? g.source ?? 'src';
const tomlName = root => has(root, 'Project.toml') ? /^name\s*=\s*"([^"]+)"/m.exec(read(root, 'Project.toml'))?.[1] : null;
// the files at the top of `dir` that declare a module of their own name
const roots = (dir, files) => files.filter(f => !f.includes('/') && new RegExp(`module\\s+${f.slice(0, -3)}\\b`).test(read(dir, f))).map(f => f.slice(0, -3));

// `project` is given when `root` is one folder of a project, to graph that folder alone.
function locate(root, g, project) {
  if (g) {
    const dir = srcDir(g);
    // only the usual layout may guess the main file's name: elsewhere '' means there isn't one
    return has(root, dir || '.') ? { dir, name: dir === 'src' && !g.source ? moduleName(g) : g.packages?.julia ?? moduleName(g) } : null;
  }
  const toml = tomlName(root), jl = has(root, 'src') ? walk(path.join(root, 'src'), '.jl') : [];
  if (jl.length) return { dir: 'src', name: toml || roots(path.join(root, 'src'), jl)[0] || '' };
  const flat = walk(root, '.jl');
  if (!flat.length) return null;
  if (!project) return { dir: '', name: toml || '' };
  const name = tomlName(project), only = name ? [] : roots(root, flat);
  return { dir: '', name: name ? (flat.includes(name + '.jl') ? name : '') : only.length === 1 ? only[0] : '' };
}

function julModules(files, { name: main }) {   // follow include() from the main file to learn each file's module
  const by = new Map(files.map(f => [f.file, f])), mod = new Map(); const go = (f, m) => { if (!by.has(f) || mod.has(f)) return; mod.set(f, m); const F = by.get(f); F.includes.forEach(i => go(path.posix.normalize(path.posix.join(path.posix.dirname(f), i.path)), [m, F.root && F.root !== main && !m ? F.root : '', i.module].filter(Boolean).join('.'))); };
  go(main + '.jl', ''); files.forEach(f => { if (!mod.has(f.file)) { f.orphan = !!main && by.has(main + '.jl'); mod.set(f.file, f.root && f.root !== main ? f.root : ''); } });
  files.forEach(f => [...f.functions, ...f.types].forEach(x => { x.module = [mod.get(f.file), x.module || ''].filter(Boolean).join('.'); }));
}

// A docstring starts with the indented signature (or a code fence), which isn't part of the description.
function doc(text) {
  const d = String(text || '').trim().replace(/^( {4}|\t).*\n(( {4}|\t).*\n)*\s*/, '').replace(/^```[\s\S]*?```\s*/, '').trim(), s = docSections(d);
  return { description: s.description, tests: s.ours ? s.list('Acceptance') : [], errors: s.list('Throws').map(x => x.replace(/`/g, '')).filter(x => /^\w+$/.test(x)) };
}

function importFiles(ctx) {
  const { g, files, where, root, warn } = ctx;
  if (has(root, 'Project.toml')) { const u = /^uuid\s*=\s*"([0-9a-f-]{36})"/m.exec(read(root, 'Project.toml')); if (u) g.uuid = u[1]; }
  files.forEach(f => { if (f.orphan) warn(`${path.posix.join(where.dir, f.file)} isn’t included by the main file`); });
  addAll(ctx, {
    // `const A = B` is only an alias when B is a type.
    type: t => !(t.kind === 'alias' && t.bare && !files.some(q => q.types.some(x => x.name === t.target && x !== t)) && !CG.ABSTRACT[t.target] && !tryType(t.target)?.n.match(/^(float|int|str|bool|complex)$/)),
    decorators: l => l.filter(q => q !== 'doc'),
    params: l => l.filter(p => /^[\p{L}_]\w*(<:.+)?$/u.test(p))
  });
}

function resolver(files, info) {
  const byName = new Map(); info.forEach(e => { if (!e.extra) byName.set(e.x.name, [...new Set([...(byName.get(e.x.name) || []), e])]); });
  const R = e => ({ node: e.n.id });
  return (e, c) => {
    const l = byName.get(c.name) || []; if (!l.length) return null; const nodes = [...new Map(l.map(x => [x.n.id, x])).values()]; let m = e.x.module; if (c.recv) { const h = nodes.find(x => x.x.module === c.recv || x.x.module.endsWith('.' + c.recv) || c.recv.endsWith(x.x.module || '\0')) || (/^[a-z]/.test(c.recv) ? null : nodes.find(x => !x.x.module)); return h && c.recv !== 'Base' ? R(h) : null; }
    for (;;) { const h = nodes.find(x => x.x.module === m); if (h) return R(h); if (!m) break; m = m.split('.').slice(0, -1).join('.'); } return nodes.length === 1 && !c.ref ? { node: nodes[0].n.id, uncertain: true } : null;
  };
}

// New `include` lines aren't written into an imported package's main file; say which are needed.
function includeNotes({ g, file, target, files, planned, exists, note }) {
  const main = `src/${moduleName(g)}.jl`;
  // A folder graphed on its own may have no main file. Sync mustn't invent one, or files only it would include.
  const rootless = g.source && !g.packages?.julia && !exists(target);
  if (rootless && (file === 'src/errors.jl' || file === 'src/wiring.jl')) { note(`${target} wasn’t created: ${g.source}/ has no main file to include it`); return true; }
  if (file !== main) return false;
  const have = new Set(files.flatMap(x => x.includes.map(i => path.posix.normalize(path.posix.join(path.posix.dirname(x.file), i.path)))));
  for (const u of planned) {
    if (!u.startsWith('src/') || !u.endsWith('.jl')) continue;
    const rel = u.slice(4), real = path.posix.join(srcDir(g), rel);
    if (exists(real) || have.has(rel)) continue;
    note(rootless ? `${real} is new, and ${g.source}/ has no main file: add include("${rel}") where its files are loaded` : `add include("${rel}") to ${target}`);
  }
  return true;
}

// `f(x) = ...` written out as a function block, so that it can take a docstring. Macros can't be moved.
const expandInline = ({ x, head, rest }) => x.decorators.length ? null : head + '\n    ' + rest.replace(/^\s*=\s*/, '').replace(/^begin\s+([\s\S]*)\bend$/, '$1').trim() + '\nend\n';

// Reader members: see reader-tools.js for the parsed shape, and CG.addReader in core.js for the check.
//   command       the program that parses, and the env var that overrides it
//   locate        where the sources are and the module's name, from the graph or by looking
//   parse         runs parse.jl over [[name, text]]
//   link          learns each function's module from the include() calls
//   doc           description, tests and errors from a docstring
//   packages      what graph.json remembers about the package
//   srcDir        the folder on disk that holds the sources, when they aren't in src
//   folders       prefixes people type before a file name
//   sources       what `import` says it looked for
//   importFiles   the shared import, plus the uuid, orphan files and Julia's kinds of const
//   resolver      finds the method in this module or an outer one
//   includeNotes  include() lines the person has to add
//   expandInline  one-line functions that `sync` changes
module.exports = {
  command: { env: 'CODEGRAPH_JULIA', program: 'julia' },
  locate,
  // one line per file name, its size in bytes, then its text
  parse: (list, run) => run(['--startup-file=no', '-O1', path.join(__dirname, 'parse.jl')], list.map(([p, t]) => `${p}\n${Buffer.byteLength(t)}\n${t}\n`).join('')),
  link: julModules,
  doc,
  packages: where => ({ julia: where?.name || '', ...(where && where.dir !== 'src' ? { jldir: where.dir } : {}) }),
  srcDir,
  folders: g => [...new Set([srcDir(g), 'src'])].filter(Boolean),
  sources: 'Julia sources',
  importFiles,
  resolver,
  includeNotes,
  expandInline
};
