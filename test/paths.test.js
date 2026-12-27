// `file` arguments are often given as project paths. The graph wants them relative to the source folder.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { tempDir, write, graph, run } = require('./helpers.js');
const { callTool, createState, toolDefs } = require('../mcp.js');

const FN = 'def mean(x: float) -> float:\n    return x\n';

// A project whose tool calls change the graph directly.
function project(t, files = {}, blank) {
  const dir = path.join(tempDir(t), 'demo');
  fs.mkdirSync(dir);
  for (const [f, text] of Object.entries(files)) write(dir, f, text);
  const state = createState({ root: dir, apply: true });
  callTool(state, 'start_project', blank ? { from: 'blank', language: blank } : { from: 'code' });
  const call = (name, args) => callTool(state, name, args);
  const fileOfNew = (name, file, extra) => {
    call('add_function', { name, description: 'D.', file, ...extra });
    return graph(dir).nodes.find(n => n.name === name).file;
  };
  return { dir, call, fileOfNew };
}

const PACKAGE = { 'demo/__init__.py': '', 'demo/stats.py': FN };

test('imported package: project paths lose the package folder', t => {
  const p = project(t, PACKAGE);
  assert.strictEqual(p.fileOfNew('a', 'demo/stats.py'), 'stats.py');
  assert.strictEqual(p.fileOfNew('b', './demo/stats.py'), 'stats.py');
  assert.strictEqual(p.fileOfNew('c', 'demo\\analysis\\fit.py'), 'analysis/fit.py');
  assert.strictEqual(p.fileOfNew('d', path.join(p.dir, 'demo', 'stats.py')), 'stats.py');
  assert.strictEqual(p.fileOfNew('e', 'stats.py'), 'stats.py');
  assert.strictEqual(p.fileOfNew('f', 'demo/plain'), 'plain');
});

test('a function added by project path is written to demo/stats.py', t => {
  const p = project(t, PACKAGE);
  p.fileOfNew('spread', 'demo/stats.py');
  const r = run(['sync'], { cwd: p.dir });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(path.join(p.dir, 'demo/stats.py'), 'utf8'), /def spread\(/);
  assert.ok(!fs.existsSync(path.join(p.dir, 'demo/demo')), r.stdout);
});

test('src layout: the whole source folder, or the package name, is stripped', t => {
  const p = project(t, { 'src/demo/__init__.py': '', 'src/demo/stats.py': FN });
  assert.strictEqual(p.fileOfNew('a', 'src/demo/stats.py'), 'stats.py');
  assert.strictEqual(p.fileOfNew('b', 'demo/stats.py'), 'stats.py');
  assert.strictEqual(p.fileOfNew('c', path.join(p.dir, 'src/demo/fit.py')), 'fit.py');
});

test('blank Python project', t => {
  const p = project(t, {}, 'python');
  assert.strictEqual(p.fileOfNew('a', 'demo/stats.py'), 'stats.py');
  assert.strictEqual(p.fileOfNew('b', 'analysis/fit.py'), 'analysis/fit.py');
});

test('Julia files are relative to src/', t => {
  const p = project(t, {}, 'julia');
  assert.strictEqual(p.fileOfNew('a', 'src/stats.jl'), 'stats.jl');
  assert.strictEqual(p.fileOfNew('b', './src/analysis/fit'), 'analysis/fit');
  assert.strictEqual(p.fileOfNew('c', path.join(p.dir, 'src/stats.jl')), 'stats.jl');
});

test('a real folder of the same name inside the package is kept', t => {
  const p = project(t, { ...PACKAGE, 'demo/demo/__init__.py': '', 'demo/demo/inner.py': 'def inner() -> None:\n    pass\n' });
  assert.ok(graph(p.dir).nodes.some(n => n.file === 'demo/inner.py'));
  assert.strictEqual(p.fileOfNew('a', 'demo/inner.py'), 'demo/inner.py');
  assert.strictEqual(p.fileOfNew('b', path.join(p.dir, 'demo/demo/inner.py')), 'demo/inner.py');
  assert.strictEqual(p.fileOfNew('c', path.join(p.dir, 'demo/inner.py')), 'inner.py');
});

test('every tool that takes a file normalises it', t => {
  const p = project(t, PACKAGE);
  p.call('add_type', { name: 'Box', kind: 'record', file: 'demo/types.py' });
  assert.strictEqual(graph(p.dir).types[0].file, 'types.py');
  p.call('set_file', { type: 'Box', file: 'demo/shapes.py' });
  assert.strictEqual(graph(p.dir).types[0].file, 'shapes.py');
  p.call('set_file', { function: 'mean', file: './demo/other.py' });
  assert.strictEqual(graph(p.dir).nodes[0].file, 'other.py');
  p.call('add_method', { function: 'mean', inputs: [{ name: 'x', type: 'int' }], file: 'demo/other.py' });
  assert.strictEqual(graph(p.dir).nodes[0].methods[1].file, 'other.py');
  p.call('propose_changes', { summary: 's', ops: [
    { op: 'add_function', name: 'q', description: 'Q.', file: 'demo/batch.py' },
    { op: 'update_type', type: 'Box', file: 'demo/box.py' }] });
  assert.strictEqual(graph(p.dir).nodes.find(n => n.name === 'q').file, 'batch.py');
  assert.strictEqual(graph(p.dir).types[0].file, 'box.py');
  for (const file of ['batch.py', 'demo/batch.py', './demo/batch.py']) assert.match(p.call('get_overview', { file }), /## batch\.py\nq\(/, file);
});

test('paths that leave the project are refused and change nothing', t => {
  const p = project(t, PACKAGE);
  const before = fs.readFileSync(path.join(p.dir, 'graph.json'), 'utf8');
  for (const file of ['../x.py', 'demo/../../x.py', '....//x.py/..', '..\\x.py', '/etc/x.py', path.join(p.dir, '..', 'x.py'), 'C:\\x.py']) {
    assert.throws(() => p.call('add_function', { name: 'a', description: 'D.', file }), /inside the project|outside/, file);
  }
  assert.strictEqual(fs.readFileSync(path.join(p.dir, 'graph.json'), 'utf8'), before);
});

test('every file argument says what it is relative to', () => {
  const files = toolDefs().flatMap(d => [d.inputSchema.properties.file, d.inputSchema.properties.ops?.items.properties.file]).filter(Boolean);
  assert.ok(files.length >= 6);
  for (const f of files) assert.match(f.description, /relative to the package’s source folder.*get_overview.*analysis\/fit\.py/);
});
