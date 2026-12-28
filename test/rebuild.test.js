// A rebuild from planning to finished: the state file, the checks on the code, the chat and the agent tools.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const { Client } = require('@modelcontextprotocol/client');
const { StdioClientTransport } = require('@modelcontextprotocol/client/stdio');
const { CLI, tempDir, cleanEnv, write, graph, startEditor, freePort, hasCommand } = require('./helpers.js');
const { CG, openStore } = require('../store.js');
const { openRebuild } = require('../rebuild.js');
const { callTool, createState } = require('../mcp.js');

const CORE = `import math

LIMIT = 3


def double(x: float) -> float:
    """Twice x."""
    return 2 * x


def run(x: float) -> float:
    """Double it."""
    return double(x)


def report(x: float) -> float:
    """Report."""
    return run(x)
`;
const OTHER = `import os

SIZE = 4


def helper(y: int) -> int:
    """Next."""
    return y + 1


def old(y: int) -> int:
    """Old."""
    return y
`;

// An imported project with written code.
function imported(t) {
  const dir = tempDir(t);
  write(dir, 'pkg/__init__.py', '');
  write(dir, 'pkg/core.py', CORE);
  write(dir, 'pkg/other.py', OTHER);
  openStore(dir).createFromCode();
  return dir;
}

// What the editor does: change graph.json.
function edit(dir, ...ops) {
  const store = openStore(dir);
  store.save(CG.apply(store.load(), ops));
}
const load = dir => openStore(dir).load();
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const change = (dir, rel, from, to) => {
  const text = read(dir, rel);
  assert.ok(text.includes(from), `${rel} has ${from}`);
  fs.writeFileSync(path.join(dir, rel), text.replace(from, () => to));
};
const float = name => ({ name, type: 'float' });
const describe = (fn, description) => ({ op: 'set_description', function: fn, description });

// Plan some edits and submit them, as the editor would.
function submitted(dir, ...ops) {
  const rebuild = openRebuild(dir);
  rebuild.start(load(dir));
  edit(dir, ...ops);
  const s = rebuild.submit('Please', load(dir));
  return { rebuild, s, finish: (extra = {}) => rebuild.finish({ id: s.id, summary: 'Done it.', agent: 'tester', ...extra }) };
}

test('start, submit, take back, end, and what each refuses', t => {
  const dir = imported(t), rebuild = openRebuild(dir);
  assert.strictEqual(rebuild.read(), null);
  assert.strictEqual(rebuild.stamp(), '');
  assert.throws(() => rebuild.submit('', load(dir)), /no rebuild/);
  assert.throws(() => rebuild.withdraw(), /no submitted rebuild/);
  assert.throws(() => rebuild.end(), /no rebuild/);

  // An error that was there before planning is not held against the plan.
  const store = openStore(dir), odd = load(dir);
  odd.nodes.find(n => n.name === 'report').methods[0].inputs[0].type = 'Nope';
  store.save(odd);
  const planning = rebuild.start(load(dir));
  assert.strictEqual(planning.state, 'planning');
  assert.ok(rebuild.stamp());
  assert.strictEqual(read(dir, '.codegraph/.gitignore'), '*\n');
  assert.ok(!('proposals' in planning.base) && !('baseline' in planning.base));
  assert.throws(() => rebuild.start(load(dir)), /already being planned/);
  assert.throws(() => rebuild.submit('', load(dir)), /no changes/);

  edit(dir, describe('run', 'Double it, twice.'));
  const bad = load(dir);
  bad.nodes.find(n => n.name === 'run').methods[0].inputs[0].type = 'Missing';
  assert.throws(() => rebuild.submit('', bad), /Fix these problems first:\n- .*Missing/);
  assert.strictEqual(rebuild.read().state, 'planning');

  const sent = rebuild.submit('note', load(dir));
  assert.deepStrictEqual([sent.state, sent.sent.note, sent.sent.count], ['sent', 'note', 1]);
  assert.notStrictEqual(sent.id, planning.id);
  assert.throws(() => rebuild.submit('', load(dir)), /already submitted/);
  assert.throws(() => rebuild.start(load(dir)), /with the agent/);
  assert.strictEqual(rebuild.attach('c_1').sent.message, 'c_1');

  const back = rebuild.withdraw();
  assert.deepStrictEqual([back.state, back.sent], ['planning', undefined]);
  assert.throws(() => rebuild.finish({ id: sent.id, summary: 'late' }), /took this rebuild back/);
  const again = rebuild.submit('', load(dir));
  assert.notStrictEqual(again.id, sent.id);
  assert.throws(() => rebuild.finish({ id: sent.id, summary: 'late' }), /took this rebuild back/);
  assert.strictEqual(rebuild.end(), null);
  assert.strictEqual(rebuild.read(), null);
  assert.ok(!fs.existsSync(path.join(dir, '.codegraph', 'rebuild-source.json')));

  write(dir, '.codegraph/rebuild.json', '{ nonsense');
  assert.strictEqual(rebuild.read(), null);
  assert.ok(fs.existsSync(path.join(dir, '.codegraph', 'rebuild.json.broken')));
});

test('a clean edit inside the plan finishes, and a finished rebuild can be replaced', t => {
  const dir = imported(t);
  const { rebuild, finish } = submitted(dir, describe('run', 'Double it, plus one.'));
  change(dir, 'pkg/core.py', '    return double(x)\n', '    return double(x) + 1\n');
  const done = finish();
  assert.deepStrictEqual([done.state, done.outside, done.left], ['done', [], []]);
  const s = rebuild.read();
  assert.deepStrictEqual([s.state, s.base, s.sent, s.last.summary, s.last.agent], ['done', undefined, undefined, 'Done it.', 'tester']);
  assert.throws(() => finish(), /took this rebuild back/);
  assert.strictEqual(rebuild.start(load(dir)).state, 'planning');
});

test('changes outside the plan are refused, and a reason is recorded', t => {
  const dir = imported(t);
  const { rebuild, finish } = submitted(dir, describe('run', 'Double it, plus one.'));
  change(dir, 'pkg/core.py', 'return double(x)\n', 'return double(x) + 1\n');
  const planned = read(dir, 'pkg/core.py'), other = read(dir, 'pkg/other.py');
  const refused = (pattern) => assert.throws(() => finish(), pattern);

  change(dir, 'pkg/core.py', 'return run(x)', 'return run(x) + LIMIT');
  refused(/Changed outside the plan:\n- report was changed \(pkg\/core\.py\)/);
  fs.writeFileSync(path.join(dir, 'pkg/core.py'), planned + '\n\ndef _extra():\n    return 0\n');
  refused(/_extra was added/);
  fs.writeFileSync(path.join(dir, 'pkg/core.py'), planned);
  change(dir, 'pkg/other.py', '\n\ndef old(y: int) -> int:\n    """Old."""\n    return y\n', '');
  refused(/old was removed \(pkg\/other\.py\)/);
  fs.writeFileSync(path.join(dir, 'pkg/other.py'), other.replace('SIZE = 4', 'SIZE = 5'));
  refused(/pkg\/other\.py: something outside its functions changed/);
  fs.writeFileSync(path.join(dir, 'pkg/other.py'), other.replace('import os', 'import os, sys'));
  refused(/pkg\/other\.py: something outside/);
  assert.strictEqual(rebuild.read().state, 'sent');

  fs.writeFileSync(path.join(dir, 'pkg/other.py'), 'def broken(:\n');
  assert.throws(() => finish({ reason: 'whatever' }), /can’t be parsed/);
  fs.writeFileSync(path.join(dir, 'pkg/other.py'), other.replace('SIZE = 4', 'SIZE = 5'));
  const done = finish({ reason: 'The size was wrong.' });
  assert.strictEqual(done.state, 'done');
  const { last } = rebuild.read();
  assert.deepStrictEqual([last.reason, last.left, last.outside.length], ['The size was wrong.', [], 1]);
});

test('added functions must be written, removed ones gone, and callers may change', t => {
  const dir = imported(t);
  const { finish } = submitted(dir,
    { op: 'add_function', name: 'triple', description: 'Thrice x.', inputs: [float('x')], outputs: [float('result')], file: 'core.py' },
    { op: 'update_function', function: 'double', inputs: [float('x'), float('offset')] },
    { op: 'remove', function: 'old' });
  assert.throws(() => finish({ reason: 'no' }), /Not written yet[\s\S]*- triple/);
  fs.appendFileSync(path.join(dir, 'pkg/core.py'), '\n\ndef triple(x: float) -> float:\n    """Thrice x."""\n    raise NotImplementedError("x")\n');
  const node = load(dir).nodes.find(n => n.name === 'triple').id;
  change(dir, 'pkg/core.py', 'def triple(', `# node ${node}\ndef triple(`);
  assert.throws(() => finish({ reason: 'no' }), /Not written yet[\s\S]*- triple/);
  change(dir, 'pkg/core.py', 'raise NotImplementedError("x")', 'return 3 * x');
  change(dir, 'pkg/core.py', 'def double(x: float) -> float:\n    """Twice x."""\n    return 2 * x', 'def double(x: float, offset: float) -> float:\n    """Twice x."""\n    return 2 * x + offset');
  // run calls double, so it may follow the new signature.
  change(dir, 'pkg/core.py', 'return double(x)\n', 'return double(x, 0.0)\n');
  assert.throws(() => finish(), /Not done as planned:\n- .*old/);
  change(dir, 'pkg/other.py', '\n\ndef old(y: int) -> int:\n    """Old."""\n    return y\n', '');
  const done = finish();
  assert.deepStrictEqual([done.state, done.left, done.outside], ['done', [], []]);
  assert.strictEqual(load(dir).nodes.find(n => n.name === 'triple').methods[0].status, 'implemented');
});

test('a planned call that isn’t made is not done', t => {
  const dir = imported(t);
  const { finish } = submitted(dir, { op: 'add_call', function: 'report', call: 'double' });
  assert.throws(() => finish(), /report doesn’t call double yet/);
  change(dir, 'pkg/core.py', 'return run(x)', 'return run(x) + double(x)');
  assert.strictEqual(finish().state, 'done');
});

test('a planned type that isn’t written is not done', t => {
  const dir = imported(t);
  const { finish } = submitted(dir, { op: 'add_type', name: 'Point', kind: 'record', fields: [float('x')], file: 'core.py' });
  assert.throws(() => finish(), /The type Point isn’t in the code/);
  change(dir, 'pkg/core.py', 'LIMIT = 3\n', 'LIMIT = 3\n\n\nclass Point:\n    x: float\n');
  const done = finish();
  assert.deepStrictEqual([done.state, done.outside], ['done', []]);
});

test('edits made after submitting stay in a new plan', t => {
  const dir = imported(t);
  const { rebuild, finish } = submitted(dir, describe('run', 'Double it, plus one.'));
  const target = rebuild.read().sent.target;
  edit(dir, describe('report', 'Report more.'));
  const done = finish();
  assert.strictEqual(done.state, 'planning');
  const s = rebuild.read();
  assert.deepStrictEqual([s.state, s.sent, s.base], ['planning', undefined, target]);
  assert.strictEqual(rebuild.submit('', load(dir)).sent.count, 1);
});

const until = async (check, what) => { for (let i = 0; i < 300; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 20)); } assert.fail('Timed out: ' + what); };

async function mcpClient(t, dir, env) {
  const client = new Client({ name: 'tester', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp'], cwd: dir, env: cleanEnv(env), stderr: 'ignore' }));
  t.after(() => client.close());
  return async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); return { text: r.content[0].text, error: !!r.isError }; };
}

test('the editor submits over HTTP, and the agent hears it by wait_for_chat and by listen', async t => {
  const dir = imported(t), port = await freePort(), env = { CODEGRAPH_PORT: String(port) };
  const editor = await startEditor(t, ['serve', '--port', String(port)], { cwd: dir, env });
  assert.ok(editor.url, editor.err);
  const get = async url => (await fetch(editor.url + url)).json();
  const post = async (url, body = {}) => {
    const r = await fetch(editor.url + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, ...await r.json() };
  };
  assert.strictEqual((await fetch(editor.url + '/changes.js')).status, 200);
  assert.deepStrictEqual(await get('/rebuild'), { rebuild: null });

  const stream = await fetch(editor.url + '/events'), reader = stream.body.getReader();
  let seen = '';
  const event = async pattern => { while (!pattern.test(seen)) seen += Buffer.from((await reader.read()).value).toString(); seen = ''; };
  t.after(() => reader.cancel());

  assert.strictEqual((await post('/rebuild/start')).rebuild.state, 'planning');
  await event(/event: rebuild\ndata: \{"state":"planning"\}/);
  assert.match((await post('/rebuild/submit')).error, /no changes/);
  edit(dir, describe('run', 'Double it, plus one.'));
  const { rebuild } = await post('/rebuild/submit', { note: '' });
  assert.strictEqual(rebuild.state, 'sent');
  await event(/event: rebuild\ndata: \{"state":"sent"\}/);
  const [message] = (await get('/chat')).messages;
  assert.deepStrictEqual([message.node, message.name, message.text, message.id], [':rebuild', 'Rebuild', 'Rebuild this 1 change.', rebuild.sent.message]);

  const call = await mcpClient(t, dir, env);
  const heard = (await call('wait_for_chat', { wait_seconds: 10 })).text;
  assert.match(heard, new RegExp(`Rebuild ${rebuild.id}:[\\s\\S]*run[\\s\\S]*call finish_rebuild`));
  assert.match(heard, /> Rebuild this 1 change\./);

  // Taken back and submitted again, then heard by the command.
  assert.strictEqual((await post('/rebuild/withdraw')).rebuild.state, 'planning');
  const second = (await post('/rebuild/submit', { note: 'Keep it small.' })).rebuild;
  const listen = spawn(process.execPath, [CLI, 'listen', '--timeout', '20'], { cwd: dir, env: cleanEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => listen.kill('SIGKILL'));
  let out = '';
  listen.stdout.on('data', d => { out += d; });
  await new Promise(done => listen.on('close', done));
  assert.match(out, /> Keep it small\./);
  assert.match(out, new RegExp(`Rebuild ${second.id}:[\\s\\S]*call finish_rebuild`));

  // Another message about the rebuild is an ordinary one.
  await post('/chat/send', { node: ':rebuild', text: 'How is it going?' });
  const follow = (await call('wait_for_chat', { wait_seconds: 10 })).text;
  assert.match(follow, new RegExp(`Rebuild ${second.id} is still open: call get_rebuild`));
  assert.doesNotMatch(follow, /call finish_rebuild/);

  change(dir, 'pkg/core.py', 'return double(x)\n', 'return double(x) + 1\n');
  const finished = await call('finish_rebuild', { rebuild_id: second.id, summary: 'Added one.', reason: '' });
  assert.ok(!finished.error, finished.text);
  await event(/event: rebuild\ndata: \{"state":"done"\}/);
  const reply = (await get('/chat')).messages.at(-1);
  assert.deepStrictEqual([reply.from, reply.text, reply.reply_to, reply.agent], ['agent', 'Added one.', second.sent.message, 'tester']);
  assert.deepStrictEqual(await post('/rebuild/end'), { status: 200, rebuild: null });
  assert.strictEqual((await post('/rebuild/end')).status, 400);
});

test('an unattached agent does a rebuild with no editor open', async t => {
  const dir = imported(t), port = await freePort();   // nothing listens here
  const { rebuild, s } = submitted(dir, describe('run', 'Double it, plus one.'));
  rebuild.attach('c_gone');
  const call = await mcpClient(t, dir, { CODEGRAPH_PORT: String(port) });
  const got = (await call('get_rebuild')).text;
  assert.match(got, new RegExp(`rebuild_id "${s.id}"`));
  assert.match(got, /Please/);
  assert.match(got, /run/);
  assert.match((await call('finish_rebuild', { rebuild_id: 'r_no', summary: 'x' })).text, /took this rebuild back/);
  change(dir, 'pkg/core.py', 'return double(x)\n', 'return double(x) + 1\n');
  const done = await call('finish_rebuild', { rebuild_id: s.id, summary: 'Added one.' });
  assert.ok(!done.error, done.text);
  assert.match(done.text, /done/);
  assert.match((await call('get_rebuild')).text, /is done: Added one/);
});

// A project made from the graph, with every body written.
function generated(t) {
  const dir = tempDir(t), store = openStore(dir);
  store.createBlank({ name: 'demo' });
  edit(dir,
    { op: 'add_function', name: 'double', description: 'Twice x.', inputs: [float('x')], outputs: [float('result')] },
    { op: 'add_function', name: 'run', description: 'Double it.', inputs: [float('x')], outputs: [float('result')] },
    { op: 'add_call', function: 'run', call: 'double' });
  store.syncAndRecord(false);
  const sources = () => fs.readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.py'));
  for (const f of sources()) {
    const text = read(dir, f).replace(/raise NotImplementedError\("n_\w+: double"\)/, 'return 2 * x').replace(/raise NotImplementedError\("n_\w+: run"\)/, 'return double(x)');
    fs.writeFileSync(path.join(dir, f), text);
  }
  store.checkAndRecord();
  const all = () => Object.fromEntries(sources().map(f => [f, read(dir, f)]));
  return { dir, all, fileWith: text => sources().find(f => read(dir, f).includes(text)) };
}

test('write_rebuild_skeletons writes only the planned things', t => {
  const { dir, all, fileWith } = generated(t), state = createState({ root: dir });
  assert.throws(() => callTool(state, 'write_rebuild_skeletons'), /no submitted rebuild/);
  const { s, finish } = submitted(dir,
    { op: 'add_function', name: 'triple', description: 'Thrice x.', inputs: [float('x')], outputs: [float('result')] },
    { op: 'update_function', function: 'double', inputs: [float('x'), float('offset')] });
  const before = all();
  callTool(state, 'write_rebuild_skeletons');
  assert.ok(fileWith('def triple('), 'the new function is there');
  assert.ok(fileWith('def double(x: float, offset: float)'), 'the signature changed');
  const run = fileWith('def run('), unchanged = text => text.slice(text.indexOf('def run(')).split('\n# node')[0].trimEnd();
  assert.strictEqual(unchanged(read(dir, run)), unchanged(before[run]), 'an untouched function stays as it was');
  assert.throws(() => finish(), /Not written yet[\s\S]*triple/);
  const file = fileWith('def triple(');
  fs.writeFileSync(path.join(dir, file), read(dir, file).replace(/raise NotImplementedError\("n_\w+: triple"\)/, 'return 3 * x'));
  const done = finish();
  assert.deepStrictEqual([done.state, done.left, done.outside], ['done', [], []], JSON.stringify(done));
  assert.ok(s.id);
});

test('write_rebuild_skeletons refuses when the code has drifted, or would get a second copy', t => {
  // Imported code has no “# node” comments, so sync only knows its functions by name.
  const old = imported(t);
  submitted(old, { op: 'update_function', function: 'helper', name: 'bump' });
  assert.throws(() => callTool(createState({ root: old }), 'write_rebuild_skeletons'), /by hand[\s\S]*- add bump/);
  assert.strictEqual(read(old, 'pkg/other.py'), OTHER);

  const { dir, all, fileWith } = generated(t), state = createState({ root: dir });
  const rebuild = openRebuild(dir);
  rebuild.start(load(dir));
  edit(dir, describe('double', 'Two times x.'));
  const file = fileWith('def run(');
  change(dir, file, 'def run(x: float)', 'def run(x: float, extra: int = 0)');
  rebuild.submit('', load(dir));
  const drifted = all();
  assert.throws(() => callTool(state, 'write_rebuild_skeletons'), /already differs[\s\S]*by hand[\s\S]*- update run/);
  assert.deepStrictEqual(all(), drifted);
});

const julia = process.env.CODEGRAPH_JULIA || 'julia';
test('a Julia project is checked the same way', { skip: !hasCommand(julia) && 'julia is not installed' }, t => {
  const dir = tempDir(t);
  write(dir, 'Project.toml', 'name = "Demo"\n');
  write(dir, 'src/Demo.jl', 'module Demo\n\ninclude("core.jl")\ninclude("other.jl")\n\nend\n');
  write(dir, 'src/core.jl', 'double(x::Float64)::Float64 = 2x\n\n"""\nDouble it.\n"""\nfunction run(x::Float64)::Float64\n    return double(x)\nend\n');
  write(dir, 'src/other.jl', 'const SIZE = 4\n\nfunction helper(y::Int)::Int\n    return y + 1\nend\n');
  openStore(dir).createFromCode();
  const { finish } = submitted(dir, describe('run', 'Double it, plus one.'),
    { op: 'add_function', name: 'triple', description: 'Thrice x.', inputs: [float('x')], outputs: [float('result')], file: 'more/extra.jl' });
  change(dir, 'src/core.jl', 'return double(x)', 'return double(x) + 1');
  write(dir, 'src/more/extra.jl', 'function triple(x::Float64)::Float64\n    return 3x\nend\n');
  // Loading the new file is part of adding it. Anything more in that file is not.
  change(dir, 'src/Demo.jl', 'include("other.jl")\n', 'include("other.jl")\ninclude("more/extra.jl")\n');
  const main = read(dir, 'src/Demo.jl');
  for (const [from, to] of [['include("more/extra.jl")\n', 'include("more/extra.jl")\nconst EXTRA = 1\n'], ['include("core.jl")\n', ''], ['include("more/extra.jl")', 'include("more/notextra.jl")']]) {
    change(dir, 'src/Demo.jl', from, to);
    assert.throws(() => finish(), /src\/Demo\.jl: something outside/);
    fs.writeFileSync(path.join(dir, 'src/Demo.jl'), main);
  }
  change(dir, 'src/other.jl', 'return y + 1', 'return y + 2');
  change(dir, 'src/other.jl', 'SIZE = 4', 'SIZE = 5');
  assert.throws(() => finish(), /helper was changed \(src\/other\.jl\)\n- src\/other\.jl: something outside/);
  change(dir, 'src/other.jl', 'return y + 2', 'return y + 1');
  change(dir, 'src/other.jl', 'SIZE = 5', 'SIZE = 4');
  const done = finish();
  assert.deepStrictEqual([done.state, done.outside, done.left, done.reason], ['done', [], [], ''], JSON.stringify(done));
});
