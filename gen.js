// Code generation: what every language shares. Spelling and file layout are in languages/<id>/language.js,
// which load after this file, so they are only looked up inside functions.
(CG => {
  const { T, show, parseParam, chain, classOf, langOf, groupName, languages, fileOf, inputsOf, findPort, methodLabel, units, topo, steps, nodeOf, snake } = CG;
  const GEN = 'Generated from graph.json. Do not edit; change the graph instead.';
  const line = s => String(s || '').replace(/\s+/g, ' ').trim(), jstr = s => JSON.stringify(line(s));
  const wrap = (s, ind) => String(s || '').trim().split('\n').map(l => (ind + l.trimEnd()).trimEnd()).join('\n');
  // The comment that ties code to its node, written in the language's own comment syntax.
  const mark = (lang, item, m) => CG.lang(lang).comment + ' node ' + item.id + (m && item.methods.length > 1 ? '/' + m.id : '');
  const retOf = (ps, f, none, tup) => ps.length === 0 ? none : ps.length === 1 ? f(T(ps[0].type)) : tup(ps.map(p => f(T(p.type))).join(', '));
  const order = ps => [...ps.filter(p => !p.kw && !p.star), ...ps.filter(p => p.star === '*'), ...ps.filter(p => p.kw && !p.star), ...ps.filter(p => p.star === '**')];

  // ---------- outlines ----------
  function callExpr(g, n, s) {
    const t = nodeOf(g, s.call); if (!t) return line(s.text); const ps = t.methods.length > 1 ? null : inputsOf(g, t, t.methods[0]);
    const ent = ps ? ps.filter(p => s.args[p.name] || (!p.default && !p.star)).map(p => ({ p, v: s.args[p.name] || '?' })) : Object.entries(s.args).filter(([, v]) => v).map(([k, v]) => ({ p: { name: k }, v }));
    const lhs = CG.outNames(s).map(o => o.name).join(', '); return (lhs ? lhs + ' = ' : '') + CG.lang(langOf(g, n)).call(g, n, t, ent, s);
  }
  function stepText(g, n, s) {
    const end = CG.lang(langOf(g, n)).blockEnd, o = CG.outNames(s).map(x => x.name).join(', ');
    if (s.kind === 'call') return callExpr(g, n, s) + (s.text ? `  (${line(s.text)})` : '');
    if (s.kind === 'return') return ('return ' + (s.call ? callExpr(g, n, { ...s, out: '' }) : line(s.text))).trim(); if (s.kind === 'step') return line(s.text) + (o ? ` -> ${o}` : '');
    return `${s.kind} ${line(s.text).replace(new RegExp('^' + s.kind + '\\s+'), '')}${end}`;
  }
  function outlineLines(g, n, m) { const out = []; const walk = (l, d) => l.forEach(s => { out.push('  '.repeat(d) + '- ' + stepText(g, n, s)); walk(s.body, d + 1); if (s.orelse.length) { out.push('  '.repeat(d) + '- else' + CG.lang(langOf(g, n)).blockEnd); walk(s.orelse, d + 1); } }); walk(m.outline, 0); return out; }

  const splitSup = s => String(s || '').split(/,(?![^\[{]*[\]}])/).map(x => x.trim()).filter(Boolean);
  const byGroup = (g, ns) => { const m = new Map(); ns.forEach(n => { const k = groupName(g, n); m.set(k, [...(m.get(k) || []), n]); }); return [...m].sort((a, b) => (a[0] ? 1 : 0) - (b[0] ? 1 : 0)); };
  const uniq = a => [...new Set(a)];
  const orderedNodes = (g, lang) => uniq(topo(g).order.map(u => u.n)).filter(n => langOf(g, n) === lang);

  // The data arrows that can be generated: a missing bridge leaves one out, and validate says why.
  function wires(g) {
    const all = units(g), lang = new Map(all.map(u => [u.id, langOf(g, u.n)]));
    const E = CG.unitEdges(g).filter(x => !CG.arrowGap(g, lang.get(x.a), lang.get(x.b)));
    return { E, edges: E.map(x => x.e) };
  }

  // ---------- flows: each connected set of data arrows becomes one wiring function ----------
  function flows(g) {
    const U = new Map(units(g).map(u => [u.id, u])), root = new Map([...U.keys()].map(k => [k, k])), find = x => { while (root.get(x) !== x) x = root.get(x); return x; }, { E, edges } = wires(g); E.forEach(e => root.set(find(e.a), find(e.b)));
    const wired = new Set(E.flatMap(e => [e.a, e.b])), groups = new Map(); for (const u of topo(g).order) if (wired.has(u.id)) { const r = find(u.id); groups.set(r, [...(groups.get(r) || []), u]); }
    // Names no variable in a wiring file may take. A language's own words count only where it is used,
    // unless it says they always did.
    const L = languages(g), inUse = CG.langIds().filter(l => L.includes(l) || CG.lang(l).rules.reservedEverywhere);
    const reserved = [...inUse.flatMap(l => CG.lang(l).names.keywords), ...g.nodes.map(n => n.name), ...g.types.map(t => t.name), ...g.boxes.map(b => b.name), ...inUse.flatMap(l => CG.lang(l).wiringNames?.(g) || [])], fnNames = new Set(g.nodes.map(n => n.name));
    return [...groups.values()].map(us => {
      const used = new Set(reserved), pick = (...c) => { for (const x of c) if (!used.has(x)) { used.add(x); return x; } let k = 2; while (used.has(c.at(-1) + '_' + k)) k++; const r = c.at(-1) + '_' + k; used.add(r); return r; };
      const into = (u, p) => edges.find(e => e.to.node === u.n.id && e.to.port === p.id), free = us.flatMap(u => inputsOf(g, u.n, u.m).filter(p => !into(u, p) && !p.default && !p.star).map(p => ({ u, p }))), count = {}; free.forEach(f => count[f.p.name] = (count[f.p.name] || 0) + 1);
      const params = [], val = new Map(), inst = new Map(), outVar = new Map(), calls = [], returns = [];
      for (const { u, p } of free) { const k = u.id + '.' + p.id; if (p.self) { if (!inst.has(p.type)) { const v = pick(snake(p.type), snake(p.type) + '_obj'); inst.set(p.type, v); params.push({ name: v, type: p.type }); } val.set(k, inst.get(p.type)); } else { const v = count[p.name] > 1 ? pick(`${u.n.name}_${p.name}`) : pick(p.name, `${u.n.name}_${p.name}`); params.push({ name: v, type: p.type }); val.set(k, v); } }
      for (const u of us) { const args = order(inputsOf(g, u.n, u.m)).map(p => { const e = into(u, p); return { p, v: e ? outVar.get(e.from.node + '.' + e.from.port) : val.get(u.id + '.' + p.id), skip: !e && (!!p.default || !!p.star) }; }), outs = u.m.outputs.map(o => { const v = pick(o.name, `${u.n.name}_${o.name}`); outVar.set(u.n.id + '.' + o.id, v); if (!edges.some(e => e.from.node === u.n.id && e.from.port === o.id)) returns.push({ name: v, type: o.type }); return v; }); calls.push({ u, args, outs }); }
      let name = 'run_' + us.at(-1).n.name.replace(/\W/g, '_'); while (fnNames.has(name)) name += '_flow'; fnNames.add(name); return { name, params, calls, returns, vars: uniq(us.flatMap(u => u.m.params)) };
    });
  }

  // ---------- bridge between languages ----------
  const bridgeName = u => u.n.name + (u.n.methods.indexOf(u.m) ? '_' + (u.n.methods.indexOf(u.m) + 1) : '');
  function bridgeTargets(g, from, to) {    // functions in `to` that `from` calls
    const S = new Map(), add = u => { if (!classOf(g, u.n)) S.set(u.id, u); }; if (g.language === from) flows(g).forEach(f => f.calls.forEach(c => langOf(g, c.u.n) === to && add(c.u)));
    units(g).forEach(({ n, m }) => { if (langOf(g, n) === from) m.calls.forEach(c => { const t = nodeOf(g, c.node); if (t && langOf(g, t) === to) add({ n: t, m: t.methods[0], id: t.id + '/' + t.methods[0].id }); }); }); return [...S.values()];
  }
  // Every bridge out of `from` that this project uses, with what it has to reach.
  const bridged = (g, from) => CG.langIds().flatMap(to => {
    const dir = CG.bridge(from, to), targets = dir ? bridgeTargets(g, from, to) : [];
    return targets.length ? [{ to, dir, targets }] : [];
  });

  // ---------- agent instructions ----------
  const outPath = (g, n, m, F) => CG.lang(langOf(g, n)).outPath(g, n, m, F);
  function generatedOnly(g, F) { return [...CG.langIds().flatMap(l => CG.lang(l).generatedOnly(g, F)), 'AGENTS.md', 'graph.json'].filter(f => F[f] !== undefined || f === 'graph.json'); }
  function mixed(g, F, L) {
    const used = CG.bridges().filter(b => b.between.every(l => L.includes(l)));
    return used.length ? `\nThis project mixes languages. Types marked for both are defined twice and converted at the boundary.${used.map(b => b.notes?.(g, F) || '').join('')}\n` : '';
  }
  // "`# node`", or one for each comment syntax the project's languages use.
  const commented = (L, word) => uniq(L.map(l => CG.lang(l).comment)).map(c => `\`${c} ${word}\``).join(' or ');
  function agents(g, F) {
    const fl = flows(g), L = languages(g), arrows = wires(g).E, groups = g.boxes.filter(b => b.kind === 'group'), gen = generatedOnly(g, F).filter(f => f !== 'AGENTS.md').map(f => f === 'graph.json' ? CG.graphFile(g.source) : f), todo = topo(g).order;
    const source = g.source || '', check = source ? `codegraph check ${/^[\w./-]+$/.test(source) ? source : `"${source}"`}` : 'codegraph check';
    return `# ${line(g.name)}: instructions for the coding agent\n\n${g.description.trim()}\n\n\`${CG.graphFile(source)}\` is the design${source ? ` of the code in \`${source}/\`, and of nothing else` : ''}. The files here were generated from it. Your job is to fill in function bodies.\n\n## Rules\n\n1. Keep every function's name, parameters, types and file exactly as generated.\n2. Follow the ${commented(L, 'Outline')} in each function: same steps, same order, same calls. Delete the outline comments once the code replaces them.\n3. A function may only call the project functions listed for it below. The data arrows are already written as calls in the wiring file.\n4. Don't add public functions, classes or modules. Private helpers (leading underscore) are fine, in the same file as the function that uses them.\n5. Don't edit ${gen.map(x => '`' + x + '`').join(', ')}, or the ${commented(L, 'node')} comments.\n6. If the design is wrong or incomplete, propose a change to the graph and stop. Don't work around it.\n\n## Build order\n\nDo one at a time. Write its acceptance tests, implement it, run the tests, then move on.\n\n${todo.map(({ n, m }, i) => { const c = m.calls.map(c => nodeOf(g, c.node)).filter(Boolean).map(t => '`' + t.name + '`'); return `${i + 1}. \`${methodLabel(g, n, m)}\` in \`${outPath(g, n, m, F)}\` (node ${n.id}${n.methods.length > 1 ? '/' + m.id : ''})${m.status ? `, ${m.status}` : ''}${c.length ? `. May call ${c.join(', ')}` : ''}`; }).join('\n') || 'No functions yet.'}\n${fl.length ? `\n## Data flow\n\n${fl.map(f => { const ids = new Set(f.calls.map(c => c.u.id)); return `\`${f.name}\`:\n\n` + arrows.filter(e => ids.has(e.a)).map(({ e }) => { const a = findPort(g, e.from), b = findPort(g, e.to); return `- \`${methodLabel(g, a.n, a.m)}.${a.p.name}\` → \`${methodLabel(g, b.n, b.m)}.${b.p.name}\` (${show(T(a.p.type))})`; }).join('\n'); }).join('\n\n')}\n` : ''}${groups.length ? `\n## Groups\n\n${groups.map(b => `- ${line(b.name)}${b.description ? ': ' + line(b.description) : ''}`).join('\n')}\n` : ''}\n## Checks\n\n- \`${check}\` compares the code with the graph, if the tool is installed.\n${L.flatMap(l => CG.lang(l).checks(g)).map(x => `- ${x}\n`).join('')}${mixed(g, F, L)}`;
  }
  function generate(g) {
    const F = {}, L = languages(g); L.forEach(l => CG.lang(l).project(g, F));
    // generated files name the graph they came from
    if (g.source) for (const k of Object.keys(F)) F[k] = F[k].split('Generated from graph.json.').join(`Generated from ${CG.graphFile(g.source)}.`);
    return { 'AGENTS.md': agents(g, F), 'graph.json': JSON.stringify(CG.pack(g), null, 1) + '\n', ...Object.fromEntries(Object.keys(F).sort().map(k => [k, F[k]])) }; }

  function zip(files, root) {              // stored, no compression
    const enc = new TextEncoder(), tab = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }), crc = b => { let c = ~0; for (const x of b) c = tab[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; }, out = [], cen = []; let off = 0;
    for (const [p, s] of Object.entries(files)) { const name = enc.encode(root + '/' + p), d = enc.encode(s), h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46)), k = crc(d); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(12, 0x5c21, true); h.setUint32(14, k, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, name.length, true); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true); c.setUint16(14, 0x5c21, true); c.setUint32(16, k, true); c.setUint32(20, d.length, true); c.setUint32(24, d.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true); out.push(new Uint8Array(h.buffer), name, d); cen.push(new Uint8Array(c.buffer), name); off += 30 + name.length + d.length; }
    const size = cen.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22)), n = Object.keys(files).length; e.setUint32(0, 0x06054b50, true); e.setUint16(8, n, true); e.setUint16(10, n, true); e.setUint32(12, size, true); e.setUint32(16, off, true); const all = [...out, ...cen, new Uint8Array(e.buffer)], buf = new Uint8Array(off + size + 22); let i = 0; all.forEach(a => { buf.set(a, i); i += a.length; }); return buf;
  }
  CG.gen = { GEN, line, jstr, wrap, mark, order, retOf, uniq, splitSup, byGroup, orderedNodes, flows, bridgeName, bridgeTargets, bridged, outlineLines };
  Object.assign(CG, { outlineLines, stepText, flows, bridgeTargets, generate, generatedOnly, outPath, zip });
})(typeof module !== 'undefined' ? require('./core.js') : CG);
if (typeof module !== 'undefined') module.exports = require('./core.js');
