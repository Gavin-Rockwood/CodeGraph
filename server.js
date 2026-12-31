// The local editor: a web server for one project folder, which also serves MCP at /mcp.
const fs = require('fs'), path = require('path'), http = require('http'), crypto = require('crypto');
const { createMcpHandler } = require('@modelcontextprotocol/server');
const { toNodeHandler } = require('@modelcontextprotocol/node');
const { CG, openStore, stateDir, sameFolder, realPath } = require('./store.js');
const { buildServer, createState } = require('./mcp.js');
const { createChat, probe, DEFAULT_PORT, EXTRA_PORTS } = require('./chat.js');
const { openRebuild } = require('./rebuild.js');
const { version } = require('./package.json');

// What may be served: the page and the scripts it names, so a new language needs no change here.
function pageFiles(base) {
  const page = fs.readFileSync(path.join(base, 'index.html'), 'utf8');
  const files = { '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'] };
  for (const [, src] of page.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) files['/' + src] = [src, 'text/javascript'];
  return files;
}

function createEditor(store) {
  const base = fs.existsSync(path.join(__dirname, 'index.html')) ? __dirname : path.join(__dirname, '..');
  const FILES = pageFiles(base);
  const now = () => {
    const text = fs.readFileSync(store.file, 'utf8');
    return { rev: crypto.createHash('sha1').update(text).digest('hex').slice(0, 12), graph: JSON.parse(text) };
  };
  const subscribers = new Set();
  let last = '';
  try { last = now().rev; } catch { /* reported when the page asks */ }
  const announce = () => subscribers.forEach(s => s.write(`data: ${last}\n\n`));

  const rebuild = openRebuild(store.root, store.source);
  let stamp = rebuild.stamp();
  const lookRebuild = () => {
    const now = rebuild.stamp();
    if (now === stamp) return;
    const state = rebuild.read()?.state ?? null;
    stamp = rebuild.stamp();   // reading a broken file moves it
    subscribers.forEach(s => s.write(`event: rebuild\ndata: ${JSON.stringify({ state })}\n\n`));
  };

  // Tell open pages when something else (an agent, a command) changes the graph or the rebuild.
  const look = () => {
    try { const rev = now().rev; if (rev !== last) { last = rev; announce(); } } catch { /* mid-write */ }
    try { lookRebuild(); } catch { /* reported when the page asks */ }
  };
  const watch = setInterval(look, 500);

  // The name of a function, type or class box, counting proposed ones.
  const nodeName = id => {
    if (id === ':rebuild') return 'Rebuild';
    if (id === CG.ARRANGE_CHAT) return 'Default view';
    const g = CG.withProposals(store.load());
    return (g.nodes.find(n => n.id === id) || g.types.find(t => t.id === id) || g.boxes.find(b => b.kind === 'class' && b.id === id))?.name ?? null;
  };
  const chat = createChat({
    root: store.root, dir: store.state, exists: nodeName,
    // The graph goes first, so a proposal is there by the time the reply that names it arrives.
    onChange: seen => { look(); subscribers.forEach(s => s.write(`event: chat\ndata: ${JSON.stringify(seen)}\n\n`)); }
  });

  const state = createState({ root: store.root, source: store.source, pinned: true, apply: false, chat });
  const mcp = createMcpHandler(() => buildServer(state));
  const mcpNode = toNodeHandler(mcp);

  // Saved as sent first, so the agent that gets the message finds the rebuild.
  function submitRebuild(note) {
    const { sent } = rebuild.submit(note, store.load());
    let message;
    try { message = chat.send(':rebuild', String(note || '').trim() || `Rebuild ${sent.count === 1 ? 'this 1 change' : `these ${sent.count} changes`}.`); }
    catch (e) { rebuild.withdraw(); throw e; }
    return rebuild.attach(message.id);
  }

  const REBUILD = {
    '/rebuild/start': () => rebuild.start(store.load()),
    '/rebuild/submit': body => submitRebuild(body.note),
    '/rebuild/withdraw': () => rebuild.withdraw(),
    '/rebuild/end': () => rebuild.end()
  };

  function post(url, body, send) {
    if (Object.hasOwn(REBUILD, url)) {
      let result;
      try { result = REBUILD[url](body); } finally { lookRebuild(); }
      return send(200, { rebuild: result });
    }
    if (url === '/graph') {
      const current = now();
      if (body.rev !== current.rev) return send(409, current);
      store.save(CG.normalize(body.graph));
      last = now().rev;
      announce();
      return send(200, { rev: last });
    }
    if (url === '/sync') return send(200, { log: store.syncAndRecord(!!body.dry).log });
    if (url === '/check') return send(200, store.checkAndRecord());
    if (url === '/chat/send') return send(200, { message: chat.send(body.node, body.text) });
    if (url === '/chat/reply') return send(200, { message: chat.reply(body) });
    if (url === '/chat/outcome') { chat.outcome(body.proposal, body.outcome); return send(200, {}); }
    if (url === '/chat/clear') { chat.clear(body.node); return send(200, {}); }
    send(404, { error: 'Not found' });
  }

  // A long poll. A caller that goes away before the answer leaves the messages for the next one.
  async function wait(q, s, body, send) {
    const gone = new AbortController();
    const lost = () => s.destroyed || q.socket.destroyed;
    s.on('close', () => { if (!s.writableFinished) gone.abort(); });
    if (lost()) return;
    const seconds = Math.min(3600, Math.max(0, Number(body.seconds) || 0));
    const result = await chat.wait({ seconds, agent: String(body.agent || '').slice(0, 100), stay: !!body.stay, signal: gone.signal });
    const ids = result.messages.map(m => m.id);
    if (lost()) return chat.release(ids);
    s.on('close', () => { if (!s.writableFinished) chat.release(ids); });
    send(200, result);
  }

  function handle(q, s) {
    const send = (code, o) => { s.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); s.end(JSON.stringify(o)); };
    // Only pages and programs on this computer. This covers every route, /mcp included.
    const host = (q.headers.host || '').replace(/:\d+$/, ''), origin = q.headers.origin;
    if (!['localhost', '127.0.0.1'].includes(host) || (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) return send(403, { error: 'Only this computer may use the editor' });

    const url = q.url.split('?')[0];
    if (url === '/mcp') return void mcpNode(q, s);
    if (q.method === 'GET') {
      if (FILES[url]) {
        const [file, type] = FILES[url];
        s.writeHead(200, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store' });
        return s.end(fs.readFileSync(path.join(base, file)));
      }
      if (url === '/info') return send(200, { app: 'codegraph', root: realPath(store.root), source: store.source, version });
      if (url === '/chat') return send(200, chat.snapshot());
      if (url === '/rebuild') {
        try { return send(200, { rebuild: rebuild.read() }); } catch (e) { return send(500, { error: e.message }); }
      }
      if (url === '/graph') {
        try { return send(200, now()); } catch (e) { return send(500, { error: e.message }); }
      }
      if (url === '/events') {
        s.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        s.write('\n');
        subscribers.add(s);
        return q.on('close', () => subscribers.delete(s));
      }
    }
    if (q.method !== 'POST' || !/^application\/json/.test(q.headers['content-type'] || '')) return send(404, { error: 'Not found' });
    let body = '';
    q.on('data', d => { body += d; if (body.length > 5e7) q.destroy(); });
    q.on('end', () => {
      const refuse = e => send(400, { error: e.message });
      try {
        const data = JSON.parse(body || '{}');
        if (url === '/chat/wait') wait(q, s, data, send).catch(refuse);
        else post(url, data, send);
      } catch (e) { refuse(e); }
    });
  }

  const server = http.createServer(handle);
  const close = () => new Promise(done => {
    clearInterval(watch);
    chat.close();
    mcp.close().catch(() => {});
    server.close(() => done());
    server.closeAllConnections();
  });
  return { server, close };
}

const listen = (server, port) => new Promise((done, fail) => {
  const onError = e => { server.off('listening', onListening); fail(e); };
  const onListening = () => { server.off('error', onError); done(server.address().port); };
  server.once('error', onError);
  server.once('listening', onListening);
  server.listen(port, '127.0.0.1');
});

// Note which of a folder's graphs was opened last, for agents started in that folder.
function remember(store) {
  if (!store.exists()) return;
  try {
    const dir = stateDir(store.root), ignore = path.join(dir, '.gitignore');
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
    fs.writeFileSync(path.join(dir, 'last'), store.name + '\n');
  } catch { /* a folder that can't be written to just has no last graph */ }
}

// Start the editor, or find the one already running for this graph. Takes a store, or a folder and `source`.
// `port` is what the person asked for (undefined: try the default and the next ones).
async function startEditor(folder, { source = '', port, basePort = DEFAULT_PORT } = {}) {
  const store = typeof folder === 'string' ? openStore(folder, source) : folder, explicit = port !== undefined;
  const ports = explicit ? [port] : Array.from({ length: EXTRA_PORTS + 1 }, (_, i) => basePort + i).filter(p => p < 65536);

  const found = await Promise.all(ports.map(p => (p ? probe(p) : null)));
  const i = found.findIndex(info => info && typeof info.root === 'string' && sameFolder(info.root, store.root) && (info.source || '') === store.source);
  if (i >= 0) remember(store);
  if (i >= 0) return { url: `http://localhost:${ports[i]}`, reused: true, store };

  const editor = createEditor(store);
  for (const p of ports) {
    try {
      const actual = await listen(editor.server, p);
      remember(store);
      return { url: `http://localhost:${actual}`, reused: false, store, close: editor.close };
    } catch (e) {
      if (e.code !== 'EADDRINUSE') { await editor.close(); throw e; }
    }
  }
  await editor.close();
  throw new Error(explicit ? `Port ${port} is in use. Try --port ${port + 1}, or leave out --port` : `Ports ${ports[0]} to ${ports.at(-1)} are all in use. Choose one with --port`);
}

module.exports = { startEditor, createEditor, probe, DEFAULT_PORT };
