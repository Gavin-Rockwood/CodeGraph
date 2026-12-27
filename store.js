// Access to one project folder's graph.json: load, save, create, check and sync.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { CG, importProject, check, sync, locate } = require('./project.js');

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

function openStore(folder) {
  const root = path.resolve(folder), file = path.join(root, 'graph.json');
  const exists = () => fs.existsSync(file);

  function load() {
    if (!exists()) throw new Error(`There’s no graph.json in ${root}. Run \`init\` or \`import\` first`);
    return CG.normalize(JSON.parse(fs.readFileSync(file, 'utf8')));
  }

  // Write to a temporary file and rename, so readers never see half a graph.
  function save(g) {
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(CG.pack(g), null, 1) + '\n');
      fs.renameSync(tmp, file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  // True if there is Python or Julia code here that `import` would read.
  function hasSource() {
    const where = locate(root);
    return !!(where.python || where.julia);
  }

  function createBlank({ language, name } = {}) {
    assertCreatable(root);
    if (exists()) throw new Error('graph.json already exists');
    fs.mkdirSync(root, { recursive: true });
    const g = CG.blank(name || path.basename(root), language);
    save(g);
    return g;
  }

  function createFromCode({ name, force = false } = {}) {
    assertCreatable(root);
    if (exists() && !force) throw new Error('graph.json already exists. Use --force to replace it');
    const { graph, warnings } = importProject(root);
    if (name) graph.name = name;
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

  return { root, file, exists, load, save, hasSource, createBlank, createFromCode, setStatus, doSync, syncAndRecord, checkAndRecord, check: g => check(g, root) };
}

module.exports = { CG, openStore, assertCreatable, sameFolder, realPath, setStatus };
