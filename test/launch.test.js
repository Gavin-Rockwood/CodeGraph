const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), net = require('net'), http = require('http');
const { CLI, tempDir, write, graph, run, startEditor, freePort, cleanEnv } = require('./helpers.js');
const { spawnSync } = require('child_process');

const PY = 'def helper(x: float) -> float:\n    return x * 2\n\n\ndef main(x: float) -> float:\n    return helper(x)\n';
const names = dir => graph(dir).nodes.map(n => n.name).sort();
const launch = ['--no-open', '--port', '0'];

test('an existing graph.json is opened as it is', async t => {
  const dir = tempDir(t);
  assert.strictEqual(run(['init'], { cwd: dir }).status, 0);
  write(dir, 'pkg.py', PY);
  const before = fs.readFileSync(path.join(dir, 'graph.json'), 'utf8');
  const s = await startEditor(t, launch, { cwd: dir });
  assert.ok(s.url, s.out + s.err);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'graph.json'), 'utf8'), before);
  const info = await (await fetch(s.url + '/info')).json();
  assert.strictEqual(info.app, 'codegraph');
  assert.strictEqual(info.root, dir);
  assert.strictEqual((await fetch(s.url + '/')).status, 200);
});

test('source without a graph is imported, and the counts are printed', async t => {
  const dir = tempDir(t);
  write(dir, 'core.py', PY);
  const s = await startEditor(t, launch, { cwd: dir });
  assert.match(s.out, /2 functions \(2 methods\), 0 types and classes, 1 calls/);
  assert.deepStrictEqual(names(dir), ['helper', 'main']);
});

test('a folder given by name is opened, and `open` works too', async t => {
  const dir = tempDir(t);
  write(dir, 'proj/core.py', PY);
  const s = await startEditor(t, ['proj', ...launch], { cwd: dir });
  assert.ok(s.url);
  assert.deepStrictEqual(names(path.join(dir, 'proj')), ['helper', 'main']);
  const other = tempDir(t);
  assert.ok((await startEditor(t, ['open', other, ...launch], { cwd: dir })).url);
  assert.ok(fs.existsSync(path.join(other, 'graph.json')));
  const dot = tempDir(t);
  assert.ok((await startEditor(t, ['.', ...launch], { cwd: dot })).url);
  assert.ok(fs.existsSync(path.join(dot, 'graph.json')));
});

test('an empty folder gets a blank graph in the chosen language', async t => {
  const dir = tempDir(t);
  const s = await startEditor(t, [...launch, '--lang', 'julia'], { cwd: dir });
  assert.match(s.out, /empty graph/);
  assert.strictEqual(graph(dir).language, 'julia');
  assert.deepStrictEqual(graph(dir).nodes, []);
});

test('--blank ignores source, and refuses to touch an existing graph', async t => {
  const dir = tempDir(t);
  write(dir, 'core.py', PY);
  await startEditor(t, [...launch, '--blank'], { cwd: dir });
  assert.deepStrictEqual(graph(dir).nodes, []);
  const before = fs.readFileSync(path.join(dir, 'graph.json'), 'utf8');
  const r = run(['--blank', ...launch], { cwd: dir });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /already exists/);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'graph.json'), 'utf8'), before);
});

test('a failed import stops, suggests --blank, and writes nothing', t => {
  const dir = tempDir(t);
  write(dir, 'core.py', PY);
  const r = run(launch, { cwd: dir, env: { CODEGRAPH_PYTHON: path.join(dir, 'no-python') } });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /--blank/);
  assert.ok(!fs.existsSync(path.join(dir, 'graph.json')));
});

test('a word that is neither a command nor a folder is an error', t => {
  const dir = tempDir(t);
  for (const args of [['chekc'], ['open', 'nowhere'], ['./nowhere']]) {
    const r = run(args, { cwd: dir });
    assert.strictEqual(r.status, 1, args.join(' '));
  }
  assert.match(run(['chekc'], { cwd: dir }).stderr, /isn’t a command[\s\S]*codegraph <command>/);
  assert.deepStrictEqual(fs.readdirSync(dir), []);
});

test('no project is made in the home folder or at the root', t => {
  const home = tempDir(t);
  for (const args of [launch, ['init'], ['import'], ['serve', '--port', '0'], [...launch, '--blank']]) {
    const r = run(args, { cwd: home, env: { HOME: home, USERPROFILE: home } });
    assert.strictEqual(r.status, 1, args.join(' '));
    assert.match(r.stderr, /home folder/);
  }
  const r = run(['init', path.parse(home).root]);
  assert.match(r.stderr, /root of the filesystem/);
  assert.deepStrictEqual(fs.readdirSync(home), []);
});

test('options may come before or after the folder, and unknown ones are errors', t => {
  const dir = tempDir(t);
  assert.strictEqual(run(['init', '--lang', 'julia', dir]).status, 0);
  assert.strictEqual(graph(dir).language, 'julia');
  const other = tempDir(t);
  assert.strictEqual(run(['init', other, '--lang=julia', '--name', 'Named']).status, 0);
  assert.strictEqual(graph(other).name, 'Named');
  for (const args of [['check', '--nope'], ['check', '--apply'], ['init', '--lang'], ['init', '--lang', 'ruby'], ['open', '--port', 'x']]) assert.strictEqual(run(args, { cwd: dir }).status, 1, args.join(' '));
  assert.strictEqual(run(['problems', dir]).status, 0);
  assert.strictEqual(run(['review', dir]).status, 0);
  assert.strictEqual(run(['help']).status, 0);
});

test('the command works through a link, as npm link makes it', { skip: process.platform === 'win32' }, t => {
  const dir = tempDir(t);
  fs.symlinkSync(CLI, path.join(dir, 'codegraph'));
  const r = spawnSync(path.join(dir, 'codegraph'), ['init'], { cwd: dir, env: cleanEnv(), encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'graph.json')));
});

// Ports: CODEGRAPH_PORT moves the default, so these don't disturb a real editor on 4177.
const occupy = t => new Promise(done => {
  const s = http.createServer((q, r) => { r.statusCode = 404; r.end(); }).listen(0, '127.0.0.1', () => done(s));
  t.after(() => s.close());
});

test('a taken default port moves on, but a taken --port is an error', async t => {
  const dir = tempDir(t), taken = (await occupy(t)).address().port;
  const s = await startEditor(t, ['--no-open'], { cwd: dir, env: { CODEGRAPH_PORT: String(taken) } });
  assert.ok(s.port > taken && s.port <= taken + 20, s.out + s.err);
  const r = run(['--no-open', '--port', String(taken)], { cwd: tempDir(t) });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /in use/);
});

test('an editor already running for the same folder is reused', async t => {
  const dir = tempDir(t), env = { CODEGRAPH_PORT: String(await freePort()) };
  const first = await startEditor(t, ['--no-open'], { cwd: dir, env });
  const link = path.join(tempDir(t), 'link');
  fs.symlinkSync(dir, link);
  for (const args of [['--no-open'], ['serve'], ['open', link, '--no-open'], ['--no-open', '--port', String(first.port)]]) {
    const again = await startEditor(t, args, { cwd: dir, env });
    assert.strictEqual(again.status, 0, again.out + again.err);
    assert.strictEqual(again.url, first.url);
    assert.match(again.out, /already running/);
  }
  const other = await startEditor(t, ['--no-open'], { cwd: tempDir(t), env });
  assert.notStrictEqual(other.url, first.url);
});

test('the browser is opened on the URL unless --no-open', { skip: process.platform === 'win32' }, async t => {
  const dir = tempDir(t), bin = tempDir(t), log = path.join(bin, 'opened');
  for (const name of ['open', 'xdg-open']) fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "$1" >> '${log}'\n`, { mode: 0o755 });
  const env = { PATH: `${bin}:${process.env.PATH}` };
  await startEditor(t, ['serve', '--port', '0'], { cwd: dir, env });
  await startEditor(t, launch, { cwd: tempDir(t), env });
  const s = await startEditor(t, ['--port', '0'], { cwd: tempDir(t), env });
  for (let i = 0; i < 100 && !fs.existsSync(log); i++) await new Promise(r => setTimeout(r, 50));
  assert.strictEqual(fs.readFileSync(log, 'utf8').trim(), s.url);
});

test('the editor endpoints behave as the page expects', async t => {
  const dir = tempDir(t);
  const s = await startEditor(t, launch, { cwd: dir });
  const post = (u, o) => fetch(s.url + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) });
  const events = await fetch(s.url + '/events');
  const reader = events.body.getReader();
  const current = await (await fetch(s.url + '/graph')).json();
  assert.strictEqual((await post('/graph', { rev: 'stale', graph: current.graph })).status, 409);
  const saved = await post('/graph', { rev: current.rev, graph: { ...current.graph, description: 'changed' } });
  assert.strictEqual(saved.status, 200);
  assert.strictEqual(graph(dir).description, 'changed');
  let seen = '';
  while (!seen.includes('data:')) seen += Buffer.from((await reader.read()).value).toString();
  await reader.cancel();
  assert.ok(Array.isArray((await (await post('/sync', { dry: true })).json()).log));
  assert.strictEqual((await (await post('/check', {})).json()).total, 0);
  assert.strictEqual((await post('/nothing', {})).status, 404);
});
