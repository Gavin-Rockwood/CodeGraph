// Toy is a language no shared file knows about. Installing it must be enough for it to work everywhere.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm'), { spawnSync } = require('child_process');
const { Client } = require('@modelcontextprotocol/client');
const { StdioClientTransport } = require('@modelcontextprotocol/client/stdio');
const { CG, check, sync, importProject } = require('../project.js');
const { CLI, tempDir, cleanEnv, graph, hasCommand } = require('./helpers.js');

const ROOT = path.join(__dirname, '..'), TOY = path.join(__dirname, 'fixtures', 'languages', 'toy'), PRELOAD = path.join(__dirname, 'fixtures', 'load-toy.js');
// A Python project as it is without Toy, to see that loading Toy changes nothing in it.
const plain = () => JSON.stringify([CG.blank('x', 'python').imports, CG.normalize({
  version: 2, uuid: '00000000-0000-4000-8000-000000000000', name: 'plain', language: 'python', imports: { python: 'import os' },
  packages: { python: 'plain', julia: '', pydir: '', imported: true, known: [] }, nodes: [{ id: 'n_a', name: 'load', lang: 'python' }]
})]);
const installed = CG.langIds(), before = plain();
CG.loadLanguage(TOY);

const run = (args, cwd) => spawnSync(process.execPath, ['-r', PRELOAD, CLI, ...args], { cwd, env: cleanEnv(), encoding: 'utf8', timeout: 60000 });
const port = (id, name, type) => ({ id, name, type });
const errors = g => CG.validate(g).filter(p => p.level === 'error').map(p => p.msg);

test('installing Toy leaves a Python project as it was', t => {
  assert.deepStrictEqual(CG.langIds(), [...installed, 'toy']);
  assert.strictEqual(plain(), before);
  const dir = tempDir(t);
  sync(CG.normalize({ version: 2, name: 'x', language: 'python', nodes: [{ id: 'n_a', name: 'load', lang: 'python' }] }), dir);
  fs.rmSync(path.join(dir, 'graph.json'), { force: true });
  const g = importProject(dir).graph;
  assert.ok(!('toy' in g.imports) && !('toy' in g.packages), JSON.stringify([g.imports, g.packages]));
});

test('graph.json keeps every string a reader saved, and only non-empty slots for Toy', () => {
  const g = CG.normalize({ version: 2, nodes: [], imports: { toy: 'use math;' }, packages: { toy: 'demo', toydir: 'lib', toyroot: '', count: 2, imported: 'no', known: ['a'] } });
  assert.strictEqual(g.imports.toy, 'use math;');
  assert.deepStrictEqual(g.packages, { python: null, julia: '', pydir: '', toy: 'demo', toydir: 'lib', toyroot: '', imported: true, known: ['a'] });
  assert.deepStrictEqual(CG.normalize(JSON.parse(JSON.stringify(g))).packages, g.packages);
});

test('the command line offers Toy', t => {
  assert.ok(run(['help']).stdout.includes('--lang ' + CG.langIds().join('|')));
  const dir = tempDir(t);
  assert.ok(run(['init', '--lang', 'nope'], dir).stderr.includes(`--lang must be ${CG.orList(CG.langIds())}`));
  const r = run(['init', '--lang', 'toy'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(graph(dir).language, 'toy');
});

test('from a blank project to Toy code that reads back', async t => {
  const dir = tempDir(t), client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['-r', PRELOAD, CLI, 'mcp', '--apply'], cwd: dir, env: cleanEnv(), stderr: 'ignore' }));
  t.after(() => client.close());
  const { tools } = await client.listTools(), add = tools.find(x => x.name === 'add_function');
  assert.deepStrictEqual(add.inputSchema.properties.language.enum, CG.langIds());
  assert.match(client.getInstructions(), /"# node" or "\/\/ node" comment/);

  const ok = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r.content[0].text; };
  await ok('start_project', { from: 'blank', language: 'toy', name: 'demo' });
  await ok('add_function', { name: 'double', description: 'Twice x.', inputs: [{ name: 'x', type: 'float' }], outputs: [{ name: 'y', type: 'float' }] });

  const synced = run(['sync'], dir);
  assert.strictEqual(synced.status, 0, synced.stderr);
  assert.match(fs.readFileSync(path.join(dir, 'toy', 'core.toy'), 'utf8'), /\/\/ node n_\w+\n\/\/\/ Twice x\.\nfn double\(x: float\) -> float \{\n {4}todo\("n_\w+: double"\)\n\}/);
  assert.match(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), /or the `\/\/ node` comments/);
  const checked = run(['check'], dir);
  assert.strictEqual(checked.status, 0, checked.stdout + checked.stderr);
  assert.match(await ok('next_function'), /^Next: double\(/);

  fs.rmSync(path.join(dir, 'graph.json'));
  const imported = run(['import'], dir);
  assert.strictEqual(imported.status, 0, imported.stderr);
  const g = graph(dir);
  assert.strictEqual(g.language, 'toy');
  assert.deepStrictEqual(g.nodes.map(n => [n.name, n.file, n.methods[0].inputs.map(p => p.type)]), [['double', 'core.toy', ['float']]]);
});

test('sync adds the `use` line that a new call between files needs', t => {
  const g = CG.normalize({ version: 2, name: 'x', language: 'toy', nodes: [{ id: 'n_a', name: 'first', lang: 'toy' }, { id: 'n_b', name: 'second', lang: 'toy', file: 'other' }] });
  const dir = tempDir(t);
  sync(g, dir);
  g.nodes[0].methods[0].calls = [{ node: 'n_b' }];
  g.nodes[0].description = 'Calls the second.';
  g.nodes.push(CG.newNode({ id: 'n_c', name: 'third', methods: [{ calls: ['n_b'] }] }, 'toy'));
  sync(g, dir);
  assert.match(fs.readFileSync(path.join(dir, 'toy', 'core.toy'), 'utf8'), /^use other;$/m);
  assert.deepStrictEqual(check(g, dir).errors, []);
});

// Python calls Toy and Toy calls Python, each with a call and with a data arrow.
const mixed = language => CG.normalize({
  version: 2, name: 'mixed', language,
  nodes: [['n_a', 'load', 'python'], ['n_b', 'shrink', 'toy'], ['n_c', 'grow', 'toy'], ['n_d', 'save', 'python']].map(([id, name, lang], i) => ({
    id, name, lang, description: name, x: i * 400, inputs: [port('i1', 'x', 'float')], outputs: [port('o1', 'y', 'float')],
    calls: id === 'n_a' ? ['n_b'] : id === 'n_c' ? ['n_d'] : [],
    outline: id === 'n_a' ? [{ kind: 'call', call: 'n_b', args: { x: 'x' }, out: 'y' }] : []
  })),
  edges: [{ id: 'e1', from: { node: 'n_a', port: 'o1' }, to: { node: 'n_b', port: 'i1' } }, { id: 'e2', from: { node: 'n_c', port: 'o1' }, to: { node: 'n_d', port: 'i1' } }]
});

test('with no bridge, calls and arrows between Toy and Python are errors in both directions', () => {
  const no = (who, what, from, to) => `${who} calls ${what}, but ${from} can’t call ${to} yet: there is no bridge between them`;
  for (const language of ['python', 'toy']) {
    const found = errors(mixed(language));
    for (const message of [no('load', 'shrink', 'Python', 'Toy'), no('grow', 'save', 'Toy', 'Python')]) assert.ok(found.includes(message), found.join('\n'));
    assert.ok(found.includes(no('load', 'shrink', 'Python', 'Toy')) && found.filter(m => m.includes('no bridge')).length >= 4, found.join('\n'));
  }
});

test('generation still writes valid Python then', { skip: !hasCommand(process.env.CODEGRAPH_PYTHON || 'python3') && 'python3 is not installed' }, t => {
  for (const language of ['python', 'toy']) {
    const F = CG.generate(mixed(language)), py = Object.keys(F).filter(f => f.endsWith('.py'));
    assert.ok(py.length);
    assert.doesNotMatch(py.map(f => F[f]).join(''), /\bimport (shrink|grow)\b|core\.toy|\.shrink\(x=x\)\n {4}return/);
    const r = spawnSync(process.env.CODEGRAPH_PYTHON || 'python3', ['-I', '-c', 'import json, sys\nfor n, t in json.load(sys.stdin): compile(t, n, "exec")'], { input: JSON.stringify(py.map(f => [f, F[f]])), encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
  }
});

test('the page’s scripts draw a project with Toy in it', () => {
  const page = [...fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]).filter(f => f !== 'app.js');
  page.splice(page.indexOf('views.js'), 0, path.relative(ROOT, path.join(TOY, 'language.js')));
  const context = vm.createContext({});
  for (const f of page) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), context, { filename: f });
  const views = vm.runInContext(`const g = CG.normalize(${JSON.stringify(CG.pack(mixed('toy')))}); JSON.stringify(['default', 'file', 'call', 'type', 'deps', 'flow'].map(v => CG.scene(g, v, {}).cards.length))`, context);
  assert.ok(JSON.parse(views)[0] === 4, views);
  assert.match(vm.runInContext('CG.generate(g)["AGENTS.md"]', context), /`toy test`/);
});
