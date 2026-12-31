// The Agent Reorganization chat: messages about the Default view, through the editor and a real MCP client.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { Client } = require('@modelcontextprotocol/client');
const { StdioClientTransport } = require('@modelcontextprotocol/client/stdio');
const { CLI, tempDir, cleanEnv, write, run, startEditor, freePort } = require('./helpers.js');
const { CG, openStore } = require('../store.js');

const port = (id, name) => ({ id, name, type: 'int' });
const node = (id, name, i) => ({ id, name, x: i * 400, y: 0, inputs: [port(id + '_i', 'x')], outputs: [port(id + '_o', 'y')] });
const project = () => ({ version: 2, name: 'Demo', language: 'python', nodes: ['load', 'clean', 'fit', 'plot'].map((n, i) => node('n_' + n, n, i)), boxes: [], types: [], edges: [] });

async function setup(t) {
  const dir = tempDir(t), env = { CODEGRAPH_PORT: String(await freePort()) };
  run(['init'], { cwd: dir, env });
  write(dir, 'graph.json', JSON.stringify(CG.pack(CG.normalize(project()))));
  const editor = await startEditor(t, ['--no-open', '--port', env.CODEGRAPH_PORT], { cwd: dir, env });
  const post = async (url, body) => (await fetch(editor.url + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const chat = async () => (await fetch(editor.url + '/chat')).json();
  return { dir, env, post, chat, graph: () => openStore(dir).load() };
}

async function agent(t, dir, env, extra = []) {
  const client = new Client({ name: 'tester', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp', ...extra], cwd: dir, env: cleanEnv(env), stderr: 'ignore' }));
  t.after(() => client.close());
  return async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); return { text: r.content[0].text, error: !!r.isError }; };
}

const arrange = (...groups) => ({ op: 'arrange', groups });

test('two rounds build on each other, and only arranging is taken', async t => {
  const { dir, env, post, chat, graph } = await setup(t);
  const call = await agent(t, dir, env, ['--apply']);
  // a design edit and an arrangement made from a session are waiting already
  const g = graph();
  g.proposals = [{ id: 'p_design', by: 'agent', summary: 'Describe fit', ops: [{ op: 'set_description', function: 'n_fit', description: 'Unaccepted words.' }] }];
  openStore(dir).save(g);

  const first = (await post('/chat/send', { node: ':arrange', text: 'Group by stage.' })).message;
  assert.strictEqual(first.name, 'Default view');
  const asked = (await call('wait_for_chat', { wait_seconds: 5 })).text;
  assert.match(asked, /about the Default view[\s\S]*> Group by stage\./);
  assert.match(asked, /no draft yet/);
  assert.match(asked, /## How to arrange/);
  assert.match(asked, /1 waiting design proposal is not part of the draft/);
  assert.match(asked, new RegExp(`reply_in_chat \\(message_id "${first.id}"`));
  assert.doesNotMatch(asked, /Unaccepted words|Refactoring from|press Plan|“proposals” button/);
  assert.ok(asked.length < 25000);

  const refused = await call('reply_in_chat', { message_id: first.id, text: 'x', ops: [arrange({ name: 'In', members: ['load'] }), { op: 'set_description', function: 'n_load', description: 'No.' }] });
  assert.ok(refused.error);
  assert.match(refused.text, /only arrange ops, not set_description.*propose_changes/);
  assert.strictEqual(graph().proposals.length, 1);

  const one = await call('reply_in_chat', { message_id: first.id, text: 'Two groups.', ops: [arrange({ name: 'In', members: ['load', 'clean'] }, { name: 'Out', members: ['plot'] })] });
  assert.match(one.text, /^Replied\. Proposed/);
  assert.strictEqual(graph().boxes.length, 0, 'proposed even with --apply');
  assert.strictEqual(graph().proposals.length, 2);
  assert.strictEqual((await chat()).messages.at(-1).outcome, '');

  const second = (await post('/chat/send', { node: ':arrange', text: 'Put fit with the output.\n\nAbout: group “Out”' })).message;
  const again = (await call('wait_for_chat', { wait_seconds: 5 })).text;
  assert.match(again, /1 round not accepted yet/);
  assert.match(again, /Out[\s\S]*plot/);
  assert.match(again, /Earlier in this chat:\nperson: Group by stage\.\nagent: Two groups\./);
  assert.doesNotMatch(again, /## How to arrange|Unaccepted words/);

  // the second round names a group that only the draft has
  const two = await call('reply_in_chat', { message_id: second.id, text: 'Done.', ops: [arrange({ name: 'Out', members: ['fit'] })] });
  assert.ok(!two.error, two.text);
  const draft = CG.arrangeDraft(graph());
  assert.strictEqual(draft.proposals.length, 2);
  assert.deepStrictEqual(draft.graph.boxes.map(b => b.name).sort(), ['In', 'Out']);
  const out = draft.graph.boxes.find(b => b.name === 'Out');
  assert.deepStrictEqual(['n_plot', 'n_fit'].map(id => CG.byId(draft.graph, id).parent), [out.id, out.id]);
  assert.strictEqual(CG.byId(draft.graph, 'n_fit').description || '', '');
});

test('a long view and history are cut to what a client takes', async t => {
  require('../languages/index.js');
  const { chatText } = require('../mcp.js');
  const dir = tempDir(t);
  run(['init'], { cwd: dir });
  const nodes = Array.from({ length: 3000 }, (_, i) => ({ ...node('n_' + i, 'a_rather_long_function_name_' + i, i % 40), file: `package/part_${i % 60}/module.py` }));
  write(dir, 'graph.json', JSON.stringify(CG.pack(CG.normalize({ ...project(), nodes }))));
  const message = { id: 'c_1', node: ':arrange', name: 'Default view', from: 'person', text: 'Group it.' };
  for (const before of [[], Array.from({ length: 9 }, (_, i) => ({ id: 'c_old' + i, node: ':arrange', from: 'agent', text: 'long '.repeat(2000) }))]) {
    const text = chatText(dir, { messages: [message], history: { ':arrange': [...before, message] } });
    assert.ok(text.length <= 25000, String(text.length));
    assert.match(text, /summary[\s\S]*reply_in_chat/);
  }
});
