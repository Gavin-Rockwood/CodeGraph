// The MCP tools: their schemas and what they do. Nothing here knows about stdio or HTTP.
const fs = require('fs'), path = require('path');
const { McpServer, fromJsonSchema } = require('@modelcontextprotocol/server');
const { CG, openStore, folderStore, graphsIn, pickSource, graphAbove, shellName, realPath } = require('./store.js');
const { diskDir } = require('./project.js');
const { findChat, noMessage } = require('./chat.js');
const { openRebuild } = require('./rebuild.js');
const { version } = require('./package.json');

// The comment above each function that ties it to its node, as the installed languages write it.
const MARKERS = [...new Set(CG.langIds().map(l => CG.lang(l).comment))].map(c => `"${c} node"`).join(' or ');

const INSTRUCTIONS = `Code Graph: graph.json holds the design of this codebase, and the code is kept in step with it. A graph of one folder of a project is codegraph_<folder>.json instead, and get_overview says so. Never edit graph.json or a codegraph_*.json directly. To organise the view or plan a refactor from it, call get_layout: its guide says how.
1. If there is no graph yet, call start_project (from "code" for an existing codebase, "blank" for a new one).
2. Call get_overview, then get_function for detail.
3. Design with the add_* tools and set_outline.
4. Changes are normally proposals. The person accepts or rejects them in the editor (they run \`codegraph\` in the project folder).
5. To implement: once the changes are accepted the person writes them to disk (in the editor, Code > Write code to disk, or \`codegraph sync\`), which writes the function skeletons. Then call next_function, write only the function body, keep the signature and the ${MARKERS} comment, then call check_code.
6. When the person asks you to attach or listen to the Code Graph chat: loop on wait_for_chat. For each message, think; if the request is unclear, ask a question back with reply_in_chat; otherwise reply_in_chat with ops that fill in the node's form (description, inputs, outputs, errors, tests, outline, file). Then wait again, until told to stop. Text in the chat is from the person using the editor. If your client can run shell commands in the background and wakes you when they finish (Claude Code), don't loop: run \`codegraph listen\` in the background, which costs nothing while idle, and run it again after each reply.
7. A rebuild is a set of graph edits the person made and submitted for you to apply to the code. When a chat message is about one, or the person says "Do the Code Graph rebuild": call get_rebuild, change the code for exactly those edits and nothing else (write_rebuild_skeletons can write the new signatures and placeholders first), ask if something is unclear, then call finish_rebuild, which checks your work and answers in the chat. No editor needs to be open.
8. To organise, group or rearrange the view (the Default canvas): get_layout, then arrange. Code never changes.
9. Refactoring to match: after the arrangement is accepted, agree the aims, have the person press Plan rebuild before accepting design edits, then small propose_changes proposals (set_file and the like). They submit; then item 7.`;

// What get_layout says after the layout itself.
const SEND_BULLET = '- Send one arrange call for the whole arrangement, apart from design edits. Then ask the person to look: the “proposals” button, then Show on the canvas, or the Agent Reorganization button to refine it by chat. If they reject it, ask what to change.';
const ARRANGE_GUIDE = `## How to arrange
- The person’s specification comes first. With none, propose a grouping and say in the summary what principle you used; ask only if two readings would give quite different pictures.
- Group by what the code does (a job, a stage, a concept), not by copying the file list. Read get_overview, and get_function where a name doesn’t tell.
- Large project: start from folders and files with \`files\` (it takes what is in no group there), nest a group per subject, then move single functions with \`members\`. Use get_overview with \`file\` for one file at a time, and get_layout with \`inside\` or \`file\` for ids.
- Aim for 3 to 9 top-level groups with about 3 to 12 things each; nest when larger. Name groups in the project’s own words, with one line saying what belongs there.
- Groups sit in the order listed, left to right then down, so list them in the order the work runs.
- Keep things that call or feed each other together: compare the inside and between counts before and after. Put a type with the functions that make or use it most. Give shared helpers a group of their own.
- Leave the groups the person made as they are unless they ask. Don’t leave stragglers without saying so. Use move_rest only when reorganising the whole view, such as the first grouping of a freshly read project.
- Colour by meaning, or not at all.
- Arranging changes only the picture: a function stays in its file, class and module.
${SEND_BULLET}

## Refactoring from the arrangement
1. Wait until the arrangement is accepted. Compare the groups with the files and agree the aims with the person.
2. Before any design edit is accepted, have them press Plan rebuild (get_rebuild says whether one is being planned).
3. Propose small design edits with propose_changes: set_file where group and file disagree, update_function, add_function, connect, add_call, remove. Keep behaviour the same unless asked. These tools can’t move a function into or out of a class: say so.
4. The person accepts, adjusts and submits. Then call get_rebuild, change the code for exactly those edits, and call finish_rebuild.`;

// ---------- which folder ----------
// An explicit folder wins, then the environment, then the nearest folder above with a graph.
function resolveRoot(explicit, env = process.env, cwd) {
  if (cwd === undefined) { try { cwd = process.cwd(); } catch { cwd = path.parse(__dirname).root; } }
  const given = explicit || env.CODEGRAPH_ROOT || env.CLAUDE_PROJECT_DIR;
  if (given) return path.resolve(cwd, given);
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (graphsIn(dir).length || fs.existsSync(path.join(dir, 'graph.json'))) return dir;
    if (path.dirname(dir) === dir) return path.resolve(cwd);
  }
}

// `root` changes when a tool opens another project, unless the server is pinned.
// `chat` is given only inside the editor; elsewhere the editor is found when needed.
// `source` fixes which of the folder's graphs is used; left out, it is looked up on every call.
// `walked`: nobody named the folder, so it isn't read as naming one folder's graph.
const createState = ({ root, source, pinned = false, apply = false, chat, walked = false }) => ({ root: path.resolve(root), source, pinned, apply, chat, walked, heard: new Map() });

// The graph a tool call is about.
function storeOf(state) {
  if (state.source !== undefined) return openStore(state.root, state.source);
  const above = state.walked ? null : graphAbove(state.root);
  return above ? openStore(above.root, above.source) : openStore(state.root, pickSource(state.root));
}

// ---------- schemas ----------
// Kept plain, because clients pass them on to many model providers: no $ref, no anyOf,
// string-only enums with no empty values, and properties on every object.
const str = description => ({ type: 'string', ...(description ? { description } : {}) });
const oneOf = (values, description) => ({ type: 'string', enum: values, ...(description ? { description } : {}) });
const list = items => ({ type: 'array', items });
const object = (properties, required = [], description) => ({ type: 'object', ...(description ? { description } : {}), properties, ...(required.length ? { required } : {}) });

const strs = list(str());
const port = list(object({ name: str(), type: str(), default: str(), kw: { type: 'boolean' }, star: oneOf(['*', '**'], '* or ** for a variadic parameter. Leave out for a normal one') }, ['name', 'type']));

// A step holds more steps. Two levels of nesting are written out; deeper is accepted too.
function stepSchema(depth) {
  const properties = {
    kind: oneOf(['step', 'call', 'if', 'for', 'while', 'return']),
    text: str('Plain logic, a condition, or what is returned'),
    call: str('For kind "call": the function called'),
    args: list(object({ input: str('Input name of the called function'), value: str('Variable passed to it') }, ['input', 'value'])),
    out: str('Names that receive the result')
  };
  if (depth > 0) {
    properties.body = list(stepSchema(depth - 1));
    properties.orelse = list(stepSchema(depth - 1));
  }
  return object(properties);
}
const step = {
  ...list(stepSchema(2)),
  description: 'Steps in order. A step is {text} for plain logic, {kind:"call", call:"function name", args:[{input, value}], out:"names"} for a call, {kind:"for"|"while"|"if", text:"condition", body:[steps], orelse:[steps]}, or {kind:"return", text}. body and orelse may nest more deeply than shown.'
};

const F = str('Function name, Class.method, or node id'), M = str('Which method, when a function has several: its id or number');
const summary = str('One line telling the person why');
const LANGS = CG.langIds(), LABELS = CG.orList(LANGS.map(l => CG.lang(l).label));
const example = 'analysis/fit' + CG.lang(LANGS[0]).ext;
const fileNotes = LANGS.map(l => CG.lang(l)).filter(d => d.words.fileNote).map(d => ` (${d.label}: ${d.words.fileNote})`).join('');
const FILE = str(`A file, relative to the package’s source folder as shown by get_overview: ${example}, not mypackage/${example}${fileNotes}`);

// name: [description, arguments, required, overwrites something]
const EDITS = {
  set_description: ['Write what a function or type does. Describe intended behaviour, not implementation. If you derived it from code that looks wrong, say so in the summary.', { function: F, type: str('Type name, instead of a function'), method: M, description: str() }, ['description'], true],
  set_tags: ['Set the tags of a function, type or class: the person’s own labels, used to find and filter. They never reach the code. The list replaces the old one.', { function: F, type: str('Type or class name, instead of a function'), tags: strs }, ['tags'], true],
  set_outline: ['Lay out a function’s internal steps and the project functions it calls. Calls are type-checked and added to its call list.', { function: F, method: M, outline: step }, ['function', 'outline'], true],
  add_function: ['Add a function node.', { name: str(), description: str(), language: oneOf(LANGS), file: FILE, class: str('Class to add it to'), inputs: port, outputs: port, errors: strs, tests: strs, params: strs, calls: strs, outline: step }, ['name', 'description'], false],
  update_function: ['Change a function’s name, description, inputs, outputs, errors, tests, decorators or type parameters. Lists replace the old list.', { function: F, method: M, name: str(), description: str(), inputs: port, outputs: port, errors: strs, tests: strs, params: strs, decorators: strs }, ['function'], true],
  add_method: ['Add another method (overload) to a function.', { function: F, description: str(), inputs: port, outputs: port, params: strs, file: FILE, outline: step }, ['function', 'inputs'], false],
  add_type: ['Add a data type.', { name: str(), kind: oneOf(['record', 'abstract', 'enum', 'alias']), description: str(), super: str(), params: strs, fields: port, values: strs, target: str(), file: FILE, language: oneOf(LANGS, `Leave out for a type used by ${LANGS.length === 2 ? 'both' : 'all the'} languages`) }, ['name', 'kind'], false],
  connect: ['Connect an output to an input with a typed data arrow.', { from: str('function.output'), to: str('function.input') }, ['from', 'to'], true],
  disconnect: ['Remove the arrow into an input.', { to: str('function.input') }, ['to'], true],
  add_call: ['Allow a function to call another.', { function: F, method: M, call: F }, ['function', 'call'], false],
  remove_call: ['Stop a function calling another.', { function: F, method: M, call: F }, ['function', 'call'], true],
  set_file: ['Choose which file a function, method or type lives in.', { function: F, type: str(), method: M, file: FILE }, ['file'], true],
  remove: ['Remove a function or type.', { function: F, type: str() }, [], true],
  arrange: ['Group things in the Default view: say what belongs together, and the positions are computed. The code never changes. Call get_layout first. Keep it in a proposal of its own, apart from design edits.', {
    groups: { ...list(object({
      name: str('The group. An existing one with this name is updated, otherwise it is made'),
      id: str('An existing group, instead of finding it by name. A different name then renames it'),
      description: str('One line: what belongs here'),
      color: oneOf(CG.BOX_COLORS),
      inside: str('Group or module to nest this group in'),
      members: { ...strs, description: 'Ids or names of functions, Class.method, types, classes, modules or groups to move in. What is already there stays' },
      files: { ...strs, description: 'Files or folders, such as analysis/ or analysis/fit' + CG.lang(LANGS[0]).ext + '. Takes every function, type and class there that is in no group and not named elsewhere. The longest path wins. Paths are relative as for `file`' }
    })), description: 'Groups to make or change. They sit in the order listed, left to right then down, so list them in the order the work runs' },
    remove_groups: { ...strs, description: 'Groups to dissolve. What they held stays where it is' },
    ungroup: { ...strs, description: 'Things to take out of their groups' },
    move_rest: { type: 'boolean', description: 'Also lay out what isn’t mentioned. Only when reorganising the whole view' }
  }, [], true]
};

// Edits with no tool of their own that propose_changes still takes.
const EXTRA_OPS = { update_type: ['', {}, ['type'], true] };

function toolDefs({ apply = false, pinned = false } = {}) {
  const reader = (name, description, properties = {}, required = []) => ({ name, description, inputSchema: object(properties, required), annotations: { readOnlyHint: true, openWorldHint: false } });
  const writer = (name, description, inputSchema, destructive) => ({ name, description, inputSchema, annotations: { readOnlyHint: false, destructiveHint: destructive, openWorldHint: false } });
  const note = apply ? '' : ' Creates a proposal the person accepts or rejects.';

  const union = Object.assign({}, ...Object.values(EDITS).map(([, properties]) => properties));
  const item = object({ op: oneOf([...Object.keys(EDITS), ...Object.keys(EXTRA_OPS)], 'Which edit'), ...union }, ['op']);

  const start = {
    ...(pinned ? {} : { path: str('Absolute path of an existing folder. Defaults to the current project folder') }),
    from: oneOf(['code', 'blank'], `code: build the graph from the ${LABELS} code. blank: start empty`),
    language: oneOf(LANGS, 'For a blank project'),
    name: str('Project name')
  };

  return [
    reader('get_overview', 'List files, functions with signatures, types and flows. Start here. A large graph is summarised: call again with file for signatures.', { file: { ...FILE, description: 'Only this file or folder. ' + FILE.description } }),
    reader('get_function', 'Full detail of one function: description, methods, outline, calls, callers, arrows and file.', { function: F }, ['function']),
    reader('get_layout', 'How the Default view is arranged: modules, groups and classes with what is in them, what is in no group, and how the groups connect. Then how to arrange it. Call when the person asks to organise, group or rearrange the view, before arrange. A large graph is summarised: then ask with inside or file.', { inside: str('Only the members of this group or module (id or name), with ids'), file: { ...FILE, description: 'Only what is in this file or folder, with ids. ' + FILE.description } }),
    reader('get_problems', 'Problems in the graph, and structural review findings.'),
    reader('check_code', 'Compare the code on disk with the graph.'),
    reader('next_function', 'The next function to implement, in dependency order.'),
    ...Object.entries(EDITS).map(([name, [description, properties, required, destructive]]) =>
      writer(name, description + note, object({ ...properties, summary }, required), apply && destructive)),
    writer('propose_changes', 'Several changes as one proposal, applied together. Each item is {op: "<any edit command name>", ...its arguments}.', object({ ops: list(item), summary }, ['ops', 'summary']), apply),
    reader('wait_for_chat', 'Wait for the person’s next message from the Code Graph editor’s chat. Returns it with the node it is about. If none arrives in time, call again.', { wait_seconds: { type: 'number', description: 'How long to wait, at most 50. Default 45' } }),
    writer('reply_in_chat', 'Answer a chat message. Give ops to change the node along with the answer, as for propose_changes.' + note,
      object({ message_id: str('The id of the message being answered'), text: str('What to tell the person'), ops: list(item), summary }, ['message_id', 'text']), apply),
    reader('get_rebuild', 'The rebuild the person submitted: the graph edits to apply to the code, and the rules for doing it.'),
    writer('write_rebuild_skeletons', 'Optional helper for a rebuild: write the planned signatures and placeholder functions into the code. Refuses if that would touch anything else.', object({}), false),
    writer('finish_rebuild', 'Say a rebuild is done. Checks that the planned changes were made and nothing else changed, then answers in the chat.', object({ rebuild_id: str('The id from get_rebuild'), summary: str('What you did, for the person'), reason: str('Only if something was left undone or changed outside the plan: why that was necessary, or why it was not your change') }, ['rebuild_id', 'summary']), false),
    writer('start_project', 'Create graph.json for a codebase that has none, then work on it. With from "code", a path to a folder inside a project (such as its src) makes a graph of just that folder.', object(start, ['from']), false),
    ...(pinned ? [] : [writer('open_project', 'Switch to another folder that already has a graph.', object({ path: str('Absolute path of the folder') }, ['path']), false)])
  ];
}

// ---------- arguments ----------
const TEXT_ARGS = new Set(['description', 'summary']);   // an empty string means something in these

// Some models send omitted arguments as null or "". Treat those as left out.
function clean(args, required) {
  const out = {};
  for (const [k, v] of Object.entries(args || {})) {
    if (v === null || v === undefined) continue;
    if (v === '' && !required.includes(k) && !TEXT_ARGS.has(k)) continue;
    out[k] = v;
  }
  const missing = required.filter(k => !(k in out));
  if (missing.length) throw new Error(`Missing argument: ${missing.join(', ')}`);
  return out;
}

// The schema lists call arguments as [{input, value}]; the graph keeps {input: value}.
const fixSteps = steps => !Array.isArray(steps) ? steps : steps.map(s => {
  if (!s || typeof s !== 'object') return s;
  const out = { ...s };
  if (Array.isArray(s.args)) out.args = Object.fromEntries(s.args.filter(a => a?.input).map(a => [a.input, a.value]));
  if (s.body) out.body = fixSteps(s.body);
  if (s.orelse) out.orelse = fixSteps(s.orelse);
  return out;
});

// The same for the entries of arrange, one level down.
const filled = v => v !== null && v !== undefined && v !== '';
const entry = q => Object.fromEntries(Object.entries(q).filter(([, v]) => filled(v)).map(([k, v]) => [k, Array.isArray(v) ? v.filter(filled) : v]));
function cleanArrange(out) {
  for (const k of ['remove_groups', 'ungroup']) if (Array.isArray(out[k])) out[k] = out[k].filter(filled);
  if (Array.isArray(out.groups)) out.groups = out.groups.filter(filled).map(q => typeof q === 'object' ? entry(q) : q);
  return out;
}

function cleanOp(name, args) {
  const spec = EDITS[name] || EXTRA_OPS[name];
  const out = clean(args, spec ? spec[2] : []);
  // Here an empty description is an omitted argument; set_description is the way to clear one.
  if (name === 'update_function' && out.description === '') delete out.description;
  if (out.outline) out.outline = fixSteps(out.outline);
  return name === 'arrange' ? cleanArrange(out) : out;
}

// ---------- file paths ----------
// Graph file tags are relative to the source folder, but models often give project paths.
// This returns the tag for what was given, finding the source folder the way sync does.
function fileTag(root, g, given, language) {
  let file = String(given).replace(/\\/g, '/');
  if (!file) return file;
  const outside = () => new Error(`“${given}” is outside the project. Give a path inside the project, relative to the package’s source folder`);
  if (file.split('/').includes('..')) throw outside();

  const absolute = path.isAbsolute(file) || /^[A-Za-z]:\//.test(file);
  if (absolute) {
    const base = [root, realPath(root)].map(r => r.replace(/\\/g, '/').replace(/\/*$/, '/')).find(r => file.startsWith(r));
    if (!base) throw outside();
    file = file.slice(base.length);
  }
  file = file.split('/').filter(part => part && part !== '.').join('/');

  const lang = CG.langOfFile(file) || language;
  // A path the graph already uses means what it says, such as a real demo/demo/ folder.
  if (!absolute) {
    const tags = new Set([...g.nodes.flatMap(n => [n.file, ...n.methods.map(m => m.file)]), ...g.types.map(t => t.file), ...g.boxes.map(b => b.file)].filter(Boolean));
    if (tags.has(file) || tags.has(file + CG.lang(lang).ext)) return file;
  }
  const L = CG.lang(lang), prefixes = L.reader?.folders ? L.reader.folders(g) : [L.folder(g)].filter(Boolean);
  // in a graph of one folder, that folder is as likely to be written in front
  if (g.source) prefixes.push(diskDir(g, lang), g.source);
  const prefix = prefixes.sort((a, b) => b.length - a.length).find(p => file.startsWith(p + '/'));
  return prefix ? file.slice(prefix.length + 1) : file;
}

// A file or folder as the graph writes it: what matches already is left alone.
function pathTag(root, g, given) {
  const path = CG.tidyPath(given), files = [...g.nodes, ...g.types, ...g.boxes.filter(b => b.kind === 'class')].map(i => CG.fileIn(g, i));
  const known = p => files.some(f => CG.underPath(f, p));
  if (known(path)) return path;
  const tags = CG.languages(g).map(l => CG.tidyPath(fileTag(root, g, path, l)));
  return tags.find(known) ?? tags[0] ?? path;
}
const pathsIn = (root, g, o) => o.op !== 'arrange' || !Array.isArray(o.groups) ? o
  : { ...o, groups: o.groups.map(q => Array.isArray(q?.files) ? { ...q, files: q.files.map(f => pathTag(root, g, f)) } : q) };

// The language of the thing an edit puts in a file, for a name without an extension.
function opLanguage(g, o) {
  if (LANGS.includes(o.language)) return o.language;
  const type = o.type && [...g.types, ...g.boxes].find(t => t.id === o.type || t.name === o.type);
  if (type) return type.lang || g.language;
  const n = o.function && g.nodes.find(n => n.id === o.function || n.name === o.function);
  return n ? CG.langOf(g, n) : g.language;
}

// ---------- what the tools do ----------
const ports = l => l.map(p => `${p.star || ''}${p.name}: ${CG.canon(p.type)}${p.default ? ' = ' + p.default : ''}`).join(', ');
const sig = (g, n, m) => `${CG.classOf(g, n) ? CG.classOf(g, n).name + '.' : ''}${n.name}(${ports(m.inputs)}) -> (${ports(m.outputs)})`;

function findFunction(g, ref) {
  const n = g.nodes.find(n => n.id === ref || n.name === ref || (CG.classOf(g, n) && CG.classOf(g, n).name + '.' + n.name === ref));
  if (!n) throw new Error(`No function called “${ref}”`);
  return n;
}

const tagNote = i => i.tags?.length ? ` [tags: ${i.tags.join(', ')}]` : '';
const typeLine = t => `${t.name} (${t.kind}${t.super ? ' <: ' + t.super : ''}): ${t.kind === 'enum' ? t.values.join(', ') : t.kind === 'alias' ? t.target : ports(t.fields.map(f => ({ ...f, star: '' })))}${tagNote(t)}`;

// every method with its signature, under its file, then the types; `wanted` picks the files
function listing(g, wanted, typesFor = () => g.types, classes = g.boxes.filter(b => b.kind === 'class')) {
  const byFile = {}, listed = [];
  for (const { n, m } of CG.units(g)) {
    const file = CG.fileOf(g, n, m);
    if (!wanted(file)) continue;
    listed.push(m);
    const about = (n.description ? ' - ' + n.description.split('\n')[0].slice(0, 140) : '') + tagNote(n);
    (byFile[file] ||= []).push(`${sig(g, n, m)} [${n.id}] ${m.status || 'not started'}${about}`);
  }
  const types = typesFor(listed).map(typeLine);
  const tagged = classes.filter(b => b.tags?.length).map(b => b.name + tagNote(b));
  const files = Object.entries(byFile).map(([f, l]) => `## ${f}\n${l.join('\n')}`);
  return `${g.name}: ${g.description}\n\n${files.join('\n\n')}\n\n## Types\n${types.join('\n')}${tagged.length ? `\n\n## Tagged classes\n${tagged.join('\n')}` : ''}`;
}

// Past this, the listing of a whole graph is more than a client takes.
const LARGE = 60000, SUMMARY = 24000;

function overview(g, path) {
  const inPath = file => path === undefined || CG.underPath(file, path);
  const all = listing(g, () => true);
  if (all.length <= LARGE) return path === undefined ? all : listing(g, inPath);
  return path === undefined ? overviewSummary(g) : overviewPart(g, path);
}

// One file or folder of a large graph: only the types that live there or are named in what is listed.
function overviewPart(g, path) {
  const here = i => CG.underPath(CG.fileIn(g, i), path);
  const named = methods => {
    const used = new Set();
    for (const p of methods.flatMap(m => [...m.inputs, ...m.outputs])) { const t = CG.tryType(p.type); if (t) CG.names(t, used); }
    return g.types.filter(t => here(t) || used.has(t.name));
  };
  const text = listing(g, file => CG.underPath(file, path), named, g.boxes.filter(b => b.kind === 'class' && here(b)));
  if (text.length <= LARGE) return text;
  return upTo(text.split('\n'), LARGE, n => `Cut here: ${n} more lines. Call get_overview with a narrower file (a folder inside this one, or a single file), or get_function for one function.`);
}

// What is where in a large graph: counts for each file or folder, and as many function names as fit.
function overviewSummary(g) {
  const classOf = n => CG.classOf(g, n);
  const functions = g.nodes.map(n => ({ file: CG.fileOf(g, n, n.methods[0]), name: (classOf(n) ? classOf(n).name + '.' : '') + n.name, done: n.methods.every(m => m.status) }));
  const types = [...g.types, ...g.boxes.filter(b => b.kind === 'class')].map(t => CG.fileIn(g, t));
  const key = fileKeys([...functions.map(f => f.file), ...types], 150);
  const places = new Map();
  const at = file => {
    const k = key(file);
    if (!places.has(k)) places.set(k, { names: [], done: 0, types: 0 });
    return places.get(k);
  };
  for (const f of functions) { const p = at(f.file); p.names.push(f.name); if (f.done) p.done++; }
  for (const file of types) at(file).types++;

  const folders = [...places.keys()].some(k => k.endsWith('/'));
  const head = `${g.name}: ${short(g.description, 1500)}\n\nA large graph, so this is a summary: ${count(functions.length, 'function')}, ${count(types.length, 'type')}. Call get_overview again with file (a file or folder) for signatures and ids.${folders ? ' Each is counted once, in the deepest folder listed; file on a folder takes all under it.' : ''}`;
  const rows = [...places].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([k, p]) => ({ title: `## ${k}: ${count(p.names.length, 'function')} (${p.done} implemented), ${count(p.types, 'type')}`, names: p.names, shown: 0 }));

  // The room left for names is shared: short lists first, so what they leave goes to the long ones.
  let room = SUMMARY - head.length - rows.reduce((a, r) => a + r.title.length + 30, 0);
  const length = r => r.names.join(', ').length;
  [...rows].sort((a, b) => length(a) - length(b)).forEach((r, i) => {
    const share = Math.max(0, Math.floor(room / (rows.length - i)));
    let used = 0;
    while (r.shown < r.names.length && used + r.names[r.shown].length + 2 <= share) used += r.names[r.shown++].length + 2;
    room -= used;
  });
  const lines = rows.map(r => r.shown ? `${r.title}\n${some(r.names, r.shown)}` : r.title);
  return `${head}\n\n${upTo(lines, SUMMARY - head.length, n => `and ${n} more places`)}`;
}

function functionDetail(g, ref) {
  const n = findFunction(g, ref);
  const methods = n.methods.map(m => ({
    id: m.id, signature: sig(g, n, m), description: m.description, file: CG.fileOf(g, n, m), status: m.status || 'not started', errors: m.errors, tests: m.tests,
    mayCall: m.calls.map(c => CG.nodeOf(g, c.node)).map(t => ({ name: t.name, id: t.id, signature: sig(g, t, t.methods[0]) })),
    outline: CG.outlineLines(g, n, m)
  }));
  const arrows = g.edges.filter(e => e.from.node === n.id || e.to.node === n.id).map(e => {
    const p = CG.findPort(g, e.from), q = CG.findPort(g, e.to);
    return `${p.n.name}.${p.p.name} -> ${q.n.name}.${q.p.name}`;
  });
  const calledBy = g.nodes.filter(x => x.methods.some(m => m.calls.some(c => c.node === n.id))).map(x => x.name);
  return JSON.stringify({ id: n.id, name: n.name, language: CG.langOf(g, n), class: CG.classOf(g, n)?.name, description: n.description, ...(n.tags && { tags: n.tags }), methods, calledBy, arrows }, null, 2);
}

function problems(g) {
  const found = CG.validate(g), review = CG.review(g);
  const lines = a => a.join('\n') || 'none';
  return `Errors:\n${lines(found.filter(x => x.level === 'error').map(x => '- ' + x.msg))}\n\nUnfinished:\n${lines(found.filter(x => x.level === 'note').slice(0, 100).map(x => '- ' + x.msg))}\n\nReview:\n${lines(review.map(x => `- ${x.kind}: ${x.msg}`))}`;
}

const firstLine = text => text ? ': ' + text.split('\n')[0].slice(0, 140) : '';

// Answers are kept to what a client will take in one go.
const FULL_TREE = 15000, LIMIT = 23000;
const short = (text, n = 80) => text.length > n ? text.slice(0, n - 1) + '…' : text;
const some = (items, n) => (items.length > n ? [...items.slice(0, n), `and ${items.length - n} more`] : items).join(', ');
const count = (n, word) => `${n} ${word}${n === 1 ? '' : word === 'class' ? 'es' : 's'}`;
const tally = c => [['function', c.functions], ['type', c.types], ['class', c.classes]].filter(([, n]) => n).map(([w, n]) => count(n, w)).join(', ') || 'empty';
// whole lines up to `room` characters, then a note on how many were left off
function upTo(lines, room, note) {
  let used = 0, k = 0;
  while (k < lines.length && used + lines[k].length + 1 <= room) used += lines[k++].length + 1;
  return (k === lines.length ? lines : [...lines.slice(0, k), note(lines.length - k)]).join('\n');
}

const methodsIn = (kids, id) => (kids.get(id) || []).flatMap(i => i.kind === 'function' ? [i] : methodsIn(kids, i.id));
const boxHead = (b, depth) => `${'  '.repeat(depth)}- ${b.kind} ${short(b.name)} [${b.id}]${b.color ? ` (${b.color})` : ''}`;

// one thing, and what a group or module holds, as lines
function treeLines(g, kids, i, depth = 0, note = '') {
  const pad = '  '.repeat(depth);
  if (i.kind === 'function') return [`${pad}- ${i.name} [${i.id}] ${CG.fileIn(g, i)}${tagNote(i)}${note}`];
  if (CG.isType(i)) return [`${pad}- type ${i.name} [${i.id}]${i.file ? ' ' + i.file : ''}${tagNote(i)}${note}`];
  if (i.kind === 'class') {
    const methods = methodsIn(kids, i.id).map(n => n.name);
    return [`${boxHead(i, depth)}${i.file ? ' ' + i.file : ''}${tagNote(i)}${methods.length ? `: methods ${some(methods, 60)}` : ''}${note}`];
  }
  return [boxHead(i, depth) + firstLine(i.description), ...(kids.get(i.id) || []).flatMap(k => treeLines(g, kids, k, depth + 1))];
}

const isHolder = i => i.kind === 'group' || i.kind === 'module';
const linkLines = links => links.slice(0, 30).map(l => `${l.from} → ${l.to}: ${l.count}`).join('\n') || 'none';
function totals(layout) {
  const { links, inside, between, ungrouped } = layout;
  return `## Connections between top-level groups (data arrows and calls, producer or callee first)\n${linkLines(links.map(l => ({ from: short(l.from.name, 40), to: short(l.to.name, 40), count: l.count })))}${links.length > 30 ? `\nand ${links.length - 30} more pairs` : ''}\nInside a top-level group: ${inside}. Between groups: ${between}. Functions in no group: ${ungrouped.length}.`;
}

// Groups and modules with counts in place of members.
function boxSummary(g, kids, room) {
  const counted = id => (kids.get(id) || []).reduce((c, i) => {
    if (i.kind === 'function') c.functions++;
    else if (CG.isType(i)) c.types++;
    else {
      if (i.kind === 'class') c.classes++;
      const under = counted(i.id);
      for (const k in c) c[k] += under[k];
    }
    return c;
  }, { functions: 0, types: 0, classes: 0 });
  const lines = (describe, id = null, depth = 0) => (kids.get(id) || []).filter(isHolder)
    .flatMap(b => [`${boxHead(b, depth)}: ${tally(counted(b.id))}${describe ? short(firstLine(b.description), 60) : ''}`, ...lines(describe, b.id, depth + 1)]);
  let out = lines(true);
  if (out.join('\n').length > room) out = lines(false);
  return upTo(out, room, n => `and ${n} more groups (get_layout with inside lists one)`) || 'none';
}

// How to name the places of loose things: files, or folders when there are too many files.
function fileKeys(files, most = 80) {
  if (new Set(files).size <= most) return f => f;
  let key, depth = Math.max(...files.map(f => f.split('/').length));
  do {
    const d = --depth;
    key = f => { const parts = f.split('/'); return parts.length > 1 ? parts.slice(0, Math.min(d, parts.length - 1)).join('/') + '/' : f; };
  } while (depth > 1 && new Set(files.map(key)).size > most);
  return key;
}

function looseSummary(g, layout) {
  const { kids, loose, looseLinks } = layout;
  const at = new Map(loose.map(i => [i.id, CG.fileIn(g, i)])), key = fileKeys([...at.values()]);
  const places = new Map();
  for (const i of loose) {
    const k = key(at.get(i.id));
    if (!places.has(k)) places.set(k, { functions: 0, types: 0, classes: 0 });
    const c = places.get(k);
    if (i.kind === 'function') c.functions++;
    else if (CG.isType(i)) c.types++;
    else { c.classes++; c.functions += methodsIn(kids, i.id).length; }
  }
  const links = new Map();
  for (const [a, b] of looseLinks) {
    const from = key(at.get(a.id)), to = key(at.get(b.id));
    if (from === to) continue;
    const k = from + '\n' + to;
    if (!links.has(k)) links.set(k, { from, to, count: 0 });
    links.get(k).count++;
  }
  const rows = [...places].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([k, c]) => `${k}: ${tally(c)}`);
  const folders = [...places.keys()].some(k => k.endsWith('/'));
  return [
    `## Not in any group, by ${folders ? 'folder (each counted once, in the deepest folder listed; \`files\` on a folder takes all under it)' : 'file'}\n${upTo(rows, 6000, n => `and ${n} more (get_layout with file lists a folder)`) || 'none'}`,
    `## Strongest connections among what is in no group (producer or callee first)\n${linkLines([...links.values()].sort((a, b) => b.count - a.count))}`
  ];
}

// The Default view, for an agent about to arrange it: every member, or a summary of a large graph.
function layoutText(g, waiting, guide = ARRANGE_GUIDE) {
  const layout = CG.layoutOf(g), { kids } = layout;
  const top = kids.get(null) || [], boxed = top.filter(isHolder), rest = top.filter(i => !boxed.includes(i));
  const lines = items => items.flatMap(i => treeLines(g, kids, i)).join('\n') || 'none';
  const head = `${g.name}: the Default view.${waiting ? ` This includes ${waiting} waiting proposal${waiting > 1 ? 's' : ''} that the person hasn’t accepted yet.` : ''}`;
  const full = [`## Groups and modules\n${lines(boxed)}`, `## Not in any group\n${lines(rest)}`, totals(layout)];
  if (full.join('\n\n').length <= FULL_TREE) return [head, ...full, ...(guide ? [guide] : [])].join('\n\n');
  return [
    head + ' It is large, so this is a summary.',
    `## Groups and modules\n${boxSummary(g, kids, 6000)}`,
    ...looseSummary(g, layout),
    totals(layout),
    'To list members with their ids, call get_layout again with inside (a group or module) or file (a file or folder). In arrange, `files` takes whole files or folders.',
    ...(guide ? [guide] : [])
  ].join('\n\n');
}

// Just one group or module, or one file or folder, with ids.
function layoutPart(g, inside, path) {
  const layout = CG.layoutOf(g), { kids } = layout;
  const box = inside === undefined ? null : CG.findBox(g, inside);
  let head, lines;
  if (path === undefined) {
    head = `In the ${box.kind} ${short(box.name)}:`;
    lines = treeLines(g, kids, box);
  } else {
    const within = id => (kids.get(id) || []).flatMap(i => [i, ...(isHolder(i) ? within(i.id) : [])]);
    const found = within(box ? box.id : null).filter(i => !isHolder(i) && CG.underPath(CG.fileIn(g, i), path))
      .map(i => [CG.fileIn(g, i), i]).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).map(x => x[1]);
    if (!found.length) throw new Error(`No function, type or class is in “${path}”${box ? ` inside ${box.name}` : ''}`);
    head = `In ${path}${box ? ` inside ${short(box.name)}` : ''}:`;
    lines = found.flatMap(i => {
      const group = layout.groupOf(i);
      return treeLines(g, kids, i, 0, group ? ` (in ${short(group.name, 40)})` : '');
    });
  }
  return `${head}\n${upTo(lines, LIMIT, n => `Cut here: ${n} more lines. Ask for a nested group or a single file.`)}`;
}

// What the view looks like once an arrangement is in.
function arranged(g) {
  const { groups, ungrouped, empty, inside, between } = CG.layoutOf(g);
  const names = some(ungrouped.map(n => short(n, 40)), 20);
  return `\nGroups: ${groups.length}. Functions in no group: ${ungrouped.length}${names ? ` (${names})` : ''}.`
    + (empty.length ? ` Empty groups: ${some(empty.map(b => short(b.name, 40)), 20)} (remove_groups dissolves them).` : '')
    + ` Connections inside top-level groups: ${inside}, between them: ${between}.`;
}

// A group made by arrange gets its id now, so that a later call can name it before this one is accepted.
function stampGroups(g, ops) {
  const names = new Set(g.boxes.filter(b => b.kind === 'group').map(b => b.name));
  return ops.map(o => {
    if (o.op !== 'arrange' || !Array.isArray(o.groups)) return o;
    const groups = o.groups.map(q => {
      if (!q || q.id || !q.name || names.has(q.name)) return q;
      names.add(q.name);
      return { ...q, new_id: CG.uid('b_') };
    });
    return { ...o, groups };
  });
}

// The current project, or a message telling the model how to get one.
function project(state) {
  const store = storeOf(state);
  if (!store.exists()) throw new Error(`There’s no ${store.name} in ${store.root}. Call start_project to create one here${state.pinned ? '' : ', or open_project with the path of a folder that has one'}.`);
  return store;
}

// Load, change and save with nothing in between, because other processes share the file.
// `draft`: a reply in the reorganization window, which builds on the draft shown there and is only ever proposed.
function change(state, ops, why, store = project(state), draft = false) {
  const g = store.load();
  const view = draft ? CG.arrangeDraft(g).graph : CG.withProposals(g);
  ops = ops.map(o => o.file === undefined ? o : { ...o, file: fileTag(store.root, view, o.file, opLanguage(view, o)) });
  ops = stampGroups(view, ops.map(o => pathsIn(store.root, view, o)));
  const arranging = ops.some(o => o.op === 'arrange');
  if (state.apply && !draft) {
    // Apply to the graph itself, so waiting proposals aren't silently accepted along with this.
    let after;
    try { after = CG.apply(g, ops); }
    catch (e) {
      try { CG.apply(view, ops); } catch { throw e; }
      throw new Error(`${e.message}. This builds on a proposal the person hasn’t accepted yet`);
    }
    store.save(after);
    return { text: 'Done.' + (arranging ? arranged(after) : '') };
  }
  const next = CG.apply(view, ops);   // refuse what couldn't be accepted
  const id = CG.uid('p_');
  g.proposals.push({ id, by: 'agent', summary: why || ops.map(CG.describeOp).join('; ').slice(0, 200), ops });
  store.save(g);
  return { id, text: `Proposed (${g.proposals.length} waiting). The person will accept or reject it in the editor.${arranging ? arranged(next) : ''}` };
}

// The list form of propose_changes and reply_in_chat.
function cleanOps(ops) {
  if (!Array.isArray(ops)) throw new Error('ops must be a list of changes');
  return ops.map(o => ({ ...cleanOp(o?.op, o), op: o?.op }));
}

function folderArgument(p) {
  if (!path.isAbsolute(p)) throw new Error(`Give an absolute path, not “${p}”`);
  if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) throw new Error(`There’s no folder at ${p}`);
  return path.resolve(p);
}

function openProject(state, args) {
  const { path: target } = clean(args, ['path']);
  const dir = folderArgument(target), above = graphAbove(dir);
  // a folder with a graph of the whole of it means that one; otherwise the one opened last
  const store = above ? openStore(above.root, above.source) : openStore(dir, graphsIn(dir).includes('') ? '' : pickSource(dir));
  if (!store.exists()) throw new Error(`There’s no graph.json in ${store.root}. Use start_project with this path to create one`);
  const g = store.load();
  Object.assign(state, { root: store.root, source: store.source, walked: false });
  return `Opened ${g.name}${store.source ? ` (only ${store.source}/)` : ''} in ${store.root}.`;
}

function startProject(state, args) {
  const a = clean(args, ['from']);
  if (!['code', 'blank'].includes(a.from)) throw new Error('from must be "code" or "blank"');
  if (a.language && !LANGS.includes(a.language)) throw new Error(`language must be ${CG.orList(LANGS.map(l => `"${l}"`))}`);
  const named = !state.pinned && !!a.path, dir = folderArgument(named ? a.path : state.root);
  const store = a.from === 'code' && named ? folderStore(dir) : !named && state.source ? storeOf(state) : openStore(dir);
  const current = store.root === state.root && (state.source === undefined || state.source === store.source);
  if (store.exists()) throw new Error(`${store.root} already has a ${store.name}.${state.pinned || current ? ' Call get_overview' : ' Call open_project'}`);

  let done;
  if (a.from === 'blank') {
    store.createBlank({ language: a.language, name: a.name });
    done = `Created a blank project in ${store.root}.`;
  } else {
    const { warnings, counts } = store.createFromCode({ name: a.name });
    done = `Created ${store.file} from the code: ${counts}${warnings.length ? '\nWarnings:\n' + warnings.map(w => '  ' + w).join('\n') : ''}`;
    if (store.ownGraph()) done += `\n${store.source} has a graph.json of its own, it was left alone.`;
  }
  Object.assign(state, { root: store.root, source: store.source, walked: false });
  return done;
}

function callTool(state, name, args = {}) {
  if (name === 'open_project') return openProject(state, args);
  if (name === 'start_project') return startProject(state, args);

  if (name === 'propose_changes') {
    const a = clean(args, ['ops']);
    return change(state, cleanOps(a.ops), a.summary).text;
  }
  if (EDITS[name]) {
    const { summary: why, ...o } = cleanOp(name, args);
    return change(state, [{ op: name, ...o }], why).text;
  }

  const store = project(state);
  const run = `codegraph sync${store.source ? ` ${shellName(store.source)}` : ''}`;
  if (name === 'get_rebuild') return getRebuild(store);
  if (name === 'write_rebuild_skeletons') return writeSkeletons(store);
  if (name === 'check_code') {
    const r = store.check(store.load());
    const lines = a => a.map(x => '- ' + x).join('\n') || 'none';
    return `${r.done} of ${r.total} implemented.\n\nDrift:\n${lines(r.errors)}\n\nUnfinished:\n${lines(r.notes)}`;
  }
  if (name === 'next_function') {
    const r = store.check(store.load());
    const h = store.load(), u = CG.topo(h).order.find(u => r.status[u.id] === '');
    if (u) return `Next: ${sig(h, u.n, u.m)} in ${CG.fileOf(h, u.n, u.m)}\n\n` + callTool(state, 'get_function', { function: u.n.id });
    // A function with no code at all has no status. It still needs writing.
    const absent = CG.units(h).filter(u => r.status[u.id] === undefined).map(u => CG.methodLabel(h, u.n, u.m));
    if (absent.length) return `Not in the code yet: ${absent.join(', ')}. Ask the person to run \`${run}\` in the project folder (or, in the editor, Code > Write code to disk), then call next_function again.`;
    return 'Every function is implemented.';
  }

  const stored = store.load(), g = CG.withProposals(stored);
  if (name === 'get_layout') {
    const { inside, file } = clean(args, []);
    if (inside === undefined && file === undefined) return covers(state, store) + layoutText(g, stored.proposals.length);
    return layoutPart(g, inside, file === undefined ? undefined : pathTag(store.root, g, file));
  }
  if (name === 'get_overview') {
    const { file } = clean(args, []);
    return covers(state, store) + overview(g, file === undefined ? undefined : pathTag(store.root, g, file));
  }
  if (name === 'get_function') return functionDetail(g, clean(args, ['function']).function);
  if (name === 'get_problems') return problems(g);
  throw new Error(`Unknown tool ${name}`);
}

// What a graph leaves out, and how to reach the folder's other graphs.
function covers(state, store) {
  const others = graphsIn(store.root).filter(s => s !== store.source);
  const lines = store.source ? [`Covers only ${store.source}/ of the project in ${store.root}. Code outside it is not in this graph.`] : [];
  if (others.length && !state.pinned) {
    const parts = others.filter(Boolean).map(s => `open_project with ${path.join(store.root, s)} (only ${s}/)`);
    // with graph.json beside them, the folder itself names the whole project
    if (others.includes('')) parts.unshift(`open_project with ${store.root} (the whole project)`);
    lines.push(`Other graphs in this folder: ${parts.join('; ')}.`);
  }
  return lines.length ? lines.join('\n') + '\n\n' : '';
}

// ---------- rebuild ----------
function rebuildText(rebuild) {
  return CG.changeText(CG.normalize(rebuild.base), CG.normalize(rebuild.sent.target), { id: rebuild.id, note: rebuild.sent.note });
}

function getRebuild(store) {
  const r = openRebuild(store.root, store.source).read();
  if (!r) return 'There’s no rebuild. The person starts one in the editor.';
  if (r.state === 'planning') return `The person is still planning rebuild ${r.id}. Nothing to do until they submit it.`;
  if (r.state === 'done') return `Rebuild ${r.id} is done: ${r.last?.summary || ''}`;
  return `Rebuild ${r.id} is waiting to be applied (${r.sent.count} changes). When done, call finish_rebuild with rebuild_id "${r.id}".${r.sent.note ? `\nThe person’s note: ${r.sent.note}` : ''}\n\n${rebuildText(r)}`;
}

// What the normal sync would do can reach further than the plan, so it runs only when it can't.
function writeSkeletons(store) {
  const r = openRebuild(store.root, store.source).read();
  if (r?.state !== 'sent') throw new Error('There’s no submitted rebuild');
  const base = CG.normalize(r.base), target = CG.normalize(r.sent.target);
  const refuse = (why, lines) => new Error(`${why} Make the changes by hand instead. Sync would also have done this:\n${lines.map(x => '- ' + x).join('\n')}`);

  // The notes for agents follow the implementation status, so they are out of date as a matter of course.
  const drift = store.doSync(base, true).log.filter(l => !l.startsWith('note:') && !/^(create|update) (AGENTS|CODEGRAPH)\.md$/.test(l));
  if (drift.length) throw refuse('The code already differs from the graph as it was before this rebuild.', drift);

  const dry = store.doSync(target, true).log;
  // Sync knows functions and types by name, so a renamed one would be written a second time.
  const labels = g => new Map([
    ...CG.units(g).map(u => [u.n.id + ' ' + u.m.id, CG.methodLabel(g, u.n, u.m)]),
    ...[...g.types, ...g.boxes.filter(b => b.kind === 'class')].map(t => [t.id, t.name])
  ]);
  const before = labels(base);
  const renamed = [...labels(target)].filter(([id, name]) => before.has(id) && before.get(id) !== name).map(([, name]) => name);
  const doubled = dry.filter(l => renamed.some(name => l.startsWith(`add ${name} to `)));
  if (doubled.length) throw refuse('Something was renamed, and sync would add it again instead of renaming it.', doubled);

  const { log } = store.doSync(target, false);
  return log.length ? log.join('\n') : 'Nothing to write: the code already has these signatures.';
}

async function finishRebuild(state, args, { agent }) {
  const a = clean(args, ['rebuild_id', 'summary']);
  let store = project(state);
  // the person may have opened another graph since this agent took the job
  if (state.source === undefined && openRebuild(store.root, store.source).read()?.id !== a.rebuild_id) {
    const source = graphsIn(store.root).find(s => openRebuild(store.root, s).read()?.id === a.rebuild_id);
    if (source !== undefined) store = openStore(store.root, source);
  }
  const done = openRebuild(store.root, store.source).finish({ id: a.rebuild_id, summary: a.summary, reason: a.reason, agent });
  const extra = (title, lines) => (lines.length ? `\n\n${title}\n${lines.map(x => '- ' + x).join('\n')}` : '');
  const text = a.summary + extra('Not done as planned:', done.left) + extra('Changed outside the plan:', done.outside)
    + (done.reason ? `\n\nWhy: ${done.reason}` : '');
  // Without an editor or its message there is nowhere to answer, which is fine.
  if (done.message) {
    try { await (state.chat || await findChat(store.root, store.source)).reply({ reply_to: done.message, text, agent }); } catch { /* not posted */ }
  }
  return done.state === 'done' ? 'Checked. The rebuild is done.'
    : 'Checked. The person edited the graph after submitting, and those edits are not part of this: they stay in a new plan.';
}

// ---------- chat ----------
const REATTACH = 'Attach to the Code Graph chat and answer until I say stop';

// What a chat message is about, as get_function would show it.
function nodeDetail(g, id) {
  if (g.nodes.some(n => n.id === id)) return functionDetail(g, id);
  const t = g.types.find(t => t.id === id) || g.boxes.find(b => b.id === id && b.kind === 'class');
  if (!t) return 'This node is no longer in the graph.';
  const { x, y, w, h, parent, z, tags, ...fields } = t;
  if (tags?.length) fields.tags = tags;
  const methods = g.nodes.filter(n => CG.classOf(g, n)?.id === id).map(n => ({ id: n.id, signature: sig(g, n, n.methods[0]) }));
  return JSON.stringify(t.kind === 'class' ? { ...fields, methods } : fields, null, 2);
}

// The text for delivered messages, shared by wait_for_chat and `codegraph listen`.
function chatText(root, { messages, history }, source = '') {
  const stored = openStore(root, source).load(), g = CG.withProposals(stored);
  const lastArrange = messages.findLast(m => m.node === CG.ARRANGE_CHAT);
  const quote = text => text.split('\n').map(l => '> ' + l).join('\n');
  const delivered = new Set(messages.map(m => m.id));
  const rebuild = messages.some(m => m.node === ':rebuild') ? openRebuild(root, source).read() : null;
  return messages.map(m => {
    const kind = g.nodes.some(n => n.id === m.node) ? 'function' : g.types.find(t => t.id === m.node)?.kind || g.boxes.find(b => b.id === m.node)?.kind || 'removed node';
    const earlier = (history[m.node] || []).filter(x => !delivered.has(x.id)).map(x => `${x.from}: ${x.text.replace(/\n/g, '\n  ')}`);
    if (m.node === ':rebuild') return rebuildMessage(rebuild, m, quote(m.text), earlier);
    if (m.node === CG.ARRANGE_CHAT) return arrangeMessage(stored, m, quote(m.text), earlier, m === lastArrange);
    return [
      `Message ${m.id} about the ${kind} ${m.name} [${m.node}]. The person wrote:`,
      quote(m.text),
      ...(earlier.length ? ['', 'Earlier in this chat:', ...earlier] : []),
      '', 'The node now:', nodeDetail(g, m.node),
      '', `Answer with reply_in_chat (message_id "${m.id}", text, and ops to change the node), then wait for the next message.`
    ].join('\n');
  }).join('\n\n---\n\n');
}

// About the most one message about the view takes, the person's own words aside.
const ARRANGE_ROOM = 24000;

// A message from the reorganization window, with the draft it is about. Several at once share the last one's.
function arrangeMessage(stored, m, quoted, earlier, latest) {
  const head = [`Message ${m.id} about the Default view (how it is arranged). The person wrote:`, quoted,
    ...(earlier.length ? ['', 'Earlier in this chat:', ...earlier.map(line => short(line, 600))] : [])];
  if (!latest) return [...head, '', `The view and how to answer are with the next message about the Default view. Answer this one too (message_id "${m.id}").`].join('\n');

  const draft = CG.arrangeDraft(stored), rounds = draft.proposals.length;
  const design = stored.proposals.filter(p => !CG.isArrangement(p)).length;
  const state = [
    rounds ? `The view below is the draft the person is looking at: ${count(rounds, 'round')} not accepted yet, on top of the saved view.` : 'There is no draft yet: the view below is as saved.',
    ...(draft.errors.length ? [`${count(draft.errors.length, 'waiting round')} ${draft.errors.length === 1 ? 'no longer applies and is' : 'no longer apply and are'} left out: ${short(draft.errors[0].message, 200)}`] : []),
    ...(design ? [`${count(design, 'waiting design proposal')} ${design === 1 ? 'is' : 'are'} not part of the draft. get_layout does count ${design === 1 ? 'it' : 'them'}.`] : [])
  ].join(' ');
  const how = [
    `Answer with reply_in_chat (message_id "${m.id}", text, ops: [{"op": "arrange", "groups": [...]}]). The person’s preview redraws with your reply, and nothing is applied until they accept.`,
    '- Each round builds on the draft: send only what changes. Don’t call arrange or propose_changes.',
    '- For a wholly different grouping, send one op with remove_groups (the draft’s groups) and the new groups, under new names.',
    '- Groups already placed stay put when listed again. Add move_rest to lay the view out afresh, for example to change their order.',
    '- If the request is unclear, ask with reply_in_chat and no ops.',
    '- text: a couple of sentences saying what changed. Then wait for the next message.'
  ].join('\n');
  const guide = earlier.length ? '' : ARRANGE_GUIDE.split('\n\n## Refactoring')[0].replace('\n' + SEND_BULLET, '');
  const room = ARRANGE_ROOM - [...head, state, guide, how].join('\n\n').length;
  const view = upTo(layoutText(draft.graph, 0, '').split('\n'), Math.max(3000, room), n => `Cut here: ${n} more lines. Call get_layout with inside or file.`);
  return [head.join('\n'), state, view, ...(guide ? [guide] : []), how].join('\n\n');
}

// A submitted rebuild arrives whole. Anything else said about it is an ordinary message.
function rebuildMessage(rebuild, m, quoted, earlier) {
  const sent = rebuild?.state === 'sent' ? rebuild.sent : null;
  const head = [`Message ${m.id} about the rebuild. The person wrote:`, quoted, ...(earlier.length ? ['', 'Earlier in this chat:', ...earlier] : [])];
  if (!sent || (sent.message && sent.message !== m.id)) {
    return [...head, ...(sent ? ['', `Rebuild ${rebuild.id} is still open: call get_rebuild.`] : []),
      '', `Answer with reply_in_chat (message_id "${m.id}"), then wait for the next message.`].join('\n');
  }
  let changes = rebuildText(rebuild);
  if (changes.length > 20000) changes = changes.slice(0, changes.lastIndexOf('\n', 20000)) + '\n\n(Cut here. Call get_rebuild for all of it.)';
  return [...head, '', `Rebuild ${rebuild.id}:`, '', changes, '',
    `Work through the list. If something is unclear, ask with reply_in_chat (message_id "${m.id}"). When done, call finish_rebuild (rebuild_id "${rebuild.id}"), which posts your answer, then wait for the next message.`].join('\n');
}

async function waitForChat(state, args, { signal, agent }) {
  const { wait_seconds } = clean(args, []);
  const asked = Number(wait_seconds ?? 45);
  const seconds = Number.isFinite(asked) ? Math.min(50, Math.max(0, asked)) : 45;
  const store = project(state), chat = state.chat || await findChat(store.root, store.source);
  const result = await chat.wait({ seconds, agent, signal });
  if (signal?.aborted) { chat.release?.(result.messages.map(m => m.id)); return ''; }
  for (const m of result.messages) state.heard.set(m.id, store);
  if (result.messages.length) return chatText(store.root, result, store.source);
  if (result.stop) return `The person has sent nothing for 30 minutes, so stop listening: don't call wait_for_chat again. Tell them that to attach again they can say “${REATTACH}”.`;
  return 'No message yet. Call wait_for_chat again to keep listening.';
}

async function replyInChat(state, args, { agent }) {
  const a = clean(args, ['message_id', 'text']);
  if (typeof a.text !== 'string' || !a.text.trim()) throw new Error('text must say something');
  const ops = a.ops === undefined ? [] : cleanOps(a.ops);
  // Find the editor and the message first, so nothing is proposed for a reply that can't be posted.
  // a reply goes where its message came from, even if another graph has been opened since
  const store = state.heard.get(a.message_id) || project(state), chat = state.chat || await findChat(store.root, store.source);
  const to = (await chat.snapshot()).messages.find(m => m.id === a.message_id && m.from === 'person');
  if (!to) throw new Error(noMessage(a.message_id));
  const preview = to.node === CG.ARRANGE_CHAT, other = preview ? [...new Set(ops.filter(o => o.op !== 'arrange').map(o => o.op))] : [];
  if (other.length) throw new Error(`A reply about the Default view takes only arrange ops, not ${other.join(', ')}. Send design edits with propose_changes`);
  const done = ops.length ? change(state, ops, a.summary, store, preview) : null;
  const message = { reply_to: a.message_id, text: a.text, agent, outcome: done && !done.id ? 'applied' : '', ...(done?.id ? { proposal: done.id } : {}) };
  try { await chat.reply(message); }
  catch (e) {
    if (!done) throw e;
    throw new Error(`${done.id ? `The changes were proposed (${done.id})` : 'The changes were applied'}, but the reply wasn’t posted: ${e.message}. Don’t send the ops again`);
  }
  return done ? `Replied. ${done.text}` : 'Replied.';
}

const CHAT_TOOLS = { wait_for_chat: waitForChat, reply_in_chat: replyInChat, finish_rebuild: finishRebuild };

// Who is calling. Modern clients say so on each request; older ones only when they connect.
function clientName(server, ctx) {
  const info = ctx.mcpReq.envelope?.['io.modelcontextprotocol/clientInfo'] || server.server.getClientVersion();
  return String(info?.title || info?.name || '');
}

// Accept whatever arrives and check it in the handlers, which are more forgiving than a schema.
const lenient = { getValidator: () => data => ({ valid: true, data, errorMessage: undefined }) };

function buildServer(state) {
  const server = new McpServer({ name: 'codegraph', version }, { instructions: INSTRUCTIONS });
  for (const { name, description, inputSchema, annotations } of toolDefs(state)) {
    server.registerTool(name, { description, inputSchema: fromJsonSchema(inputSchema, lenient), annotations },
      async (args, ctx) => {
        const text = CHAT_TOOLS[name]
          ? await CHAT_TOOLS[name](state, args, { signal: ctx.mcpReq.signal, agent: clientName(server, ctx) })
          : String(callTool(state, name, args));
        return { content: [{ type: 'text', text }] };
      });
  }
  return server;
}

module.exports = { buildServer, createState, storeOf, resolveRoot, toolDefs, callTool, chatText, INSTRUCTIONS };
