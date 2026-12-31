// Access to one graph of a project folder: load, save, create, check and sync. The graph of the whole
// project is graph.json; the graph of one folder of it is codegraph_<folder>.json, beside it.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { CG, importProject, check, sync, locate } = require('./project.js');
require('./arrange.js');   // its edit command, for every proposal applied here

const realPath = p => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };

// Compare by inode as well as by name, so links and letter case don't matter.
function sameFolder(a, b) {
  if (realPath(a) === realPath(b)) return true;
  try {
    const x = fs.statSync(a), y = fs.statSync(b);
    return x.ino !== 0 && x.ino === y.ino && x.dev === y.dev;
  } catch { return false; }
}

// A project made in the home folder or at the top of a disk would sweep up everything.
function assertCreatable(root) {
  const real = realPath(root);
  const what = path.parse(real).root === real ? 'the root of the filesystem'
    : sameFolder(real, os.homedir()) ? 'your home folder' : '';
  if (what) throw new Error(`Won’t create a project in ${what} (${real}). Use the folder of one codebase`);
}

const within = (top, p) => { const r = path.relative(top, p); return !!r && r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r); };
const relative = (top, p) => path.relative(top, p).split(path.sep).join('/');
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const broad = dir => { try { assertCreatable(dir); return false; } catch { return true; } };
// what makes a folder a project
const MANIFESTS = ['Project.toml', 'pyproject.toml', 'setup.py', 'setup.cfg', '.git'];
const hasManifest = dir => MANIFESTS.some(f => fs.existsSync(path.join(dir, f)));

// ---------- the graphs of a folder ----------
const stateDir = (root, source = '') => source ? path.join(root, '.codegraph', CG.graphFile(source).replace(/\.json$/, '')) : path.join(root, '.codegraph');
const sourceIn = file => { try { return CG.cleanSource(JSON.parse(fs.readFileSync(file, 'utf8')).source); } catch { return null; } };
const hasGraphOf = (root, source) => sourceIn(path.join(root, CG.graphFile(source))) === source;

// The sources of the graphs in a folder ('' for graph.json), in the order of their file names.
function graphsIn(root) {
  let names;
  try { names = fs.readdirSync(root).sort(); } catch { return []; }
  return names.flatMap(name => {
    if (name === 'graph.json') return [''];
    if (!/^codegraph_.*\.json$/.test(name)) return [];
    const source = sourceIn(path.join(root, name));
    return source && CG.graphFile(source) === name ? [source] : [];
  });
}

// Which of a folder's graphs is meant when none is named: the one the editor opened last.
function pickSource(root) {
  const all = graphsIn(root);
  if (all.length < 2) return all[0] ?? '';
  let last = '';
  try { last = fs.readFileSync(path.join(stateDir(root), 'last'), 'utf8').trim(); } catch { /* none opened yet */ }
  return all.find(s => CG.graphFile(s) === last) ?? (all.includes('') ? '' : all[0]);
}

// The project above `folder` that has a graph of exactly that folder, or null.
function graphAbove(folder) {
  const real = realPath(folder);
  for (let dir = path.dirname(real); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const source = relative(dir, real);
    if (hasGraphOf(dir, source)) return { root: dir, source };
  }
  return null;
}

// Which graph a folder named on the command line stands for. `own`: the folder as a project of its own.
function chooseStore(folder, { cwd = process.cwd(), own = false } = {}) {
  const dir = path.resolve(cwd, folder || '.'), here = path.resolve(cwd);
  if (own || !folder || !isDir(dir) || sameFolder(dir, here)) return openStore(dir);
  const real = realPath(dir), top = realPath(here), inside = within(top, real);
  const source = inside ? relative(top, real) : '';
  if (inside && hasGraphOf(top, source)) return openStore(here, source);
  const above = graphAbove(real);
  if (above) return openStore(above.root, above.source);
  if (hasManifest(dir) || (fs.existsSync(path.join(dir, 'graph.json')) && !hasManifest(here))) return openStore(dir);
  // A plain folder that only holds other projects isn't one itself, unless what was named is its src.
  const project = () => hasManifest(here) || graphsIn(here).length > 0 || source.split('/')[0] === 'src';
  return inside && !broad(here) && project() ? openStore(here, source) : openStore(dir);
}

// For an agent starting a project: a folder inside a project, and not one itself, is graphed as part of it.
function folderStore(folder) {
  const real = realPath(folder);
  if (!hasManifest(real)) {
    for (let dir = path.dirname(real); dir !== path.dirname(dir); dir = path.dirname(dir)) {
      if (hasManifest(dir)) return broad(dir) ? openStore(folder) : openStore(dir, relative(dir, real));
    }
  }
  return openStore(folder);
}

function importCounts(g) {
  const units = CG.units(g), calls = units.flatMap(u => u.m.calls);
  const types = g.types.length + g.boxes.filter(b => b.kind === 'class').length;
  return `${g.nodes.length} functions (${units.length} methods), ${types} types and classes, ${calls.length} calls, ${calls.filter(c => c.uncertain).length} of them uncertain.`;
}

function setStatus(g, result) {
  let changed = 0;
  for (const u of CG.units(g)) {
    const s = result.status[u.id];
    if (s !== undefined && s !== u.m.status) { u.m.status = s; changed++; }
  }
  return changed;
}

function openStore(folder, source = '') {
  const root = path.resolve(folder), name = CG.graphFile(source), file = path.join(root, name), state = stateDir(root, source);
  const exists = () => fs.existsSync(file);
  // src/models and src_models give one file name, so make sure this is the graph that was meant
  function checkSource(found) {
    if (found === source) return;
    throw new Error(`${name} holds the graph of ${found || 'a whole project'}, not of ${source || 'the whole project'}.${found && source ? ' Both folders give the same file name, so only one of them can have a graph' : ''}`);
  }
  // the folder's own graph.json, which a graph of it from above leaves alone
  const ownGraph = () => !!source && fs.existsSync(path.join(root, source, 'graph.json'));

  function load() {
    if (!exists() && source) throw new Error(`There’s no ${name} in ${root}. Run \`codegraph ${shellName(source)}\` or \`codegraph import ${shellName(source)}\` first${ownGraph() ? `. ${source} has a graph.json of its own: \`cd ${shellName(source)} && codegraph\` opens it` : ''}`);
    if (!exists()) throw new Error(`There’s no graph.json in ${root}. Run \`init\` or \`import\` first`);
    const g = CG.normalize(JSON.parse(fs.readFileSync(file, 'utf8')));
    checkSource(g.source || '');
    return g;
  }

  // Write to a temporary file and rename, so readers never see half a graph.
  function save(g) {
    if (source) g.source = source; else delete g.source;
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(CG.pack(g), null, 1) + '\n');
      fs.renameSync(tmp, file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  // True if there is code here that `import` would read.
  function hasSource() {
    return Object.values(locate(source ? path.join(root, source) : root)).some(Boolean);
  }

  function createBlank({ language, name } = {}) {
    assertCreatable(root);
    if (exists()) throw new Error(`${name} already exists`);
    fs.mkdirSync(root, { recursive: true });
    const g = CG.blank(name || path.basename(root), language);
    save(g);
    return g;
  }

  function createFromCode({ name: title, force = false } = {}) {
    assertCreatable(root);
    const there = exists() ? sourceIn(file) : null;
    if (there !== null) checkSource(there);   // not even --force replaces another folder's graph
    if (exists() && !force) throw new Error(`${CG.graphFile(source)} already exists. Use --force to replace it`);
    const { graph, warnings } = importProject(root, source);
    if (title) graph.name = title;
    save(graph);
    return { graph, warnings, counts: importCounts(graph) };
  }

  function doSync(g, dry) {
    const errors = CG.validate(g).filter(p => p.level === 'error');
    if (errors.length) throw new Error(`Fix the graph first:\n${errors.slice(0, 20).map(p => '  ' + p.msg).join('\n')}`);
    return sync(g, root, { dry });
  }

  // Sync, then record which functions are written.
  function syncAndRecord(dry) {
    const g = load(), result = doSync(g, dry);
    if (!dry && setStatus(g, check(g, root))) save(g);
    return result;
  }

  function checkAndRecord() {
    const g = load(), result = check(g, root);
    if (setStatus(g, result)) save(g);
    return result;
  }

  return { root, source, name, file, state, ownGraph, exists, load, save, hasSource, createBlank, createFromCode, setStatus, doSync, syncAndRecord, checkAndRecord, check: g => check(g, root) };
}

// a folder as it would be typed in a command
const shellName = s => /^[\w./-]+$/.test(s) ? s : `"${s}"`;

module.exports = { CG, openStore, chooseStore, folderStore, graphsIn, pickSource, graphAbove, stateDir, shellName, assertCreatable, sameFolder, realPath, setStatus };
