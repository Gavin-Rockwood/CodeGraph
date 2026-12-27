const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), http = require('http'), { spawn } = require('child_process');
const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
const { StdioClientTransport } = require('@modelcontextprotocol/client/stdio');
const { CLI, tempDir, cleanEnv, write, graph, run, startEditor, freePort } = require('./helpers.js');
const { createChat } = require('../chat.js');
const { CG, openStore } = require('../store.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const exists = id => (id.startsWith('n') ? 'fn_' + id : null);
const stored = dir => JSON.parse(fs.readFileSync(path.join(dir, '.codegraph', 'chat.json'), 'utf8')).messages;
const until = async (check, what) => { for (let i = 0; i < 200; i++) { if (await check()) return; await sleep(20); } assert.fail('Timed out: ' + what); };

function local(t, options = {}) {
  const dir = tempDir(t), seen = [];
  const chat = createChat({ root: dir, exists, onChange: s => seen.push(s), ...options });
  t.after(() => chat.close());
  return { dir, chat, seen };
}

test('a message goes to one of two waiters, and a gone waiter loses nothing', async t => {
  const { chat } = local(t);
  const gone = new AbortController();
  const dropped = chat.wait({ seconds: 5, agent: 'gone', signal: gone.signal });
  gone.abort();
  assert.deepStrictEqual((await dropped).messages, []);
  assert.strictEqual(chat.send('n1', 'hello').state, 'waiting', 'nobody has it');
  assert.strictEqual((await chat.wait({ agent: 'a' })).messages[0].text, 'hello');

  let other;
  const first = chat.wait({ seconds: 5, agent: 'first' }), second = chat.wait({ seconds: 0.2, agent: 'second' }).then(r => (other = r));
  const sent = chat.send('n1', 'again');
  assert.strictEqual(sent.state, 'taken');
  const got = await first;
  assert.deepStrictEqual(got.messages.map(m => m.id), [sent.id]);
  assert.deepStrictEqual(got.history.n1.map(m => m.text), ['hello', 'again']);
  assert.ok(!('tries' in got.messages[0]));
  await second;
  assert.deepStrictEqual(other.messages, []);

  chat.release([sent.id]);
  assert.strictEqual((await chat.wait()).messages[0].id, sent.id, 'a delivery that never arrived goes out again');
});

test('an unanswered message is delivered once more, and states change with time', async t => {
  let time = 1000;
  const { chat } = local(t, { clock: () => time });
  const m = chat.send('n1', 'do it');
  assert.strictEqual(chat.snapshot().agent.state, 'none');
  assert.strictEqual((await chat.wait({ agent: 'x' })).messages.length, 1);
  assert.deepStrictEqual(chat.snapshot().agent, { state: 'working', name: 'x' });
  time += 60000;
  assert.strictEqual((await chat.wait({ agent: 'x' })).messages.length, 0, 'not yet');
  time += 60001;
  assert.strictEqual((await chat.wait({ agent: 'y' })).messages[0].id, m.id);
  time += 180000;
  assert.strictEqual((await chat.wait({ agent: 'y' })).messages.length, 0, 'two deliveries at most');
  assert.strictEqual(chat.snapshot().agent.state, 'working');
  time += 10 * 60000;
  assert.strictEqual(chat.snapshot().agent.state, 'none');
});

test('listening and working end by themselves, and are announced', async t => {
  const { chat, seen } = local(t, { times: { grace: 60, working: 80 } });
  const states = () => seen.map(s => s.agent.state).filter((s, i, a) => s !== a[i - 1]);
  const open = chat.wait({ seconds: 0.05, agent: 'a' });
  assert.strictEqual(chat.snapshot().agent.state, 'listening');
  await open;
  assert.strictEqual(chat.snapshot().agent.state, 'listening', 'for a while after a wait ends empty');
  await until(() => states().at(-1) === 'none', 'listening to end');
  const next = chat.wait({ seconds: 5, agent: 'a' });
  const m = chat.send('n1', 'go');
  await next;
  assert.strictEqual(chat.snapshot().agent.state, 'working');
  await until(() => states().at(-1) === 'none', 'working to end');
  assert.deepStrictEqual(states(), ['listening', 'none', 'listening', 'working', 'none']);
  chat.reply({ reply_to: m.id, text: 'done', proposal: 'p_1', agent: 'a' });
  assert.strictEqual(seen.at(-1).messages[0].state, 'answered');
  chat.outcome('p_1', 'accepted');
  assert.strictEqual(seen.at(-1).messages[1].outcome, 'accepted');
});

test('a reply keeps the agent listening for a minute, and an unnamed one borrows its name', async t => {
  let time = 0;
  const { chat } = local(t, { clock: () => time });
  const m = chat.send('n1', 'go');
  await chat.wait({ agent: 'Claude Code' });
  time += 20000;
  chat.reply({ reply_to: m.id, text: 'done', agent: 'Claude Code' });
  time += 59000;
  assert.deepStrictEqual(chat.snapshot().agent, { state: 'listening', name: 'Claude Code' });
  time += 1001;
  assert.deepStrictEqual(chat.snapshot().agent, { state: 'none', name: '' });
  const open = chat.wait({ seconds: 0.01 });
  assert.deepStrictEqual(chat.snapshot().agent, { state: 'listening', name: 'Claude Code' });
  await open;
  chat.send('n1', 'more');
  await chat.wait();
  assert.deepStrictEqual(chat.snapshot().agent, { state: 'working', name: 'Claude Code' });
  time += 30 * 60000;
  await chat.wait();   // delivered again
  assert.deepStrictEqual(chat.snapshot().agent, { state: 'working', name: '' }, 'too long ago to guess');
});

test('the end of the minute after a reply is announced', async t => {
  const { chat, seen } = local(t, { times: { replied: 60 } });
  const m = chat.send('n1', 'go');
  await chat.wait({ agent: 'a' });
  chat.reply({ reply_to: m.id, text: 'done', agent: 'a' });
  assert.strictEqual(seen.at(-1).agent.state, 'listening');
  await until(() => seen.at(-1).agent.state === 'none', 'the reply to go stale');
});

test('stop is asked for after a long silence from the person', async t => {
  let time = 0;
  const { chat } = local(t, { clock: () => time });
  const poll = async () => { const p = chat.wait({ seconds: 0.01 }); return p; };
  assert.ok(!(await poll()).stop);
  for (let i = 0; i < 29; i++) { time += 60000; assert.ok(!(await poll()).stop, 'minute ' + i); }
  time += 60000;
  assert.ok(!(await chat.wait({ seconds: 0.01, stay: true })).stop, 'listen is never told to stop');
  assert.strictEqual((await poll()).stop, true);
  assert.strictEqual(chat.snapshot().agent.state, 'none', 'gone at once');
  assert.ok(!(await poll()).stop, 'attaching again starts over');
});

test('the history is stored privately, trimmed, and a broken file is set aside', async t => {
  const { dir, chat } = local(t);
  assert.ok(!fs.existsSync(path.join(dir, '.codegraph')), 'nothing until the first message');
  assert.throws(() => chat.send('n1', '  '), /empty/);
  assert.throws(() => chat.send('n1', 'x'.repeat(20001)), /over 20000/);
  assert.throws(() => chat.send('zzz', 'hi'), /no node/);
  assert.throws(() => chat.reply({ reply_to: 'nope', text: 'hi' }), /no message/);
  for (let i = 0; i < 502; i++) chat.send(i % 2 ? 'n1' : 'n2', 'm' + i);
  assert.strictEqual(stored(dir).length, 500);
  assert.strictEqual(fs.readFileSync(path.join(dir, '.codegraph', '.gitignore'), 'utf8'), '*\n');
  chat.clear('n2');
  chat.close();
  const again = createChat({ root: dir, exists });
  assert.strictEqual(again.snapshot().messages.length, 250);
  again.close();
  fs.writeFileSync(path.join(dir, '.codegraph', 'chat.json'), '{ not json');
  const fresh = createChat({ root: dir, exists });
  assert.deepStrictEqual(fresh.snapshot().messages, []);
  assert.strictEqual(fs.readFileSync(path.join(dir, '.codegraph', 'chat.json.broken'), 'utf8'), '{ not json');
  fresh.close();
});

// ---------- with a real editor ----------
async function editorWithNode(t) {
  const dir = tempDir(t), env = { CODEGRAPH_PORT: String(await freePort()) };
  run(['init'], { cwd: dir });
  const store = openStore(dir), g = store.load();
  g.nodes.push({ id: 'n_load', name: 'load', description: 'Load.' });
  g.types.push({ id: 't_s', name: 'Sample', kind: 'record', fields: [{ name: 'value', type: 'float' }] });
  store.save(CG.normalize(g));
  const editor = await startEditor(t, ['--no-open'], { cwd: dir, env });
  const post = async (url, body, headers = {}) => {
    const r = await fetch(editor.url + url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const chat = async () => (await fetch(editor.url + '/chat')).json();
  return { dir, env, editor, post, chat };
}

async function connect(t, transport, era = 'legacy', name = 'tester', title) {
  const client = new Client({ name, version: '1', ...(title ? { title } : {}) }, { versionNegotiation: { mode: era === 'modern' ? { pin: '2026-07-28' } : 'legacy' } });
  await client.connect(transport);
  t.after(() => client.close());
  const call = async (tool, args = {}, options) => {
    const r = await client.callTool({ name: tool, arguments: args }, options);
    return { text: r.content[0].text, error: !!r.isError };
  };
  return { client, call };
}
const stdio = (t, dir, env, args = [], ...who) => connect(t, new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp', ...args], cwd: dir, env: cleanEnv(env), stderr: 'ignore' }), ...who);

test('the whole loop over stdio MCP, and the routes', async t => {
  const { dir, env, editor, post, chat } = await editorWithNode(t);
  const events = await fetch(editor.url + '/events'), reader = events.body.getReader();
  assert.strictEqual((await post('/chat/send', { node: 'n_load', text: '' })).status, 400);
  assert.strictEqual((await post('/chat/send', { node: 'n_nope', text: 'x' })).status, 400);
  assert.strictEqual((await post('/chat/send', { node: 'n_load', text: 'x' }, { origin: 'http://evil.example' })).status, 403);
  assert.strictEqual((await fetch(editor.url + '/chat', { headers: { origin: 'http://evil.example' } })).status, 403);
  assert.deepStrictEqual(await chat(), { messages: [], agent: { state: 'none', name: '' } });

  const s = await stdio(t, dir, env);
  assert.match((await s.call('wait_for_chat', { wait_seconds: 0 })).text, /^No message yet\. Call wait_for_chat again/);
  const waiting = s.call('wait_for_chat', { wait_seconds: 20 });
  await until(async () => (await chat()).agent.name === 'tester', 'the wait to reach the editor');
  const sent = (await post('/chat/send', { node: 'n_load', text: 'Take a path.\nReturn a Sample.' })).body.message;
  const got = (await waiting).text;
  assert.ok(got.includes(`Message ${sent.id} about the function load [n_load]`), got);
  assert.match(got, /> Take a path\.\n> Return a Sample\./);
  assert.match(got, /"description": "Load\."/);
  assert.match(got, /reply_in_chat/);

  const bad = await s.call('reply_in_chat', { message_id: sent.id, text: 'Done', ops: [{ op: 'set_description', function: 'nope', description: 'x' }] });
  assert.ok(bad.error && /No function called/.test(bad.text), bad.text);
  assert.ok((await s.call('reply_in_chat', { message_id: 'c_nope', text: 'Done', ops: [{ op: 'set_description', function: 'n_load', description: 'x' }] })).error);
  assert.deepStrictEqual(graph(dir).proposals || [], []);
  assert.strictEqual((await chat()).messages.length, 1, 'refused ops post nothing');

  const replied = await s.call('reply_in_chat', { message_id: sent.id, text: 'Proposed it.', summary: 'Fill in load', ops: [{ op: 'update_function', function: 'n_load', description: 'Load a sample.', inputs: [{ name: 'path', type: 'str' }], outputs: [{ name: 'sample', type: 'Sample' }], decorators: ['cache'] }] });
  assert.match(replied.text, /^Replied\. Proposed/);
  const [proposal] = graph(dir).proposals;
  const { messages } = await chat();
  assert.deepStrictEqual([messages[0].state, messages[1].proposal, messages[1].agent, messages[1].outcome, messages[1].reply_to], ['answered', proposal.id, 'tester', '', sent.id]);
  assert.strictEqual((await post('/chat/outcome', { proposal: proposal.id, outcome: 'rejected' })).status, 200);
  assert.strictEqual((await chat()).messages[1].outcome, 'rejected');

  let seen = '';
  while (!/event: chat\ndata: .*rejected.*\n\n/.test(seen)) seen += Buffer.from((await reader.read()).value).toString();
  await reader.cancel();

  // A type box, a follow-up with history, and --apply.
  const a = await stdio(t, dir, env, ['--apply']);
  const about = (await post('/chat/send', { node: 't_s', text: 'Describe it' })).body.message;
  const typed = (await a.call('wait_for_chat', {})).text;
  assert.match(typed, /about the record Sample \[t_s\][\s\S]*"fields"/);
  assert.match((await a.call('reply_in_chat', { message_id: about.id, text: 'Done.', ops: [{ op: 'set_description', type: 't_s', description: 'One sample.' }] })).text, /Done\./);
  assert.strictEqual(graph(dir).types[0].description, 'One sample.');
  assert.strictEqual((await chat()).messages.at(-1).outcome, 'applied');
  assert.strictEqual((await post('/chat/clear', { node: 't_s' })).status, 200);
  assert.strictEqual((await chat()).messages.length, 2);
});

test('the agent is named by its title, over modern and legacy stdio', async t => {
  const { dir, env, post, chat } = await editorWithNode(t);
  for (const [era, name, title, shownAs] of [['modern', 'claude-code', 'Claude Code', 'Claude Code'], ['legacy', 'old-client', 'Old Client', 'Old Client'], ['modern', 'untitled', undefined, 'untitled']]) {
    const s = await stdio(t, dir, env, [], era, name, title);
    assert.strictEqual(s.client.getProtocolEra(), era);
    const waiting = s.call('wait_for_chat', { wait_seconds: 20 });
    await until(async () => (await chat()).agent.name === shownAs, `${shownAs} to be waiting`);
    const sent = (await post('/chat/send', { node: 'n_load', text: 'hi' })).body.message;
    await waiting;
    assert.deepStrictEqual((await chat()).agent, { state: 'working', name: shownAs });
    assert.strictEqual((await s.call('reply_in_chat', { message_id: sent.id, text: 'ok' })).text, 'Replied.');
    const after = await chat();
    assert.strictEqual(after.messages.at(-1).agent, shownAs);
    assert.deepStrictEqual(after.agent, { state: 'listening', name: shownAs });
  }
});

test('cancelled and disconnected waits take nothing', async t => {
  const { dir, env, editor, post, chat } = await editorWithNode(t);
  const state = async name => until(async () => { const a = (await chat()).agent; return name ? a.name === name : a.state === 'none'; }, 'agent ' + (name || 'gone'));
  const http1 = url => new StreamableHTTPClientTransport(new URL(url + '/mcp'));
  const clients = [
    ['stdio-one', await connect(t, new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp'], cwd: dir, env: cleanEnv(env), stderr: 'ignore' }), 'legacy', 'stdio-one'), 'stdio-one'],
    ['http-modern', await connect(t, http1(editor.url), 'modern', 'http-modern'), 'http-modern']
  ];
  for (const [label, s, name] of clients) {
    const stop = new AbortController();
    const call = s.call('wait_for_chat', { wait_seconds: 30 }, { signal: stop.signal }).catch(() => 'cancelled');
    await state(name);
    stop.abort();
    assert.strictEqual(await call, 'cancelled');
    await state(null).catch(() => assert.fail(label + ' still waiting after cancel'));
  }
  // A plain HTTP caller that hangs up.
  const body = JSON.stringify({ seconds: 30, agent: 'dropper' });
  const request = http.request({ host: '127.0.0.1', port: editor.port, path: '/chat/wait', method: 'POST', headers: { 'content-type': 'application/json' } });
  request.on('error', () => {});
  request.end(body);
  await state('dropper');
  request.destroy();
  await state(null);
  const sent = (await post('/chat/send', { node: 'n_load', text: 'still here?' })).body.message;
  assert.strictEqual(sent.state, 'waiting');
  assert.strictEqual((await post('/chat/wait', { seconds: 0 })).body.messages[0].id, sent.id);
});

const listen = (dir, env, args = []) => {
  const child = spawn(process.execPath, [CLI, 'listen', ...args], { cwd: dir, env: cleanEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { err += d; });
  return { child, done: new Promise(done => child.on('close', status => done({ status, out, err }))) };
};

test('codegraph listen prints a message and exits, or says why it cannot', async t => {
  const { dir, env, editor, post, chat } = await editorWithNode(t);
  const heard = listen(dir, env);
  t.after(() => heard.child.kill('SIGKILL'));
  await until(async () => (await chat()).agent.state === 'listening', 'listen to start');
  await post('/chat/send', { node: 'n_load', text: 'ping' });
  const r = await heard.done;
  assert.strictEqual(r.status, 0, r.err);
  assert.match(r.out, /about the function load \[n_load\]\. The person wrote:\n> ping/);

  const timed = await listen(dir, env, ['--timeout', '0']).done;
  assert.deepStrictEqual([timed.status, /No message yet/.test(timed.out)], [0, true], timed.err);

  // The person's message is being worked on, so this one waits until the editor goes.
  const left = listen(dir, env);
  t.after(() => left.child.kill('SIGKILL'));
  await until(async () => (await chat()).agent.state === 'listening' && (await chat()).agent.name === '', 'listen to start');
  await sleep(300);
  editor.child.kill('SIGKILL');
  const closed = await left.done;
  assert.strictEqual(closed.status, 1, closed.out);
  assert.match(closed.err, /has closed/);

  const none = await listen(dir, env).done;
  assert.strictEqual(none.status, 1);
  assert.match(none.err, /editor isn't open for .*run `codegraph`/);
  const s = await stdio(t, dir, env);
  for (const [tool, args] of [['wait_for_chat', {}], ['reply_in_chat', { message_id: 'c_1', text: 'x' }]]) {
    const out = await s.call(tool, args);
    assert.ok(out.error && /editor isn't open/.test(out.text), out.text);
  }
});

test('an editor without the chat is asked to be restarted', async t => {
  const dir = tempDir(t);
  const old = http.createServer((q, r) => {
    if (q.url === '/info') return r.end(JSON.stringify({ app: 'codegraph', root: dir }));
    r.statusCode = 404;
    r.end('{"error":"Not found"}');
  });
  await new Promise(done => old.listen(0, '127.0.0.1', done));
  t.after(() => old.close());
  write(dir, 'graph.json', '{}');
  const r = await listen(dir, { CODEGRAPH_PORT: String(old.address().port) }).done;
  assert.strictEqual(r.status, 1);
  assert.match(r.err, /restart `codegraph`/);
});
