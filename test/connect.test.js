// Everything here runs with a temporary HOME and fake client programs.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { CLI, tempDir, run, write } = require('./helpers.js');

const posix = { skip: process.platform === 'win32' };

function sandbox(t, clients = ['claude', 'codex', 'gemini']) {
  const home = tempDir(t, 'home'), bin = tempDir(t, 'bin'), log = path.join(bin, 'argv.json');
  for (const name of clients) fs.writeFileSync(path.join(bin, name), `#!${process.execPath}\nrequire('fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'python3'), '#!/bin/sh\n', { mode: 0o755 });
  const env = { HOME: home, USERPROFILE: home, PATH: bin, XDG_CONFIG_HOME: '', APPDATA: '', CODEGRAPH_PYTHON: '', CODEGRAPH_JULIA: '' };
  const connect = (...args) => run(['connect', ...args], { cwd: home, env });
  const argv = () => JSON.parse(fs.readFileSync(log, 'utf8'));
  return { home, bin, log, connect, argv, python: path.join(bin, 'python3') };
}

test('command clients get their own add command', posix, t => {
  const s = sandbox(t), env = `CODEGRAPH_PYTHON=${s.python}`, node = process.execPath;
  const expect = {
    claude: ['mcp', 'add', '--scope', 'user', 'codegraph', '-e', env, '--', node, CLI, 'mcp'],
    codex: ['mcp', 'add', 'codegraph', '--env', env, '--', node, CLI, 'mcp'],
    gemini: ['mcp', 'add', '-e', env, '--scope', 'user', 'codegraph', node, CLI, 'mcp']
  };
  for (const [client, argv] of Object.entries(expect)) {
    const r = s.connect(client);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(s.argv(), argv);
  }
  const root = tempDir(t);
  s.connect('claude', '--root', root, '--apply', '--name', 'cg-one');
  assert.deepStrictEqual(s.argv().slice(4), ['cg-one', '-e', env, '--', node, CLI, 'mcp', root, '--apply']);
  s.connect('gemini', '--apply');
  assert.deepStrictEqual(s.argv().slice(-5), [node, '--', CLI, 'mcp', '--apply']);
});

test('the node on PATH is preferred when it is the same program', posix, t => {
  const s = sandbox(t);
  fs.symlinkSync(process.execPath, path.join(s.bin, 'node'));
  s.connect('codex');
  assert.ok(s.argv().includes(path.join(s.bin, 'node')));
});

test('--print runs and writes nothing, and never shows what is already configured', posix, t => {
  const s = sandbox(t);
  const file = write(s.home, '.cursor/mcp.json', '{"mcpServers":{"other":{"env":{"KEY":"SECRET123"}}}}');
  const before = fs.readFileSync(file, 'utf8');
  for (const client of ['claude', 'codex', 'gemini', 'cursor', 'lmstudio', 'opencode', 'claude-desktop']) {
    const r = s.connect(client, '--print');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /Would/);
    assert.ok(!r.stdout.includes('SECRET123'));
  }
  assert.ok(!fs.existsSync(s.log));
  assert.deepStrictEqual(fs.readdirSync(s.home), ['.cursor']);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), ['mcp.json']);
});

test('a config file keeps its other keys, mode and link, and gets a backup', posix, t => {
  const s = sandbox(t);
  const old = JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } }, null, 2);
  const real = write(s.home, 'dotfiles/mcp.json', old);
  fs.chmodSync(real, 0o600);
  fs.mkdirSync(path.join(s.home, '.cursor'));
  const link = path.join(s.home, '.cursor', 'mcp.json');
  fs.symlinkSync(real, link);
  const r = s.connect('cursor');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.strictEqual(fs.statSync(real).mode & 0o777, 0o600);
  const config = JSON.parse(fs.readFileSync(real, 'utf8'));
  assert.strictEqual(config.theme, 'dark');
  assert.deepStrictEqual(config.mcpServers.other, { command: 'x' });
  assert.deepStrictEqual(config.mcpServers.codegraph, { command: process.execPath, args: [CLI, 'mcp'], env: { CODEGRAPH_PYTHON: s.python } });
  assert.strictEqual(fs.readFileSync(link + '.bak-codegraph', 'utf8'), old);
  assert.strictEqual(fs.statSync(link + '.bak-codegraph').mode & 0o777, 0o600);
  s.connect('cursor');
  assert.strictEqual(fs.readFileSync(link + '.bak-codegraph', 'utf8'), old, 'a second run keeps the first backup');
});

test('each file client is written where it looks', posix, t => {
  const s = sandbox(t);
  const desktop = process.platform === 'darwin' ? 'Library/Application Support/Claude' : '.config/Claude';
  for (const dir of ['.lmstudio', '.config/opencode', desktop]) fs.mkdirSync(path.join(s.home, dir), { recursive: true });
  for (const client of ['lmstudio', 'opencode', 'claude-desktop']) assert.strictEqual(s.connect(client).status, 0, client);
  const read = f => JSON.parse(fs.readFileSync(path.join(s.home, f), 'utf8'));
  assert.ok(read('.lmstudio/mcp.json').mcpServers.codegraph.args);
  assert.ok(read(desktop + '/claude_desktop_config.json').mcpServers.codegraph.command);
  assert.deepStrictEqual(read('.config/opencode/opencode.json').mcp.codegraph, { type: 'local', command: [process.execPath, CLI, 'mcp'], environment: { CODEGRAPH_PYTHON: s.python }, enabled: true });
});

test('a file that is not plain JSON is left alone, and the snippet is printed', posix, t => {
  const s = sandbox(t);
  const jsonc = '{\n  // my settings\n  "mcp": {},\n}\n';
  const file = write(s.home, '.config/opencode/opencode.jsonc', jsonc);
  const r = s.connect('opencode');
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /left alone[\s\S]*"codegraph"/);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), jsonc);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), ['opencode.jsonc']);
  const odd = write(s.home, '.cursor/mcp.json', '{"mcpServers": []}');
  assert.strictEqual(s.connect('cursor').status, 1);
  assert.strictEqual(fs.readFileSync(odd, 'utf8'), '{"mcpServers": []}');
});

test('a client that is not installed is reported', posix, t => {
  const s = sandbox(t, []);
  for (const client of ['claude', 'cursor']) {
    const r = s.connect(client);
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /installed/);
  }
  assert.deepStrictEqual(fs.readdirSync(s.home), []);
});

test('with no client, the clients and a generic snippet are listed', posix, t => {
  const s = sandbox(t), r = s.connect();
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /claude-desktop[\s\S]*"mcpServers"[\s\S]*http:\/\/localhost:4177\/mcp/);
  assert.strictEqual(s.connect('vim').status, 1);
});
