// Graphing one folder of a project: `codegraph src`.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { Client } = require('@modelcontextprotocol/client');
const { StdioClientTransport } = require('@modelcontextprotocol/client/stdio');
const { CLI, tempDir, cleanEnv, write, run, startEditor, freePort, hasCommand } = require('./helpers.js');
const { CG, openStore, chooseStore, graphsIn, pickSource } = require('../store.js');
const { openRebuild } = require('../rebuild.js');
const { callTool, createState, resolveRoot } = require('../mcp.js');

const CORE = 'def double(x: float) -> float:\n    """Twice x."""\n    return 2 * x\n\n\ndef run(x: float) -> float:\n    """Double it."""\n    return double(x)\n';
const float = name => ({ name, type: 'float' });
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const json = (dir, rel) => JSON.parse(read(dir, rel));
const exists = (dir, rel) => fs.existsSync(path.join(dir, rel));
// every file of a folder with its text, apart from the graphs and their state
const files = dir => Object.fromEntries(fs.readdirSync(dir, { recursive: true }).map(f => f.split(path.sep).join('/'))
  .filter(f => !/(^|\/)(\.codegraph|\.git|__pycache__)(\/|$)|(^|\/)codegraph_.*\.json$/.test(f) && fs.statSync(path.join(dir, f)).isFile()).map(f => [f, read(dir, f)]));
const ok = (args, cwd) => { const r = run(args, { cwd }); assert.strictEqual(r.status, 0, `${args.join(' ')}: ${r.stdout}${r.stderr}`); return r.stdout; };
const fails = (args, cwd) => { const r = run(args, { cwd }); assert.strictEqual(r.status, 1, `${args.join(' ')}: ${r.stdout}`); return r.stderr; };

// A project with code in src, and scripts beside it that are no part of src.
function project(t, extra = {}) {
  const dir = tempDir(t);
  write(dir, 'pyproject.toml', '[project]\nname = "demo"\n');
  write(dir, 'src/core.py', CORE);
  write(dir, 'script.py', 'def outside() -> None:\n    pass\n');
  for (const [f, text] of Object.entries(extra)) write(dir, f, text);
  return dir;
}

test('which graph a folder argument stands for', t => {
  const top = tempDir(t), pick = (folder, cwd = top, own) => { const s = chooseStore(folder, { cwd, own }); return [path.relative(top, s.root), s.source]; };
  write(top, 'proj/Project.toml', '');
  const cwd = path.join(top, 'proj');
  for (const d of ['src/models', 'sub/.git', 'own', 'old', 'plain/x', 'bare/src', 'bare/other']) fs.mkdirSync(path.join(cwd.replace(/proj$/, d.startsWith('bare') ? '' : 'proj'), d), { recursive: true });
  write(cwd, 'own/pyproject.toml', '');
  write(cwd, 'old/graph.json', '{}');
  assert.deepStrictEqual(pick(undefined, cwd), ['proj', '']);
  assert.deepStrictEqual(pick('.', cwd), ['proj', '']);
  assert.deepStrictEqual(pick('src', cwd), ['proj', 'src']);
  assert.deepStrictEqual(pick('src/models/', cwd), ['proj', 'src/models']);
  assert.deepStrictEqual(pick('src', cwd, true), ['proj/src', ''], 'init and --blank');
  assert.deepStrictEqual(pick('sub', cwd), ['proj/sub', ''], 'has .git');
  assert.deepStrictEqual(pick('own', cwd), ['proj/own', ''], 'has a manifest');
  assert.deepStrictEqual(pick('old', cwd), ['proj', 'old'], 'a graph.json inside a project is left alone');
  assert.deepStrictEqual(pick('proj'), ['proj', ''], 'a project');
  // a folder that only holds other things isn't a project, apart from its src
  const bare = path.join(top, 'bare');
  assert.deepStrictEqual(pick('other', bare), ['bare/other', '']);
  assert.deepStrictEqual(pick('src', bare), ['bare', 'src']);
  write(cwd, 'plain/x/graph.json', '{}');
  assert.deepStrictEqual(pick('x', path.join(cwd, 'plain')), ['proj/plain/x', ''], 'its own graph.json, where cwd is no project');
  assert.deepStrictEqual(pick('../other', path.join(bare, 'src')), ['bare/other', ''], 'outside cwd');
  // home is never a project that way
  const home = process.env.HOME;
  process.env.HOME = cwd;
  try { assert.deepStrictEqual(pick('src', cwd), ['proj/src', '']); } finally { process.env.HOME = home; }
  // once it exists, it is found from anywhere, through links, and by any letter case the disk takes
  write(cwd, 'src/models/a.py', CORE);
  chooseStore('src/models', { cwd }).createFromCode();
  assert.deepStrictEqual(pick(path.join(cwd, 'src/models')), ['proj', 'src/models']);
  assert.deepStrictEqual(pick('models', path.join(cwd, 'src')), ['proj', 'src/models']);
  fs.symlinkSync(path.join(cwd, 'src'), path.join(top, 'link'));
  assert.deepStrictEqual(pick('link/models'), ['proj', 'src/models']);
  if (exists(cwd, 'SRC')) assert.deepStrictEqual(pick('SRC/Models', cwd), ['proj', 'src/models']);
});

test('src is graphed on its own, beside the whole project, and old files are left alone', t => {
  const dir = project(t, { 'src/graph.json': JSON.stringify(CG.blank('old')) + '\n' }), old = read(dir, 'src/graph.json');
  const out = ok(['import', 'src'], dir);
  assert.match(out, /2 functions/);
  assert.match(out, /src has a graph\.json of its own, it was left alone, and `cd src && codegraph` still opens it\./);
  const g = json(dir, 'codegraph_src.json');
  assert.deepStrictEqual([g.source, g.name, g.nodes.map(n => n.name).sort()], ['src', path.basename(dir), ['double', 'run']]);
  assert.ok(!exists(dir, 'graph.json'));
  assert.match(fails(['check'], dir), /There are graphs of parts of it: try `codegraph check src`/);
  ok(['import'], dir);
  assert.ok(json(dir, 'graph.json').nodes.some(n => n.name === 'outside'));
  assert.ok(!('source' in json(dir, 'graph.json')), 'no key for a whole project');
  assert.match(fails(['import', 'src'], dir), /codegraph_src\.json already exists\. Use --force/);
  assert.match(ok(['check', 'src'], dir), /Code matches the graph/);
  assert.match(ok(['problems', 'src'], dir), /./);
  assert.match(ok(['review', 'src'], dir), /./);
  assert.strictEqual(read(dir, 'src/graph.json'), old);
});

test('a folder with no code gives an error and creates nothing', t => {
  const dir = project(t);
  fs.mkdirSync(path.join(dir, 'empty'));
  for (const args of [['import', 'empty'], ['empty', '--no-open', '--port', '0'], ['serve', 'empty', '--port', '0']]) {
    assert.match(fails(args, dir), /^There’s no Python or Julia code in empty to show\n$/, args.join(' '));
  }
  assert.deepStrictEqual(fs.readdirSync(dir).filter(f => f.startsWith('codegraph') || f === '.codegraph'), []);
  assert.match(fails(['sync', 'empty'], dir), /There’s no codegraph_empty\.json/);
});

test('two folders that give one file name are told apart', t => {
  const dir = project(t, { 'src/models/a.py': CORE, 'src_models/b.py': CORE });
  ok(['import', 'src/models'], dir);
  const before = read(dir, 'codegraph_src_models.json');
  assert.strictEqual(json(dir, 'codegraph_src_models.json').source, 'src/models');
  for (const args of [['check', 'src_models'], ['import', 'src_models'], ['import', 'src_models', '--force'], ['serve', 'src_models', '--port', '0']]) {
    assert.match(fails(args, dir), /holds the graph of src\/models, not of src_models/, args.join(' '));
  }
  assert.strictEqual(read(dir, 'codegraph_src_models.json'), before);
});

async function mcpClient(t, dir, env) {
  const client = new Client({ name: 'tester', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp'], cwd: dir, env: cleanEnv(env), stderr: 'ignore' }));
  t.after(() => client.close());
  return async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r.content[0].text; };
}

// The layouts: a package inside src, loose modules in src, and a folder that is the package.
const LAYOUTS = [
  { title: 'a package in src', source: 'src', top: 'src/pkg/', files: { 'src/pkg/__init__.py': '', 'src/pkg/core.py': CORE } },
  { title: 'loose modules in src', source: 'src', top: 'src/', files: { 'src/core.py': CORE, 'src/other.py': 'def helper(y: int) -> int:\n    return y\n' } },
  { title: 'the folder is the package', source: 'pkg', top: 'pkg/', files: { 'pkg/__init__.py': '', 'pkg/core.py': CORE } }
];
for (const { title, source, top, files: made } of LAYOUTS) {
  test(`${title}: import, check, sync, then change the graph and sync again`, t => {
    const dir = tempDir(t);
    write(dir, 'pyproject.toml', '[project]\nname = "demo"\n');
    for (const [f, text] of Object.entries(made)) write(dir, f, text);
    ok(['import', source], dir);
    assert.match(ok(['check', source], dir), /Code matches the graph/);
    const before = files(dir);
    assert.match(ok(['sync', source], dir), /already matches/);
    assert.deepStrictEqual(files(dir), before);

    const store = chooseStore(source, { cwd: dir });
    store.save(CG.apply(store.load(), [
      { op: 'update_function', function: 'double', inputs: [float('x'), float('offset')] },
      { op: 'add_function', name: 'triple', description: 'Thrice x.', inputs: [float('x')], outputs: [float('result')], file: 'core.py' },
      { op: 'add_function', name: 'fresh', description: 'In a new file.', inputs: [float('x')], outputs: [float('result')], file: 'extra.py' }
    ]));
    ok(['sync', source], dir);
    const after = files(dir), changed = Object.keys(after).filter(f => after[f] !== before[f]).sort();
    assert.deepStrictEqual(changed, [`${top}core.py`, `${top}extra.py`, ...(before['AGENTS.md'] ? [] : ['AGENTS.md'])].sort());
    assert.match(after[`${top}core.py`], /def double\(x: float, offset: float\)[\s\S]*return 2 \* x[\s\S]*def triple\(/);
    assert.match(after[`${top}extra.py`], /def fresh\(/);
    assert.doesNotMatch(after[`${top}extra.py`], /from \.?\/|import \//);
    assert.match(after['AGENTS.md'], new RegExp(`\`codegraph_${source}\\.json\` is the design of the code in \`${source}/\`[\\s\\S]*\`codegraph check ${source}\``));
    assert.doesNotMatch(after['AGENTS.md'], /graph\.json` is/);
    assert.match(ok(['check', source], dir), /Code matches the graph/);
    assert.match(ok(['sync', source], dir), /already matches/);
  });
}

test('the two graphs of a project keep separate chat and rebuild state, and editors', async t => {
  const dir = project(t), env = { CODEGRAPH_PORT: String(await freePort()) };
  ok(['import'], dir);
  const whole = await startEditor(t, ['--no-open'], { cwd: dir, env });
  const src = await startEditor(t, ['src', '--no-open'], { cwd: dir, env });
  assert.notStrictEqual(src.url, whole.url);
  assert.match(src.out, /Created codegraph_src\.json from the code[\s\S]*Editing .*codegraph_src\.json/);
  const info = async s => (await (await fetch(s.url + '/info')).json()).source;
  assert.deepStrictEqual([await info(whole), await info(src)], ['', 'src']);
  for (const [args, first] of [[['src'], src], [[path.join(dir, 'src')], src], [[], whole]]) {
    const again = await startEditor(t, [...args, '--no-open'], { cwd: dir, env });
    assert.strictEqual(again.url, first.url, args.join());
    assert.match(again.out, /already running/);
  }
  assert.strictEqual(read(dir, '.codegraph/last'), 'graph.json\n');
  assert.strictEqual(read(dir, '.codegraph/.gitignore'), '*\n');

  const post = async (s, url, body = {}) => (await fetch(s.url + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const node = json(dir, 'codegraph_src.json').nodes[0].id;
  await post(src, '/chat/send', { node, text: 'About src' });
  await post(src, '/rebuild/start');
  assert.ok(exists(dir, '.codegraph/codegraph_src/chat.json') && exists(dir, '.codegraph/codegraph_src/rebuild.json'));
  assert.ok(!exists(dir, '.codegraph/chat.json') && !exists(dir, '.codegraph/rebuild.json'));
  assert.deepStrictEqual(await (await fetch(whole.url + '/rebuild')).json(), { rebuild: null });
  assert.deepStrictEqual((await (await fetch(whole.url + '/chat')).json()).messages, []);

  // an agent follows the graph opened last, and a reply goes where its message came from
  await startEditor(t, ['src', '--no-open'], { cwd: dir, env });
  const call = await mcpClient(t, dir, env);
  const heard = await call('wait_for_chat', { wait_seconds: 10 });
  assert.match(heard, /> About src/);
  await startEditor(t, ['--no-open'], { cwd: dir, env });
  assert.doesNotMatch(await call('get_overview'), /^Covers/);
  await call('reply_in_chat', { message_id: /Message (c_\w+)/.exec(heard)[1], text: 'Heard.' });
  assert.strictEqual((await (await fetch(src.url + '/chat')).json()).messages.at(-1).text, 'Heard.');
  await post(src, '/chat/send', { node, text: 'Again' });
  assert.match(run(['listen', 'src', '--timeout', '10'], { cwd: dir, env }).stdout, /> Again/);
  assert.match(run(['listen', 'src', '--timeout', '1'], { cwd: dir, env: { CODEGRAPH_PORT: String(await freePort()) } }).stderr,
    /isn't open for src in .*run `codegraph src`/);

  // the page saving a graph without `source` doesn't lose it
  const now = await (await fetch(src.url + '/graph')).json();
  delete now.graph.source;
  await post(src, '/graph', { rev: now.rev, graph: now.graph });
  assert.strictEqual(json(dir, 'codegraph_src.json').source, 'src');
});

test('an agent finds the graph, follows a switch, and stays once told which', t => {
  const dir = project(t), at = (cwd, env = {}) => resolveRoot(undefined, env, cwd);
  ok(['import', 'src'], dir);
  const overview = state => callTool(state, 'get_overview');
  // only a graph of a part: found from the project folder and from below it
  assert.strictEqual(at(dir), dir);
  assert.strictEqual(at(path.join(dir, 'src')), dir);
  assert.match(overview(createState({ root: at(dir), walked: true })), /^Covers only src\/ of the project/);
  // naming the folder means its graph, however it is named
  assert.match(overview(createState({ root: path.join(dir, 'src') })), /^Covers only src\//);
  ok(['import'], dir);
  const agent = createState({ root: dir, walked: true });
  assert.match(overview(agent), /Other graphs in this folder: open_project with .*src \(only src\/\)/);
  assert.doesNotMatch(overview(agent), /outside\(.*Covers|^Covers/);
  fs.mkdirSync(path.join(dir, '.codegraph'), { recursive: true });
  write(dir, '.codegraph/last', 'codegraph_src.json\n');
  assert.match(overview(agent), /^Covers only src\/[\s\S]*open_project with .* \(the whole project\)/);
  write(dir, '.codegraph/last', 'codegraph_gone.json\n');
  assert.strictEqual(pickSource(dir), '', 'a stale name falls back to graph.json');
  write(dir, '.codegraph/last', 'codegraph_src.json\n');
  assert.match(callTool(agent, 'open_project', { path: dir }), /^Opened/);
  assert.doesNotMatch(overview(agent), /^Covers/);
  assert.match(callTool(agent, 'open_project', { path: path.join(dir, 'src') }), /only src\//);
  write(dir, '.codegraph/last', 'graph.json\n');
  assert.match(overview(agent), /^Covers only src\//);
  // a codegraph file that isn't what its name says is not a graph
  write(dir, 'codegraph_junk.json', '{}');
  assert.deepStrictEqual(graphsIn(dir), ['src', '']);
});

test('start_project on a folder inside a project graphs that folder', t => {
  const dir = project(t), other = tempDir(t), agent = createState({ root: other });
  assert.match(callTool(agent, 'start_project', { from: 'code', path: path.join(dir, 'src') }), /codegraph_src\.json from the code/);
  assert.ok(!exists(dir, 'src/graph.json'));
  assert.deepStrictEqual([agent.root, agent.source], [dir, 'src']);
  assert.throws(() => callTool(agent, 'start_project', { from: 'code', path: path.join(dir, 'src') }), /already has a codegraph_src\.json\. Call get_overview/);
  // file paths are taken however they are written
  for (const [i, file] of ['src/a0.py', 'a1.py', path.join(dir, 'src/a2.py')].entries()) {
    callTool(createState({ root: dir, source: 'src', apply: true }), 'add_function', { name: `a${i}`, description: 'x', file });
    assert.strictEqual(openStore(dir, 'src').load().nodes.find(n => n.name === `a${i}`).file, `a${i}.py`);
  }
  assert.match(callTool(agent, 'next_function'), /codegraph sync src/);
});

test('a rebuild of a graph of one folder, from start to finish', async t => {
  const dir = project(t), env = { CODEGRAPH_PORT: String(await freePort()) };   // nothing listens here
  ok(['import'], dir);
  ok(['import', 'src'], dir);
  const store = openStore(dir, 'src'), rebuild = openRebuild(dir, 'src'), whole = read(dir, 'graph.json');
  rebuild.start(store.load());
  store.save(CG.apply(store.load(), [{ op: 'add_function', name: 'triple', description: 'Thrice x.', inputs: [float('x')], outputs: [float('result')], file: 'core.py' }]));
  const s = rebuild.submit('Please', store.load());
  assert.ok(exists(dir, '.codegraph/codegraph_src/rebuild-source.json'));
  write(dir, '.codegraph/last', 'codegraph_src.json\n');
  const call = await mcpClient(t, dir, env);
  assert.match(await call('get_rebuild'), new RegExp(s.id));
  await call('write_rebuild_skeletons');
  assert.match(read(dir, 'src/core.py'), /def triple\(/);
  write(dir, 'src/core.py', read(dir, 'src/core.py').replace(/raise NotImplementedError\("n_\w+: triple"\)/, 'return 3 * x'));
  // the whole project's graph was opened since: the job the agent holds is still found
  write(dir, '.codegraph/last', 'graph.json\n');
  assert.match(await call('finish_rebuild', { rebuild_id: s.id, summary: 'Added it.' }), /rebuild is done/);
  assert.strictEqual(rebuild.read().state, 'done');
  assert.ok(openStore(dir, 'src').load().nodes.some(n => n.name === 'triple'));
  assert.strictEqual(read(dir, 'graph.json'), whole);
});

const julia = process.env.CODEGRAPH_JULIA || 'julia';
const skip = !hasCommand(julia) && 'julia is not installed';

test('src of a Julia package gives what the whole import gives, and nothing from outside', { skip }, t => {
  const dir = tempDir(t);
  write(dir, 'Project.toml', 'name = "Demo"\nuuid = "01234567-89ab-cdef-0123-456789abcdef"\n');
  write(dir, 'src/Demo.jl', 'module Demo\n\ninclude("core.jl")\ninclude("models/fit.jl")\n\nmodule Sub\ninclude("sub.jl")\nend\n\nend\n');
  write(dir, 'src/core.jl', 'struct Sample\n    value::Float64\nend\n\ndouble(x::Float64)::Float64 = 2x\n\nfunction run(s::Sample)::Float64\n    return double(s.value)\nend\n');
  write(dir, 'src/models/fit.jl', 'function fit(s::Sample)::Float64\n    return run(s)\nend\n');
  write(dir, 'src/sub.jl', 'function inner()\n    return 1\nend\n');
  write(dir, 'dev/plot.py', 'def plot():\n    pass\n');
  write(dir, 'root.py', 'def script():\n    pass\n');
  ok(['import', 'src'], dir);
  const whole = tempDir(t);
  fs.cpSync(dir, whole, { recursive: true, filter: f => !/\.py$|codegraph_/.test(f) });
  openStore(whole).createFromCode();
  const shape = g => ({
    functions: CG.units(g).map(u => [u.n.name, u.n.lang, CG.fileOf(g, u.n, u.m), CG.modulesOf(g, u.n).map(b => b.name).join('.'), u.m.calls.map(c => CG.nodeOf(g, c.node).name).sort()]).sort(),
    types: g.types.map(t => [t.name, t.file]).sort(), modules: g.boxes.map(b => b.name).sort(), julia: g.packages.julia, uuid: g.uuid
  });
  const scoped = openStore(dir, 'src').load();
  assert.deepStrictEqual(shape(scoped), shape(openStore(whole).load()));
  assert.ok(scoped.nodes.every(n => n.lang === 'julia'));
  assert.match(ok(['check', 'src'], dir), /Code matches the graph/);
  const before = files(dir);
  assert.match(ok(['sync', 'src'], dir), /already matches/);
  assert.deepStrictEqual(files(dir), before);
});

test('a folder of a Julia package with no main file gets none from sync', { skip }, t => {
  const dir = tempDir(t);
  write(dir, 'Project.toml', 'name = "Demo"\n');
  write(dir, 'src/Demo.jl', 'module Demo\ninclude("models/fit.jl")\nend\n');
  write(dir, 'src/models/fit.jl', 'function fit(x::Float64)::Float64\n    return x\nend\n');
  ok(['import', 'src/models'], dir);
  const store = chooseStore('src/models', { cwd: dir }), g = store.load();
  assert.deepStrictEqual([g.source, g.packages.julia, g.packages.jldir, g.nodes.map(n => n.name)], ['src/models', '', 'src/models', ['fit']]);
  const before = files(dir);
  store.save(CG.apply(g, [{ op: 'add_function', name: 'more', description: 'More.', inputs: [float('x')], outputs: [float('result')], file: 'extra.jl', errors: ['FitError'] }]));
  const out = ok(['sync', 'src/models'], dir);
  assert.match(out, /add include\("extra\.jl"\) where its files are loaded/);
  const after = files(dir);
  assert.deepStrictEqual(Object.keys(after).filter(f => after[f] !== before[f]).sort(), ['AGENTS.md', 'src/models/extra.jl']);
  assert.match(ok(['check', 'src/models'], dir), /Code matches the graph/);
});
