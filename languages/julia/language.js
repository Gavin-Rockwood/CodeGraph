// Everything specific to Julia. The registry checks this definition; see core.js.
(CG => {
  const { T, names, tryType, canon, parseParam, snake, pascal, classOf, langOf, modulesOf, groupName, fileOf, typeFile, inputsOf, units, allTypes, sortedTypes, typeDeps } = CG;
  const { GEN, line, jstr, wrap, mark, order, retOf, uniq, splitSup, orderedNodes, flows, outlineLines, bridged } = CG.gen;
  const KEYWORDS = 'baremodule begin break catch const continue do else elseif end export false finally for function global if import let local macro module quote return struct true try using while mutable abstract primitive type where in isa'.split(' ');
  // what a neutral exception name is called here
  const EXCEPTIONS = { ValueError: 'ArgumentError', TypeError: 'ArgumentError', KeyError: 'KeyError', IndexError: 'BoundsError', RuntimeError: 'ErrorException', ZeroDivisionError: 'DivideError', OverflowError: 'OverflowError', Exception: 'Exception', AssertionError: 'AssertionError', OSError: 'SystemError', IOError: 'SystemError', ArgumentError: 'ArgumentError', DomainError: 'DomainError', BoundsError: 'BoundsError', DimensionMismatch: 'DimensionMismatch', ErrorException: 'ErrorException', MethodError: 'MethodError' };
  const PRIMITIVE = { float: 'Float64', int: 'Int', index: 'Int', str: 'String', bool: 'Bool', None: 'Nothing', complex: 'ComplexF64', bytes: 'Vector{UInt8}', Any: 'Any', Callable: 'Function' };
  const moduleName = g => g.packages?.julia || pascal(g.name);
  const jlstr = s => jstr(s).replace(/\$/g, '\\$');
  const jlDoc = s => String(s || '').replace(/\\/g, '\\\\').replace(/\$/g, '\\$').replace(/"""/g, '\\"\\"\\"');

  // ---------- spelling ----------
  function jlType(t) {
    if (t.raw) return t.raw; if (t.n === '|') return `Union{${t.a.map(jlType).join(', ')}}`; if (t.n === '<:') return '<:' + jlType(t.a[0]); if (t.num) return t.n; if (t.n === 'Callable') return 'Function';
    const base = { list: 'Vector', dict: 'Dict', tuple: 'Tuple', set: 'Set', array: 'Array' }[t.n] || PRIMITIVE[t.n] || t.n; return base + (t.a.length ? `{${t.a.map(jlType).join(', ')}}` : '');
  }
  const jlParam = p => { const q = parseParam(p); return q.name + (q.bound ? ' <: ' + jlType(T(q.bound)) : ''); };
  const jlRet = ps => retOf(ps, jlType, 'Nothing', s => `Tuple{${s}}`);
  const jlArg = p => p.star === '*' ? `${p.name}::${jlType(T(p.type))}...` : p.star === '**' ? `${p.name}...` : `${p.name}::${jlType(T(p.type))}${p.default ? ' = ' + p.default : ''}`;

  function includeOrder(g) {               // a file that defines a type comes before every file that mentions it
    const own = new Map(allTypes(g, 'julia').map(t => [t.name, typeFile(g, t, 'julia')])), need = new Map(), get = f => need.get(f) || need.set(f, new Set()).get(f);
    allTypes(g, 'julia').forEach(t => { const f = own.get(t.name); get(f); typeDeps(t).forEach(n => own.has(n) && own.get(n) !== f && get(f).add(own.get(n))); });
    units(g).filter(u => langOf(g, u.n) === 'julia').forEach(u => { const f = fileOf(g, u.n, u.m); get(f); [...inputsOf(g, u.n, u.m), ...u.m.outputs].forEach(p => { const t = tryType(p.type); if (t) names(t).forEach(n => own.has(n) && own.get(n) !== f && get(f).add(own.get(n))); }); });
    let left = [...need.keys()].sort((a, b) => (a === 'datatypes.jl' ? 0 : 1) - (b === 'datatypes.jl' ? 0 : 1) || (a < b ? -1 : 1)); const order = [], done = new Set();
    while (left.length) { const i = left.findIndex(f => [...need.get(f)].every(d => done.has(d))); if (i < 0) return { order: order.concat(left), cycle: left }; done.add(left[i]); order.push(left[i]); left.splice(i, 1); }
    return { order, cycle: [] };
  }

  // ---------- code ----------
  function jlHeader(g, n, m) {
    const ps = order(inputsOf(g, n, m)), pos = ps.filter(p => !p.kw && p.star !== '**'), kw = ps.filter(p => p.kw || p.star === '**'), w = [...m.params, ...(classOf(g, n)?.params || [])], where = w.length ? ` where {${w.map(jlParam).join(', ')}}` : '', ret = `::${jlRet(m.outputs)}`;
    const a = pos.map(jlArg).join(', ') + (kw.length ? '; ' + kw.map(jlArg).join(', ') : ''), dec = (n.decorators || []).map(d => '@' + d + ' ').join(''), one = `${dec}function ${n.name}(${a})${ret}${where}`; const sig = one.length <= 92 ? one : `${dec}function ${n.name}(\n${pos.map(p => '    ' + jlArg(p) + ',').join('\n')}${kw.length ? '\n    ;\n' + kw.map(p => '    ' + jlArg(p) + ',').join('\n') : ''}\n)${ret}${where}`;
    const D = [`    ${n.name}(${pos.map(p => p.name).join(', ')}${kw.length ? '; ' + kw.map(p => p.name).join(', ') : ''})`, '', jlDoc(String(m.description || n.description || n.name).trim())];
    if (m.outputs.length) D.push('', '# Returns', ...m.outputs.map(p => `- \`${p.name}::${jlType(T(p.type))}\``)); if (m.errors.length) D.push('', '# Throws', ...m.errors.map(e => `- \`${EXCEPTIONS[e] || e}\``)); if (m.tests.length) D.push('', '# Acceptance', ...m.tests.map(t => `- ${jlDoc(line(t))}`)); return `"""\n${D.join('\n')}\n"""\n${sig}`;
  }
  const jlFunction = (g, n, m) => { const o = outlineLines(g, n, m); return `${mark('julia', n, m)}\n${jlHeader(g, n, m)}\n${o.length ? '    # Outline:\n' + o.map(x => '    # ' + x + '\n').join('') : ''}    error("not implemented: ${n.id} ${n.name}")\nend\n`; };
  function jlTypeDef(g, t) {
    const doc = `${mark('julia', t)}\n"""\n${jlDoc(line(t.description) || t.name)}\n"""\n`, ps = t.params?.length ? `{${t.params.map(jlParam).join(', ')}}` : '', sup = splitSup(t.super)[0], s = sup ? ' <: ' + jlType(T(sup)) : ''; if (t.kind === 'alias') return `${doc}const ${t.name}${ps} = ${jlType(T(t.target))}\n`; if (t.kind === 'enum') return `${doc}@enum ${t.name} ${t.values.join(' ')}\n`; if (t.kind === 'abstract') return `${doc}abstract type ${t.name}${ps}${s} end\n`;
    const kd = t.fields.some(f => f.default), dec = t.decorators ? t.decorators.map(d => '@' + d + ' ').join('') : kd ? 'Base.@kwdef ' : ''; return `${doc}${dec}${t.mutable || t.kind === 'class' ? 'mutable ' : ''}struct ${t.name}${ps}${s}\n${t.fields.map(f => `    ${f.name}::${jlType(T(f.type))}${f.default && kd ? ' = ' + f.default : ''}\n`).join('')}end\n`;
  }
  const jlErrors = g => uniq(orderedNodes(g, 'julia').flatMap(n => n.methods.flatMap(m => m.errors))).filter(e => !EXCEPTIONS[e] && !e.includes('.') && !g.externals.includes(e)).sort();
  function jlMain(g, inc) {                // the root file: includes in an order that works, then submodules
    const M = moduleName(g), user = (g.imports.julia || '').trim(), O = includeOrder(g).order, mod = new Map(); units(g).filter(u => langOf(g, u.n) === 'julia').forEach(u => mod.set(fileOf(g, u.n, u.m), modulesOf(g, u.n).map(b => b.name).join('.'))); const tn = sortedTypes(g, 'julia').list.map(t => t.name), errs = jlErrors(g), fns = m => uniq(units(g).filter(u => langOf(g, u.n) === 'julia' && modulesOf(g, u.n).map(b => b.name).join('.') === m && !/[.:]/.test(u.n.name) && /^[\p{L}_]/u.test(u.n.name)).map(u => u.n.name));
    const subs = uniq([...mod.values(), ...g.boxes.filter(b => b.kind === 'module').map(b => [...modulesOf(g, b), b].map(x => x.name).join('.'))].filter(Boolean)).sort(), body = (path, d) => { const ind = '    '.repeat(d - 1), kids = uniq([...subs.filter(s => s.startsWith(path + '.')), path === '' ? '' : null].filter(Boolean).map(s => s.slice(path.length + 1).split('.')[0])); const own = O.filter(f => mod.get(f) === path), ex = fns(path); return `${ind}module ${path.split('.').at(-1)}\n${ind}import ${'.'.repeat(d)}${M}\n${tn.length + errs.length ? `${ind}using ${'.'.repeat(d)}${M}: ${[...tn, ...errs].join(', ')}\n` : ''}${user ? user.split('\n').map(l => ind + l).join('\n') + '\n' : ''}${own.map(f => `${ind}include("${'../'.repeat(0)}${f}")\n`).join('')}${kids.map(k => body(path + '.' + k, d + 1)).join('')}${ex.length ? `${ind}export ${ex.join(', ')}\n` : ''}${ind}end\n`; };
    const top = O.filter(f => !mod.get(f)), fl = inc.flows, ex = [...tn, ...errs, ...fns(''), ...fl.map(f => f.name)]; return `"""\n${jlDoc(line(g.description || g.name))}\n"""\nmodule ${M}\n${user ? '\n' + user + '\n' : ''}\n${[...(errs.length ? ['errors.jl'] : []), ...top, ...inc.bridges.map(m => m + '.jl')].map(f => `include("${f}")`).join('\n')}\n${subs.filter(s => !s.includes('.')).map(s => '\n' + body(s, 2).replace(/^ {4}/gm, '')).join('')}${fl.length ? '\ninclude("wiring.jl")\n' : ''}${ex.length ? '\nexport ' + ex.join(',\n    ') + '\n' : ''}\nend\n`;
  }

  // ---------- the project ----------
  function project(g, F) {
    const M = moduleName(g), ns = orderedNodes(g, 'julia'), files = new Map(), get = f => files.get(f) || files.set(f, { types: [], fns: [] }).get(f), br = bridged(g, 'julia'), deps = br.flatMap(b => b.dir.dependencies), fl = g.language === 'julia' ? flows(g) : [], errs = jlErrors(g);
    sortedTypes(g, 'julia').list.forEach(t => get(typeFile(g, t, 'julia')).types.push(t)); ns.forEach(n => n.methods.forEach(m => get(fileOf(g, n, m)).fns.push({ n, m })));
    if (errs.length) F['src/errors.jl'] = `# Exceptions. ${GEN}\n` + errs.map(e => `\nstruct ${e} <: Exception\n    msg::String\nend\n`).join('');
    for (const [f, c] of files) { const parts = c.types.map(t => jlTypeDef(g, t)); const m = new Map(); c.fns.forEach(x => { const k = groupName(g, x.n); m.set(k, [...(m.get(k) || []), x]); }); [...m].sort((a, b) => (a[0] ? 1 : 0) - (b[0] ? 1 : 0)).forEach(([k, l]) => l.forEach((x, i) => parts.push((k && !i ? `# --- ${line(k)} ---\n\n` : '') + jlFunction(g, x.n, x.m)))); F['src/' + f] = `# ${f.replace(/\.jl$/, '')}\n\n` + parts.join('\n'); }
    if (fl.length) F['src/wiring.jl'] = `# How the functions connect. ${GEN}\n` + fl.map(f => `\nfunction ${f.name}(${f.params.length ? '\n' + f.params.map(p => `    ${p.name}::${jlType(T(p.type))},`).join('\n') + '\n' : ''})::${jlRet(f.returns)}${f.vars.length ? ` where {${f.vars.map(jlParam).join(', ')}}` : ''}\n` + f.calls.map(c => { const q = modulesOf(g, c.u.n).map(b => b.name).join('.'), a = c.args.filter(x => !x.skip), kw = a.filter(x => x.p.kw || x.p.star === '**'); return `    ${c.outs.length ? c.outs.join(', ') + ' = ' : ''}${langOf(g, c.u.n) !== 'julia' ? CG.bridge('julia', langOf(g, c.u.n)).nameOf(c.u) : (q ? q + '.' : '') + c.u.n.name}(${a.filter(x => !kw.includes(x)).map(x => x.v + (x.p.star ? '...' : '')).join(', ')}${kw.length ? '; ' + kw.map(x => x.p.star ? x.v + '...' : `${x.p.name}=${x.v}`).join(', ') : ''})`; }).join('\n') + `\n    return ${f.returns.map(r => r.name).join(', ') || 'nothing'}\nend\n`).join('');
    br.forEach(b => b.dir.write(g, b.targets, F)); F[`src/${M}.jl`] = jlMain(g, { flows: fl, bridges: br.map(b => b.dir.module) });
    F['Project.toml'] = `name = "${M}"\nuuid = "${g.uuid}"\nversion = "0.1.0"\n${deps.length ? `\n[deps]\n${deps.join('\n')}\n` : ''}\n[compat]\njulia = "1.9"\n\n[extras]\nTest = "8dfed614-e22c-5e08-85e1-65c5234f0b40"\n\n[targets]\ntest = ["Test"]\n`;
    F['test/runtests.jl'] = `using Test\nusing ${M}\n\n# Acceptance tests listed in the graph. Replace each @test_skip with a real test.\n@testset "${M}" begin\n    @test isdefined(${M}, :${M})\n` + ns.filter(n => n.methods.some(m => m.tests.length)).map(n => `    @testset ${jlstr(n.name)} begin\n${n.methods.flatMap(m => m.tests).map(t => `        @test_skip ${jlstr(t)} == "done"\n`).join('')}    end\n`).join('') + 'end\n';
  }

  // How `from` writes a call to `t`.
  function call(g, from, t, args) {
    let name = t.name;
    if (langOf(g, t) === langOf(g, from)) {
      const a = modulesOf(g, from).map(b => b.name).join('.'), b = modulesOf(g, t).map(x => x.name).join('.');
      if (a !== b && !t.name.includes('.')) name = [...(a ? [moduleName(g)] : []), ...(b ? [b] : []), t.name].join('.');
    }
    const list = (l, f) => l.map(f).join(', '), kw = args.filter(e => e.p.kw);
    return name + `(${list(args.filter(e => !e.p.kw), e => e.v)}${kw.length ? '; ' + list(kw, e => `${e.p.name}=${e.v}`) : ''})`;
  }
  function checkType(g, t, { env, add }) {
    if (!t.super) return;
    const s = env.types.get(tryType(t.super)?.n);
    if (s && s.kind !== 'abstract' && s.kind !== 'alias') add(t.id, `${t.name} can’t be a subtype of ${t.super}: in Julia only abstract types have subtypes`);
  }
  function checkProject(g, { add }) {
    if (sortedTypes(g, 'julia').cycle) add(null, 'Types refer to each other in a circle, which Julia structs can’t do');
    const o = includeOrder(g); if (o.cycle.length) add(null, `No include order works for ${o.cycle.join(', ')}: each needs a type from another. Move the shared types to their own file`);
  }
  function converted(g, b) {
    if (b.kind !== 'class') return [];
    return [`${b.name}: becomes a mutable struct with functions that take it as their first argument`, ...(b.super ? [`${b.name}: inherits from ${b.super}, which Julia only allows if that is abstract`] : [])];
  }

  CG.addLanguage({
    id: 'julia', label: 'Julia', tag: 'jl', ext: '.jl', comment: '#', color: { light: '#8e3fc7', dark: '#cb93ff' },
    nodes: {
      function: { label: 'Function', as: 'a function', tool: true },
      record: { label: 'Struct', as: 'a struct', tool: true },
      abstract: { label: 'Abstract type', as: 'an abstract type', tool: true },
      module: { label: 'Module', as: 'a submodule', tool: true, help: 'A Julia submodule. Files are set separately, with file tags.' },
      class: { label: 'Class', as: 'a mutable struct', tool: false },
      enum: { label: 'Enum', as: 'an @enum', tool: false },
      alias: { label: 'Alias', as: 'a const', tool: false }
    },
    words: { decorators: 'Macros', decoratorExample: 'inline', methodDecoratorExample: 'inline', imports: 'Julia using', importExample: 'using LinearAlgebra', methodAdded: 'Change its input types so Julia can tell the methods apart', file: 'core.jl', countsFrom: '1', typesNote: 'Julia names such as Vector{Float64} work too.', fileNote: 'relative to src/' },
    names: { keywords: KEYWORDS, exceptions: Object.keys(EXCEPTIONS), valid: s => /^(?:[\p{L}_][\p{L}\p{N}_]*\.)*(?:[\p{L}_\p{So}][\p{L}\p{N}\p{M}\p{So}_′″‴]*!*|:?\(?[^\s\p{L}\p{N}_(),;:]+\)?)$/u.test(s) },
    rules: { methods: 'dispatch', classes: 'argument', exportList: true, functionMayShareTypeName: true, untypedKwargs: true, reservedEverywhere: true },
    folder: () => 'src',
    title: g => ((g.packages?.jldir ?? g.source ?? 'src') || '.') + '/  (Julia)',
    type: jlType,
    header: jlHeader,
    fn: (g, n, m) => jlFunction(g, n, m),
    typeDef: jlTypeDef,
    call,
    blockEnd: '',
    project,
    typePath: (g, t) => 'src/' + typeFile(g, t, 'julia'),
    outPath: (g, n, m) => 'src/' + fileOf(g, n, m),
    generatedOnly: g => ['src/errors.jl', 'src/wiring.jl', ...CG.langIds().flatMap(l => CG.bridge('julia', l)?.files(g) || []), `src/${moduleName(g)}.jl`],
    scaffold: p => /Project\.toml$|^tests?\//.test(p),
    checks: g => [`\`julia --project=. -e "using Pkg; Pkg.test()"\`${g.imports.julia ? `. Add the packages used in \`src/${moduleName(g)}.jl\` with \`Pkg.add\` first` : ''}`],
    gap: 1,
    emptyBody: 'return 0',
    check: { type: checkType, project: checkProject },
    converted,
    internals: { moduleName, doc: jlDoc, ret: jlRet, arg: jlArg, param: jlParam, includeOrder }
  });
})(typeof module !== 'undefined' ? require('../../gen.js') : CG);
