// The chat between the person in the editor and an agent. The running editor owns it (createChat);
// other processes find that editor and talk to it over HTTP (findChat).
const fs = require('fs'), path = require('path'), http = require('http'), crypto = require('crypto');
const { sameFolder, shellName } = require('./store.js');

const DEFAULT_PORT = 4177, EXTRA_PORTS = 20;
const KEEP = 500, HISTORY = 10, MAX_TEXT = 20000, DELIVERIES = 2;
const OUTCOMES = ['', 'accepted', 'rejected', 'applied'];
const TIMES = {
  grace: 15000,          // still "listening" this long after a wait ends empty
  replied: 60000,        // and this long after a reply, while the agent comes back to wait
  named: 30 * 60000,     // an unnamed agent is taken to be the one that replied this recently
  working: 10 * 60000,   // how long a taken message counts as being worked on
  redeliver: 2 * 60000,  // a taken, unanswered message goes out again after this
  idle: 30 * 60000,      // the person has sent nothing for this long: stop listening
  attach: 2 * 60000      // no wait for this long: the next one is a new session
};

const uid = () => 'c_' + crypto.randomBytes(5).toString('hex');
// What leaves this module: the bookkeeping for delivery stays in the file.
const shown = ({ taken, tries, taker, ...m }) => m;

// `exists(nodeId)` gives the node's name, or null. `clock` and `times` are for the tests.
function createChat({ root, dir = path.join(root, '.codegraph'), exists, onChange = () => {}, clock = Date.now, times = {} }) {
  const T = { ...TIMES, ...times };
  const file = path.join(dir, 'chat.json');
  let messages = load(), closed = false;
  const waiters = new Set();
  let lastSend = 0, session = null, lastWaitEnd = 0, empty = null, replied = null, timer = null, announced = 'none:';

  function load() {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    try {
      const list = JSON.parse(text).messages;
      if (!Array.isArray(list) || !list.every(m => m && typeof m.id === 'string')) throw new Error('not a chat');
      return list.slice(-KEEP);
    } catch {
      fs.renameSync(file, file + '.broken');
      return [];
    }
  }

  function save() {
    messages = messages.slice(-KEEP);
    fs.mkdirSync(dir, { recursive: true });
    const ignore = path.join(dir, '.gitignore');
    if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify({ messages }, null, 1) + '\n');
      fs.renameSync(tmp, file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  const working = m => m.from === 'person' && m.state === 'taken' && clock() - m.taken < T.working;

  const lastNamed = () => messages.findLast(m => m.from === 'agent' && m.agent);

  // What the agent is doing, with the name it gave, if any.
  function doing() {
    const open = [...waiters].at(-1);
    if (open) return { state: 'listening', name: open.agent };
    const busy = messages.findLast(working);
    if (busy) return { state: 'working', name: busy.taker || '' };
    // Between waits: the latest of an empty wait and a reply that is still fresh.
    const [recent] = [[empty, T.grace], [replied, T.replied]]
      .filter(([x, ms]) => x && clock() - x.at < ms).map(([x]) => x).sort((a, b) => b.at - a.at);
    return recent ? { state: 'listening', name: recent.agent } : { state: 'none', name: '' };
  }

  function agentState() {
    const { state, name } = doing();
    if (state === 'none' || name) return { state, name };
    const last = lastNamed();
    return { state, name: last && clock() - last.at < T.named ? last.agent : '' };
  }

  const snapshot = () => ({ messages: messages.map(shown), agent: agentState() });

  // Some states end only because time passes, so wake up for the next such moment.
  function schedule() {
    clearTimeout(timer);
    if (closed) return;
    const last = lastNamed();
    const due = [
      ...(empty ? [empty.at + T.grace] : []), ...(replied ? [replied.at + T.replied] : []), ...(last ? [last.at + T.named] : []),
      ...messages.filter(working).map(m => m.taken + T.working)
    ].filter(t => t > clock());
    if (due.length) timer = setTimeout(refresh, Math.min(...due) - clock() + 5).unref();
  }

  // Tell the listener: always after the messages changed, otherwise only if the agent's state did.
  function changed() {
    const now = snapshot();
    announced = `${now.agent.state}:${now.agent.name}`;
    schedule();
    onChange(now);
  }
  function refresh() {
    const { state, name } = agentState();
    if (`${state}:${name}` !== announced) changed();
    else schedule();
  }

  function deliver(list, agent) {
    for (const m of list) Object.assign(m, { state: 'taken', taken: clock(), tries: (m.tries || 0) + 1, taker: agent });
    save();
    const history = {};
    for (const { node } of list) history[node] = messages.filter(m => m.node === node).slice(-HISTORY).map(shown);
    return { messages: list.map(shown), history };
  }

  // Hand waiting messages to the caller that has waited longest. Only one gets them.
  function pump() {
    for (const w of waiters) {
      const list = messages.filter(m => m.from === 'person' && m.state === 'waiting');
      if (!list.length) return;
      w.finish(deliver(list, w.agent));
    }
  }

  function send(node, text) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('The message is empty');
    if (text.length > MAX_TEXT) throw new Error(`The message is over ${MAX_TEXT} characters`);
    const name = typeof node === 'string' ? exists(node) : null;
    if (name === null || name === undefined) throw new Error(`There’s no node “${node}” in the graph`);
    const m = { id: uid(), node, name, from: 'person', text, at: clock(), state: 'waiting' };
    messages.push(m);
    lastSend = clock();
    save();
    pump();
    changed();
    return shown(m);
  }

  // `stay`: the caller goes on waiting whatever it is told (`codegraph listen`), so never tell it to stop.
  function wait({ seconds = 0, agent = '', signal, stay = false } = {}) {
    const nothing = { messages: [], history: {} };
    if (closed || signal?.aborted) return Promise.resolve(nothing);
    if (session === null || (!waiters.size && clock() - lastWaitEnd > T.attach)) session = clock();
    const due = messages.filter(m => m.from === 'person' && (m.state === 'waiting'
      || (m.state === 'taken' && m.tries < DELIVERIES && clock() - m.taken >= T.redeliver)));

    return new Promise((done, fail) => {
      let timeout = null;
      const w = { agent };
      const leave = () => {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
        waiters.delete(w);
        lastWaitEnd = clock();
      };
      const abort = () => { leave(); done(nothing); refresh(); };
      const timedOut = () => {
        leave();
        const stop = !stay && clock() - Math.max(lastSend, session ?? clock()) >= T.idle;
        // An agent told to stop is gone at once. Otherwise it is expected back.
        empty = stop ? null : { at: clock(), agent };
        if (stop) { session = null; replied = null; }
        done(stop ? { ...nothing, stop: true } : nothing);
        refresh();
      };
      w.finish = result => { leave(); done(result); };

      if (due.length) {
        try { w.finish(deliver(due, agent)); changed(); } catch (e) { fail(e); }
        return;
      }
      if (!(seconds > 0)) return timedOut();
      waiters.add(w);
      timeout = setTimeout(timedOut, seconds * 1000);
      signal?.addEventListener('abort', abort, { once: true });
      refresh();
    });
  }

  // A delivery that never reached its caller: the messages are waiting again.
  function release(ids) {
    const back = messages.filter(m => ids.includes(m.id) && m.state === 'taken');
    if (closed || !back.length) return;
    for (const m of back) Object.assign(m, { state: 'waiting', tries: m.tries - 1 });
    save();
    pump();
    changed();
  }

  function reply({ reply_to, text, proposal, outcome = '', agent = '' } = {}) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('The reply is empty');
    if (!OUTCOMES.includes(outcome)) throw new Error(`Unknown outcome “${outcome}”`);
    const to = messages.find(m => m.id === reply_to && m.from === 'person');
    if (!to) throw new Error(noMessage(reply_to));
    to.state = 'answered';
    const m = { id: uid(), node: to.node, name: to.name, from: 'agent', text, at: clock(), reply_to, outcome, ...(agent ? { agent } : {}), ...(proposal ? { proposal } : {}) };
    messages.push(m);
    replied = { at: m.at, agent };
    save();
    changed();
    return shown(m);
  }

  function outcome(proposal, result) {
    if (!OUTCOMES.includes(result)) throw new Error(`Unknown outcome “${result}”`);
    const list = messages.filter(m => m.from === 'agent' && proposal && m.proposal === proposal);
    if (!list.length) return;
    for (const m of list) m.outcome = result;
    save();
    changed();
  }

  function clear(node) {
    const kept = messages.filter(m => m.node !== node);
    if (kept.length === messages.length) return;
    messages = kept;
    save();
    changed();
  }

  function close() {
    closed = true;
    clearTimeout(timer);
    for (const w of [...waiters]) w.finish({ messages: [], history: {} });
  }

  return { send, wait, reply, outcome, clear, release, snapshot, close };
}

const noMessage = id => `There’s no message from the person with id “${id}” in the chat (it may have been cleared)`;

// ---------- from another process ----------
// Ask whoever is on a port whether it is a Code Graph editor.
function probe(port) {
  return new Promise(done => {
    const request = http.get({ host: '127.0.0.1', port, path: '/info', headers: { host: `localhost:${port}` }, agent: false, timeout: 500 }, response => {
      let body = '';
      response.on('data', d => { body += d; if (body.length > 1e5) request.destroy(); });
      response.on('end', () => { try { const o = JSON.parse(body); done(o.app === 'codegraph' ? o : null); } catch { done(null); } });
      response.on('error', () => done(null));
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => done(null));
    request.on('close', () => setImmediate(done, null));
  });
}

// The editor's chat, over HTTP. http.request has no time limit of its own, so long waits last.
async function findChat(root, source = '') {
  // the folder the editor is for, and what to run to open it there
  const what = source ? `${source} in ${root}` : root, run = source ? `codegraph ${shellName(source)}` : 'codegraph';
  const base = +process.env.CODEGRAPH_PORT || DEFAULT_PORT;
  const ports = Array.from({ length: EXTRA_PORTS + 1 }, (_, i) => base + i).filter(p => p < 65536);
  const found = await Promise.all(ports.map(probe));
  const port = ports[found.findIndex(info => info && typeof info.root === 'string' && sameFolder(info.root, root) && (info.source || '') === source)];
  if (!port) throw new Error(`The Code Graph editor isn't open for ${what}. Ask the person to run \`${run}\` ${source ? `in ${root}` : 'there'}, then try again`);

  const call = (url, body, signal) => new Promise((done, fail) => {
    const closed = () => fail(new Error(`The Code Graph editor for ${what} has closed. Ask the person to run \`${run}\` ${source ? `in ${root}` : 'there'}, then try again`));
    const data = body === undefined ? null : JSON.stringify(body);
    const request = http.request({
      host: '127.0.0.1', port, path: url, method: data === null ? 'GET' : 'POST', agent: false, signal,
      headers: { host: `localhost:${port}`, ...(data === null ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }) }
    }, response => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', d => { text += d; });
      response.on('error', closed);
      response.on('end', () => {
        if (response.statusCode === 404) return fail(new Error(`The Code Graph editor running for ${what} is an older one without the chat. Ask the person to restart \`${run}\``));
        let o;
        try { o = JSON.parse(text); } catch { return closed(); }
        if (response.statusCode === 200) done(o);
        else fail(new Error(o.error || `The editor answered ${response.statusCode}`));
      });
    });
    request.on('error', e => (e.name === 'AbortError' ? fail(e) : closed()));
    request.end(data);
  });

  return {
    send: async (node, text) => (await call('/chat/send', { node, text })).message,
    wait: ({ seconds = 0, agent = '', signal, stay } = {}) => call('/chat/wait', { seconds, agent, stay }, signal),
    reply: async message => (await call('/chat/reply', message)).message,
    outcome: async (proposal, outcome) => { await call('/chat/outcome', { proposal, outcome }); },
    clear: async node => { await call('/chat/clear', { node }); },
    snapshot: () => call('/chat'),
    close: () => {}
  };
}

module.exports = { createChat, findChat, probe, noMessage, DEFAULT_PORT, EXTRA_PORTS };
