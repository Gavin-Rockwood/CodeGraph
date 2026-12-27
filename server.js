// The local editor: a web server for one project folder, which also serves MCP at /mcp.
const fs = require('fs'), path = require('path'), http = require('http'), crypto = require('crypto');
const { createMcpHandler } = require('@modelcontextprotocol/server');
const { toNodeHandler } = require('@modelcontextprotocol/node');
const { CG, openStore, sameFolder, realPath } = require('./store.js');
const { buildServer, createState } = require('./mcp.js');
const { version } = require('./package.json');

const DEFAULT_PORT = 4177, EXTRA_PORTS = 20;
const FILES = {
  '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'],
  '/core.js': ['core.js', 'text/javascript'], '/gen.js': ['gen.js', 'text/javascript'],
  '/views.js': ['views.js', 'text/javascript'], '/app.js': ['app.js', 'text/javascript']
};

function createEditor(store) {
  const base = fs.existsSync(path.join(__dirname, 'index.html')) ? __dirname : path.join(__dirname, '..');
  const now = () => {
    const text = fs.readFileSync(store.file, 'utf8');
    return { rev: crypto.createHash('sha1').update(text).digest('hex').slice(0, 12), graph: JSON.parse(text) };
  };
  const subscribers = new Set();
  let last = '';
  try { last = now().rev; } catch { /* reported when the page asks */ }
  const announce = () => subscribers.forEach(s => s.write(`data: ${last}\n\n`));

  // Tell open pages when something else (an agent, a command) changes the graph.
  const watch = setInterval(() => {
    try { const rev = now().rev; if (rev !== last) { last = rev; announce(); } } catch { /* mid-write */ }
  }, 500);

  const state = createState({ root: store.root, pinned: true, apply: false });
  const mcp = createMcpHandler(() => buildServer(state));
  const mcpNode = toNodeHandler(mcp);

  function post(url, body, send) {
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
    send(404, { error: 'Not found' });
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
      if (url === '/info') return send(200, { app: 'codegraph', root: realPath(store.root), version });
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
      try { post(url, JSON.parse(body || '{}'), send); } catch (e) { send(400, { error: e.message }); }
    });
  }

  const server = http.createServer(handle);
  const close = () => new Promise(done => {
    clearInterval(watch);
    mcp.close().catch(() => {});
    server.close(() => done());
    server.closeAllConnections();
  });
  return { server, close };
}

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

const listen = (server, port) => new Promise((done, fail) => {
  const onError = e => { server.off('listening', onListening); fail(e); };
  const onListening = () => { server.off('error', onError); done(server.address().port); };
  server.once('error', onError);
  server.once('listening', onListening);
  server.listen(port, '127.0.0.1');
});

// Start the editor, or find the one already running for this folder.
// `port` is what the person asked for (undefined: try the default and the next ones).
async function startEditor(folder, { port, basePort = DEFAULT_PORT } = {}) {
  const store = openStore(folder), explicit = port !== undefined;
  const ports = explicit ? [port] : Array.from({ length: EXTRA_PORTS + 1 }, (_, i) => basePort + i).filter(p => p < 65536);

  const found = await Promise.all(ports.map(p => (p ? probe(p) : null)));
  const i = found.findIndex(info => info && typeof info.root === 'string' && sameFolder(info.root, store.root));
  if (i >= 0) return { url: `http://localhost:${ports[i]}`, reused: true, store };

  const editor = createEditor(store);
  for (const p of ports) {
    try {
      const actual = await listen(editor.server, p);
      return { url: `http://localhost:${actual}`, reused: false, store, close: editor.close };
    } catch (e) {
      if (e.code !== 'EADDRINUSE') { await editor.close(); throw e; }
    }
  }
  await editor.close();
  throw new Error(explicit ? `Port ${port} is in use. Try --port ${port + 1}, or leave out --port` : `Ports ${ports[0]} to ${ports.at(-1)} are all in use. Choose one with --port`);
}

module.exports = { startEditor, createEditor, probe, DEFAULT_PORT };
