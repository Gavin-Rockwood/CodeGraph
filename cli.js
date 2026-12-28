#!/usr/bin/env node
// codegraph: design a codebase as a graph, and keep the graph and the code in step.
// This file only reads the command line. The work is in store.js, server.js, mcp.js and connect.js.
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const { CG } = require('./project.js');
const LANGS = CG.langIds(), LANG_OPTION = `[--lang ${LANGS.join('|')}]`;

const HELP = `codegraph [folder]               open the editor on a codebase, making graph.json if needed
codegraph <command> [folder]     (the folder defaults to the current one)

A folder inside the project you are in, such as \`codegraph src\`, is graphed on its own:
only its code, in codegraph_src.json in the project folder.

  open [--blank] ${LANG_OPTION} [--port n] [--no-open]
                               the same as plain \`codegraph\`
  ${`init ${LANG_OPTION}`.padEnd(28)} start an empty graph.json
  import [--force]             build graph.json from existing ${CG.orList(LANGS.map(l => CG.lang(l).label))} code
  serve [--port 4177]          open the editor without starting a browser
  sync [--dry-run]             write code from the graph, keeping finished function bodies
  check                        fail if the code has drifted from the graph
  review                       list structural problems worth simplifying
  problems                     list problems in the graph itself
  listen [--timeout seconds]   wait for a message in the editor's chat, print it and exit
  mcp [--apply]                agent server on stdin/stdout. Changes arrive as proposals unless --apply is given
  connect [client]             set the agent server up in Claude Code, Codex, Gemini CLI, Cursor and others`;

const SWITCHES = ['force', 'dry-run', 'apply', 'blank', 'no-open', 'print', 'help'];
const VALUES = ['port', 'lang', 'root', 'name', 'timeout'];
const LAUNCH = ['port', 'lang', 'blank', 'no-open', 'name'];
const ALLOWED = {
  open: LAUNCH, serve: ['port', 'lang', 'no-open', 'name'], init: ['lang', 'name'], import: ['force', 'name'],
  sync: ['dry-run'], check: [], review: [], problems: [], mcp: ['apply'], listen: ['timeout'], connect: ['root', 'print', 'apply', 'name'], help: []
};

function parse(argv) {
  const words = [], options = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { words.push(...argv.slice(i + 1)); break; }
    if (a === '-h') { options.help = true; continue; }
    if (!a.startsWith('-') || a === '-') { words.push(a); continue; }
    const [, name, inline] = /^--([^=]+)(?:=(.*))?$/.exec(a) || [];
    if (SWITCHES.includes(name) && inline === undefined) options[name] = true;
    else if (VALUES.includes(name)) {
      const value = inline ?? argv[++i];
      if (value === undefined || value === '' || (inline === undefined && value.startsWith('--'))) throw new Error(`--${name} needs a value`);
      options[name] = value;
    } else throw new Error(`Unknown option ${a}. Run \`codegraph help\``);
  }
  if (options.lang !== undefined && !LANGS.includes(options.lang)) throw new Error(`--lang must be ${CG.orList(LANGS)}`);
  if (options.port !== undefined) {
    if (!/^\d+$/.test(options.port) || +options.port > 65535) throw new Error('--port must be a number from 0 to 65535');
    options.port = +options.port;
  }
  if (options.timeout !== undefined) {
    if (!/^\d+(\.\d+)?$/.test(options.timeout)) throw new Error('--timeout must be a number of seconds');
    options.timeout = +options.timeout;
  }
  return { words, options };
}

const list = (title, items) => { if (items.length) console.log(`${title}\n${items.map(x => '  ' + x).join('\n')}`); };
const storeFor = (folder, options) => require('./store.js').chooseStore(folder, options);
// The same for a command that needs the graph to be there: with only graphs of parts, say which.
function graphFor(folder, command) {
  const { graphsIn, shellName } = require('./store.js'), store = storeFor(folder);
  const parts = store.exists() || store.source ? [] : graphsIn(store.root).filter(Boolean);
  if (!parts.length) return store;
  const run = parts.map(s => `\`codegraph ${command} ${shellName(path.relative(process.cwd(), path.join(store.root, s)) || '.')}\``);
  throw new Error(`There’s no graph.json in ${store.root}. Run \`init\` or \`import\` first\nThere are graphs of parts of it: try ${run.join(' or ')}`);
}
// Said when a folder's graph is made beside one the folder already had.
function leftAlone(store) {
  const { shellName } = require('./store.js'), s = store.source;
  if (store.ownGraph()) console.log(`${s} has a graph.json of its own, it was left alone, and \`cd ${shellName(s)} && codegraph\` still opens it.`);
}

function openBrowser(url) {
  const [command, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch { /* the URL has been printed */ }
}

async function runEditor(store, options, browser) {
  const { startEditor, DEFAULT_PORT } = require('./server.js');
  const { url, reused } = await startEditor(store, { port: options.port, basePort: +process.env.CODEGRAPH_PORT || DEFAULT_PORT });
  if (reused) console.log(`The editor for this ${store.source ? 'graph' : 'folder'} is already running.\nOpen ${url}`);
  else console.log(`Editing ${store.file}\nOpen ${url}   (Ctrl-C to stop)\nAgents can also connect over MCP at ${url}/mcp`);
  if (browser) openBrowser(url);
}

// Plain `codegraph`: open this codebase, creating its graph first if it has none.
async function launch(folder, options) {
  const store = storeFor(folder, { own: !!options.blank });
  if (store.exists()) {
    if (options.blank) throw new Error(`${store.file} already exists, so --blank did nothing. Move it away first if you want an empty graph`);
    store.load();   // fail here, not in the page, if the file is broken
  } else {
    require('./store.js').assertCreatable(store.root);
    let fromCode;
    // the graph of one folder is never blank, so there is nothing to fall back on
    try { fromCode = !options.blank && (!!store.source || store.hasSource()); if (fromCode) fromCode = store.createFromCode({ name: options.name }); }
    catch (e) { if (store.source) throw e; throw new Error(`Couldn’t import the code in ${store.root}: ${e.message}\nTo start with an empty graph instead, run \`codegraph --blank\``); }
    if (fromCode) {
      console.log(`Created ${store.name} from the code: ${fromCode.counts}`);
      list('Warnings:', fromCode.warnings);
      leftAlone(store);
      if (options.lang) console.log('--lang was ignored: the language comes from the code.');
    } else {
      store.createBlank({ language: options.lang, name: options.name });
      console.log('Created an empty graph.json.');
    }
  }
  await runEditor(store, options, !options['no-open']);
}

function agentServer(folder, options) {
  console.log = console.error;   // stdout carries only the protocol
  const { serveStdio } = require('@modelcontextprotocol/server/stdio');
  const { buildServer, createState, resolveRoot } = require('./mcp.js');
  const walked = !(folder || process.env.CODEGRAPH_ROOT || process.env.CLAUDE_PROJECT_DIR);
  const state = createState({ root: resolveRoot(folder), pinned: !!folder, apply: !!options.apply, walked });
  serveStdio(() => buildServer(state), { onerror: e => console.error(e.message) });
  console.error(`codegraph MCP server for ${state.root}`);
}

// Wait for a chat message, for agents that are woken when a background command exits.
async function listen(folder, options) {
  const { resolveRoot, createState, storeOf, chatText } = require('./mcp.js');
  // the same lookup an agent uses
  const store = storeOf(createState({ root: resolveRoot(folder), walked: !(folder || process.env.CODEGRAPH_ROOT || process.env.CLAUDE_PROJECT_DIR) }));
  const { root, source } = store, chat = await require('./chat.js').findChat(root, source);
  const end = options.timeout === undefined ? Infinity : Date.now() + options.timeout * 1000;
  for (;;) {
    // Short polls, so a message another agent left unanswered is picked up again.
    const result = await chat.wait({ seconds: Math.max(0, Math.min(60, (end - Date.now()) / 1000)), stay: true });
    if (result.messages.length) return console.log(chatText(root, result, source));
    if (Date.now() >= end) return console.log('No message yet. Run `codegraph listen` again to keep listening.');
  }
}

const commands = {
  listen,
  open: (folder, options) => {
    if (folder && !isFolder(folder)) throw new Error(`There’s no folder at ${path.resolve(folder)}`);
    return launch(folder, options);
  },
  init(folder, options) {
    const store = storeFor(folder, { own: true });
    store.createBlank({ language: options.lang, name: options.name });
    console.log(`Created ${store.file}`);
  },
  import(folder, options) {
    const store = storeFor(folder), { warnings, counts } = store.createFromCode({ force: options.force, name: options.name });
    console.log(counts);
    list('Warnings:', warnings);
    leftAlone(store);
  },
  async serve(folder, options) {
    const store = storeFor(folder);
    if (store.source && store.exists()) store.load();
    else if (store.source) {
      const { warnings, counts } = store.createFromCode({ name: options.name });
      console.log(`Created ${store.name} from the code: ${counts}`);
      list('Warnings:', warnings);
      leftAlone(store);
    } else if (!store.exists()) store.createBlank({ language: options.lang, name: options.name });
    await runEditor(store, options, false);
  },
  sync(folder, options) {
    const { log } = graphFor(folder, 'sync').syncAndRecord(!!options['dry-run']);
    console.log(log.length ? log.join('\n') : 'Code already matches the graph.');
  },
  check(folder) {
    const r = graphFor(folder, 'check').checkAndRecord();
    list('Drift:', r.errors);
    list('Unfinished:', r.notes);
    console.log(`${r.done} of ${r.total} functions implemented. ${r.errors.length ? r.errors.length + ' differences from the graph.' : 'Code matches the graph.'}`);
    if (r.errors.length) process.exitCode = 1;
  },
  review(folder) {
    const { CG } = require('./store.js'), found = CG.review(graphFor(folder, 'review').load());
    if (!found.length) return console.log('Nothing stands out.');
    for (const kind of new Set(found.map(r => r.kind))) list(kind + ':', found.filter(r => r.kind === kind).map(r => r.msg));
  },
  problems(folder) {
    const { CG } = require('./store.js'), found = CG.validate(graphFor(folder, 'problems').load());
    const level = l => found.filter(p => p.level === l).map(p => p.msg);
    list('Problems:', level('error'));
    list('Unfinished:', level('note'));
    list('Already in the imported code:', level('known'));
    if (!found.length) console.log('No problems.');
  },
  mcp: agentServer,
  connect: (client, options) => require('./connect.js').connect(client, options),
  help: () => console.log(HELP)
};

const isFolder = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

async function main(argv) {
  const { words, options } = parse(argv);
  if (options.help) return console.log(HELP);
  const named = Object.hasOwn(commands, words[0] ?? '');
  const command = named ? words[0] : 'open', rest = named ? words.slice(1) : words;
  if (!named && rest.length && !isFolder(rest[0])) throw new Error(`“${rest[0]}” isn’t a command or a folder here.\n\n${HELP}`);
  if (rest.length > 1) throw new Error(`Too many arguments: ${rest.slice(1).join(' ')}`);
  const bad = Object.keys(options).find(o => !ALLOWED[command].includes(o));
  if (bad) throw new Error(`--${bad} doesn’t apply to ${named ? `\`codegraph ${command}\`` : 'plain `codegraph`'}`);
  await commands[command](rest[0], options);
}

main(process.argv.slice(2)).catch(e => {
  console.error(e.code === 'MODULE_NOT_FOUND' && e.message.includes('@modelcontextprotocol') ? `Run \`npm install\` in ${__dirname} first` : e.message);
  process.exitCode = 1;
});
