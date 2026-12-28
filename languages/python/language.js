// Everything specific to Python. The registry checks this definition; see core.js.
(CG => {
  const { T, show, names, tryType, snake, parseParam, classOf, langOf, fileOf, typeFile, nodeOf, steps, sortedTypes, allTypes } = CG;
  const { GEN, line, jstr, wrap, mark, order, retOf, uniq, splitSup, byGroup, orderedNodes, flows, outlineLines, bridged } = CG.gen;
  const KEYWORDS = 'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield self np'.split(' ');
  const EXCEPTIONS = 'Exception ValueError TypeError KeyError IndexError RuntimeError OSError IOError FileNotFoundError TimeoutError ConnectionError NotImplementedError ZeroDivisionError ArithmeticError OverflowError PermissionError LookupError AttributeError AssertionError StopIteration ImportError'.split(' ');
  // how the neutral abstract names are written here
  const ABSTRACT = { Number: 'complex', Real: 'float', Integer: 'int', AbstractFloat: 'float', AbstractString: 'str', AbstractVector: 'list', AbstractMatrix: 'np.ndarray', AbstractArray: 'np.ndarray', AbstractDict: 'dict', AbstractSet: 'set', Symbol: 'str', Function: 'Callable', Char: 'str', Float32: 'float', Int32: 'int', UInt8: 'int', UInt: 'int', Type: 'type', IO: 'Any', Exception: 'Exception', Rational: 'float', Complex: 'complex' };
  const pkgOf = g => g.packages?.python ?? snake(g.name);
  const pyDoc = s => String(s || '').replace(/\\/g, '\\\\').replace(/"""/g, '\\"\\"\\"').replace(/"$/, '\\"');

  // ---------- spelling ----------
  function pyType(t) {
    if (t.raw) return t.raw; if (t.n === '|') return t.a.map(pyType).join(' | '); if (t.n === '<:') return pyType(t.a[0]); if (t.n === '[]') return `[${t.a.map(pyType).join(', ')}]`;
    if (t.n === 'array') return 'np.ndarray'; if (t.n === 'index') return 'int'; const n = ABSTRACT[t.n] || t.n, a = t.a.filter(x => !x.num);
    if (n === 'np.ndarray' || (ABSTRACT[t.n] && !['list', 'dict', 'set'].includes(n))) return n; if (n === 'Callable' && a.length && a[0].n !== '[]') return 'Callable';
    return a.length ? `${n}[${a.map(pyType).join(', ')}]` : n;
  }
  const pyRet = ps => retOf(ps, pyType, 'None', s => `tuple[${s}]`);
  const pyArgs = ps => { ps = order(ps); const out = []; let bar = false; for (const p of ps) { if (p.star === '*') bar = true; if (p.kw && !bar) { out.push('*'); bar = true; } out.push(`${p.star}${p.name}: ${pyType(T(p.type))}${p.default ? ' = ' + p.default : ''}`); } return out; };
  const needsNp = ts => ts.some(s => { const t = tryType(s); return t && /\bnp\./.test(pyType(t)); });
  const pyMod = f => f.replace(/(\/__init__)?\.py$/, '').replace(/\//g, '.');

  // ---------- code ----------
  function pyDocBody(g, n, m) {
    const D = [String(m.description || n.description || n.name).trim()];
    if (m.inputs.length) D.push('', 'Args:', ...m.inputs.map(p => `    ${p.name}: ${show(T(p.type))}`)); if (m.outputs.length) D.push('', 'Returns:', ...m.outputs.map(p => `    ${p.name}: ${show(T(p.type))}`));
    if (m.errors.length) D.push('', 'Raises:', ...m.errors.map(e => '    ' + e)); if (m.tests.length) D.push('', 'Acceptance:', ...m.tests.map(t => '    - ' + line(t))); return D.join('\n');
  }
  function pyHeader(g, n, m, ind = '') {   // signature and docstring; the part `sync` may rewrite
    const b = ind + '    ', stat = (n.decorators || []).includes('classmethod'), args = [...(classOf(g, n) && !(n.decorators || []).includes('staticmethod') ? [stat ? 'cls' : 'self'] : []), ...pyArgs(m.inputs)], ret = n.name === '__init__' ? 'None' : pyRet(m.outputs), def = `${ind}${n.async ? 'async ' : ''}def ${n.name}`;
    const one = `${def}(${args.join(', ')}) -> ${ret}:`, sig = one.length <= 96 ? one : `${def}(\n${args.map(a => b + a + ',').join('\n')}\n${ind}) -> ${ret}:`, d = pyDoc(pyDocBody(g, n, m)); return `${sig}\n${b}"""${d.includes('\n') ? wrap(d, b).trimStart() + '\n' + b : d}"""`;
  }
  function pyFunction(g, n, ind = '') {
    const b = ind + '    ', pkg = pkgOf(g), here = fileOf(g, n), dec = (n.decorators || []).map(d => ind + '@' + d + '\n').join('');
    const body = m => {
      const L = [], imp = new Map(); steps(m.outline, s => { const t = s.call && nodeOf(g, s.call); if (!t || t === n) return; const to = langOf(g, t), cross = to !== 'python', via = cross ? CG.bridge('python', to) : null; if (cross ? !via : classOf(g, t) || fileOf(g, t) === here) return; const mod = cross ? `${pkg}.${via.module}` : [pkg, pyMod(fileOf(g, t))].filter(Boolean).join('.'); imp.set(mod, (imp.get(mod) || new Set()).add(t.name)); });
      [...imp].sort().forEach(([k, v]) => L.push(`${b}from ${k} import ${[...v].sort().join(', ')}`)); if (imp.size) L.push('');
      const o = outlineLines(g, n, m); if (o.length) L.push(b + '# Outline:', ...o.map(x => b + '# ' + x)); L.push(`${b}raise NotImplementedError("${n.id}: ${n.name}")`); return L.join('\n');
    };
    if (n.methods.length === 1) return `${ind}${mark('python', n)}\n${dec}${pyHeader(g, n, n.methods[0], ind)}\n${body(n.methods[0])}\n`;
    return n.methods.map(m => `${ind}${mark('python', n, m)}\n${ind}@overload\n${pyHeader(g, n, m, ind)}\n${b}...\n`).join(ind ? '\n' : '\n\n') + (ind ? '\n' : '\n\n') + `${ind}${mark('python', n)}\n${dec}${ind}def ${n.name}(${classOf(g, n) ? 'self, ' : ''}*args: Any, **kwargs: Any) -> Any:\n${b}"""${pyDoc(line(n.description) || n.name)}"""\n` + n.methods.map((m, i) => { const o = outlineLines(g, n, m); return o.length ? `${b}# Outline for method ${i + 1}, (${CG.sigText(g, n, m)}):\n${o.map(x => b + '# ' + x).join('\n')}\n` : ''; }).join('') + `${b}raise NotImplementedError("${n.id}: ${n.name}")\n`;
  }
  const pyField = f => `    ${f.name}: ${pyType(T(f.type))}${f.default ? ' = ' + (/^\[\s*\]$/.test(f.default) ? 'field(default_factory=list)' : /^\{\s*\}$/.test(f.default) ? 'field(default_factory=dict)' : f.default) : ''}`;
  function pyTypeDef(g, t, methods) {
    const doc = `    """${pyDoc(line(t.description) || t.name)}"""\n`, own = new Set(allTypes(g, 'python').map(x => x.name)), sup = splitSup(t.super).map(s => T(s)).filter(s => own.has(s.n) || !ABSTRACT[s.n]).map(pyType), gen = (t.params || []).length ? [`Generic[${t.params.map(p => parseParam(p).name).join(', ')}]`] : [];
    const head = bases => `class ${t.name}${bases.length ? `(${bases.join(', ')})` : ''}:\n${doc}`, ft = (t.fields || []).map(f => f.type), mk = mark('python', t) + '\n';
    if (t.kind === 'alias') return `${mk}${t.name}: TypeAlias = ${JSON.stringify(pyType(T(t.target)))}\n`; if (t.kind === 'enum') return `${mk}${head(['Enum'])}\n${t.values.map((v, i) => `    ${v} = ${i}\n`).join('')}`; if (t.kind === 'abstract') return mk + head([...(sup.length ? sup : ['ABC']), ...gen]);
    const cls = t.kind === 'class', frozen = !cls && !t.mutable, opt = [frozen && 'frozen=True', needsNp(ft) && 'eq=False'].filter(Boolean), hasInit = cls && methods?.some(n => n.name === '__init__');
    const dec = t.decorators ? t.decorators.map(d => '@' + d + '\n').join('') : hasInit ? '' : `@dataclass${opt.length ? `(${opt.join(', ')})` : ''}\n`; return `${mk}${dec}${head([...sup, ...gen])}${t.fields.length ? '\n' + t.fields.map(pyField).join('\n') + '\n' : ''}`;
  }

  // The top of a module: docstring and imports. `own` maps a type name to the file that defines it.
  const homeOf = (g, t) => t.kind === 'class' ? fileOf(g, t) : typeFile(g, t, 'python');
  const importHeader = (g, own) => {
    const pkg = pkgOf(g), user = (g.imports.python || '').trim();
    const modOf = f => [pkg, pyMod(f)].filter(Boolean).join('.');
    return (doc, ts, here, o = {}) => {
      const parsed = ts.map(T), all = new Set(), need = new Map(), run = new Map(); parsed.forEach(t => names(t, all));
      const put = (M, n) => { const f = own.get(n); if (f && f !== here) M.set(modOf(f), (M.get(modOf(f)) || new Set()).add(n)); }; all.forEach(n => put(need, n)); (o.runtime || []).forEach(n => { put(run, n); const f = own.get(n); if (f && f !== here) { need.get(modOf(f))?.delete(n); if (!need.get(modOf(f))?.size) need.delete(modOf(f)); } });
      const spelled = parsed.map(pyType).join(' '), typing = uniq([(all.has('Any') || /\bAny\b/.test(spelled) || o.over) && 'Any', o.generic && 'Generic', need.size && 'TYPE_CHECKING', o.alias && 'TypeAlias', o.vars?.length && 'TypeVar', o.over && 'overload'].filter(Boolean));
      const std = [o.abc && 'from abc import ABC', /\bCallable\b/.test(spelled) && 'from collections.abc import Callable', o.dc && `from dataclasses import dataclass${o.factory ? ', field' : ''}`, o.enum && 'from enum import Enum', typing.length && `from typing import ${typing.join(', ')}`].filter(Boolean);
      const L = [`"""${pyDoc(doc)}"""`, '', 'from __future__ import annotations', '']; if (std.length) L.push(...std, '');
      const third = [needsNp(ts) && !/^import numpy as np$/m.test(user) && 'import numpy as np', user].filter(Boolean); if (third.length) L.push(...third, '');
      const local = [...[...run].sort().map(([m, s]) => `from ${m} import ${[...s].sort().join(', ')}`), ...(o.local || [])]; if (local.length) L.push(...local, '');
      if (need.size) L.push('if TYPE_CHECKING:', ...[...need].sort().map(([m, s]) => `    from ${m} import ${[...s].sort().join(', ')}`), '');
      if (o.vars?.length) L.push(...o.vars.map(p => { const q = parseParam(p), b = q.bound && !ABSTRACT[q.bound] ? `, bound=${JSON.stringify(pyType(T(q.bound)))}` : ''; return `${q.name} = TypeVar("${q.name}"${b})`; }), ''); return L.join('\n');
    };
  };
  const moduleHeader = g => importHeader(g, new Map(sortedTypes(g, 'python').list.map(t => [t.name, homeOf(g, t)])));

  // ---------- the project ----------
  function project(g, F) {
    const pkg = pkgOf(g), user = (g.imports.python || '').trim(), ns = orderedNodes(g, 'python'), types = allTypes(g, 'python'), own = new Map(), files = new Map(), get = f => files.get(f) || files.set(f, { types: [], fns: [], classes: [] }).get(f);
    for (const t of sortedTypes(g, 'python').list) { const f = homeOf(g, t); own.set(t.name, f); if (t.kind === 'class') get(f).classes.push({ box: t, methods: ns.filter(n => classOf(g, n) === t) }); else get(f).types.push(t); }
    ns.filter(n => !classOf(g, n)).forEach(n => get(fileOf(g, n)).fns.push(n));
    const custom = uniq(ns.flatMap(n => n.methods.flatMap(m => m.errors))).filter(e => !EXCEPTIONS.includes(e) && !e.includes('.') && !g.externals.includes(e) && !own.has(e)).sort();
    const header = importHeader(g, own), modOf = f => [pkg, pyMod(f)].filter(Boolean).join('.');
    const path = f => { const d = f.replace(/\.py$/, ''); return `${pkg}/${!f.endsWith('__init__.py') && [...files.keys()].some(x => x.startsWith(d + '/')) ? d + '/__init__.py' : f}`; };
    const np = needsNp([...ns.flatMap(n => n.methods.flatMap(m => [...m.inputs, ...m.outputs].map(p => p.type))), ...types.flatMap(t => (t.fields || []).map(f => f.type))]), br = bridged(g, 'python');
    F['pyproject.toml'] = `[project]\nname = "${pkg.replace(/_/g, '-').replace(/^-/, 'p')}"\nversion = "0.1.0"\ndescription = ${jstr(g.description || g.name)}\nrequires-python = ">=3.10"\ndependencies = [${[np && '"numpy"', ...br.flatMap(b => b.dir.dependencies.map(d => `"${d}"`))].filter(Boolean).join(', ')}]\n\n[project.optional-dependencies]\ndev = ["pytest"]\n\n[build-system]\nrequires = ["setuptools>=61"]\nbuild-backend = "setuptools.build_meta"\n\n[tool.setuptools.packages.find]\ninclude = ["${pkg}*"]\n`;
    F[`${pkg}/__init__.py`] = `"""${pyDoc(line(g.description || g.name))}"""\n`;
    if (custom.length) F[`${pkg}/errors.py`] = `"""Exceptions. ${GEN}"""\n` + custom.map(e => `\n\nclass ${e}(Exception):\n    pass\n`).join('');
    for (const [f, c] of files) {
      const cn = c.classes.flatMap(x => x.methods), all = [...c.fns, ...cn], boxes = [...c.types, ...c.classes.map(x => x.box)], ms = all.flatMap(n => n.methods), errs = uniq(ms.flatMap(m => m.errors)).filter(e => custom.includes(e)).sort(), dc = c.types.some(t => t.kind === 'record' && !t.decorators) || c.classes.some(x => !x.box.decorators && !x.methods.some(n => n.name === '__init__')) || boxes.some(t => t.decorators?.some(d => /^dataclass/.test(d)));
      const ts = [...ms.flatMap(m => [...m.inputs, ...m.outputs].map(p => p.type)), ...boxes.flatMap(t => [...(t.fields || []).map(x => x.type), ...(t.kind === 'alias' ? [t.target] : [])])];
      let s = header(boxes.length === 1 && !c.fns.length ? line(boxes[0].description) || pyMod(f) : pyMod(f), ts, f, { runtime: boxes.flatMap(t => splitSup(t.super).map(x => T(x).n)), generic: boxes.some(t => t.params?.length), alias: c.types.some(t => t.kind === 'alias'), abc: c.types.some(t => t.kind === 'abstract' && !t.super), enum: c.types.some(t => t.kind === 'enum'), dc, factory: boxes.some(t => (t.fields || []).some(x => /^(\[\s*\]|\{\s*\})$/.test(x.default))), over: all.some(n => n.methods.length > 1), vars: [...new Map([...boxes.flatMap(t => t.params || []), ...ms.flatMap(m => m.params)].map(p => [parseParam(p).name, p])).values()], local: errs.length ? [`from ${pkg}.errors import ${errs.join(', ')}`] : [] }) + '\n';
      const parts = c.types.map(t => pyTypeDef(g, t)); c.classes.forEach(x => parts.push(pyTypeDef(g, x.box, x.methods) + (x.methods.length ? '\n' + byGroup(g, x.methods).map(([k, l]) => l.map(n => pyFunction(g, n, '    ')).join('\n')).join('\n') : '')));
      byGroup(g, c.fns).forEach(([k, l]) => l.forEach((n, i) => parts.push((k && !i ? `# --- ${line(k)} ---\n\n` : '') + pyFunction(g, n)))); F[path(f)] = s + (parts.length ? '\n' + parts.join('\n\n') : '');
      const tested = all.filter(n => n.methods.some(m => m.tests.length)); if (tested.length) F[`tests/test_${pyMod(f).replace(/\./g, '_')}.py`] = `"""Acceptance tests listed in the graph. Replace each skip with a real test."""\n\nimport pytest\n` + tested.map(n => n.methods.flatMap(m => m.tests).map((t, i) => `\n\n@pytest.mark.skip(reason="not written yet")\ndef test_${classOf(g, n) ? snake(classOf(g, n).name) + '_' : ''}${n.name}_${i + 1}():\n    """${pyDoc(line(t))}"""\n`).join('')).join('');
    }
    Object.keys(F).filter(k => k.startsWith(pkg + '/') && k.endsWith('.py')).forEach(k => { const d = k.split('/').slice(0, -1); d.forEach((_, i) => { const p = d.slice(0, i + 1).join('/') + '/__init__.py'; F[p] ??= ''; }); });
    const fl = g.language === 'python' ? flows(g) : [];
    if (fl.length) {
      const via = u => langOf(g, u.n) === 'python' ? null : CG.bridge('python', langOf(g, u.n));
      const alias = u => (via(u)?.module ?? pyMod(fileOf(g, u.n)).replace(/\./g, '_')) + '_mod', im = uniq(fl.flatMap(f => f.calls.filter(c => !classOf(g, c.u.n)).map(c => `import ${via(c.u) ? pkg + '.' + via(c.u).module : modOf(fileOf(g, c.u.n))} as ${alias(c.u)}`))).sort();
      F[`${pkg}/wiring.py`] = header(`How the functions connect. ${GEN}`, fl.flatMap(f => [...f.params, ...f.returns].map(p => p.type)), 'wiring.py', { local: im, vars: uniq(fl.flatMap(f => f.vars)) }) + fl.map(f => { const L = f.calls.map(c => { const self = c.args.find(a => a.p.self), rest = c.args.filter(a => !a.p.self && !a.skip).map(a => a.p.star ? a.p.star + a.v : `${a.p.name}=${a.v}`).join(', '); return `    ${c.outs.length ? c.outs.join(', ') + ' = ' : ''}${c.u.n.async ? 'await ' : ''}${self ? self.v : alias(c.u)}.${via(c.u) ? via(c.u).nameOf(c.u) : c.u.n.name}(${rest})`; }); if (f.returns.length) L.push(`    return ${f.returns.map(r => r.name).join(', ')}`); return `\n\n${f.calls.some(c => c.u.n.async) ? 'async ' : ''}def ${f.name}(${f.params.length ? '\n' + f.params.map(p => `    ${p.name}: ${pyType(T(p.type))},`).join('\n') + '\n' : ''}) -> ${pyRet(f.returns)}:\n${L.join('\n')}\n`; }).join('');
    }
    br.forEach(b => b.dir.write(g, b.targets, F));
  }

  const initOr = (p, F) => { const d = p.replace(/\.py$/, '/__init__.py'); return !F[p] && F[d] !== undefined ? d : p; };
  function typePath(g, t, F) { const pkg = pkgOf(g), f = homeOf(g, t); return F[`${pkg}/${f}`] !== undefined ? `${pkg}/${f}` : `${pkg}/${f.replace(/\.py$/, '/__init__.py')}`; }
  const outPath = (g, n, m, F) => initOr(`${pkgOf(g)}/${fileOf(g, n, m)}`, F);
  function generatedOnly(g) { const p = pkgOf(g); return [`${p}/errors.py`, `${p}/wiring.py`, ...CG.langIds().flatMap(l => CG.bridge('python', l)?.files(g) || [])]; }
  function call(g, n, t, args) {
    const self = args.find(e => e.p.self), body = args.filter(e => !e.p.self).map(e => e.p.star ? e.v : `${e.p.name}=${e.v}`).join(', ');
    return (self ? `${self.v}.${t.name}` : t.name) + `(${body})`;
  }
  // Names wiring.py gives the modules it imports, so no variable may take them.
  function wiringNames(g) {
    const L = CG.languages(g), used = l => L.includes(l) || CG.lang(l).rules.reservedEverywhere;
    return [...g.nodes.map(n => pyMod(fileOf(g, n)).replace(/\./g, '_') + '_mod'), ...CG.langIds().filter(l => used(l) && CG.bridge('python', l)).map(l => CG.bridge('python', l).module + '_mod')];
  }

  CG.addLanguage({
    id: 'python', label: 'Python', tag: 'py', ext: '.py', comment: '#', color: { light: '#2a6fdb', dark: '#6ea8ff' },
    nodes: {
      function: { label: 'Function', as: 'a def', tool: true },
      class: { label: 'Class', as: 'a class', tool: true, help: 'Functions inside become its methods, with a self input.' },
      record: { label: 'Data type', as: 'a dataclass', tool: true },
      enum: { label: 'Enum', as: 'an Enum', tool: true },
      abstract: { label: 'Abstract type', as: 'an ABC', tool: false },
      alias: { label: 'Alias', as: 'a TypeAlias', tool: false }
    },
    words: { decorators: 'Decorators', decoratorExample: 'cache', methodDecoratorExample: 'property', imports: 'Python import', importExample: 'import scipy.optimize', methodAdded: 'Python writes these as overloads with one shared body', file: 'core.py', countsFrom: '0' },
    names: { keywords: KEYWORDS, exceptions: EXCEPTIONS, valid: s => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(s) },
    rules: { methods: 'overloads', classes: 'scope', reservedEverywhere: true },
    unbound: n => (n.decorators || []).some(d => /^(staticmethod|classmethod)$/.test(d)),
    folder: pkgOf,
    title: g => (pkgOf(g) || '.') + '/  (Python)',
    type: pyType,
    header: pyHeader,
    fn: (g, n, m, ind) => pyFunction(g, n, ind),
    typeDef: pyTypeDef,
    call,
    blockEnd: ':',
    project,
    typePath,
    outPath,
    generatedOnly,
    scaffold: p => /pyproject\.toml$|__init__\.py$|^tests?\//.test(p),
    checks: () => ['`pip install -e ".[dev]" && pytest`'],
    gap: 2,
    emptyBody: 'return 0',
    wiringNames,
    converted: (g, n) => n.kind === 'function' && n.methods.length > 1 ? [`${n.name}: ${n.methods.length} methods become typing overloads with one shared body`] : [],
    internals: { pkgOf, mod: pyMod, doc: pyDoc, ret: pyRet, args: pyArgs, needsNp, moduleHeader }
  });
})(typeof module !== 'undefined' ? require('../../gen.js') : CG);
