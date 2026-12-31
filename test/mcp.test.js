const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), http = require('http'), { spawn } = require('child_process');
const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
const { StdioClientTransport } = require('@modelcontextprotocol/client/stdio');
const { CLI, tempDir, cleanEnv, write, graph, run, startEditor } = require('./helpers.js');
const { resolveRoot } = require('../mcp.js');

const ERAS = { legacy: 'legacy', modern: { pin: '2026-07-28' } };
const NEW_TOOLS = ['start_project', 'open_project'];
const CHAT_TOOLS = ['wait_for_chat', 'reply_in_chat'];   // these need the editor: see chat.test.js
const REBUILD_TOOLS = ['get_rebuild', 'write_rebuild_skeletons', 'finish_rebuild'];   // see rebuild.test.js

async function connect(t, transport, era) {
  const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode: ERAS[era] } });
  await client.connect(transport);
  t.after(() => client.close());
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { text: r.content[0].text, error: !!r.isError };
  };
  const ok = async (name, args) => { const r = await call(name, args); assert.ok(!r.error, `${name}: ${r.text}`); return r.text; };
  return { client, call, ok };
}

const stdio = (t, args, { cwd, env = {}, era = 'legacy' } = {}) =>
  connect(t, new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp', ...args], cwd, env: cleanEnv(env), stderr: 'ignore' }), era);

// Every tool, once, on a blank project. Returns the names called.
async function exercise({ ok, call }, dir) {
  const used = new Set(), use = (name, args) => { used.add(name); return ok(name, args); };
  await use('get_overview', { file: '' });
  await use('add_type', { name: 'Sample', kind: 'record', fields: [{ name: 'value', type: 'float', star: '' }], language: '', super: null });
  await use('add_function', { name: 'load', description: 'Load a sample.', inputs: [{ name: 'path', type: 'str' }], outputs: [{ name: 'sample', type: 'Sample' }], class: '', file: null });
  await use('add_function', { name: 'scale', description: 'Scale a sample.', inputs: [{ name: 'sample', type: 'Sample' }], outputs: [{ name: 'result', type: 'float' }] });
  await use('add_function', { name: 'main', description: 'Run.', inputs: [{ name: 'path', type: 'str' }], outputs: [{ name: 'result', type: 'float' }] });
  await use('set_description', { function: 'main', description: 'Load then scale.', type: '', method: null });
  await use('set_outline', { function: 'main', outline: [
    { kind: 'call', call: 'load', args: [{ input: 'path', value: 'path' }], out: 'sample' },
    { kind: 'if', text: 'sample', body: [{ kind: 'for', text: 'i in r', body: [{ kind: 'while', text: 'x', body: [{ text: 'very deep' }] }] }], orelse: null },
    { kind: 'call', call: 'scale', args: { sample: 'sample' }, out: 'result' },
    { kind: 'return', text: 'result' }] });
  await use('update_function', { function: 'scale', tests: ['doubles'], name: '', inputs: null });
  await use('add_method', { function: 'load', inputs: [{ name: 'number', type: 'int' }], outputs: [{ name: 'sample', type: 'Sample' }] });
  await use('connect', { from: 'load.sample', to: 'scale.sample' });
  await use('disconnect', { to: 'scale.sample' });
  await use('add_call', { function: 'scale', call: 'load' });
  await use('remove_call', { function: 'scale', call: 'load', method: '' });
  await use('set_file', { function: 'main', file: 'app.py', type: '' });
  await use('add_function', { name: 'extra', description: 'Not needed.' });
  await use('remove', { function: 'extra', type: '' });
  await use('propose_changes', { summary: 'two', ops: [
    { op: 'set_description', function: 'scale', description: 'Double it.', type: '', method: null },
    { op: 'update_type', type: 'Sample', description: 'One sample.', name: null },
    { op: 'set_outline', function: 'scale', outline: [{ kind: 'return', text: '2 * sample.value' }] }] });
  await use('set_tags', { function: 'main', type: '', tags: ['#io', 'IO'] });
  await use('set_tags', { type: 'Sample', tags: ['data'] });
  assert.match(await use('get_overview'), /main\(path: str\).*\[tags: io\]/);
  assert.match(await use('get_overview'), /Sample \(record\).*\[tags: data\]/);
  assert.deepStrictEqual(JSON.parse(await use('get_function', { function: 'main' })).tags, ['io']);
  assert.ok(!('tags' in JSON.parse(await use('get_function', { function: 'load' }))));
  assert.match(await use('get_overview'), /main\(path: str\) -> \(result: float\)/);
  const made = await use('arrange', { summary: 'by job', groups: [{ name: 'Loading', description: 'Reading.', color: 'blue', id: '', inside: null, members: ['load', 'Sample', ''] }, { name: 'Running', members: ['main', 'scale'] }], remove_groups: null, ungroup: [], move_rest: false });
  assert.match(made, /Groups: 2\. Functions in no group: 0\..*inside top-level groups: \d+, between them: \d+/);
  const layout = await use('get_layout');
  assert.match(layout, /- group Loading \[b_\w+\] \(blue\): Reading\.\n  - load \[n_\w+\] /);
  assert.match(layout, /  - type Sample \[t_/);
  assert.match(layout, /## Not in any group\nnone/);
  assert.match(layout, /Loading → Running: \d+/);
  assert.match(layout, /## How to arrange/);
  const detail = JSON.parse(await use('get_function', { function: 'main' }));
  assert.ok(detail.methods[0].outline.some(l => l.includes('very deep')), 'deep steps are kept');
  assert.ok(detail.methods[0].outline.some(l => l.includes('load')));
  assert.match(await use('get_problems'), /Errors:\nnone/);
  assert.match(await use('check_code'), /implemented/);
  assert.match(await use('next_function'), /^Not in the code yet:.*codegraph sync/);
  assert.strictEqual(run(['sync'], { cwd: dir }).status, 0);
  assert.match(await use('next_function'), /^Next: /);
  const bad = await call('get_function', { function: 'nope' });
  assert.ok(bad.error && /No function called/.test(bad.text));
  assert.ok((await call('get_function', {})).error);
  return used;
}

for (const era of Object.keys(ERAS)) {
  test(`stdio, ${era} client: every tool, starting with no graph`, async t => {
    const dir = tempDir(t), s = await stdio(t, ['--apply'], { cwd: dir, era });
    assert.strictEqual(s.client.getProtocolEra(), era);
    assert.match(s.client.getInstructions(), /Never edit graph\.json[\s\S]*start_project/);
    const listed = (await s.client.listTools()).tools.map(x => x.name);

    const none = await s.call('get_overview');
    assert.ok(none.error);
    assert.match(none.text, /start_project[\s\S]*open_project/);
    assert.ok((await s.call('start_project', { from: 'code' })).error, 'nothing to import');
    await s.ok('start_project', { from: 'blank', language: 'python', name: 'Demo', path: '' });
    assert.ok((await s.call('start_project', { from: 'blank' })).error, 'refuses a second graph');

    const used = await exercise(s, dir);
    const other = tempDir(t);
    write(other, 'core.py', 'def f(x: int) -> int:\n    return x\n');
    assert.match(await s.ok('start_project', { path: other, from: 'code' }), /1 functions/);
    assert.match(await s.ok('get_overview'), /f\(x: int\)/);
    assert.match(await s.ok('open_project', { path: dir }), /Opened Demo/);
    assert.match(await s.ok('get_overview'), /^Demo:/);
    assert.ok((await s.call('open_project', { path: 'relative' })).error);
    assert.ok((await s.call('open_project', { path: tempDir(t) })).error);
    assert.ok((await s.call('start_project', { path: path.join(dir, 'missing'), from: 'blank' })).error);
    assert.deepStrictEqual([...used, ...NEW_TOOLS, ...CHAT_TOOLS, ...REBUILD_TOOLS].sort(), listed.sort());
  });
}

test('changes are proposals unless --apply', async t => {
  const dir = tempDir(t);
  run(['init'], { cwd: dir });
  const s = await stdio(t, [], { cwd: dir });
  assert.match(await s.ok('add_function', { name: 'f', description: 'F.' }), /^Proposed \(1 waiting\)/);
  assert.strictEqual(graph(dir).nodes.length, 0);
  assert.strictEqual(graph(dir).proposals[0].by, 'agent');
  assert.match(await s.ok('get_overview'), /f\(\) -> \(\)/);
  const a = await stdio(t, ['--apply'], { cwd: dir, era: 'modern' });
  assert.strictEqual(await a.ok('add_function', { name: 'g', description: 'G.' }), 'Done.');
  assert.deepStrictEqual(graph(dir).nodes.map(n => n.name), ['g'], 'the waiting proposal is not applied with it');
  assert.strictEqual(graph(dir).proposals.length, 1);
  const onProposed = await a.call('set_description', { function: 'f', description: 'x' });
  assert.ok(onProposed.error && /hasn’t accepted/.test(onProposed.text));
});

test('an arrangement waiting as a proposal can be built on, and both are accepted', async t => {
  const dir = tempDir(t);
  run(['init'], { cwd: dir });
  const s = await stdio(t, [], { cwd: dir });
  for (const name of ['a', 'b', 'c']) await s.ok('add_function', { name, description: name });
  assert.match(await s.ok('arrange', { groups: [{ name: 'First', members: ['a'] }] }), /^Proposed \(4 waiting\).*\nGroups: 1\. Functions in no group: 2 \(b, c\)\./s);
  const layout = await s.ok('get_layout');
  assert.match(layout, /includes 4 waiting proposals/);
  const id = /group First \[(b_\w+)\]/.exec(layout)[1];
  await s.ok('propose_changes', { summary: 'more', ops: [{ op: 'arrange', groups: [{ id, members: ['b'], name: null }] }] });
  await s.ok('arrange', { groups: [{ name: 'First', members: ['c'] }] });
  require('../languages/index.js');
  const CG = require('../arrange.js'), g = CG.normalize(graph(dir));
  assert.strictEqual(g.proposals[4].ops[0].groups[0].new_id, undefined, 'only what makes a group is given an id');
  const done = g.proposals.reduce((h, p) => CG.apply(h, p.ops), g);
  assert.deepStrictEqual(done.boxes.map(b => [b.id, b.name]), [[id, 'First']]);
  assert.deepStrictEqual(done.nodes.map(n => n.parent), [id, id, id]);
  const a = await stdio(t, ['--apply'], { cwd: dir });
  const onProposed = await a.call('arrange', { groups: [{ name: 'x', members: ['a'] }] });
  assert.ok(onProposed.error && /hasn’t accepted/.test(onProposed.text));
});

test('a large graph is summarised, listed in parts, and arranged by file', async t => {
  const dir = tempDir(t);
  run(['init'], { cwd: dir });
  require('../languages/index.js');
  const CG = require('../arrange.js'), g = CG.normalize(graph(dir));
  const nodes = Array.from({ length: 2000 }, (_, i) => ({ id: 'n_' + i, name: 'quite_a_long_function_name_' + i, file: `package/part_${i % 120}/module_${i % 3}.py`, x: (i % 40) * 320, y: Math.floor(i / 40) * 200 }));
  for (let i = 1; i < 2000; i += 2) nodes[i].methods = [{ calls: [{ node: 'n_' + ((i * 7) % 2000) }] }];
  const boxes = Array.from({ length: 200 }, (_, i) => ({ id: 'b_' + i, kind: 'group', name: 'Old group with a long name ' + i, description: 'Words about it. '.repeat(20), x: -9000, y: i * 400, w: 300, h: 300 }));
  write(dir, 'graph.json', JSON.stringify(CG.pack(CG.normalize({ ...g, nodes, boxes }))));
  const s = await stdio(t, [], { cwd: dir });
  const sized = async (args, room = 25000) => { const text = await s.ok('get_layout', args); assert.ok(text.length < room, `${JSON.stringify(args)}: ${text.length}`); return text; };

  const all = await sized({});
  assert.match(all, /so this is a summary/);
  assert.match(all, /and \d+ more groups/);
  assert.match(all, /## Not in any group, by folder.*\npackage\/: 2000 functions/s);
  assert.match(all, /call get_layout again with inside/);
  assert.match(all, /## Refactoring from the arrangement[\s\S]*Plan rebuild[\s\S]*finish_rebuild/);
  assert.doesNotMatch(all, /n_1234/);

  const folder = await sized({ file: 'package/' });
  assert.match(folder, /Cut here: \d+ more lines/);
  assert.doesNotMatch(folder, /## How to arrange/);
  assert.match(await sized({ file: 'package/part_7' }), /- quite_a_long_function_name_7 \[n_7\] package\/part_7\/module_1\.py/);
  assert.ok((await s.call('get_layout', { file: 'nowhere' })).error);
  assert.ok((await s.call('get_layout', { inside: 'nowhere' })).error);

  // a project path is read as `file` is
  const made = await s.ok('arrange', { groups: [{ name: 'Seven', files: [path.join(dir, 'package/part_7') + '/', ''] }] });
  assert.ok(made.length < 3000, String(made.length));
  assert.match(made, /Empty groups: .*and 180 more/);
  assert.deepStrictEqual(graph(dir).proposals[0].ops[0].groups[0].files, ['package/part_7']);
  const part = await sized({ inside: 'Seven' });
  assert.match(part, /In the group Seven:[\s\S]*n_7\]/);
  assert.match(await sized({ inside: 'Seven', file: 'package/part_7/module_1.py' }), /\(in Seven\)/);
});

test('get_overview lists a small graph whole, and summarises a large one', t => {
  require('../languages/index.js');
  const CG = require('../arrange.js'), { callTool, createState } = require('../mcp.js');
  const project = (dir, count, files) => {
    run(['init'], { cwd: dir });
    const nodes = Array.from({ length: count }, (_, i) => ({ id: 'n_' + i, name: 'quite_a_long_function_name_' + i, description: 'Does a thing that takes some words to say.', file: `package/part_${i % files}/module.py`, inputs: [{ id: 'i' + i, name: 'x', type: i === 0 ? 'Used' : 'int' }], status: i % 2 ? 'implemented' : '' }));
    const types = [{ id: 't_1', name: 'Used', file: 'elsewhere.py' }, { id: 't_2', name: 'Local', file: 'package/part_0/module.py' }, { id: 't_3', name: 'Unrelated', file: 'elsewhere.py' }];
    write(dir, 'graph.json', JSON.stringify(CG.pack(CG.normalize({ ...CG.normalize(graph(dir)), nodes, types }))));
    const state = createState({ root: dir });
    return args => callTool(state, 'get_overview', args);
  };

  const small = project(tempDir(t), 30, 3), whole = small({});
  assert.match(whole, /## package\/part_1\/module\.py\nquite_a_long_function_name_1\(x: int\)/);
  assert.match(whole, /## Types\nUsed[\s\S]*Unrelated/);
  assert.match(small({ file: 'package/part_0/' }), /part_0\/module\.py[\s\S]*Unrelated/);
  assert.doesNotMatch(small({ file: 'package/part_0' }), /part_1/);

  for (const [count, files] of [[2000, 40], [3000, 400]]) {
    const big = project(tempDir(t), count, files), summary = big({});
    assert.ok(summary.length <= 25000, String(summary.length));
    assert.match(summary, /so this is a summary[\s\S]*Call get_overview again with file/);
    assert.match(summary, files > 150 ? new RegExp(`## package/: ${count} functions \\(${count / 2} implemented\\), 1 type`) : /## package\/part_1\/module\.py: 50 functions \(50 implemented\), 0 types\nquite_a_long_function_name_1, .*, and \d+ more/);
    assert.doesNotMatch(summary, /n_1\b|x: int/);

    const part = big({ file: 'package/part_0' });
    assert.match(part, /quite_a_long_function_name_0\(x: Used\)/);
    assert.match(part, /## Types\nUsed[^\n]*\nLocal[^\n]*$/);
    const folder = big({ file: 'package' });
    assert.ok(folder.length <= 60300, String(folder.length));
    assert.match(folder, /Cut here: \d+ more lines\. Call get_overview with a narrower file/);
  }
});

test('arrange applies at once with --apply', async t => {
  const dir = tempDir(t);
  run(['init'], { cwd: dir });
  const s = await stdio(t, ['--apply'], { cwd: dir });
  await s.ok('add_function', { name: 'a', description: 'a' });
  assert.match(await s.ok('arrange', { groups: [{ name: 'G', members: ['a'] }, { name: 'Spare' }] }), /^Done\.\nGroups: 2\..*Empty groups: Spare/s);
  assert.deepStrictEqual(graph(dir).boxes.map(b => b.name), ['G', 'Spare']);
  assert.ok((await s.call('arrange', {})).error);
});

test('the project is the explicit folder, then the environment, then the folder above', t => {
  const base = tempDir(t), deep = path.join(base, 'a', 'b');
  fs.mkdirSync(deep, { recursive: true });
  assert.strictEqual(resolveRoot(undefined, {}, deep), deep);
  write(base, 'graph.json', '{}');
  assert.strictEqual(resolveRoot(undefined, {}, deep), base);
  assert.strictEqual(resolveRoot(undefined, { CLAUDE_PROJECT_DIR: '/c' }, deep), '/c');
  assert.strictEqual(resolveRoot(undefined, { CODEGRAPH_ROOT: '/r', CLAUDE_PROJECT_DIR: '/c' }, deep), '/r');
  assert.strictEqual(resolveRoot('x', { CODEGRAPH_ROOT: '/r' }, deep), path.join(deep, 'x'));
});

test('an explicit folder pins the server to it', async t => {
  const dir = tempDir(t), elsewhere = tempDir(t);
  const s = await stdio(t, [dir], { cwd: elsewhere, env: { CODEGRAPH_ROOT: elsewhere } });
  const tools = (await s.client.listTools()).tools;
  assert.ok(!tools.some(x => x.name === 'open_project'));
  assert.ok(!('path' in tools.find(x => x.name === 'start_project').inputSchema.properties));
  await s.ok('start_project', { from: 'blank', path: elsewhere });
  assert.ok(fs.existsSync(path.join(dir, 'graph.json')));
  assert.deepStrictEqual(fs.readdirSync(elsewhere), []);
});

test('the server starts at the filesystem root and will not create a project there or at home', async t => {
  const home = tempDir(t);
  for (const cwd of [path.parse(home).root, home]) {
    const s = await stdio(t, [], { cwd, env: { HOME: home, USERPROFILE: home } });
    assert.ok((await s.call('get_overview')).error);
    const r = await s.call('start_project', { from: 'blank' });
    assert.ok(r.error);
    assert.match(r.text, /Won’t create/);
  }
  assert.deepStrictEqual(fs.readdirSync(home), []);
});

test('a raw JSON-RPC handshake writes only protocol messages to stdout', async t => {
  const child = spawn(process.execPath, [CLI, 'mcp'], { cwd: tempDir(t), env: cleanEnv() });
  t.after(() => child.kill('SIGKILL'));
  let out = '';
  const replies = new Promise(done => child.stdout.on('data', d => { out += d; if (out.split('\n').length > 3) done(); }));
  const send = o => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } });
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/list' });
  send({ id: 3, method: 'tools/call', params: { name: 'get_overview' } });
  await replies;
  const messages = out.trim().split('\n').map(l => JSON.parse(l));
  assert.ok(messages.every(m => m.jsonrpc === '2.0'));
  const by = id => messages.find(m => m.id === id).result;
  assert.strictEqual(by(1).protocolVersion, '2025-06-18');
  assert.strictEqual(by(1).serverInfo.name, 'codegraph');
  assert.ok(by(2).tools.length > 15);
  assert.strictEqual(by(3).isError, true);
  const exit = new Promise(done => child.on('exit', done));
  child.stdin.end();
  assert.strictEqual(await exit, 0);
});

// Rules that keep the schemas acceptable to the model providers clients forward them to.
function lint(schema, at, top) {
  for (const key of ['$ref', '$defs', 'definitions', 'anyOf', 'oneOf', 'allOf']) assert.ok(!(key in schema), `${at} uses ${key}`);
  assert.strictEqual(typeof schema.type, 'string', `${at} has no single type`);
  if (schema.enum) {
    assert.strictEqual(schema.type, 'string', `${at}: enum on a ${schema.type}`);
    assert.ok(schema.enum.every(v => typeof v === 'string' && v !== ''), `${at}: empty enum value`);
  }
  if (schema.type === 'object') {
    assert.ok(schema.properties, `${at} has no properties`);
    if (!top) assert.ok(Object.keys(schema.properties).length, `${at} has empty properties`);
    for (const r of schema.required || []) assert.ok(r in schema.properties, `${at}: required ${r} isn’t a property`);
    for (const [k, v] of Object.entries(schema.properties)) lint(v, `${at}.${k}`);
  }
  if (schema.type === 'array') { assert.ok(schema.items, `${at} has no items`); lint(schema.items, at + '[]'); }
}

test('every schema on the wire is portable, and readers are marked read-only', async t => {
  const dir = tempDir(t), readers = ['get_overview', 'get_layout', 'get_function', 'get_problems', 'check_code', 'next_function', 'wait_for_chat', 'get_rebuild'];
  for (const args of [[], [dir], ['--apply']]) {
    const s = await stdio(t, args, { cwd: dir });
    const { tools } = await s.client.listTools();
    for (const tool of tools) {
      lint(tool.inputSchema, tool.name, true);
      assert.strictEqual(tool.annotations.readOnlyHint, readers.includes(tool.name), tool.name);
      if (!tool.annotations.readOnlyHint) assert.strictEqual(typeof tool.annotations.destructiveHint, 'boolean');
    }
    const op = tools.find(x => x.name === 'propose_changes').inputSchema.properties.ops.items;
    assert.deepStrictEqual(op.required, ['op']);
    assert.ok(op.properties.function && op.properties.outline && op.properties.fields);
  }
});

for (const era of Object.keys(ERAS)) {
  test(`HTTP, ${era} client: the editor serves MCP for its folder, as proposals`, async t => {
    const dir = tempDir(t), editor = await startEditor(t, ['--no-open', '--port', '0'], { cwd: dir });
    assert.ok(editor.out.includes(editor.url + '/mcp'));
    const s = await connect(t, new StreamableHTTPClientTransport(new URL(editor.url + '/mcp')), era);
    assert.strictEqual(s.client.getProtocolEra(), era);
    const tools = (await s.client.listTools()).tools.map(x => x.name);
    assert.ok(!tools.includes('open_project') && tools.includes('start_project'));
    assert.match(await s.ok('add_function', { name: 'f', description: 'F.' }), /^Proposed/);
    assert.match(await s.ok('get_overview'), /f\(\)/);
    assert.ok((await s.call('start_project', { from: 'blank' })).error);
    assert.strictEqual(graph(dir).proposals.length, 1);
    const seen = await (await fetch(editor.url + '/graph')).json();
    assert.strictEqual(seen.graph.proposals.length, 1);
  });
}

test('/mcp is refused to other hosts and origins', async t => {
  const editor = await startEditor(t, ['--no-open', '--port', '0'], { cwd: tempDir(t) });
  const post = (headers, url = '/mcp') => new Promise((done, fail) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } });
    const q = http.request({ host: '127.0.0.1', port: editor.port, path: url, method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers } }, r => { r.resume(); done(r.statusCode); });
    q.on('error', fail);
    q.end(body);
  });
  assert.strictEqual(await post({}), 200);
  assert.strictEqual(await post({ origin: `http://localhost:${editor.port}` }), 200);
  assert.strictEqual(await post({ host: 'evil.example' }), 403);
  assert.strictEqual(await post({ host: `evil.example:${editor.port}` }, '/mcp?x=1'), 403);
  assert.strictEqual(await post({ origin: 'http://evil.example' }), 403);
  assert.strictEqual(await post({ origin: 'null' }), 403);
  assert.strictEqual(await post({ host: 'evil.example' }, '/info'), 403);
});
