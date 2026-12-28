// Everything specific to Toy, a small made-up language to copy when adding a real one.
// The browser runs this file too, so nothing here may use require, module or process.
(CG => {
  const { T, show, names, tryType, snake, langOf, fileOf, typeFile, nodeOf, inputsOf, sortedTypes } = CG;
  const { GEN, line, mark, order, uniq, orderedNodes, flows, outlineLines } = CG.gen;
  const KEYWORDS = 'fn record enum use let return if else for while in true false todo test skip key string nil'.split(' ');

  // ---------- spelling ----------
  // Toy writes types as the graph does, except these two words. parse.js turns them back.
  const WORDS = { str: 'string', None: 'nil' };
  const rename = t => t.raw ? t : { ...t, n: WORDS[t.n] || t.n, a: t.a.map(rename) };
  const type = t => show(rename(t));
  const spell = s => type(T(s));
  // `*rest` and `**options` collect what is left over; a `key` input must be passed by name.
  const param = p => `${p.kw && !p.star ? 'key ' : ''}${p.star}${p.name}: ${spell(p.type)}${p.default ? ' = ' + p.default : ''}`;
  const result = outputs => {
    if (!outputs.length) return '';
    const types = outputs.map(o => o.type || 'Any');
    return ' -> ' + spell(types.length === 1 ? types[0] : `tuple[${types.join(', ')}]`);
  };

  // ---------- code ----------
  // The doc comment and signature: the part `sync` may rewrite.
  function header(g, n, m) {
    const doc = [String(m.description || n.description || n.name).trim()];
    const section = (title, items) => items.length && doc.push('', title + ':', ...items.map(i => '  - ' + line(i)));
    section('Raises', m.errors);
    section('Acceptance', m.tests);
    const comment = doc.join('\n').split('\n').map(l => ('/// ' + l).trimEnd()).join('\n');
    const attributes = n.decorators.map(d => '@' + d + '\n').join('');
    const typeParams = m.params.length ? `[${m.params.join(', ')}]` : '';
    const inputs = order(inputsOf(g, n, m)).map(param).join(', ');
    return `${comment}\n${attributes}fn ${n.name}${typeParams}(${inputs})${result(m.outputs)} {`;
  }

  // A whole function that does nothing yet. parse.js calls it a stub while its body is only the todo.
  function fn(g, n, m) {
    const outline = outlineLines(g, n, m).map(l => '    // ' + l + '\n').join('');
    return `${mark('toy', n, m)}\n${header(g, n, m)}\n${outline && '    // Outline:\n' + outline}    todo("${n.id}: ${n.name}")\n}\n`;
  }

  function typeDef(g, t) {
    const head = `${mark('toy', t)}\n/// ${line(t.description) || t.name}\n`;
    if (t.kind === 'enum') return `${head}enum ${t.name} { ${t.values.join(', ')} }\n`;
    const typeParams = t.params?.length ? `[${t.params.join(', ')}]` : '';
    const fields = (t.fields || []).map(f => `    ${f.name}: ${spell(f.type)}${f.default ? ' = ' + f.default : ''},\n`);
    return `${head}record ${t.name}${typeParams} {\n${fields.join('')}}\n`;
  }

  // How an outline writes a placed call.
  const call = (g, from, t, args) => `${t.name}(${args.map(a => `${a.p.name}: ${a.v}`).join(', ')})`;

  // ---------- the project ----------
  const moduleOf = file => file.replace(/\.toy$/, '').replace(/\//g, '.');
  const useLines = modules => uniq(modules).sort().map(m => `use ${m};\n`).join('');

  // The other files that define what the functions and types of `file` call or mention.
  function neighbours(g, file, { types, functions }) {
    const home = new Map(sortedTypes(g, 'toy').list.map(t => [t.name, typeFile(g, t, 'toy')]));
    const calls = functions.flatMap(({ m }) => m.calls.map(c => nodeOf(g, c.node)))
      .filter(t => t && langOf(g, t) === 'toy').map(t => fileOf(g, t));
    const written = [
      ...functions.flatMap(({ n, m }) => [...inputsOf(g, n, m), ...m.outputs].map(p => p.type)),
      ...types.flatMap(t => (t.fields || []).map(f => f.type))
    ];
    const mentioned = written.flatMap(s => tryType(s) ? [...names(tryType(s))] : []).map(name => home.get(name));
    return [...calls, ...mentioned].filter(f => f && f !== file).map(moduleOf);
  }

  // One function for each set of data arrows, passing outputs on to inputs.
  function wiringFunction(g, flow) {
    const calls = flow.calls.map(({ u, args, outs }) => {
      const passed = args.filter(a => !a.skip).map(a => a.p.star ? a.p.star + a.v : `${a.p.name}: ${a.v}`).join(', ');
      const kept = outs.length > 1 ? `(${outs.join(', ')})` : outs[0];
      return `    ${outs.length ? `let ${kept} = ` : ''}${u.n.name}(${passed})\n`;
    });
    const returned = flow.returns.map(r => r.name).join(', ');
    const back = flow.returns.length ? `    return ${flow.returns.length > 1 ? `(${returned})` : returned}\n` : '';
    const params = flow.params.map(p => `${p.name}: ${spell(p.type)}`).join(', ');
    return `fn ${flow.name}(${params})${result(flow.returns)} {\n${calls.join('')}${back}}\n`;
  }

  // Writes every Toy file of the project into F (path -> text).
  function project(g, F) {
    const files = new Map();
    const file = name => files.get(name) || files.set(name, { types: [], functions: [] }).get(name);
    sortedTypes(g, 'toy').list.forEach(t => file(typeFile(g, t, 'toy')).types.push(t));
    orderedNodes(g, 'toy').forEach(n => n.methods.forEach(m => file(fileOf(g, n, m)).functions.push({ n, m })));
    const own = (g.imports.toy || '').trim();                   // extra `use` lines the person asked for

    for (const [name, content] of files) {
      const uses = (own ? own + '\n' : '') + useLines(neighbours(g, name, content));
      const parts = [...content.types.map(t => typeDef(g, t)), ...content.functions.map(({ n, m }) => fn(g, n, m))];
      F['toy/' + name] = `// ${moduleOf(name)}\n\n${uses && uses + '\n'}${parts.join('\n')}`;
      const tests = content.functions.flatMap(({ m }) => m.tests);
      if (tests.length) {
        const skipped = tests.map(t => `\nskip test ${JSON.stringify(line(t))} {\n}\n`).join('');
        F[`tests/${name.replace(/\.toy$/, '')}_test.toy`] = `// Acceptance tests listed in the graph. Write each one and remove its \`skip\`.\n${skipped}`;
      }
    }

    // The data arrows are run by the project's main language.
    const wiring = g.language === 'toy' ? flows(g) : [];
    if (wiring.length) {
      const uses = useLines(wiring.flatMap(f => f.calls.map(c => moduleOf(fileOf(g, c.u.n, c.u.m)))));
      F['toy/wiring.toy'] = `// How the functions connect. ${GEN}\n\n${uses}\n${wiring.map(f => wiringFunction(g, f)).join('\n')}`;
    }

    const manifest = { name: g.packages?.toy || snake(g.name), description: line(g.description), sources: 'toy' };
    F['toy.json'] = JSON.stringify(manifest, null, 2) + '\n';
  }

  CG.addLanguage({
    id: 'toy',
    label: 'Toy',
    tag: 'toy',
    ext: '.toy',
    comment: '//',
    parser: 'parse.js',                                         // only needed when it isn't 'parse' + ext
    color: { light: '#0f766e', dark: '#4fd1c5' },
    nodes: {
      function: { label: 'Function', as: 'a fn', tool: true },
      record: { label: 'Record', as: 'a record', tool: true },
      enum: { label: 'Enum', as: 'an enum', tool: true }
    },
    words: {
      decorators: 'Attributes',
      decoratorExample: 'cache',
      methodDecoratorExample: 'inline',
      imports: 'Toy use',
      importExample: 'use math;',
      methodAdded: 'Toy functions have one method, so make this a function with another name',
      file: 'core.toy'
    },
    names: { keywords: KEYWORDS, exceptions: [], valid: s => /^[A-Za-z_]\w*$/.test(s) },
    rules: { methods: 'none', classes: 'argument' },
    folder: () => 'toy',
    title: () => 'toy/  (Toy)',
    type,
    header,
    fn,
    typeDef,
    call,
    blockEnd: '',
    project,
    typePath: (g, t) => 'toy/' + typeFile(g, t, 'toy'),
    outPath: (g, n, m) => 'toy/' + fileOf(g, n, m),
    generatedOnly: g => ['toy/wiring.toy', ...CG.langIds().flatMap(l => CG.bridge('toy', l)?.files(g) || [])],
    scaffold: path => /^toy\.json$|^tests\//.test(path),
    checks: () => ['`toy test`'],
    gap: 1,
    emptyBody: 'return 0'                                       // any body that isn't a placeholder
  });
})(typeof module !== 'undefined' ? require('../../gen.js') : CG);
