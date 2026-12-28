// Shared by the tests: temporary folders, a clean environment, and running the CLI.
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), { spawn, spawnSync } = require('child_process');

const CLI = path.join(__dirname, '..', 'cli.js');

function tempDir(t, name = 'cg') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name + '-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// The environment without anything that would choose a project behind a test's back.
function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const k of ['CODEGRAPH_ROOT', 'CLAUDE_PROJECT_DIR', 'CODEGRAPH_PORT']) if (!(k in extra)) delete env[k];
  return env;
}

const write = (dir, rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const graph = dir => JSON.parse(fs.readFileSync(path.join(dir, 'graph.json'), 'utf8'));

const run = (args, { cwd, env = {} } = {}) => spawnSync(process.execPath, [CLI, ...args], { cwd, env: cleanEnv(env), encoding: 'utf8', timeout: 120000 });

// Start a command that keeps running, and wait until it prints its URL or exits.
function startEditor(t, args, { cwd, env = {} } = {}) {
  const child = spawn(process.execPath, [CLI, ...args], { cwd, env: cleanEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { child.kill('SIGKILL'); });
  let out = '', err = '';
  return new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('No URL. ' + out + err)), 30000);
    const finish = status => {
      clearTimeout(timer);
      const url = /Open (http:\/\/localhost:\d+)/.exec(out)?.[1];
      done({ child, url, port: url && +url.split(':').at(-1), out, err, status });
    };
    child.stdout.on('data', d => { out += d; if (/\(Ctrl-C to stop\)[\s\S]*\/mcp\n/.test(out)) finish(null); });
    child.stderr.on('data', d => { err += d; });
    child.on('close', finish);
  });
}

const freePort = () => new Promise(done => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); });
});

const hasCommand = name => ['--version', 'version'].some(arg => spawnSync(name, [arg], { encoding: 'utf8' }).status === 0);   // Go only knows the second

module.exports = { CLI, tempDir, cleanEnv, write, graph, run, startEditor, freePort, hasCommand };
