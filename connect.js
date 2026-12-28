// Register the MCP server with a client: run the client's own command, or merge into its config file.
const fs = require('fs'), path = require('path'), os = require('os'), { spawnSync } = require('child_process');
const { CG } = require('./project.js');

function findOnPath(name, env = process.env) {
  const win = process.platform === 'win32';
  const extensions = win ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of (env.PATH || env.Path || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of extensions) {
      const file = path.resolve(dir, name + ext);
      try {
        if (!fs.statSync(file).isFile()) continue;
        if (!win) fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch { /* not here */ }
    }
  }
  return null;
}

// Prefer the `node` on PATH when it is this same program: a versioned install path breaks on upgrade.
function nodePath() {
  const onPath = findOnPath('node');
  try { if (onPath && fs.realpathSync(onPath) === fs.realpathSync(process.execPath)) return onPath; } catch { /* fall through */ }
  return process.execPath;
}

// How a client should start the server. Desktop apps have a short PATH, so pass the parsers' full paths.
function launcher({ root, apply }) {
  const env = {};
  for (const { command: c } of CG.langIds().map(l => CG.lang(l).reader).filter(Boolean)) {
    const found = process.env[c.env] || findOnPath(c.program) || (process.platform === 'win32' && c.windows ? findOnPath(c.windows) : null);
    if (found) env[c.env] = found;
  }
  const args = [path.join(__dirname, 'cli.js'), 'mcp', ...(root ? [root] : []), ...(apply ? ['--apply'] : [])];
  return { command: nodePath(), args, env };
}

// ---------- clients that have a command ----------
const pairs = (flag, env) => Object.entries(env).flatMap(([k, v]) => [flag, `${k}=${v}`]);
const COMMANDS = {
  claude: (name, l) => ['mcp', 'add', '--scope', 'user', name, ...pairs('-e', l.env), '--', l.command, ...l.args],
  codex: (name, l) => ['mcp', 'add', name, ...pairs('--env', l.env), '--', l.command, ...l.args],
  // -e goes before --scope so it can never take the name as another value.
  // A server flag such as --apply has to follow `--`, or gemini would read it itself.
  gemini: (name, l) => ['mcp', 'add', ...pairs('-e', l.env), '--scope', 'user', name, l.command, ...(l.args.some(a => a.startsWith('-')) ? ['--'] : []), ...l.args]
};

const quote = a => /^[\w\-./=:@\\]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`;

function runCommand(client, name, l, print) {
  const args = COMMANDS[client](name, l), shown = [client, ...args].map(quote).join(' ');
  if (print) return console.log(`Would run:\n  ${shown}`);
  const bin = findOnPath(client);
  if (!bin) throw new Error(`${client} isn’t installed (it isn’t on your PATH). Once it is, run:\n  ${shown}`);
  if (/\.(cmd|bat)$/i.test(bin)) throw new Error(`Run this yourself:\n  ${[client, ...args].map(a => /\s/.test(a) ? `"${a}"` : a).join(' ')}`);
  const r = spawnSync(bin, args, { stdio: 'inherit' });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${client} didn’t register the server. If “${name}” is already there, remove it with \`${client} mcp remove ${name}\` and try again`);
  console.log(`Registered “${name}” with ${client}.`);
}

// ---------- clients that have a config file ----------
const plainEntry = l => ({ command: l.command, args: l.args, env: l.env });
const FILES = {
  opencode: {
    label: 'OpenCode', key: 'mcp',
    file() {
      const dir = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'opencode');
      const json = path.join(dir, 'opencode.json'), jsonc = path.join(dir, 'opencode.jsonc');
      return !fs.existsSync(json) && fs.existsSync(jsonc) ? jsonc : json;
    },
    entry: l => ({ type: 'local', command: [l.command, ...l.args], environment: l.env, enabled: true })
  },
  cursor: { label: 'Cursor', key: 'mcpServers', file: () => path.join(os.homedir(), '.cursor', 'mcp.json'), entry: plainEntry },
  lmstudio: { label: 'LM Studio', key: 'mcpServers', file: () => path.join(os.homedir(), '.lmstudio', 'mcp.json'), entry: plainEntry },
  'claude-desktop': {
    label: 'Claude Desktop', key: 'mcpServers',
    file() {
      const base = process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support')
        : process.platform === 'win32' ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
          : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
      return path.join(base, 'Claude', 'claude_desktop_config.json');
    },
    entry: plainEntry
  }
};

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// The file a link points to, even if that file doesn't exist yet.
function followLinks(file) {
  for (let i = 0; i < 40; i++) {
    let stat;
    try { stat = fs.lstatSync(file); } catch { return file; }
    if (!stat.isSymbolicLink()) return file;
    file = path.resolve(fs.realpathSync(path.dirname(file)), fs.readlinkSync(file));
  }
  throw new Error(`Too many links at ${file}`);
}

function writeWithMode(file, text, mode) {
  fs.writeFileSync(file, text, mode === undefined ? {} : { mode });
  if (mode !== undefined) fs.chmodSync(file, mode);
}

// Add our entry and keep everything else. Error messages never include the file's contents.
function mergeConfig(file, key, name, entry) {
  const target = followLinks(file);
  let text = null, mode;
  if (fs.existsSync(target)) {
    text = fs.readFileSync(target, 'utf8');
    mode = fs.statSync(target).mode & 0o777;
  }
  let config = {};
  if (text !== null && text.trim()) {
    try { config = JSON.parse(text); } catch { return 'unreadable'; }
  }
  if (!isObject(config) || (config[key] !== undefined && !isObject(config[key]))) return 'unreadable';
  if (JSON.stringify(config[key]?.[name]) === JSON.stringify(entry)) return 'unchanged';
  config[key] = { ...config[key], [name]: entry };

  if (text !== null) writeWithMode(file + '.bak-codegraph', text, mode);
  const indent = /^([ \t]+)/m.exec(text || '')?.[1] || 2;
  const tmp = `${target}.${process.pid}.codegraph.tmp`;
  try {
    writeWithMode(tmp, JSON.stringify(config, null, indent) + '\n', mode);
    fs.renameSync(tmp, target);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return text === null ? 'created' : 'updated';
}

function editConfig(client, name, l, print) {
  const c = FILES[client], file = c.file(), entry = c.entry(l);
  const snippet = JSON.stringify({ [c.key]: { [name]: entry } }, null, 2);
  if (print) return console.log(`Would add this to ${file}:\n${snippet}`);
  if (!fs.existsSync(path.dirname(file))) throw new Error(`${c.label} doesn’t seem to be installed (there’s no ${path.dirname(file)}). Nothing was written`);
  const result = mergeConfig(file, c.key, name, entry);
  if (result === 'unreadable') throw new Error(`${file} isn’t plain JSON that can be merged safely (comments or trailing commas?), so it was left alone. Add this to it yourself:\n${snippet}`);
  if (result === 'unchanged') return console.log(`${c.label} already has this in ${file}.`);
  console.log(`${result === 'created' ? 'Created' : 'Updated'} ${file}.${result === 'updated' ? ` The old file is at ${file}.bak-codegraph.` : ''}\nRestart ${c.label} to pick it up.`);
}

// ---------- the command ----------
const NAMES = [...Object.keys(COMMANDS), ...Object.keys(FILES)];

function usage({ root, apply, name }) {
  const l = launcher({ root, apply });
  console.log(`codegraph connect <client> [--root <folder>] [--name codegraph] [--apply] [--print]

Clients: ${NAMES.join(', ')}

  --root    always work on this folder (otherwise the server follows the client’s current project)
  --apply   let the model change the graph directly instead of proposing
  --print   show what would be done, and do nothing

Any other MCP client that runs a local program:
${JSON.stringify({ mcpServers: { [name]: plainEntry(l) } }, null, 2)}

Any client that connects to a URL: run \`codegraph\` in the project folder, then use
  http://localhost:4177/mcp    (use the port it prints)`);
}

function connect(client, { root, apply = false, print = false, name = 'codegraph' } = {}) {
  if (!/^[A-Za-z0-9_][\w-]*$/.test(name)) throw new Error('--name may only use letters, digits, - and _');
  if (root !== undefined) {
    root = path.resolve(root);
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`There’s no folder at ${root}`);
  }
  if (!client) return usage({ root, apply, name });
  if (!NAMES.includes(client)) throw new Error(`Unknown client “${client}”. Choose from: ${NAMES.join(', ')}`);
  const l = launcher({ root, apply });
  if (COMMANDS[client]) return runCommand(client, name, l, print);
  editConfig(client, name, l, print);
}

module.exports = { connect, mergeConfig, findOnPath, nodePath, launcher };
