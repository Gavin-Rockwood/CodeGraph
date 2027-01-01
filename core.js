// Graph model, type system, validation, review and edit commands. No DOM here:
// the page, the command-line tool and the tests all load this same file.
const CG = (() => {
  // ================= types =================
  // One neutral syntax. Python and Julia spellings are both accepted and normalised.
  const ALIAS = { Float64: 'float', Int: 'int', Int64: 'int', String: 'str', Bool: 'bool', Nothing: 'None', ComplexF64: 'complex', Dict: 'dict', List: 'list', Tuple: 'tuple', Set: 'set', Array: 'array', any: 'Any', 'np.ndarray': 'array', 'numpy.ndarray': 'array', ndarray: 'array', object: 'Any', 'typing.Any': 'Any' };
  const set = s => Object.fromEntries(s.split(' ').map(n => [n, 1]));   // plain objects, used as membership tests
  const PRIM = set('float int index str bool None complex bytes Any Callable');
  const CONTAINER = { list: [1, 1], set: [1, 1], dict: [2, 2], tuple: [1, 99], array: [1, 2] };
  const ABSTRACT = set('Number Real Integer AbstractFloat AbstractString AbstractVector AbstractMatrix AbstractArray AbstractDict AbstractSet Symbol Function Char Float32 Int32 UInt8 UInt Type IO Exception Rational Complex');
  const SUPER = { int: 'Integer', index: 'Integer', Int32: 'Integer', UInt8: 'Integer', UInt: 'Integer', bool: 'Integer', Integer: 'Real', float: 'AbstractFloat', Float32: 'AbstractFloat', AbstractFloat: 'Real', Rational: 'Real', Real: 'Number', complex: 'Number', Complex: 'Number', str: 'AbstractString', list: 'AbstractVector', AbstractVector: 'AbstractArray', AbstractMatrix: 'AbstractArray', dict: 'AbstractDict', set: 'AbstractSet', Callable: 'Function' };
  const T0 = (n, a = []) => ({ n, a });

  // Parsing is memoised by the trimmed source: a tree, or why it failed. Trees are shared, so nothing may change one.
  const PARSED = new Map();
  function parsed(src) {
    src = String(src || '').trim(); let r = PARSED.get(src); if (r) return r;
    try { r = { t: parseNew(src) }; } catch (e) { r = { e: e.message }; }
    if (PARSED.size >= 20000) PARSED.clear(); PARSED.set(src, r); return r;
  }
  function parseType(src) { const r = parsed(src); if (r.t) return r.t; throw new Error(r.e); }
  function parseNew(src) {
    const raw = /^`([^`]+)`$/.exec(src); if (raw) return { n: '`', a: [], raw: raw[1] };   // carried through unchecked
    const toks = src.match(/[\p{L}_][\p{L}\p{N}_.]*|\d+|<:|[\[\]{},|]|\S/gu) || []; let i = 0;
    const fail = m => { throw new Error(m); };
    const list = close => { const a = []; if (toks[i] === close) { i++; return a; } for (;;) { a.push(union()); if (toks[i] === ',') { i++; continue; } if (toks[i] === close) { i++; return a; } fail(`missing "${close}"`); } };
    function union() { const p = [atom()]; while (toks[i] === '|') { i++; p.push(atom()); } return mkUnion(p); }
    function atom() {
      const t = toks[i++];
      if (t === undefined) fail('type is incomplete');
      if (t === '<:') return T0('<:', [union()]);
      if (t === '[') return T0('[]', list(']'));
      if (/^\d+$/.test(t)) return { n: t, a: [], num: true };
      if (!/^[\p{L}_]/u.test(t) || /\.$|\.\./.test(t)) fail(`unexpected "${t}"`);
      let args = [], had = false;
      if (toks[i] === '[' || toks[i] === '{') { had = true; args = list(toks[i++] === '[' ? ']' : '}'); if (!args.length) fail(`${t} needs a type inside the brackets`); }
      if (t === 'Union') { if (!args.length) fail('Union needs types'); return mkUnion(args); }
      if (t === 'Optional') { if (!args.length) fail('Optional needs a type'); return mkUnion([args[0], T0('None')]); }
      if (t === 'Vector') return T0('list', args);
      if (t === 'Matrix') return T0('array', [args[0] || T0('float'), { n: '2', a: [], num: true }]);
      const n = ALIAS[t] || t;
      if (had && PRIM[n] && n !== 'Callable') fail(`${n} takes no parameters`);
      if (had && CONTAINER[n] && (args.length < CONTAINER[n][0] || args.length > CONTAINER[n][1])) fail(`wrong number of parameters for ${n}`);
      if (CONTAINER[n]) args.forEach((x, k) => { if (x.num && !(n === 'array' && k === 1)) fail('a number is only allowed as an array dimension'); });
      if (n === 'array' && args[1] && !args[1].num && !/^[A-Z]$/.test(args[1].n)) fail('the second array parameter is its number of dimensions');
      return T0(n, args);
    }
    const r = union(); if (i < toks.length) fail(`unexpected "${toks[i]}"`); if (r.num) fail('a number is not a type'); return r;
  }
  function mkUnion(parts) { const flat = [], seen = new Set(); for (const p of parts) for (const q of (p.n === '|' ? p.a : [p])) { const s = show(q); if (!seen.has(s)) { seen.add(s); flat.push(q); } } return flat.length === 1 ? flat[0] : T0('|', flat); }
  const show = t => t.raw ? '`' + t.raw + '`' : t.n === '|' ? t.a.map(show).join(' | ') : t.n === '<:' ? '<:' + show(t.a[0]) : t.n === '[]' ? `[${t.a.map(show).join(', ')}]` : t.n + (t.a.length ? `[${t.a.map(show).join(', ')}]` : '');
  const tryType = s => parsed(s).t || null;
  const canon = s => { const r = parsed(s); return r.t ? r.c ??= show(r.t) : String(s || ''); };
  const KEYS = new WeakMap();
  const key = t => { let k = KEYS.get(t); if (k === undefined) KEYS.set(t, k = t.raw ? '`' + t.raw : t.n === '|' ? t.a.map(key).sort().join('|') : t.n + (t.a.length ? `[${t.a.map(key).join(',')}]` : '')); return k; };
  const names = (t, out = new Set()) => { if (!t.num && !t.raw && !['|', '<:', '[]'].includes(t.n)) out.add(t.n); t.a.forEach(x => names(x, out)); return out; };
  const T = s => tryType(s) || T0('Any');

  // Type parameters are written "T" or "T<:Real".
  const parseParam = s => { const [a, b] = String(s).split('<:').map(x => x.trim()); return { name: a, bound: b || '' }; };
  function envOf(g) {                      // everything `fits` needs to know about the project's own types
    const m = new Map();
    g.types.forEach(t => m.set(t.name, { kind: t.kind, super: t.super, target: t.target, params: t.params.map(parseParam) }));
    g.boxes.filter(b => b.kind === 'class').forEach(b => m.set(b.name, { kind: 'class', super: b.super, params: (b.params || []).map(parseParam) }));
    return { types: m, vars: new Map() };
  }
  const withVars = (env, ...params) => { const v = new Map(env.vars); params.flat().forEach(p => { const q = parseParam(p); v.set(q.name, q.bound); }); return { types: env.types, vars: v }; };
  const SPLIT = new Map();                  // "A, B" -> parsed supertypes
  const superTrees = s => { let l = SPLIT.get(s); if (!l) { l = s.split(/,(?![^\[{]*[\]}])/).map(tryType).filter(Boolean); if (SPLIT.size >= 20000) SPLIT.clear(); SPLIT.set(s, l); } return l; };
  function supersOf(t, env) {
    const u = env.types.get(t.n);
    if (u) { const up = superTrees(String(u.super || '')); if (!u.params.length || !up.length) return up; const sub = new Map(u.params.map((p, i) => [p.name, t.a[i]])); const put = x => sub.get(x.n) || { ...x, a: x.a.map(put) }; return up.map(put); }
    if (t.n === 'array') return [T0(t.a[1]?.n === '1' ? 'AbstractVector' : t.a[1]?.n === '2' ? 'AbstractMatrix' : 'AbstractArray', t.a.slice(0, 1))];
    return SUPER[t.n] ? [T0(SUPER[t.n], ['AbstractVector', 'AbstractMatrix', 'AbstractArray', 'AbstractDict', 'AbstractSet'].includes(SUPER[t.n]) ? t.a.slice() : [])] : [];
  }
  function fits(out, inp, env = { types: new Map(), vars: new Map() }, depth = 0) {   // can a value of type `out` go into `inp`?
    const a = typeof out === 'string' ? tryType(out) : out, b = typeof inp === 'string' ? tryType(inp) : inp;
    if (!a || !b || depth > 40) return false;
    if (a.n === 'Any' || b.n === 'Any' || a.raw || b.raw) return true;
    if (key(a) === key(b)) return true;
    const al = env.types.get(a.n), bl = env.types.get(b.n);
    if (al?.kind === 'alias') return fits(T(al.target), b, env, depth + 1);
    if (bl?.kind === 'alias') return fits(a, T(bl.target), env, depth + 1);
    if (env.vars.has(b.n)) { const q = env.vars.get(b.n); return !q || fits(a, q, env, depth + 1); }
    if (env.vars.has(a.n)) { const q = env.vars.get(a.n); return !q || fits(q, b, env, depth + 1); }
    if (a.n === '|') return a.a.every(x => fits(x, b, env, depth + 1));
    if (b.n === '|') return b.a.some(x => fits(a, x, env, depth + 1));
    if (a.n === b.n) return !b.a.length || (a.a.length === b.a.length && a.a.every((x, i) => arg(x, b.a[i], env, depth + 1)));
    return supersOf(a, env).some(s => fits(s, b, env, depth + 1));
  }
  function arg(x, y, env, d) {             // parameters must match exactly unless a type variable or <: says otherwise
    if (x.raw || y.raw || key(x) === key(y)) return true;
    if (y.n === '<:') return fits(x, y.a[0], env, d);
    if (env.vars.has(y.n) || env.vars.has(x.n)) return !x.num && !y.num ? fits(x, y, env, d) : true;
    return x.n === y.n && x.a.length === y.a.length && x.a.length > 0 && x.a.every((q, i) => arg(q, y.a[i], env, d));
  }

  // ================= languages =================
  // Everything about one language lives in languages/<id>/. This is what a definition has to hold.
  const LANGS = new Map(), IDS = [], CLEAN = new Map(), BRIDGES = [], DIRECTIONS = new Map();
  const KINDS = ['function', 'class', 'record', 'abstract', 'enum', 'alias', 'module'];
  const FIELDS = {                         // a trailing ? marks an optional field
    id: 'string', label: 'string', tag: 'string', ext: 'string', comment: 'string', parser: 'string?', color: 'object', 'color.light': 'string', 'color.dark': 'string', nodes: 'object',
    words: 'object', 'words.decorators': 'string', 'words.decoratorExample': 'string', 'words.methodDecoratorExample': 'string', 'words.imports': 'string', 'words.importExample': 'string', 'words.methodAdded': 'string', 'words.file': 'string', 'words.countsFrom': 'string?', 'words.typesNote': 'string?', 'words.fileNote': 'string?',
    names: 'object', 'names.keywords': 'array', 'names.exceptions': 'array', 'names.valid': 'function',
    rules: 'object', 'rules.methods': 'dispatch|overloads|none', 'rules.classes': 'scope|argument', 'rules.exportList': 'boolean?', 'rules.functionMayShareTypeName': 'boolean?', 'rules.untypedKwargs': 'boolean?', 'rules.reservedEverywhere': 'boolean?',
    unbound: 'function?', folder: 'function', title: 'function', type: 'function', header: 'function', fn: 'function', typeDef: 'function', call: 'function', blockEnd: 'string', project: 'function', typePath: 'function', outPath: 'function', generatedOnly: 'function', scaffold: 'function', checks: 'function', gap: 'number', emptyBody: 'string', wiringNames: 'function?',
    check: 'object?', 'check.type': 'function?', 'check.function': 'function?', 'check.project': 'function?', converted: 'function?', internals: 'object?'
  };
  const NODE_FIELDS = { label: 'string', as: 'string', tool: 'boolean', help: 'string?' };
  const BRIDGE_FIELDS = { between: 'array', notes: 'function?', indexNote: 'string?', from: 'object' };
  const DIRECTION_FIELDS = { module: 'string', dependencies: 'array', nameOf: 'function', files: 'function', write: 'function' };
  const KIND_OF = { string: 'a string', function: 'a function', object: 'an object', array: 'an array of strings', boolean: 'true or false', number: 'a number' };
  const isA = (v, kind) => kind === 'array' ? Array.isArray(v) && v.every(x => typeof x === 'string') : kind === 'object' ? !!v && typeof v === 'object' && !Array.isArray(v) : kind.includes('|') ? kind.split('|').includes(v) : typeof v === kind;
  function checkFields(obj, fields, fail, at = '') {
    if (!isA(obj, 'object')) fail(`"${at.slice(0, -1) || 'the definition'}" should be an object`);
    for (const [path, spec] of Object.entries(fields)) {
      const optional = spec.endsWith('?'), kind = spec.replace('?', ''), keys = path.split('.');
      let v = obj; for (const k of keys) v = v?.[k];
      const want = KIND_OF[kind] || 'one of ' + kind.split('|').map(x => `'${x}'`).join(', ');
      if (v === undefined) { if (!optional && (keys.length === 1 || obj[keys[0]] !== undefined)) fail(`missing "${at}${path}" (${want})`); }
      else if (!isA(v, kind)) fail(`"${at}${path}" should be ${want}`);
    }
    // nothing may be there that the table doesn't name; `internals` and `nodes` are checked elsewhere
    const known = (o, prefix) => Object.keys(o).forEach(k => {
      if (!(prefix + k in fields)) fail(`unknown field "${at}${prefix + k}"`);
      if (k !== 'internals' && Object.keys(fields).some(f => f.startsWith(prefix + k + '.'))) known(o[k], prefix + k + '.');
    });
    known(obj, '');
  }
  function addLanguage(def) {
    const fail = why => { throw new Error(`Language "${def?.id || '?'}": ${why}`); };
    checkFields(def, FIELDS, fail);
    if (!/^[a-z][\w-]*$/.test(def.id)) fail('"id" should be lower-case letters, digits, _ or -');
    if (!/^\.\w+$/.test(def.ext)) fail('"ext" should start with a dot, like ".py"');
    for (const [kind, node] of Object.entries(def.nodes)) { if (!KINDS.includes(kind)) fail(`unknown field "nodes.${kind}" (the kinds are ${KINDS.join(', ')})`); checkFields(node, NODE_FIELDS, fail, `nodes.${kind}.`); }
    if (LANGS.has(def.id)) fail('that id is already registered');
    for (const d of LANGS.values()) for (const k of ['ext', 'tag']) if (d[k] === def[k]) fail(`"${k}" ${def[k]} is already used by ${d.label}`);
    LANGS.set(def.id, def); IDS.push(def.id); CLEAN.set(def.id, new Map()); return def;
  }
  // What languages/<id>/reader.js exports (Node only). Members marked ? have a default.
  const READER_FIELDS = {
    command: 'object', 'command.env': 'string', 'command.program': 'string', 'command.windows': 'string?',
    locate: 'function', parse: 'function', files: 'function?', link: 'function?', doc: 'function?', packages: 'function?', sources: 'string?', importFiles: 'function?', resolver: 'function?',
    srcDir: 'function?', folders: 'function?', asTag: 'function?', indent: 'string?', isOverload: 'function?', ignore: 'function?', addImports: 'function?', includeNotes: 'function?', expandInline: 'function?', keepDoc: 'function?', joinHead: 'function?', internals: 'object?'
  };
  function addReader(id, reader) {
    const fail = why => { throw new Error(`Language "${id}": reader ${why.startsWith('missing') ? 'is ' : why.startsWith('unknown') ? 'has an ' : ''}${why}`); };
    checkFields(reader, READER_FIELDS, fail);
    getLang(id).reader = reader; return reader;
  }
  // "A", "A or B", "A, B or C"
  const orList = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' or ' + a.at(-1);
  function getLang(id) { const d = LANGS.get(id); if (!d) throw new Error(`The language “${id}” isn’t installed`); return d; }
  const langIds = () => IDS.slice();
  const langOfFile = name => IDS.find(l => String(name || '').endsWith(LANGS.get(l).ext)) || '';
  const moduleLang = () => IDS.find(l => LANGS.get(l).nodes.module) || '';
  function addBridge(def) {
    const fail = why => { throw new Error(`Bridge "${def?.between?.join('-') || '?'}": ${why}`); };
    checkFields(def, { ...BRIDGE_FIELDS, ...Object.fromEntries(Object.keys(def?.from || {}).map(k => ['from.' + k, 'object'])) }, fail);
    if (def.between.length !== 2 || def.between[0] === def.between[1]) fail('"between" should name two languages');
    def.between.forEach(l => { if (!LANGS.has(l)) fail(`the language “${l}” isn’t installed`); });
    for (const [a, dir] of Object.entries(def.from)) {
      const b = def.between.find(l => l !== a); if (!def.between.includes(a)) fail(`unknown field "from.${a}"`);
      checkFields(dir, DIRECTION_FIELDS, fail, `from.${a}.`);
      if (DIRECTIONS.has(a + '>' + b)) fail(`there is already a bridge from ${a} to ${b}`);
    }
    for (const [a, dir] of Object.entries(def.from)) DIRECTIONS.set(a + '>' + def.between.find(l => l !== a), dir);
    BRIDGES.push(def); return def;
  }
  const bridge = (from, to) => DIRECTIONS.get(from + '>' + to) || null;
  const bridges = () => BRIDGES.slice();
  const noBridge = (a, b, from, to) => `${a} calls ${b}, but ${getLang(from).label} can’t call ${getLang(to).label} yet: there is no bridge between them`;
  // An arrow from `a` to `b` needs that bridge, and the wiring (in the project's language) has to reach both ends.
  const arrowGap = (g, a, b) => a !== b && !bridge(a, b) ? [a, b] : a !== g.language && !bridge(g.language, a) ? [g.language, a] : b !== g.language && !bridge(g.language, b) ? [g.language, b] : null;

  // ================= graph helpers =================
  const HEAD = 34, ROW = 24, NODE_W = 290, TYPE_W = 250;
  const MANY = 4;                          // this many methods, and a card starts folded
  const snake = s => String(s || '').trim().replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/\W+/g, '_').replace(/^_+|_+$/g, '').toLowerCase().replace(/^(\d)/, '_$1') || 'app';
  const pascal = s => snake(s).split('_').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('').replace(/^(\d)/, 'P$1') || 'App';
  const uid = p => p + Math.random().toString(36).slice(2, 8);
  const clone = o => JSON.parse(JSON.stringify(o));
  const nodeOf = (g, id) => { const a = g.nodes; for (let i = 0; i < a.length; i++) if (a[i].id === id) return a[i]; };   // a plain loop: the views call this for every call drawn
  const byId = (g, id) => nodeOf(g, id) || g.boxes.find(b => b.id === id) || g.types.find(t => t.id === id);
  function chain(g, item) { const out = [], seen = new Set(); let p = item.parent; while (p && !seen.has(p)) { seen.add(p); const b = g.boxes.find(x => x.id === p); if (!b) break; out.push(b); p = b.parent; } return out; }
  const classOf = (g, n) => chain(g, n).find(b => b.kind === 'class') || null;
  const langOf = (g, n) => (n.kind === 'class' ? n : classOf(g, n))?.lang || n.lang || g.language;
  const modulesOf = (g, i) => chain(g, i).filter(b => b.kind === 'module').reverse();
  const groupName = (g, n) => chain(g, n).filter(b => b.kind === 'group').map(b => b.name).reverse().join(' / ');
  const languages = g => { const s = new Set([...g.nodes.map(n => langOf(g, n)), ...g.boxes.filter(b => b.kind === 'class').map(b => b.lang)]); s.add(g.language); return IDS.filter(l => s.has(l)); };
  // validate asks for the same few file names thousands of times
  const cleanNew = (f, lang) => { f = f.trim().replace(/\\/g, '/').split('/').filter(x => x && x !== '..').join('/'); return f && !/\.\w+$/.test(f) ? f + LANGS.get(lang)?.ext : f; };
  const cleanFile = (f, lang) => { f = String(f || ''); if (!f) return f; const m = CLEAN.get(lang); if (!m) return cleanNew(f, lang); let r = m.get(f); if (r === undefined) { if (m.size >= 20000) m.clear(); m.set(f, r = cleanNew(f, lang)); } return r; };
  function fileOf(g, i, m) {               // '' tags fall back to a default file
    const lang = langOf(g, i), c = i.kind === 'function' ? classOf(g, i) : null;
    if (c && LANGS.get(lang)?.rules.classes === 'scope') return fileOf(g, c);
    return cleanFile(m?.file || i.file || c?.file, lang) || 'core' + LANGS.get(lang)?.ext;
  }
  const typeFile = (g, t, lang) => { const f = cleanFile(t.file, t.lang || lang); return f.endsWith(LANGS.get(lang)?.ext) ? f : 'datatypes' + LANGS.get(lang)?.ext; };
  const tagOf = (g, i, m) => i.kind === 'function' ? m?.file || i.file || classOf(g, i)?.file || '' : i.file || '';
  const typeLangs = (g, t) => t.lang ? [t.lang] : languages(g);

  // A function has one or more methods; each method owns its ports.
  const selfPort = (g, n, m) => { const c = classOf(g, n); return c && !LANGS.get(c.lang)?.unbound?.(n) ? { id: n.methods[0] === m ? 'self' : 'self:' + m.id, name: 'self', type: c.name + (c.params?.length ? `[${c.params.map(p => parseParam(p).name).join(', ')}]` : ''), self: true, default: '', kw: false, star: '' } : null; };
  const inputsOf = (g, n, m = n.methods[0]) => { const s = selfPort(g, n, m); return (s ? [s] : []).concat(m.inputs); };
  const nodeMap = g => { const m = new Map(); for (const n of g.nodes) if (!m.has(n.id)) m.set(n.id, n); return m; };   // like nodeOf: the first one wins
  function findPort(g, ref, nodes) {       // {n, m, p, out}; pass nodeMap(g) when looking up many
    const n = nodes ? nodes.get(ref.node) : nodeOf(g, ref.node); if (!n) return null;
    for (const m of n.methods) { const o = m.outputs.find(p => p.id === ref.port); if (o) return { n, m, p: o, out: true }; const i = inputsOf(g, n, m).find(p => p.id === ref.port); if (i) return { n, m, p: i, out: false }; }
    return null;
  }
  const sigText = (g, n, m) => inputsOf(g, n, m).filter(p => !p.kw).map(p => p.star + (canon(p.type) || 'Any')).join(', ');
  const methodLabel = (g, n, m) => n.methods.length > 1 ? `${n.name}(${sigText(g, n, m)})` : (classOf(g, n) ? classOf(g, n).name + '.' : '') + n.name;
  function card(g, n, ms = n.methods, folded = false) {   // geometry of a function card, shared by drawing and box membership
    const rows = [], port = new Map(); let y = HEAD;
    if (folded) {                          // one row for all methods: every port is still there, at that row
      for (const m of ms) { const at = x => p => port.set(p.id, { x, y: HEAD + 14 }); inputsOf(g, n, m).forEach(at(0)); m.outputs.forEach(at(NODE_W)); port.set('calls:' + m.id, { x: 0, y: HEAD + 14 }); }
      rows.push({ kind: 'folded', ms, y }); y += ROW;
    } else for (const m of ms) {
      if (n.methods.length > 1) { rows.push({ kind: 'method', m, y }); y += 24; }
      const i = inputsOf(g, n, m), o = m.outputs, k = Math.max(i.length, o.length);
      i.forEach((p, q) => port.set(p.id, { x: 0, y: y + q * ROW + 14 })); o.forEach((p, q) => port.set(p.id, { x: NODE_W, y: y + q * ROW + 14 }));
      rows.push({ kind: 'ports', m, y, i, o }); y += k * ROW;
      port.set('calls:' + m.id, { x: 0, y: y + 14 }); rows.push({ kind: 'calls', m, y }); y += ROW;
    }
    port.set('fn', { x: NODE_W, y: HEAD / 2 });
    return { rows, port, desc: y + 4, h: y + (n.description ? 46 : 8), ...(folded && { folded }) };
  }
  const typeH = t => HEAD + Math.min(7, Math.max(1, t.kind === 'enum' ? t.values.length : t.kind === 'alias' || t.kind === 'abstract' ? 1 : t.fields.length)) * 20 + 10;
  const sizeOf = (g, i) => i.kind === 'function' ? { w: NODE_W, h: card(g, i).h } : i.w ? { w: i.w, h: i.h } : { w: TYPE_W, h: typeH(i) };
  const anchorOf = (g, i) => i.kind === 'function' && i.methods.length > 1 ? { w: NODE_W, h: card(g, i, i.methods, true).h } : sizeOf(g, i);   // decides the owning box, so folding never moves a function between boxes
  const shownH = (g, n) => card(g, n, n.methods, n.methods.length >= MANY).h;   // height as first drawn
  const isType = i => ['record', 'abstract', 'enum', 'alias'].includes(i?.kind);

  const area = b => b.w * b.h;
  const ownerAt = (g, x, y, min = 0, self) => g.boxes.filter(b => b !== self && area(b) > min && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h).sort((a, b) => area(a) - area(b))[0]?.id || null;
  function reparent(g) {                   // smallest box around an item's centre owns it
    for (const b of g.boxes) b.parent = ownerAt(g, b.x + b.w / 2, b.y + b.h / 2, area(b), b);
    for (const n of g.nodes) { const s = anchorOf(g, n); n.parent = ownerAt(g, n.x + s.w / 2, n.y + s.h / 2); }
    prune(g);
  }
  function prune(g) {                      // drop arrows, calls and placed calls whose ends are gone
    const ids = nodeMap(g);
    g.edges = g.edges.filter(e => { const a = findPort(g, e.from, ids), b = findPort(g, e.to, ids); return a?.out && b && !b.out; });
    const walk = s => s.forEach(x => { if (x.kind === 'call' && !ids.has(x.call)) { x.kind = 'step'; x.text = x.text || 'call a function that was deleted'; x.call = ''; x.args = {}; } walk(x.body); walk(x.orelse); });
    for (const n of g.nodes) for (const m of n.methods) { m.calls = m.calls.filter(c => ids.has(c.node)); walk(m.outline); }
  }

  const units = g => g.nodes.flatMap(n => n.methods.map(m => ({ n, m, id: n.id + '/' + m.id })));
  function unitEdges(g) { const nodes = nodeMap(g); return g.edges.map(e => { const a = findPort(g, e.from, nodes), b = findPort(g, e.to, nodes); return a && b ? { e, a: a.n.id + '/' + a.m.id, b: b.n.id + '/' + b.m.id } : null; }).filter(Boolean); }
  function topo(g) {                       // build order: data arrows and calls come first; ties broken by position
    const U = units(g), deps = new Map(U.map(u => [u.id, new Set()])), of = new Map(g.nodes.map(n => [n.id, n.methods.map(m => n.id + '/' + m.id)]));
    const data = unitEdges(g); data.forEach(x => deps.get(x.b).add(x.a));
    const hard = new Map([...deps].map(([k, v]) => [k, new Set(v)]));
    U.forEach(u => u.m.calls.forEach(c => { const l = of.get(c.node); if (l && String(c.node).split('/')[0] !== u.n.id) l.forEach(k => deps.get(u.id).add(k)); }));
    const sorted = [...U].sort((a, b) => a.n.x - b.n.x || a.n.y - b.n.y || (a.id < b.id ? -1 : 1));
    const run = D => {                     // always the lowest-sorted ready unit next; what never gets ready is left, in order
      const need = [], after = new Map(), ready = [], out = [], done = new Set(), taken = [];
      const push = v => { let i = ready.push(v) - 1; for (let p; i && ready[p = (i - 1) >> 1] > v; i = p) ready[i] = ready[p]; ready[i] = v; };
      const pop = () => { const top = ready[0], v = ready.pop(); if (ready.length) { let i = 0; for (let c; (c = 2 * i + 1) < ready.length; i = c) { if (c + 1 < ready.length && ready[c + 1] < ready[c]) c++; if (ready[c] >= v) break; ready[i] = ready[c]; } ready[i] = v; } return top; };
      sorted.forEach((u, i) => { const d = D.get(u.id); need[i] = d.size; if (!d.size) push(i); d.forEach(k => after.get(k)?.push(i) || after.set(k, [i])); });
      while (ready.length) { const i = pop(), u = sorted[i]; taken[i] = true; out.push(u); if (!done.has(u.id)) { done.add(u.id); after.get(u.id)?.forEach(j => { if (!--need[j]) push(j); }); } }
      return { order: out, left: sorted.filter((_, i) => !taken[i]) };
    };
    const h = run(hard); if (h.left.length) return { order: h.order.concat(h.left), cycle: h.left.map(u => u.n.id) };
    const f = run(deps); if (!f.left.length) return { order: f.order, cycle: [] };      // functions that call each other: fall back to data order
    const rest = new Set(f.left.map(u => u.id)); return { order: f.order.concat(h.order.filter(u => rest.has(u.id))), cycle: [] };
  }
  function reaches(g, from, to) { const E = unitEdges(g), seen = new Set(), st = [from]; while (st.length) { const x = st.pop(); if (x === to) return true; if (seen.has(x)) continue; seen.add(x); E.forEach(e => e.a === x && st.push(e.b)); } return false; }
  function canConnect(g, from, to, env = envOf(g)) {
    const a = findPort(g, from), b = findPort(g, to); if (!a?.out || !b || b.out) return 'Connect an output to an input';
    if (a.n === b.n && a.m === b.m) return 'A function can’t feed itself';
    if (!fits(a.p.type, b.p.type, withVars(env, a.m.params, b.m.params))) return `${canon(a.p.type) || 'untyped'} can’t go into ${b.p.name}: ${canon(b.p.type) || 'untyped'}`;
    if (reaches(g, b.n.id + '/' + b.m.id, a.n.id + '/' + a.m.id)) return 'That arrow would make a loop';
    return null;
  }
  const steps = (list, f, depth = 0) => list.forEach(s => { f(s, depth); steps(s.body, f, depth + 1); steps(s.orelse, f, depth + 1); });
  const findStep = (list, id) => { for (let i = 0; i < list.length; i++) { const s = list[i]; if (s.id === id) return { list, i, s }; const r = findStep(s.body, id) || findStep(s.orelse, id); if (r) return r; } return null; };
  const outNames = s => String(s.out || '').split(/,(?![^\[{]*[\]}])/).map(x => x.trim()).filter(Boolean).map(x => { const [n, t] = x.split(/:(.*)/s); return { name: n.trim(), type: (t || '').trim() }; });
  function scope(g, n, m, stopId) {        // variables available just before a step, with their types
    const vars = new Map(inputsOf(g, n, m).map(p => [p.name, p.type || 'Any'])); let done = false;
    const add = s => { const t = s.kind === 'call' ? nodeOf(g, s.call)?.methods[0].outputs || [] : []; outNames(s).forEach((o, i) => vars.set(o.name, o.type || t[i]?.type || 'Any')); };
    const walk = l => { for (const s of l) { if (done || s.id === stopId) { done = true; return; } const had = new Set(vars.keys()); if (s.kind === 'for') { const v = /^\s*(?:for\s+)?([\p{L}_]\w*)\s+in\s+([\p{L}_]\w*)/u.exec(s.text); if (v) { const c = tryType(vars.get(v[2])); vars.set(v[1], c?.a?.[0] && ['list', 'set', 'array'].includes(c.n) ? show(c.a[0]) : 'Any'); } } walk(s.body); if (done) return; if (s.kind === 'for' || s.kind === 'while') [...vars.keys()].forEach(k => had.has(k) || vars.delete(k)); walk(s.orelse); if (done) return; add(s); } };
    walk(m.outline); return [...vars].map(([name, type]) => ({ name, type }));
  }
  function autoArgs(g, n, m, step) {       // fill a placed call from variables whose type (and preferably name) match
    const t = nodeOf(g, step.call); if (!t) return; const vars = scope(g, n, m, step.id), env = withVars(envOf(g), m.params, t.methods[0].params);
    for (const p of inputsOf(g, t, t.methods[0])) { if (step.args[p.name]) continue; const ok = vars.filter(v => canon(v.type) !== 'Any' && canon(p.type) !== 'Any' && fits(v.type, p.type, env)), hit = ok.find(v => v.name === p.name) || (ok.length === 1 && !PRIM[canon(p.type)] ? ok[0] : null); if (hit) step.args[p.name] = hit.name; }
    if (!step.out) step.out = t.methods[0].outputs.map(o => o.name).join(', ');
  }

  // ================= validation =================
  function validate(g) {                   // level 'error' blocks good code; 'note' is unfinished work
    const P = [], add = (id, msg, fix) => P.push({ id, msg, fix, level: 'error' }), note = (id, msg) => P.push({ id, msg, level: 'note' });
    const env = envOf(g), langs = languages(g), nodes = nodeMap(g), filed = g.nodes.some(x => x.file), label = l => LANGS.get(l)?.label, modLang = moduleLang();
    const okName = (id, what, s, l) => { const d = getLang(l).names; if (!d.valid(s || '')) add(id, `${what} “${s || ''}” isn’t a valid ${label(l)} name`); else if (d.keywords.includes(s)) add(id, `${what} “${s}” is a reserved word`); };
    const known = new Set([...Object.keys(PRIM), ...Object.keys(CONTAINER), ...Object.keys(ABSTRACT), ...env.types.keys(), ...g.externals]);
    const checkType = (id, where, s, params = []) => { const { t, e } = parsed(s); if (!t) return add(id, s ? `${where}: ${e}` : `${where} has no type`); const vars = params.map(p => parseParam(p).name); for (const n of names(t)) if (!known.has(n) && !vars.includes(n) && !n.includes('.')) add(id, `${where}: type ${n} isn’t defined`, { define: n }); };
    const dup = (id, list, what) => { const s = new Set(); list.forEach(x => { if (x && s.has(x)) add(id, `${what} “${x}” is used twice`); s.add(x); }); };
    const fileOk = (id, what, f, l) => { if (f && !cleanFile(f, l).endsWith(getLang(l).ext)) add(id, `${what} is ${label(l)} but its file is ${f}`); };
    const hasKind = (id, name, kind, l) => { if (!getLang(l).nodes[kind]) add(id, `${name} is ${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}, which ${label(l)} doesn’t have`); };
    const ctx = { add, note, env, langs, nodes, okName, checkType };

    const seenT = new Set();
    for (const t of [...g.types, ...g.boxes.filter(b => b.kind === 'class')]) {
      const l = t.lang || langs[0]; okName(t.id, 'Type name', t.name, l);
      if (PRIM[t.name] || CONTAINER[t.name] || ALIAS[t.name] || ABSTRACT[t.name]) add(t.id, `Type name “${t.name}” is built in`); if (seenT.has(t.name)) add(t.id, `Type “${t.name}” is defined twice`); seenT.add(t.name);
      (t.lang ? [t.lang] : langs).forEach(x => hasKind(t.id, t.name, t.kind, x));
      const ps = t.params || []; dup(t.id, (t.fields || []).map(f => f.name), `${t.name} field`);
      if (t.kind === 'record' || t.kind === 'class') t.fields.forEach(f => { okName(t.id, `${t.name} field`, f.name, l); checkType(t.id, `${t.name}.${f.name}`, f.type, ps); });
      if (t.kind === 'alias') checkType(t.id, `Alias ${t.name}`, t.target, ps);
      if (t.kind === 'enum') { if (!t.values.length) note(t.id, `Enum ${t.name} has no values`); t.values.forEach(v => okName(t.id, `${t.name} value`, v, l)); dup(t.id, t.values, `${t.name} value`); }
      if (t.super) { checkType(t.id, `${t.name} supertype`, t.super.split(/,(?![^\[{]*[\]}])/)[0], ps); }
      for (const x of langs) if (!t.lang || t.lang === x) LANGS.get(x).check?.type?.(g, t, ctx);
      { let s = t, k = 0; while ((s = env.types.get(tryType(s.super)?.n)) && k++ < 50); if (k >= 50) add(t.id, `${t.name} is its own supertype`); }
      fileOk(t.id, t.name, t.file, t.lang || langOfFile(t.file) || l);
    }
    const mods = new Map();
    for (const b of g.boxes) {
      const up = chain(g, b);
      if (b.kind === 'class') { if (up.some(x => x.kind === 'class')) add(b.id, `Class ${b.name} sits inside another class`); }
      if (b.kind === 'module') {
        const l = b.lang || modLang;
        if (!l) add(b.id, `Module ${b.name}: no installed language has modules`);
        else if (!getLang(l).names.valid(b.name)) add(b.id, `Module name “${b.name}” isn’t valid`);
        if (up.some(x => x.kind === 'class')) add(b.id, `Module ${b.name} sits inside a class`);
        const p = [...modulesOf(g, b), b].map(x => x.name).join('.'); if (mods.has(l + ':' + p)) add(b.id, `Two modules are both called ${p}`); mods.set(l + ':' + p, 1);
      }
    }
    const sigs = new Map(), fmod = new Map(); for (const l of langs) if (LANGS.get(l).nodes.module) allTypes(g, l).forEach(t => fmod.set(typeFile(g, t, l), ''));   // types belong to the main module
    for (const n of g.nodes) {
      const l = langOf(g, n), c = classOf(g, n), def = getLang(l), dispatch = def.rules.methods === 'dispatch', scope = def.rules.classes === 'scope'; okName(n.id, 'Function name', n.name, l);
      hasKind(n.id, n.name, 'function', l);
      const boxes = modulesOf(g, n), mod = boxes.map(b => b.name).join('.'), odd = boxes.find(b => (b.lang || modLang) !== l); if (odd) add(n.id, `${n.name} is ${def.label} but sits in a ${label(odd.lang || modLang)} module box`);
      if (!n.description.trim() && !n.methods.some(m => m.description.trim())) note(n.id, `${n.name} has no description`);
      if (c && c.fields.some(f => f.name === n.name)) add(n.id, `${c.name} has both a field and a method called ${n.name}`);
      if (seenT.has(n.name) && !def.rules.functionMayShareTypeName) add(n.id, `${n.name} is also the name of a type`);
      if (!n.file && !n.methods.every(m => m.file) && !(c && (c.file || scope)) && filed) note(n.id, `${n.name} has no file, so it goes in ${fileOf(g, n)}`);
      const k = l + ':' + (dispatch ? mod + ':' + n.name : fileOf(g, n) + ':' + (c?.id || '') + ':' + n.name);
      if (sigs.has(k) && !(dispatch && c && classOf(g, nodes.get(sigs.get(k))) !== c)) add(n.id, dispatch ? `There are two ${n.name} nodes. Make them methods of one function` : `${n.name} is defined twice in ${fileOf(g, n)}`); sigs.set(k, n.id);
      for (const m of n.methods) {
        const who = methodLabel(g, n, m), a = inputsOf(g, n, m), v = [...m.params, ...(c?.params || [])];
        dup(n.id, a.map(p => p.name), `${who} input`); dup(n.id, m.outputs.map(p => p.name), `${who} output`);
        m.inputs.forEach(p => { okName(n.id, `${who} input`, p.name, l); checkType(n.id, `${who} input ${p.name}`, p.type, v); }); m.outputs.forEach(p => { okName(n.id, `${who} output`, p.name, l); checkType(n.id, `${who} output ${p.name}`, p.type, v); });
        m.errors.forEach(e => { if (!/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(e)) add(n.id, `${who} error “${e}” isn’t a valid name`); }); fileOk(n.id, who, m.file || n.file, l);
        const pos = m.inputs.filter(p => !p.kw && !p.star), bad = pos.findIndex((p, i) => !p.default && pos.slice(0, i).some(q => q.default)); if (bad >= 0) add(n.id, `${who}: ${pos[bad].name} needs a default, because an earlier input has one`);
        if (def.nodes.module) { const f = fileOf(g, n, m); if (fmod.has(f) && fmod.get(f) !== mod) add(n.id, `${f} holds code from two modules (${fmod.get(f) || 'the main module'} and ${mod || 'the main module'})`); else fmod.set(f, mod); }
        const placed = new Set(); steps(m.outline, s => { if (s.kind === 'call') { placed.add(s.call); const t = nodes.get(s.call); if (t) { const miss = inputsOf(g, t, t.methods[0]).filter(p => !p.default && !p.star && !s.args[p.name]); if (t.methods.length === 1 && miss.length) note(n.id, `${who}: the call to ${t.name} needs ${miss.map(p => p.name).join(', ')}`); if (!m.calls.some(q => q.node === t.id) && langOf(g, t) !== l && !bridge(l, langOf(g, t))) add(n.id, noBridge(who, methodLabel(g, t, t.methods[0]), l, langOf(g, t))); } } });
        for (const q of m.calls) { const t = nodes.get(q.node); if (!m.status && !q.uncertain && !placed.has(q.node)) note(n.id, `${who} lists ${t.name} but doesn’t place it in the outline`); const to = langOf(g, t); if (to === l) continue;
          if (classOf(g, t)) add(n.id, `${who} calls ${methodLabel(g, t, t.methods[0])}, but class methods can’t be called across languages yet`);
          if (!bridge(l, to)) add(n.id, noBridge(who, methodLabel(g, t, t.methods[0]), l, to));
        }
      }
      if (n.methods.length > 1 && def.rules.methods === 'none') add(n.id, `${n.name} has ${n.methods.length} methods, but a ${def.label} function has only one`);
      else if (n.methods.length > 1) {
        const sides = new Map(), side = m => sides.get(m) || sides.set(m, clashSide(g, n, m)).get(m);
        for (let i = 0; i < n.methods.length; i++) for (let j = i + 1; j < n.methods.length; j++) { const r = clash(g, n, n.methods[i], n.methods[j], env, side); if (r === 'same') add(n.id, `${n.name}(${sigText(g, n, n.methods[i])}) is defined twice`); else if (r === 'ambiguous' && dispatch) add(n.id, `${methodLabel(g, n, n.methods[i])} and ${methodLabel(g, n, n.methods[j])} are ambiguous: some calls match both and neither is more specific`); }
      }
      def.check?.function?.(g, n, ctx);
    }
    for (const e of g.edges) { const a = findPort(g, e.from, nodes), b = findPort(g, e.to, nodes); if (!a || !b) continue; if (!fits(a.p.type, b.p.type, withVars(env, a.m.params, b.m.params))) add(e.id, `${a.n.name}.${a.p.name} (${canon(a.p.type)}) no longer fits ${b.n.name}.${b.p.name} (${canon(b.p.type)})`); if (langOf(g, a.n) !== langOf(g, b.n)) for (const x of [a, b]) if (classOf(g, x.n) && langOf(g, x.n) !== g.language) add(e.id, `${methodLabel(g, x.n, x.m)} is a class method in the other language, which the bridge can’t call yet`); const gap = arrowGap(g, langOf(g, a.n), langOf(g, b.n)); if (gap) add(e.id, noBridge(methodLabel(g, a.n, a.m), methodLabel(g, b.n, b.m), ...gap)); }
    const loop = topo(g).cycle; if (loop.length) add(loop[0], 'The data arrows form a loop');
    for (const l of langs) LANGS.get(l).check?.project?.(g, ctx);
    if (g.packages?.known.length) { const k = new Set(g.packages.known); P.forEach(p => { if (p.level === 'error' && k.has(p.msg)) p.level = 'known'; }); }   // quirks that were in the code when it was imported
    return P;
  }
  // What clash needs to know about one method, so validate can work it out once for all its pairs.
  const clashSide = (g, n, m) => { const x = inputsOf(g, n, m).filter(p => !p.kw); return { x, star: x.some(p => p.star), types: x.map(p => canon(p.type)), vars: m.params.map(parseParam) }; };
  function clash(g, n, a, b, env = envOf(g), side = m => clashSide(g, n, m)) {
    const A = side(a), B = side(b), x = A.x, y = B.x; if (x.length !== y.length || A.star || B.star) return null;
    const vars = new Map(env.vars); for (const v of A.vars) vars.set(v.name, v.bound); for (const v of B.vars) vars.set(v.name, v.bound);
    const e = { types: env.types, vars }, le = (P, Q, i) => Q.types[i] === 'Any' || (P.types[i] !== 'Any' && fits(P.x[i].type, Q.x[i].type, e));
    const ab = x.map((p, i) => le(A, B, i)), ba = x.map((p, i) => le(B, A, i)); if (ab.every(Boolean) && ba.every(Boolean)) return 'same';
    if (!ab.every((v, i) => v || ba[i])) return null; if (ab.every(Boolean) || ba.every(Boolean)) return null;
    const meet = x.map((p, i) => ab[i] ? p : y[i]); // a third method that covers exactly the overlap resolves it
    return n.methods.some(m => m !== a && m !== b && side(m).x.every((p, i) => meet[i] && key(T(p.type)) === key(T(meet[i].type)))) ? null : 'ambiguous';
  }
  function allTypes(g, lang) { return [...g.types.filter(t => typeLangs(g, t).includes(lang)), ...g.boxes.filter(b => b.kind === 'class' && b.lang === lang)]; }
  const typeDeps = t => { const s = new Set(); [t.super, t.kind === 'alias' ? t.target : '', ...(t.kind === 'record' || t.kind === 'class' ? t.fields.map(f => f.type) : []), ...(t.params || []).map(p => parseParam(p).bound)].forEach(x => { const q = tryType(x); if (q) names(q, s); }); s.delete(t.name); return s; };
  function sortedTypes(g, lang) { let left = allTypes(g, lang); const by = new Set(left.map(t => t.name)), out = [], done = new Set(), need = new Map(left.map(t => [t, [...typeDeps(t)]])); while (left.length) { const i = left.findIndex(t => need.get(t).every(n => !by.has(n) || done.has(n))); if (i < 0) return { list: out.concat(left), cycle: true }; done.add(left[i].name); out.push(left[i]); left = left.filter((_, k) => k !== i); } return { list: out, cycle: false }; }
  // ================= review: structural findings, no model involved =================
  function deps(g) {                       // file -> file, with the reason for each dependency
    const D = new Map(), add = (a, b, why) => { if (a !== b) { const k = a + '\n' + b; D.set(k, [...(D.get(k) || []), why]); } }, own = {}; for (const l of languages(g)) { own[l] = new Map(allTypes(g, l).map(t => [t.name, t.kind === 'class' ? fileOf(g, t) : typeFile(g, t, l)])); }
    for (const { n, m } of units(g)) { const f = fileOf(g, n, m), l = langOf(g, n); m.calls.forEach(c => { const t = nodeOf(g, c.node); if (t) add(f, fileOf(g, t, t.methods[0]), `${n.name} calls ${t.name}`); }); [...m.inputs, ...m.outputs].forEach(p => { const t = tryType(p.type); if (t) names(t).forEach(x => own[l].has(x) && add(f, own[l].get(x), `${n.name} uses ${x}`)); }); }
    for (const l of languages(g)) allTypes(g, l).forEach(t => typeDeps(t).forEach(x => own[l].has(x) && add(own[l].get(t.name), own[l].get(x), `${t.name} uses ${x}`)));
    return [...D].map(([k, why]) => { const [a, b] = k.split('\n'); return { a, b, why: [...new Set(why)] }; });
  }
  function cycles(ids, edges) {            // strongly connected components with more than one member
    const adj = new Map(ids.map(i => [i, []])); edges.forEach(([a, b]) => adj.get(a)?.push(b)); let n = 0; const num = new Map(), low = new Map(), st = [], on = new Set(), out = [];
    for (const r of ids) { if (num.has(r)) continue; const work = [[r, 0]]; num.set(r, n); low.set(r, n++); st.push(r); on.add(r);
      while (work.length) { const top = work.at(-1), [v, i] = top; if (i < adj.get(v).length) { top[1]++; const w = adj.get(v)[i]; if (!num.has(w)) { num.set(w, n); low.set(w, n++); st.push(w); on.add(w); work.push([w, 0]); } else if (on.has(w)) low.set(v, Math.min(low.get(v), num.get(w))); } else { work.pop(); if (work.length) { const u = work.at(-1)[0]; low.set(u, Math.min(low.get(u), low.get(v))); } if (low.get(v) === num.get(v)) { const c = []; let w; do { w = st.pop(); on.delete(w); c.push(w); } while (w !== v); if (c.length > 1) out.push(c); } } } }
    return out;
  }
  function review(g) {
    const R = [], add = (kind, id, msg, ids) => R.push({ kind, id, msg, ids: ids || [id] }), D = deps(g), files = [...new Set(D.flatMap(d => [d.a, d.b]))];
    for (const c of cycles(files, D.map(d => [d.a, d.b]))) { const s = new Set(c), why = D.filter(d => s.has(d.a) && s.has(d.b)).slice(0, 4).map(d => d.why[0]); add('Circular files', null, `${c.sort().join(', ')} depend on each other (${why.join('; ')})`, units(g).filter(u => s.has(fileOf(g, u.n, u.m))).map(u => u.n.id)); }
    const callers = new Map(g.nodes.map(n => [n.id, new Set()])), callees = new Map(g.nodes.map(n => [n.id, new Set()]));
    units(g).forEach(({ n, m }) => m.calls.forEach(c => { if (c.node !== n.id) { callers.get(c.node)?.add(n.id); callees.get(n.id).add(c.node); } }));
    const wired = new Set(g.edges.flatMap(e => [e.from.node, e.to.node])), anyCalls = [...callers.values()].some(s => s.size);
    const med = a => { a = a.filter(Boolean).sort((x, y) => x - y); return a.length ? a[a.length >> 1] : 0; }, limIn = Math.max(12, 4 * med([...callers.values()].map(s => s.size))), limOut = Math.max(10, 4 * med([...callees.values()].map(s => s.size)));
    for (const n of g.nodes) {
      const i = callers.get(n.id).size, o = callees.get(n.id).size, dunder = /^__|\./.test(n.name);
      const pub = g.packages?.imported && !/^_/.test(n.name) && (!getLang(langOf(g, n)).rules.exportList || !g.nodes.some(x => x.exported)); if (anyCalls && !i && !wired.has(n.id) && !dunder && !n.exported && !pub && !(n.decorators || []).length) add('Nothing calls it', n.id, `${n.name} isn’t called by anything in the graph. It may be an entry point, or unused`);
      if (i > limIn) add('Called a lot', n.id, `${n.name} is called by ${i} functions, so changing it is risky`);
      if (o > limOut) add('Calls a lot', n.id, `${n.name} calls ${o} other functions and may be doing too much`);
      for (const m of n.methods) { let k = 0, call = null; steps(m.outline, s => { if (s.kind !== 'return' || s.call) k++; if (s.call) call = s; }); if (m.status && k === 1 && call && m.outline.length <= 2 && call.pass && !dunder && call.call !== n.id) add('Only passes through', n.id, `${methodLabel(g, n, m)} only passes its inputs to ${nodeOf(g, call.call)?.name}`); if (m.inputs.filter(p => !p.star).length > 7) add('Many inputs', n.id, `${methodLabel(g, n, m)} has ${m.inputs.length} inputs`); }
    }
    const trio = new Map(); for (const { n, m } of units(g)) { const p = m.inputs.filter(p => !p.star && !/^(self|args|kwargs|x|y|n|io)$/.test(p.name)).map(p => p.name + ': ' + (canon(p.type) || 'Any')).sort(); if (p.length > 12) continue; for (let a = 0; a < p.length; a++) for (let b = a + 1; b < p.length; b++) for (let c = b + 1; c < p.length; c++) { const k = [p[a], p[b], p[c]].join(', '); (trio.get(k) || trio.set(k, new Set()).get(k)).add(n.id); } }
    const best = [...trio].filter(([, s]) => s.size >= 3).sort((a, b) => b[1].size - a[1].size), used = new Set(); for (const [k, s] of best) { const sig = [...s].sort().join(); if (used.has(sig)) continue; used.add(sig); if (used.size > 5) break; add('Inputs that travel together', [...s][0], `${k} appear together in ${s.size} functions (${[...s].map(i => nodeOf(g, i).name).slice(0, 5).join(', ')}). They could be one type`, [...s]); }
    return R;
  }

  // ================= load and migrate =================
  function uuid() { const h = [...Array(32)].map(() => Math.floor(Math.random() * 16)); h[12] = 4; h[16] = 8 + (h[16] % 4); const s = h.map(x => x.toString(16)).join(''); return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`; }
  // Only languages whose names are reserved everywhere keep an empty slot, so that installing another one changes no graph.
  const slot = (l, v) => v !== '' || !!LANGS.get(l)?.rules.reservedEverywhere;
  const emptyImports = () => Object.fromEntries(IDS.filter(l => slot(l, '')).map(l => [l, '']));
  const blank = (name, language) => ({ format: 'code-graph', version: 2, uuid: uuid(), name: name || 'New project', language: language || IDS[0], description: '', imports: emptyImports(), externals: [], types: [], boxes: [], nodes: [], edges: [], proposals: [], baseline: null, packages: null });
  const S = v => v == null ? '' : String(v), N = (v, d) => Number.isFinite(+v) && v !== null ? Math.round(+v) : d, A = v => Array.isArray(v) ? v : [], L = v => LANGS.has(v) ? v : '';
  // Tags are the person's own labels. They describe the graph and never reach the code.
  const cleanTags = v => { const out = new Map(); for (const x of A(v)) { const t = S(x).trim().replace(/^#+/, '').trim(), k = t.toLowerCase(); if (t && !out.has(k)) out.set(k, t); } return [...out.values()]; };   // the first spelling is kept
  const setTags = (item, v) => { const t = cleanTags(v); if (t.length) item.tags = t; else delete item.tags; return item; };   // the key is there only when set
  const newPort = (p, q = {}) => ({ id: S(q.id) || uid(p), name: S(q.name), type: S(q.type), default: S(q.default), kw: !!q.kw, star: q.star === '*' || q.star === '**' ? q.star : '' });
  const newStep = (q = {}) => ({ id: S(q.id) || uid('s'), kind: ['step', 'call', 'if', 'for', 'while', 'return'].includes(q.kind) ? q.kind : 'step', text: S(q.text), out: S(q.out), call: S(q.call), args: q.args && typeof q.args === 'object' && !Array.isArray(q.args) ? Object.fromEntries(Object.entries(q.args).map(([k, v]) => [k, S(v)])) : {}, body: A(q.body).map(newStep), orelse: A(q.orelse).map(newStep), ...(q.pass ? { pass: true } : {}) });
  const newMethod = (q = {}) => ({ id: S(q.id) || uid('m'), description: S(q.description), params: A(q.params).map(S), inputs: A(q.inputs).map(p => newPort('i', p)), outputs: A(q.outputs).map(p => newPort('o', p)), errors: A(q.errors).map(S), tests: A(q.tests).map(S), calls: A(q.calls).map(c => typeof c === 'string' ? { node: c } : { node: S(c.node), ...(c.uncertain ? { uncertain: true } : {}) }), outline: A(q.outline).map(newStep), file: S(q.file), status: ['implemented', 'tested'].includes(q.status) ? q.status : '' });
  const newNode = (q = {}, lang) => ({ id: S(q.id) || uid('n_'), kind: 'function', name: S(q.name), lang: L(q.lang) || lang || IDS[0], file: S(q.file), description: S(q.description), ...setTags({}, q.tags), decorators: A(q.decorators).map(S), async: !!q.async, exported: !!q.exported, methods: (A(q.methods).length ? q.methods : [{ ...q, id: 'm1', description: '', file: '' }]).map(newMethod), parent: null, x: N(q.x, 0), y: N(q.y, 0) });
  const newField = f => ({ name: S(f.name), type: S(f.type), default: S(f.default) });
  const newType = (q = {}) => ({ id: S(q.id) || uid('t_'), kind: ['record', 'abstract', 'enum', 'alias'].includes(q.kind) ? q.kind : 'record', name: S(q.name), lang: L(q.lang), file: S(q.file), description: S(q.description), ...setTags({}, q.tags), params: A(q.params).map(S), super: S(q.super), fields: A(q.fields).map(newField), values: A(q.values).map(S), target: S(q.target), mutable: !!q.mutable, decorators: q.decorators === undefined ? null : q.decorators === null ? null : A(q.decorators).map(S), x: N(q.x, null), y: N(q.y, null) });
  // A group box's own colour and background opacity, and any box's place in the layer order. Each key is there only when set.
  const BOX_COLORS = ['red', 'olive', 'green', 'teal', 'blue', 'purple', 'pink', 'grey'];
  function boxLook(b, q) {
    if (b.kind === 'group') {               // the colour reaches a style attribute, so only these forms get through
      const c = q.color, o = q.opacity;
      if (BOX_COLORS.includes(c)) b.color = c; else if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) b.color = c.toLowerCase();
      if ((typeof o === 'number' || typeof o === 'string' && o.trim()) && Number.isFinite(+o)) b.opacity = Math.min(100, Math.max(0, Math.round(+o)));
    }
    const z = N(q.z, 0); if (z) b.z = z; return b;
  }
  const newBox = (q = {}, lang) => boxLook({ id: S(q.id) || uid('b_'), kind: ['class', 'module', 'group'].includes(q.kind) ? q.kind : 'group', name: S(q.name), description: S(q.description), ...(q.kind === 'class' && setTags({}, q.tags)), lang: q.kind === 'module' ? (LANGS.get(q.lang)?.nodes.module ? q.lang : moduleLang()) : q.kind === 'class' ? L(q.lang) || lang || IDS[0] : '', file: S(q.file), super: S(q.super), params: A(q.params).map(S), fields: A(q.fields).map(newField), decorators: q.decorators == null ? null : A(q.decorators).map(S), parent: null, x: N(q.x, 0), y: N(q.y, 0), w: Math.max(120, N(q.w, 340)), h: Math.max(80, N(q.h, 240)) }, q);
  const boxArea = b => b.w * b.h;
  // Bottom to top: by z, then large boxes first, then as listed.
  const boxOrder = boxes => [...boxes].sort((a, b) => (a.z || 0) - (b.z || 0) || boxArea(b) - boxArea(a));
  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  function moveBox(g, id, where) {         // 'front', 'forward', 'backward' or 'back'; true if anything changed
    const order = boxOrder(g.boxes), i = order.findIndex(b => b.id === id), me = order[i]; if (!me) return false;
    const over = b => b !== me && overlaps(me, b);
    const to = where === 'front' ? order.length - 1 : where === 'back' ? 0 : where === 'forward' ? order.findIndex((b, k) => k > i && over(b)) : order.findLastIndex((b, k) => k < i && over(b));
    if (to < 0 || to === i) return false;   // a step past a box it doesn't touch would look like nothing happened
    order.splice(i, 1); order.splice(to, 0, me);
    let z = 0, last = null;                // as little z as gives this order: none where size and listing already do
    for (const b of order) {
      if (last && (boxArea(last) - boxArea(b) || g.boxes.indexOf(b) - g.boxes.indexOf(last)) < 0) z++;
      if (z) b.z = z; else delete b.z; last = b;
    }
    return true;
  }
  // Relabelling a language that isn't here would quietly break the project, so say so instead.
  function installed(x) {
    const need = (v, what) => { if (typeof v === 'string' && v && !LANGS.has(v)) throw Object.assign(new Error(`${what} uses the language “${v}”, which isn’t installed`), { code: 'LANGUAGE' }); };
    need(x.language, 'This project');
    A(x.nodes).forEach(n => need(n?.lang, `Function ${S(n?.name)}`));
    A(x.types).forEach(t => need(t?.lang, `Type ${S(t?.name)}`));
    A(x.boxes).forEach(b => { if (b?.kind === 'class' || b?.kind === 'module') need(b.lang, `The ${b.kind} ${S(b.name)}`); });
  }
  // Every string a reader saved is kept. `imported` and `known` are ours.
  function newPackages(p) {
    const own = ['python', 'julia', 'pydir', 'imported', 'known'], more = [...new Set([...IDS, ...Object.keys(p)])].filter(k => !own.includes(k) && typeof p[k] === 'string' && (!LANGS.has(k) || slot(k, p[k])));
    return { python: p.python == null ? null : S(p.python), julia: S(p.julia), pydir: S(p.pydir), ...Object.fromEntries(more.map(k => [k, p[k]])), imported: !!p.imported, known: A(p.known).map(S) };
  }
  // A graph of one folder names it, relative to the project folder. Anything that could point outside is dropped.
  const cleanSource = v => { const s = typeof v === 'string' ? v.replace(/\\/g, '/') : '', p = s.split('/').filter(q => q && q !== '.'); return s.startsWith('/') || /^[A-Za-z]:/.test(s) || p.includes('..') ? '' : p.join('/'); };
  const graphFile = source => source ? `codegraph_${source.replace(/\//g, '_')}.json` : 'graph.json';
  // The arrangeable tabs' own places and groups: { [tab]: { pos: {itemKey: [x, y]}, groups: [{ id, name, description, color?, opacity?, items }] } }.
  const TABS = ['file', 'call', 'type', 'deps', 'flow'];
  const isKey = k => typeof k === 'string' && !!k && k !== '__proto__' && k.length <= 1000, isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  function newViews(v, ids) {              // only what is sound is kept, and null when that is nothing. `ids` are those already taken
    const out = {};
    for (const tab of TABS) {
      const t = isObj(v) && Object.hasOwn(v, tab) ? v[tab] : null; if (!isObj(t)) continue;
      const groups = [], taken = new Set(), renamed = new Map();
      for (const q of A(t.groups)) {
        if (!isObj(q)) continue; const items = [...new Set(A(q.items))].filter(k => isKey(k) && !taken.has(k)); if (!items.length) continue; items.forEach(k => taken.add(k));
        let id = S(q.id); if (!/^[\w-]{1,60}$/.test(id) || id === '__proto__' || ids.has(id)) { const to = uid('g_'); if (tab === 'file') renamed.set(id, to); id = to; } ids.add(id);   // only a Files group has a place of its own, under its id
        const { color, opacity } = boxLook({ kind: 'group' }, q);
        groups.push({ id, name: S(q.name), description: S(q.description), ...(color && { color }), ...(opacity !== undefined && { opacity }), items });
      }
      const pos = Object.fromEntries(Object.entries(isObj(t.pos) ? t.pos : {}).filter(([k, p]) => isKey(k) && Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)).map(([k, p]) => [renamed.get(k) || k, [p[0], p[1]]]));
      const kept = { ...(Object.keys(pos).length && { pos }), ...(groups.length && { groups }) }; if (Object.keys(kept).length) out[tab] = kept;
    }
    return Object.keys(out).length ? out : null;
  }
  function normalize(x, inner) {           // accepts version 1 and 2; fills gaps and drops what doesn't belong
    if (!x || typeof x !== 'object' || !Array.isArray(x.nodes)) throw new Error('This file isn’t a code graph');
    installed(x);
    const lang = L(x.language) || IDS[0], g = blank(S(x.name), lang), old = !(x.version >= 2); if (/^[0-9a-f-]{36}$/.test(S(x.uuid))) g.uuid = x.uuid;
    const source = cleanSource(x.source); if (source) g.source = source;   // no key at all for a whole project
    g.description = S(x.description); g.imports = emptyImports(); for (const [k, v] of Object.entries(x.imports || {})) if (!LANGS.has(k) || slot(k, S(v))) g.imports[k] = S(v); g.externals = A(x.externals).map(S); if (x.packages && typeof x.packages === 'object') g.packages = newPackages(x.packages);
    g.types = A(x.types).map(newType); g.boxes = A(x.boxes).map(b => newBox(b, lang)); g.nodes = A(x.nodes).map(n => newNode(n, lang));
    g.edges = A(x.edges).filter(e => e?.from && e?.to).map(e => ({ id: S(e.id) || uid('e_'), from: { node: S(e.from.node), port: S(e.from.port) }, to: { node: S(e.to.node), port: S(e.to.port) } }));
    const ids = new Set(); for (const i of [...g.nodes, ...g.boxes, ...g.types, ...g.edges]) { if (!/^[\w-]{1,60}$/.test(i.id) || ids.has(i.id)) { if (!g.nodes.includes(i)) i.id = uid('x_'); else if (ids.has(i.id)) i.id = uid('n_'); else i.id = i.id.replace(/[^\w-]/g, '_').slice(0, 60); } ids.add(i.id); }
    if (old) {                              // version 1: a module box was a file. Now the file tag says so, and the box is only a group (or a Julia module)
      reparent(g); const path = i => chain(g, i).filter(b => b.kind === 'module').map(b => snake(b.name)).reverse().join('/');
      for (const b of g.boxes) if (b.kind === 'class') b.file = (path(b) || 'core') + getLang(lang).ext;
      for (const n of g.nodes) if (!classOf(g, n) || getLang(lang).rules.classes === 'argument') n.file = (path(classOf(g, n) || n) || 'core') + getLang(lang).ext;
      for (const b of g.boxes) if (b.kind === 'module') { b.kind = 'group'; b.lang = ''; }
    }
    placeTypes(g); reparent(g);
    if (!inner) { const views = newViews(x.views, ids); if (views) g.views = views; }   // no key at all when nothing is stored
    if (!inner) { g.proposals = A(x.proposals).filter(p => p && Array.isArray(p.ops)).map(p => ({ id: S(p.id) || uid('p_'), by: S(p.by), summary: S(p.summary), ops: clone(p.ops) })); try { if (x.baseline?.graph) g.baseline = { name: S(x.baseline.name), at: N(x.baseline.at, 0), graph: normalize(x.baseline.graph, true) }; } catch (e) { if (e.code === 'LANGUAGE') throw e; g.baseline = null; } }
    return g;
  }
  function pack(g) {                       // drop empty fields for storage; normalize puts them back
    const thin = v => Array.isArray(v) ? v.map(thin) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k, x]) => k === 'python' || (k === 'jldir' && x === '') || (k === 'decorators' && x && !v.methods) || !(x === '' || x === null || x === false || (Array.isArray(x) && !x.length) || (typeof x === 'object' && !Object.keys(x).length)) && k !== 'parent').map(([k, x]) => [k, k === 'args' ? x : thin(x)])) : v;
    const { proposals, baseline, views, ...rest } = g; return { ...thin(rest), nodes: thin(g.nodes), ...(views ? { views: clone(views) } : {}), ...(proposals.length ? { proposals } : {}), ...(baseline ? { baseline: { name: baseline.name, at: baseline.at, graph: pack(baseline.graph) } } : {}) };
  }
  function placeTypes(g) {                 // types without a position go in a row under everything else
    const un = g.types.filter(t => t.x === null || t.y === null); if (!un.length) return; const all = [...g.boxes.map(b => ({ x: b.x, b: b.y + b.h })), ...g.nodes.map(n => ({ x: n.x, b: n.y + shownH(g, n) })), ...g.types.filter(t => t.x !== null).map(t => ({ x: t.x, b: t.y + typeH(t) }))];
    let x0 = all.length ? Math.min(...all.map(i => i.x)) : 0, y = all.length ? Math.max(...all.map(i => i.b)) + 50 : 0, x = x0, h = 0; for (const t of un) { if (x > x0 + 1300) { x = x0; y += h + 24; h = 0; } t.x = x; t.y = y; x += TYPE_W + 24; h = Math.max(h, typeH(t)); }
  }

  // ================= edit commands: used by the agent, the page's Claude button and proposals =================
  const pick = (g, ref) => { const s = S(ref), c = g.nodes.filter(n => n.id === s || n.name === s || (classOf(g, n) && classOf(g, n).name + '.' + n.name === s)); if (c.length === 1) return c[0]; const e = c.find(n => n.id === s); if (e) return e; throw new Error(c.length ? `“${s}” matches ${c.length} functions; use an id: ${c.map(n => n.id).join(', ')}` : `No function called “${s}”`); };
  const pickType = (g, ref) => g.types.find(t => t.id === ref || t.name === ref) || g.boxes.find(b => b.kind === 'class' && (b.id === ref || b.name === ref)) || (() => { throw new Error(`No type called “${S(ref)}”`); })();
  const pickMethod = (g, n, ref) => { if (!ref) return n.methods[0]; const m = n.methods.find(m => m.id === ref || sigText(g, n, m) === ref) || n.methods[+ref - 1]; if (!m) throw new Error(`${n.name} has no method “${ref}”`); return m; };
  const portRef = (g, s, out) => { const [f, p] = S(s).split(/\.(?=[^.]*$)/), n = pick(g, f); for (const m of n.methods) { const q = (out ? m.outputs : inputsOf(g, n, m)).find(x => x.name === p || x.id === p); if (q) return { node: n.id, port: q.id }; } throw new Error(`${n.name} has no ${out ? 'output' : 'input'} “${p}”`); };
  const mergePorts = (old, next, pre) => next.map(q => newPort(pre, { ...q, id: q.id || old.find(o => o.name === q.name)?.id }));
  function outlineFrom(g, list, m) {       // agents write calls by function name; turn them into links
    return A(list).map(q => { if (typeof q === 'string') q = { text: q }; const s = newStep({ ...q, body: [], orelse: [] }); if (q.call) { const t = pick(g, q.call); s.call = t.id; if (s.kind === 'step') s.kind = 'call'; if (!m.calls.some(c => c.node === t.id)) m.calls.push({ node: t.id }); const ok = new Set(t.methods.flatMap(x => inputsOf(g, t, x).map(p => p.name))); for (const k of Object.keys(s.args)) if (!ok.has(k)) throw new Error(`${t.name} has no input “${k}”`); } s.body = outlineFrom(g, q.body, m); s.orelse = outlineFrom(g, q.orelse, m); return s; });
  }
  const OPS = {
    set_description(g, o) { if (o.type) { pickType(g, o.type).description = S(o.description); return; } const n = pick(g, o.function); if (o.method) pickMethod(g, n, o.method).description = S(o.description); else n.description = S(o.description); },
    set_tags(g, o) { if (!Array.isArray(o.tags)) throw new Error('set_tags needs a list of tags'); setTags(o.type ? pickType(g, o.type) : pick(g, o.function), o.tags); },
    set_outline(g, o) { const n = pick(g, o.function), m = pickMethod(g, n, o.method); m.outline = outlineFrom(g, o.outline, m); steps(m.outline, s => { if (s.call) autoArgs(g, n, m, s); }); },
    add_function(g, o) {
      const lang = L(o.language) || langOfFile(o.file) || g.language; if (!o.name) throw new Error('A function needs a name');
      const box = o.class ? g.boxes.find(b => b.kind === 'class' && (b.name === o.class || b.id === o.class)) : null; if (o.class && !box) throw new Error(`No class called “${o.class}”`);
      const n = newNode({ ...o, methods: undefined, id: o.id, outline: [], calls: [], lang }, lang);
      if (box) { const inside = g.nodes.filter(x => classOf(g, x) === box), y = Math.max(box.y + 44, ...inside.map(x => x.y + sizeOf(g, x).h + 14)); n.x = box.x + 25; n.y = y; box.w = Math.max(box.w, NODE_W + 50); box.h = Math.max(box.h, y + 260 - box.y); }
      else { const s = [...g.nodes, ...g.boxes, ...g.types]; n.x = s.length ? Math.max(...s.map(i => i.x + sizeOf(g, i).w)) + 60 : 0; n.y = s.length ? Math.min(...s.map(i => i.y)) + g.nodes.filter(x => x.x === n.x).length * 40 : 0; const col = g.nodes.filter(x => Math.abs(x.x - n.x + NODE_W + 60) < 5 && !x.parent); if (col.length && col.length < 4 && col.every(x => x.fresh)) { n.x = col[0].x; n.y = Math.max(...col.map(x => x.y + sizeOf(g, x).h)) + 30; } }
      g.nodes.push(n); reparent(g); if (o.calls) o.calls.forEach(c => OPS.add_call(g, { function: n.id, call: c })); if (o.outline) OPS.set_outline(g, { function: n.id, outline: o.outline });
    },
    update_function(g, o) { const n = pick(g, o.function), m = pickMethod(g, n, o.method); if (o.name) n.name = S(o.name); if (o.description !== undefined) n.description = S(o.description); if (o.inputs) m.inputs = mergePorts(m.inputs, o.inputs, 'i'); if (o.outputs) m.outputs = mergePorts(m.outputs, o.outputs, 'o'); for (const k of ['errors', 'tests', 'params']) if (o[k]) m[k] = A(o[k]).map(S); if (o.decorators) n.decorators = A(o.decorators).map(S); prune(g); },
    add_method(g, o) { const n = pick(g, o.function); n.methods.push(newMethod({ ...o, outline: [], calls: [], id: undefined, status: '' })); if (o.outline) OPS.set_outline(g, { function: n.id, method: n.methods.at(-1).id, outline: o.outline }); },
    add_type(g, o) { if (!o.name) throw new Error('A type needs a name'); g.types.push(newType({ ...o, lang: o.language || o.lang, x: null, y: null })); placeTypes(g); },
    update_type(g, o) { const t = pickType(g, o.type); for (const k of ['name', 'description', 'super', 'target', 'file']) if (o[k] !== undefined) t[k] = S(o[k]); if (o.fields) t.fields = A(o.fields).map(newField); if (o.values) t.values = A(o.values).map(S); if (o.params) t.params = A(o.params).map(S); },
    connect(g, o) { const from = portRef(g, o.from, true), to = portRef(g, o.to, false), why = canConnect(g, from, to); if (why) throw new Error(why); g.edges = g.edges.filter(e => !(e.to.node === to.node && e.to.port === to.port)); g.edges.push({ id: uid('e_'), from, to }); },
    disconnect(g, o) { const to = portRef(g, o.to, false), k = g.edges.length; g.edges = g.edges.filter(e => !(e.to.node === to.node && e.to.port === to.port)); if (k === g.edges.length) throw new Error(`Nothing is connected to ${o.to}`); },
    add_call(g, o) { const n = pick(g, o.function), t = pick(g, o.call), m = pickMethod(g, n, o.method); if (!m.calls.some(c => c.node === t.id)) m.calls.push({ node: t.id }); },
    remove_call(g, o) { const n = pick(g, o.function), t = pick(g, o.call), m = pickMethod(g, n, o.method); m.calls = m.calls.filter(c => c.node !== t.id); steps(m.outline, s => { if (s.call === t.id) { s.kind = 'step'; s.text = s.text || `was a call to ${t.name}`; s.call = ''; } }); },
    set_file(g, o) { if (o.type) pickType(g, o.type).file = S(o.file); else { const n = pick(g, o.function); if (o.method) pickMethod(g, n, o.method).file = S(o.file); else n.file = S(o.file); } },
    remove(g, o) { if (o.type) { const t = pickType(g, o.type); g.types = g.types.filter(x => x !== t); g.boxes = g.boxes.filter(x => x !== t); } else { const n = pick(g, o.function); g.nodes = g.nodes.filter(x => x !== n); } prune(g); }
  };
  function apply(g, ops) {                 // returns a new graph, or throws and changes nothing. New type errors are refused.
    const h = clone(g), before = new Set(validate(g).filter(p => p.level === 'error').map(p => p.msg));
    for (const o of A(ops)) { if (!OPS[o?.op]) throw new Error(`Unknown command “${o?.op}”`); OPS[o.op](h, o); }
    reparent(h); const bad = validate(h).filter(p => p.level === 'error' && !before.has(p.msg)); if (bad.length) throw new Error('This would break the graph: ' + bad.slice(0, 5).map(p => p.msg).join('; ')); return h;
  }
  const withProposals = g => { let h = g; for (const p of g.proposals) { try { h = apply(h, p.ops); } catch { /* shown as stale in the page */ } } return h; };
  const some = (l, n) => (l.length > n ? [...l.slice(0, n), `and ${l.length - n} more`] : l).join(', ');
  const describeArrange = o => {
    const G = A(o.groups).filter(Boolean).map(q => { const k = A(q.members).length, f = A(q.files); return `${q.name || q.id} (${[...(k || !f.length ? [k] : []), ...(f.length ? ['files ' + some(f, 3)] : [])].join(' + ')})`; }), R = A(o.remove_groups), U = A(o.ungroup);
    return 'Arrange the Default view: ' + ([...(G.length ? [some(G, 8)] : []), ...(R.length ? [`remove ${some(R, 8)}`] : []), ...(U.length ? [`ungroup ${some(U, 8)}`] : [])].join(', ') || 'tidy up');
  };
  const describeOp = o => { const who = o.function || o.type || o.name || o.to || ''; return ({ set_tags: A(o.tags).length ? `Tag ${who}: ${A(o.tags).join(', ')}` : `Remove the tags of ${who}`, set_description: `Describe ${who}: ${o.description}`, set_outline: `Outline ${who} (${A(o.outline).length} steps)`, add_function: `Add function ${o.name}(${A(o.inputs).map(p => p.name + ': ' + p.type).join(', ')})`, update_function: `Change ${who}: ${Object.keys(o).filter(k => !['op', 'function', 'method'].includes(k)).join(', ')}`, add_method: `Add a method to ${who}: (${A(o.inputs).map(p => p.type).join(', ')})`, add_type: `Add type ${o.name}`, update_type: `Change type ${who}`, connect: `Connect ${o.from} → ${o.to}`, disconnect: `Disconnect ${o.to}`, add_call: `Let ${who} call ${o.call}`, remove_call: `Stop ${who} calling ${o.call}`, set_file: `Put ${who} in ${o.file}`, remove: `Remove ${who}`, arrange: o.op === 'arrange' && describeArrange(o) })[o.op] || o.op; };

  function convert(g, lang) {              // a copy in another language, plus what needs redesigning
    const h = clone(g), notes = [], to = getLang(lang), dispatch = to.rules.methods === 'dispatch';
    const exts = new RegExp(`(${IDS.map(l => '\\' + LANGS.get(l).ext).join('|')})$`), swap = f => f.replace(exts, to.ext);
    const after = item => notes.push(...(to.converted?.(h, item) || []));
    h.uuid = uuid(); h.name = g.name + ` (${to.label})`; h.language = lang; h.proposals = []; h.baseline = null; h.packages = null; delete h.source;
    if (h.views) { delete h.views.file; delete h.views.deps; if (!Object.keys(h.views).length) delete h.views; }   // those are keyed by file paths and language
    for (const n of h.nodes) { if (n.lang === lang && langOf(g, n) === lang) continue; n.lang = lang; n.file = swap(n.file); n.methods.forEach(m => { m.file = dispatch ? swap(m.file) : ''; m.status = ''; }); if (n.decorators.length) { notes.push(`${n.name}: dropped ${n.decorators.join(', ')}`); n.decorators = []; } after(n); }
    for (const b of h.boxes) {
      if (b.kind === 'class') { b.lang = lang; b.file = swap(b.file); b.decorators = null; after(b); }
      else if (b.kind === 'module' && b.lang !== lang) {
        if (to.nodes.module) b.lang = lang;
        else { notes.push(`${b.name}: ${LANGS.get(b.lang || moduleLang())?.label} module box became a group. Use file tags instead`); b.kind = 'group'; b.lang = ''; }
      }
    }
    for (const t of h.types) { if (t.lang && t.lang !== lang) t.lang = lang; t.file = swap(t.file); t.decorators = null; } h.externals.length && notes.push(`External types to replace: ${h.externals.join(', ')}`); reparent(h); return { graph: h, notes };
  }

  // ================= example =================
  function example() {
    const p = (id, name, type) => ({ id, name, type });
    return normalize({ version: 2, name: 'Resonator fit', language: 'python', description: 'Example project. Measure a resonator with a network analyzer, find its resonances and fit each one.',
      types: [{ id: 't_spec', name: 'Spectrum', description: 'Complex transmission against frequency.', fields: [p('', 'freqs_hz', 'array[float, 1]'), p('', 's21', 'array[complex, 1]')], x: 0, y: 590 }, { id: 't_model', kind: 'abstract', name: 'LineShape', description: 'Any model a dip can be fitted with.', x: 290, y: 590 }, { id: 't_lor', name: 'Lorentzian', super: 'LineShape', description: 'Symmetric dip.', fields: [p('', 'f0_hz', 'float'), p('', 'kappa_hz', 'float')], x: 580, y: 560 }, { id: 't_fano', name: 'Fano', super: 'LineShape', description: 'Asymmetric dip.', fields: [p('', 'f0_hz', 'float'), p('', 'kappa_hz', 'float'), p('', 'phase', 'float')], x: 580, y: 670 }],
      boxes: [{ id: 'b_vna', kind: 'class', name: 'NetworkAnalyzer', description: 'A connected vector network analyzer.', file: 'instruments.py', x: 0, y: 0, w: 340, h: 500, fields: [p('', 'address', 'str'), p('', 'timeout_s', 'float')] }, { id: 'b_fit', kind: 'group', name: 'Peak finding and fitting', description: 'Everything here must work on synthetic data, without hardware.', x: 400, y: 0, w: 1120, h: 500 }],
      nodes: [{ id: 'n_conf', name: 'configure', description: 'Set the output power and averaging count.', inputs: [p('i1', 'power_dbm', 'float'), p('i2', 'averages', 'int')], outputs: [p('o1', 'ready', 'bool')], errors: ['TimeoutError'], x: 25, y: 44 },
        { id: 'n_acq', name: 'acquire', description: 'Sweep the frequency range once and return the complex trace.', inputs: [p('i1', 'ready', 'bool'), p('i2', 'start_hz', 'float'), p('i3', 'stop_hz', 'float'), p('i4', 'points', 'int')], outputs: [p('o1', 'trace', 'Spectrum')], errors: ['ValueError', 'TimeoutError'], tests: ['returns exactly `points` samples', 'start_hz >= stop_hz raises ValueError'], x: 25, y: 252 },
        { id: 'n_find', name: 'find_dips', file: 'analysis/peaks.py', description: 'Return the index of each dip in |S21| deeper than the threshold.', inputs: [p('i1', 'trace', 'Spectrum'), p('i2', 'min_depth_db', 'float')], outputs: [p('o1', 'dips', 'list[index]')], errors: ['NoDipFound'], tests: ['finds 3 dips in a synthetic 3-resonator trace', 'a flat trace raises NoDipFound'], x: 430, y: 60 },
        { id: 'n_one', name: 'fit_one', file: 'analysis/fitting.py', description: 'Fit the best line shape to a window around one dip.', inputs: [p('i1', 'trace', 'Spectrum'), p('i2', 'dip', 'index')], outputs: [p('o1', 'shape', 'LineShape')], tests: ['recovers f0 to within 1 kHz on synthetic data'], x: 800, y: 60 },
        { id: 'n_fit', name: 'fit_resonances', file: 'analysis/fitting.py', description: 'Fit every dip and return the shapes in order of frequency.', x: 1180, y: 220, methods: [{ id: 'm1', inputs: [p('i1', 'trace', 'Spectrum'), p('i2', 'dips', 'list[index]')], outputs: [p('o1', 'shapes', 'list[LineShape]')], calls: ['n_one'], outline: [{ id: 's1', text: 'start an empty list', out: 'shapes: list[LineShape]' }, { id: 's2', kind: 'for', text: 'dip in dips', body: [{ id: 's3', kind: 'call', call: 'n_one', args: { trace: 'trace', dip: 'dip' }, out: 'shape' }, { id: 's4', text: 'append shape to shapes' }] }, { id: 's5', kind: 'return', text: 'shapes, sorted by f0_hz' }] }] }],
      edges: [{ id: 'e1', from: { node: 'n_conf', port: 'o1' }, to: { node: 'n_acq', port: 'i1' } }, { id: 'e2', from: { node: 'n_acq', port: 'o1' }, to: { node: 'n_find', port: 'i1' } }, { id: 'e3', from: { node: 'n_acq', port: 'o1' }, to: { node: 'n_fit', port: 'i1' } }, { id: 'e4', from: { node: 'n_find', port: 'o1' }, to: { node: 'n_fit', port: 'i2' } }] });
  }
  return { parseType, tryType, canon, show, names, key, fits, T, parseParam, envOf, withVars, HEAD, ROW, MANY, NODE_W, TYPE_W, PRIM, CONTAINER, ABSTRACT, addLanguage, addReader, orList, lang: getLang, langIds, langOfFile, addBridge, bridge, bridges, arrowGap, snake, pascal, uid, clone, nodeOf, byId, chain, classOf, langOf, modulesOf, groupName, languages, cleanFile, fileOf, typeFile, tagOf, typeLangs, inputsOf, findPort, sigText, methodLabel, card, typeH, sizeOf, anchorOf, shownH, isType, ownerAt, reparent, prune, units, unitEdges, topo, canConnect, steps, findStep, outNames, scope, autoArgs, validate, clash, allTypes, typeDeps, sortedTypes, deps, cycles, review, uuid, blank, newPort, newStep, newMethod, newNode, newField, newType, newBox, cleanTags, setTags, BOX_COLORS, boxOrder, moveBox, cleanSource, graphFile, normalize, pack, placeTypes, OPS, apply, withProposals, describeOp, convert, example };
})();
if (typeof module !== 'undefined') module.exports = CG;
