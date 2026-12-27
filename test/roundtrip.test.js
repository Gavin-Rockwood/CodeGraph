// From an empty graph to written, checked code, through the real MCP server and CLI.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const { Client } = require('@modelcontextprotocol/client');
const { StdioClientTransport } = require('@modelcontextprotocol/client/stdio');
const { CLI, tempDir, cleanEnv, graph, run, hasCommand } = require('./helpers.js');

async function design(t, dir, language) {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp', '--apply'], cwd: dir, env: cleanEnv(), stderr: 'ignore' }));
  t.after(() => client.close());
  const ok = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r.content[0].text; };
  await ok('start_project', { from: 'blank', language, name: 'demo' });
  await ok('add_function', { name: 'double', description: 'Twice x.', inputs: [{ name: 'x', type: 'float' }], outputs: [{ name: 'y', type: 'float' }] });
  await ok('add_function', { name: 'run', description: 'Double, then add one.', inputs: [{ name: 'x', type: 'float' }], outputs: [{ name: 'y', type: 'float' }], calls: ['double'] });
  return ok;
}

const files = (dir, ext) => fs.readdirSync(dir, { recursive: true }).filter(f => f.endsWith(ext)).map(f => path.join(dir, f));
const fileWith = (dir, ext, text) => files(dir, ext).find(f => fs.readFileSync(f, 'utf8').includes(text));

async function roundTrip(t, language, { ext, stub, body, parses }) {
  const dir = tempDir(t), ok = await design(t, dir, language);
  const synced = run(['sync'], { cwd: dir });
  assert.strictEqual(synced.status, 0, synced.stderr);
  parses(files(dir, ext));
  assert.match(await ok('next_function'), /^Next: double\(/);

  const file = fileWith(dir, ext, 'def double(') || fileWith(dir, ext, 'function double(');
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, stub);
  fs.writeFileSync(file, text.replace(stub, body));
  const again = run(['sync'], { cwd: dir });
  assert.strictEqual(again.status, 0, again.stderr);
  assert.ok(fs.readFileSync(file, 'utf8').includes(body), 'sync keeps the body');
  parses(files(dir, ext));
  const checked = run(['check'], { cwd: dir });
  assert.match(checked.stdout, /1 of 2 functions implemented/, checked.stdout + checked.stderr);
  assert.strictEqual(graph(dir).nodes.find(n => n.name === 'double').methods[0].status, 'implemented');
  assert.match(await ok('check_code'), /1 of 2 implemented/);
}

test('Python round trip', t => roundTrip(t, 'python', {
  ext: '.py', stub: /raise NotImplementedError\("n_\w+: double"\)/, body: 'return 2 * x',
  parses(list) {
    assert.ok(list.length);
    const r = spawnSync(process.env.CODEGRAPH_PYTHON || 'python3', ['-I', '-c', 'import sys\nfor f in sys.argv[1:]:\n    compile(open(f).read(), f, "exec")', ...list], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
  }
}));

const julia = process.env.CODEGRAPH_JULIA || 'julia';
test('Julia round trip', { skip: !hasCommand(julia) && 'julia is not installed' }, t => roundTrip(t, 'julia', {
  ext: '.jl', stub: /error\("not implemented: n_\w+ double"\)/, body: 'return 2 * x',
  parses(list) {
    assert.ok(list.length);
    const code = 'for f in ARGS; x = Meta.parseall(read(f, String)); any(a -> a isa Expr && a.head in (:error, :incomplete), x.args) && error("does not parse: " * f); end';
    const r = spawnSync(julia, ['--startup-file=no', '-e', code, ...list], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
  }
}));
