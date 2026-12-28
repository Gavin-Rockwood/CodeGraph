// Views: different arrangements of the same graph. Each returns a scene of boxes, cards and wires to draw.
(CG => {
  const { nodeOf, classOf, langOf, fileOf, typeFile, chain, card, typeH, sizeOf, inputsOf, findPort, units, NODE_W, TYPE_W, clone, methodLabel, languages, allTypes, tryType, names, envOf, fits, deps, cycles, sigText, canon } = CG;
  const MINI = 220, MH = 48;
  const typeCard = (g, t, x = t.x, y = t.y) => ({ key: t.id, id: t.id, kind: 'type', t, x, y, w: TYPE_W, h: t.kind === 'class' ? 64 : typeH(t) });
  const foldedIn = (o, n, ms) => !!o?.folds && ms.length > 1 && (o.folds.get(n.id) ?? ms.length >= CG.MANY);   // no `folds`: nothing folds
  const fnCard = (g, n, x = n.x, y = n.y, ms = n.methods, part, o) => { const c = card(g, n, ms, foldedIn(o, n, ms)); return { key: n.id + (part ? '@' + part : ''), id: n.id, kind: 'fn', n, ms, geo: c, x, y, w: NODE_W, h: c.h, ...(o?.folds && ms.length > 1 && { can: true }) }; };
  const mini = (g, n, x = 0, y = 0) => ({ key: n.id, id: n.id, kind: 'mini', n, title: (classOf(g, n) ? classOf(g, n).name + '.' : '') + n.name, sub: n.methods.length > 1 ? n.methods.length + ' methods' : fileOf(g, n), x, y, w: MINI, h: MH });
  const side = (c, right) => ({ x: c.x + (right ? c.w : 0), y: c.y + (c.kind === 'fn' ? CG.HEAD / 2 : c.h / 2) });
  const cross = (g, a, b) => { const x = langOf(g, a), y = langOf(g, b); return x === y ? null : [x, y]; };

  function layers(ids, edges, size, gapX = 90, gapY = 22) {     // left to right, cycles broken, each column ordered by its neighbours
    const out = new Map(ids.map(i => [i, []])), into = new Map(ids.map(i => [i, []])), state = new Map(), rank = new Map();
    edges.forEach(([a, b]) => { if (a !== b && out.has(a) && out.has(b) && !out.get(a).includes(b)) out.get(a).push(b); });
    const order = []; for (const r of ids) { if (state.has(r)) continue; const st = [[r, 0]]; state.set(r, 1); while (st.length) { const t = st.at(-1), [v, i] = t, l = out.get(v); if (i < l.length) { t[1]++; const w = l[i]; if (state.get(w) === 1) { l.splice(i, 1); t[1]--; } else if (!state.has(w)) { state.set(w, 1); st.push([w, 0]); } } else { state.set(v, 2); order.push(v); st.pop(); } } }
    order.reverse(); order.forEach(v => { if (!rank.has(v)) rank.set(v, 0); out.get(v).forEach(w => { into.get(w).push(v); rank.set(w, Math.max(rank.get(w) || 0, rank.get(v) + 1)); }); });
    const cols = []; order.forEach(v => (cols[rank.get(v)] ||= []).push(v)); const idx = new Map(); cols.forEach(c => c.forEach((v, i) => idx.set(v, i)));
    for (let k = 0; k < 4; k++) for (const c of k % 2 ? [...cols].reverse() : cols) { const nb = k % 2 ? out : into, w = new Map(c.map(v => [v, nb.get(v).length ? nb.get(v).reduce((a, x) => a + idx.get(x) / Math.max(1, cols[rank.get(x)].length), 0) / nb.get(v).length : idx.get(v) / c.length])); c.sort((a, b) => w.get(a) - w.get(b)); c.forEach((v, i) => idx.set(v, i)); }
    const pos = new Map(); let x = 0; const MAXH = Math.max(1400, 0); for (const c of cols) { let y = 0, w = 0, x1 = x; for (const v of c) { const s = size(v); if (y && y + s.h > MAXH && c.length > 12) { x1 += w + 24; y = 0; w = 0; } pos.set(v, { x: x1, y }); y += s.h + gapY; w = Math.max(w, s.w); } x = x1 + w + gapX; } return pos;
  }
  const pack = (items, W, gap) => { let x = 0, y = 0, h = 0, w = 0; for (const i of items) { if (x && x + i.w > W) { x = 0; y += h + gap; h = 0; } i.x = x; i.y = y; x += i.w + gap; h = Math.max(h, i.h); w = Math.max(w, x - gap); } return { w, h: items.length ? y + h : 0 }; };
  const callPairs = g => units(g).flatMap(({ n, m }) => m.calls.map(c => ({ from: n, m, to: nodeOf(g, c.node), uncertain: c.uncertain }))).filter(c => c.to);

  function wiresFor(g, at) {               // data, call and subtype wires between full cards; `at(id, method)` finds the card
    const W = [], seen = new Set(), joined = new Map();
    for (const e of g.edges) { const a = findPort(g, e.from), b = findPort(g, e.to); if (!a || !b) continue; const A = at(a.n.id, a.m), B = at(b.n.id, b.m); if (!A || !B || A === B && !A.geo) continue; const p = A.geo?.port.get(e.from.port), q = B.geo?.port.get(e.to.port), k = p && q ? e.id : A.key + '>' + B.key; if (seen.has(k)) continue; seen.add(k); W.push({ key: k, id: e.id, kind: 'data', a: p ? { x: A.x + p.x, y: A.y + p.y } : side(A, true), b: q ? { x: B.x + q.x, y: B.y + q.y } : side(B, false), type: a.p.type, e, cross: cross(g, a.n, b.n), ends: [a.n.id, b.n.id] }); }
    for (const c of callPairs(g)) { const A = at(c.to.id, c.to.methods[0]), B = at(c.from.id, c.m); if (!A || !B || A === B) continue; const q = B.geo?.port.get('calls:' + c.m.id), one = B.geo?.folded, k = 'c' + A.key + '>' + B.key + (q && !one ? c.m.id : ''); if (seen.has(k)) { const w = one && joined.get(k); if (w) { w.id = null; w.uncertain = w.uncertain && c.uncertain; } continue; } seen.add(k); W.push({ key: k, id: 'call:' + c.from.id + ':' + c.m.id + ':' + c.to.id, kind: 'call', a: side(A, true), b: q ? { x: B.x, y: B.y + q.y } : side(B, false), uncertain: c.uncertain, cross: cross(g, c.to, c.from), ends: [c.to.id, c.from.id] }); joined.set(k, W.at(-1)); }
    return W;
  }
  const typeRef = g => { const m = new Map([...g.types, ...g.boxes.filter(b => b.kind === 'class')].map(t => [t.name, t])); return t => String(t.super || '').split(/,(?![^\[{]*[\]}])/).map(s => m.get(tryType(s)?.n)).filter(Boolean); };

  const V = {
    default(g, o) {
      const cards = [...g.nodes.map(n => fnCard(g, n, n.x, n.y, n.methods, '', o)), ...g.types.map(t => typeCard(g, t))], by = new Map(cards.map(c => [c.id, c])), boxes = g.boxes.map(b => ({ key: b.id, id: b.id, kind: b.kind, lang: b.lang, title: b.name, x: b.x, y: b.y, w: b.w, h: b.h, edit: true, ...(b.z && { z: b.z }), ...(b.kind === 'group' && b.color && { color: b.color }), ...(b.kind === 'group' && b.opacity !== undefined && { opacity: b.opacity }) })), bb = new Map(boxes.map(b => [b.id, b])), up = typeRef(g), wires = wiresFor(g, id => by.get(id));
      for (const t of g.types) for (const s of up(t)) { const A = by.get(t.id), B = by.get(s.id) || bb.get(s.id); if (B) wires.push({ key: 's' + t.id + s.id, id: null, kind: 'sub', a: { x: A.x, y: A.y + 17 }, b: { x: B.x + B.w, y: B.y + 17 }, ends: [t.id, s.id] }); } return { boxes, cards, wires, edit: true };
    },
    file(g, o) {
      const F = new Map(), at = (l, f) => { const k = l + ':' + f; return F.get(k) || F.set(k, { key: k, lang: l, file: f, fns: new Map(), types: [] }).get(k); };
      units(g).forEach(({ n, m }) => { const l = langOf(g, n), tag = CG.tagOf(g, n, m), f = at(l, tag ? fileOf(g, n, m) : ''); f.fns.set(n.id, [...(f.fns.get(n.id) || []), m]); }); for (const l of languages(g)) allTypes(g, l).forEach(t => at(l, t.kind === 'class' ? (t.file ? fileOf(g, t) : '') : t.file ? typeFile(g, t, l) : typeFile(g, t, l)).types.push(t));
      const many = units(g).length > 40, boxes = [], cards = [], home = new Map(), open = f => o.toggled?.has(f.key) ? many : !many;
      const fileItem = f => { const count = f.fns.size, name = f.file.split('/').at(-1) || 'Unassigned'; if (!open(f)) { const c = { key: f.key, id: null, file: f, kind: 'file', title: name, sub: `${count} function${count === 1 ? '' : 's'}${f.types.length ? `, ${f.types.length} type${f.types.length === 1 ? '' : 's'}` : ''}`, x: 0, y: 0, w: 220, h: 58, lang: f.lang }; f.fns.forEach((ms, id) => ms.forEach(m => home.set(id + '/' + m.id, c))); return { w: c.w, h: c.h, set: (x, y) => { c.x = x; c.y = y; cards.push(c); } }; }
        const inner = [...f.types.map(t => typeCard(g, t, 0, 0)), ...[...f.fns].map(([id, ms]) => { const n = nodeOf(g, id), c = fnCard(g, n, 0, 0, ms, f.key, o); ms.forEach(m => home.set(id + '/' + m.id, c)); return c; })], s = pack(inner, inner.length > 4 ? 1000 : 660, 20), b = { key: 'f' + f.key, id: null, file: f, kind: 'file', title: name, x: 0, y: 0, w: Math.max(260, s.w + 40), h: Math.max(70, s.h + 64), lang: f.lang }; return { w: b.w, h: b.h, set: (x, y) => { b.x = x; b.y = y; boxes.push(b); inner.forEach(c => { c.x += x + 20; c.y += y + 44; cards.push(c); }); } }; };
      const folder = (l, path, list) => { const here = list.filter(f => !f.file.slice(path.length).includes('/')), subs = [...new Set(list.filter(f => !here.includes(f)).map(f => f.file.slice(path.length).split('/')[0]))], items = [...here.map(fileItem), ...subs.map(s => { const p = path + s + '/', c = folder(l, p, list.filter(f => f.file.startsWith(p))), b = { key: 'd' + l + p, id: null, kind: 'folder', title: s + '/', x: 0, y: 0, w: c.w + 50, h: c.h + 80, lang: l }; return { w: b.w, h: b.h, set: (x, y) => { b.x = x; b.y = y; boxes.unshift(b); c.set(x + 25, y + 50); } }; })], area = items.reduce((a, i) => a + (i.w + 30) * (i.h + 30), 0), s = pack(items, Math.max(700, Math.sqrt(area) * 1.35), 30); return { ...s, set: (x, y) => items.forEach(i => i.set(i.x + x, i.y + y)) }; };
      let y = 0; for (const l of languages(g)) { const list = [...F.values()].filter(f => f.lang === l).sort((a, b) => a.file < b.file ? -1 : 1); if (!list.length) continue; const c = folder(l, '', list), b = { key: 'root' + l, id: null, kind: 'folder', title: CG.lang(l).title(g), x: 0, y, w: c.w + 50, h: c.h + 80, lang: l }; boxes.unshift(b); c.set(25, y + 50); y += b.h + 50; }
      return { boxes, cards, wires: wiresFor(g, (id, m) => home.get(id + '/' + m.id)), files: true };
    },
    call(g) {
      const P = callPairs(g), used = new Set(P.flatMap(c => [c.from.id, c.to.id])), ns = g.nodes.filter(n => used.has(n.id)), lone = g.nodes.filter(n => !used.has(n.id)), pos = layers(ns.map(n => n.id), P.map(c => [c.from.id, c.to.id]), () => ({ w: MINI, h: MH })), cards = ns.map(n => mini(g, n, pos.get(n.id).x, pos.get(n.id).y)), by = new Map(cards.map(c => [c.id, c])), seen = new Set(), wires = [], boxes = [];
      P.forEach(c => { const k = c.from.id + '>' + c.to.id; if (seen.has(k) || c.from === c.to) return; seen.add(k); wires.push({ key: k, id: null, kind: 'call', a: side(by.get(c.from.id), true), b: side(by.get(c.to.id), false), uncertain: c.uncertain, cross: cross(g, c.from, c.to), ends: [c.from.id, c.to.id], arrow: true }); });
      if (lone.length) { const y = Math.max(0, ...cards.map(c => c.y + c.h)) + 60, l = lone.map(n => mini(g, n)), s = pack(l, 1100, 20); l.forEach(c => { c.x += 20; c.y += y + 44; cards.push(c); }); boxes.push({ key: 'lone', id: null, kind: 'note', title: 'No calls in or out', x: 0, y, w: Math.max(260, s.w + 40), h: s.h + 64 }); } return { boxes, cards, wires };
    },
    type(g) {
      const all = [...g.types, ...g.boxes.filter(b => b.kind === 'class')], up = typeRef(g), E = all.flatMap(t => up(t).map(s => [s.id, t.id])), env = envOf(g), has = new Map(all.map(t => [t.id, { yes: [], no: [] }])), by = new Map(all.map(t => [t.id, t]));
      const takes = (n, t) => n.methods.filter(m => inputsOf(g, n, m).some(p => { const q = tryType(p.type); return q && q.n !== 'Any' && (names(q).has(t.name) || fits(t.name, q, env)); })), kids = t => all.filter(x => up(x).includes(t));
      for (const n of g.nodes) { const hit = all.filter(t => t.kind !== 'alias' && takes(n, t).length); hit.forEach(t => has.get(t.id).yes.push(n)); if (n.methods.length > 1 || CG.lang(langOf(g, n)).rules.methods === 'dispatch') hit.forEach(t => up(t).forEach(s => { if (takes(n, s).length) return; kids(s).forEach(k => { if (!hit.includes(k) && k.kind !== 'abstract' && !has.get(k.id).no.includes(n)) has.get(k.id).no.push(n); }); })); }
      const cards = all.map(t => { const c = typeCard(g, t, 0, 0), h = has.get(t.id), yes = h.yes.slice(0, 8), no = h.no.slice(0, 3); c.base = c.h; c.yes = yes; c.no = no; c.more = h.yes.length - yes.length; const n = yes.length + no.length + (c.more > 0 ? 1 : 0); c.h += n ? n * 20 + 28 : 0; return c; }), cb = new Map(cards.map(c => [c.id, c])), linked = new Set(E.flat()), pos = layers(all.filter(t => linked.has(t.id)).map(t => t.id), E, id => cb.get(id)); let y = 0; cards.forEach(c => { const p = pos.get(c.id); if (p) { c.x = p.x; c.y = p.y; y = Math.max(y, c.y + c.h); } }); const lone = cards.filter(c => !pos.has(c.id)); pack(lone, 1150, 24); lone.forEach(c => { c.y += y ? y + 60 : 0; });
      return { boxes: [], cards, wires: E.map(([a, b]) => ({ key: a + b, id: null, kind: 'sub', a: side(cb.get(a), true), b: { x: cb.get(b).x, y: cb.get(b).y + 17 }, ends: [a, b], flip: true })) };
    },
    deps(g) {
      const D = deps(g), files = new Map(); units(g).forEach(({ n, m }) => { const f = fileOf(g, n, m); files.set(f, (files.get(f) || new Set()).add(n.id)); }); D.forEach(d => [d.a, d.b].forEach(f => files.has(f) || files.set(f, new Set()))); const ids = [...files.keys()].sort(), bad = new Map(); cycles(ids, D.map(d => [d.a, d.b])).forEach((c, i) => c.forEach(f => bad.set(f, i))); const pos = layers(ids, D.map(d => [d.a, d.b]), () => ({ w: 240, h: 58 }), 120), cards = ids.map(f => ({ key: f, id: null, kind: 'file', dep: true, file: { file: f, fns: files.get(f) }, title: f, sub: `${files.get(f).size} function${files.get(f).size === 1 ? '' : 's'}${bad.has(f) ? ', in a cycle' : ''}`, bad: bad.has(f), ...pos.get(f), w: 240, h: 58, lang: CG.langOfFile(f) || CG.langIds()[0] })), by = new Map(cards.map(c => [c.key, c]));
      return { boxes: [], cards, wires: D.map(d => ({ key: d.a + '>' + d.b, id: null, kind: 'dep', a: side(by.get(d.a), true), b: side(by.get(d.b), false), n: d.why.length, why: d.why, bad: bad.has(d.a) && bad.get(d.a) === bad.get(d.b), ends: [d.a, d.b], arrow: true })) };
    },
    focus(g, o) {
      const n = nodeOf(g, o.focus) || g.nodes[0]; if (!n) return { boxes: [], cards: [], wires: [] }; const P = callPairs(g), L = new Set(), R = new Set(); P.forEach(c => { if (c.from === n && c.to !== n) L.add(c.to.id); if (c.to === n && c.from !== n) R.add(c.from.id); }); g.edges.forEach(e => { if (e.to.node === n.id) { L.add(e.from.node); } if (e.from.node === n.id) R.add(e.to.node); });
      for (const [callee, caller] of o.near || []) { if (callee === caller || !nodeOf(g, callee) || !nodeOf(g, caller)) continue; if (caller === n.id) L.add(callee); if (callee === n.id) R.add(caller); }   // extra neighbours get a card, not a wire
      R.forEach(i => L.has(i) && R.delete(i)); L.delete(n.id);
      const C = fnCard(g, n, 0, 0, n.methods, '', o), col = (ids, x) => { const c = ids.map(i => mini(g, nodeOf(g, i))), h = c.length * (MH + 16); let y = C.h / 2 - Math.min(h, 1400) / 2, x1 = x; c.forEach((k, i) => { k.x = x1; k.y = y; y += MH + 16; if (y > C.h / 2 + 700) { x1 += (x < 0 ? -1 : 1) * (MINI + 20); y = C.h / 2 - 700; } }); return c; };
      const cards = [C, ...col([...L], -MINI - 150), ...col([...R], NODE_W + 150)], by = new Map(cards.map(c => [c.id, c])), T = new Set(); n.methods.forEach(m => [...inputsOf(g, n, m), ...m.outputs].forEach(p => { const t = tryType(p.type); if (t) names(t, T); })); const ty = [...g.types, ...g.boxes.filter(b => b.kind === 'class')].filter(t => T.has(t.name)).map(t => typeCard(g, t, 0, 0)); pack(ty, 900, 20); const w = Math.max(0, ...ty.map(t => t.x + t.w)); ty.forEach(t => { t.x += NODE_W / 2 - w / 2; t.y += Math.max(C.h, ...cards.map(c => c.y + c.h)) + 60; cards.push(t); });
      return { boxes: [], cards, wires: wiresFor(g, id => by.get(id)).filter(w => w.ends.includes(n.id)), center: n.id };
    },
    flow(g, o) {
      const E = CG.unitEdges(g), used = new Set(g.edges.flatMap(e => [e.from.node, e.to.node])), ns = g.nodes.filter(n => used.has(n.id)), cb = new Map(ns.map(n => [n.id, fnCard(g, n, 0, 0, n.methods, '', o)])), pos = layers(ns.map(n => n.id), g.edges.map(e => [e.from.node, e.to.node]), id => cb.get(id), 130, 40); cb.forEach((c, id) => Object.assign(c, pos.get(id))); return { boxes: [], cards: [...cb.values()], wires: wiresFor(g, id => cb.get(id)).filter(w => w.kind === 'data') };
    },
    compare(g, o) {
      const U = o.union || g, K = o.marks; if (K && U.nodes.length > 60) {      // large graph: only what changed, plus its neighbours
        const main = U.nodes.filter(n => K.has(n.id)), M = new Set(main.map(n => n.id)), E = [...callPairs(U).map(c => [c.from.id, c.to.id]), ...U.edges.map(e => [e.from.node, e.to.node])].filter(([a, b]) => M.has(a) || M.has(b)), near = [...new Set(E.flat())].filter(i => !M.has(i)), cb = new Map([...main.map(n => [n.id, fnCard(U, n, 0, 0)]), ...near.map(i => [i, mini(U, nodeOf(U, i))])]), pos = layers([...cb.keys()], E, i => cb.get(i)); cb.forEach((c, i) => Object.assign(c, pos.get(i))); const y = Math.max(0, ...[...cb.values()].map(c => c.y + c.h)) + 40, ty = U.types.filter(t => K.has(t.id)).map(t => typeCard(U, t, 0, 0)); pack(ty, 1100, 20); ty.forEach(t => { t.y += main.length ? y : 0; });
        return { boxes: [], cards: [...cb.values(), ...ty], wires: wiresFor(U, i => cb.get(i)).filter(w => w.ends.some(i => M.has(i))) };
      }
      const s = V.default(U); s.edit = false; s.boxes.forEach(b => { b.edit = false; }); return s; }
  };

  // ---------- compare ----------
  const strip = i => { const { x, y, w, h, parent, z, color, opacity, ...r } = clone(i); if (r.methods) r.methods.forEach(m => { delete m.status; m.inputs.concat(m.outputs).forEach(p => delete p.id); CG.steps(m.outline, s => delete s.id); }); return r; };
  function diff(a, b) {                    // from a to b
    const D = [], say = (id, mark, kind, name, what) => D.push({ id, mark, kind, name, what }), cmp = (x, y, kind, label) => { const A = new Map(x.map(i => [i.id, i])), B = new Map(y.map(i => [i.id, i])); for (const [id, i] of A) if (!B.has(id)) say(id, 'removed', kind, label(a, i), []); for (const [id, i] of B) { const o = A.get(id); if (!o) { say(id, 'added', kind, label(b, i), []); continue; } const p = strip(o), q = strip(i), w = []; for (const k of Object.keys(q)) if (k !== 'methods' && JSON.stringify(p[k]) !== JSON.stringify(q[k])) w.push(k === 'name' ? `renamed from ${p.name}` : k); if (q.methods) { const pm = new Map(p.methods.map(m => [m.id, m])); q.methods.forEach(m => { const z = pm.get(m.id); if (!z) return w.push('new method'); for (const k of Object.keys(m)) if (JSON.stringify(z[k]) !== JSON.stringify(m[k])) w.push(k); }); if (p.methods.some(m => !q.methods.some(z => z.id === m.id))) w.push('method removed'); } if (w.length) say(id, 'changed', kind, label(b, i), [...new Set(w)]); } };
    cmp(a.nodes, b.nodes, 'function', (g, n) => methodLabel(g, { ...n, methods: [n.methods[0]] }, n.methods[0])); cmp(a.types, b.types, 'type', (g, t) => t.name); cmp(a.boxes, b.boxes, 'box', (g, t) => `${t.kind} ${t.name}`);
    const ek = (g, e) => { const p = findPort(g, e.from), q = findPort(g, e.to); return p && q ? [p.n.id, p.p.name, q.n.id, q.p.name].join('.') : e.id; }, el = (g, e) => { const p = findPort(g, e.from), q = findPort(g, e.to); return p && q ? `${p.n.name}.${p.p.name} → ${q.n.name}.${q.p.name}` : e.id; }, ea = new Map(a.edges.map(e => [ek(a, e), e])), eb = new Map(b.edges.map(e => [ek(b, e), e])); for (const [k, e] of ea) if (!eb.has(k)) say(e.id, 'removed', 'arrow', el(a, e), []); for (const [k, e] of eb) if (!ea.has(k)) say(e.id, 'added', 'arrow', el(b, e), []);
    const u = clone(b); for (const d of D) if (d.mark === 'removed') { const pick = k => a[k].find(i => i.id === d.id); if (d.kind === 'function') u.nodes.push(clone(pick('nodes'))); if (d.kind === 'type') u.types.push(clone(pick('types'))); } D.forEach(d => { if (d.mark === 'removed' && d.kind === 'arrow') { const e = a.edges.find(x => x.id === d.id); if (e && findPort(u, e.from) && findPort(u, e.to)) u.edges.push(clone(e)); } }); return { list: D, union: u, marks: new Map(D.map(d => [d.id, d.mark])) };
  }
  function plan(a, b) {                    // a refactoring plan an agent can follow
    const d = diff(a, b).list, L = m => d.filter(x => x.mark === m && x.kind !== 'box'), sig = (g, id) => { const n = nodeOf(g, id); return n ? n.methods.map(m => `\`${n.name}(${m.inputs.map(p => p.name + ': ' + canon(p.type)).join(', ')}) -> (${m.outputs.map(p => p.name + ': ' + canon(p.type)).join(', ')})\` in \`${fileOf(g, n, m)}\``).join(', ') : ''; };
    const line = (g, x) => `- ${x.kind} \`${x.name}\`${x.what.length ? ': ' + x.what.join(', ') : ''}${x.kind === 'function' ? `\n    ${sig(g, x.id)}${nodeOf(g, x.id)?.description ? '\n    ' + nodeOf(g, x.id).description.replace(/\s+/g, ' ') : ''}` : ''}`;
    return `# Refactoring plan: ${b.name}\n\nChange the structure of the code to match the new design without changing its behaviour.\n\n1. Run the existing tests and note the result.\n2. Make the changes below, in small steps, running the tests after each.\n3. Finish with the same test results as in step 1. If a test has to change, stop and ask.\n\n${[['Add', 'added', b], ['Change', 'changed', b], ['Remove', 'removed', a]].map(([t, m, g]) => L(m).length ? `## ${t}\n\n${L(m).map(x => line(g, x)).join('\n')}\n` : '').filter(Boolean).join('\n') || 'No differences.\n'}`;
  }
  // ---------- closing gaps ----------
  function closeGaps(g, folds) {           // true if anything moved; repeats until still, as one pass can bring further gaps within reach
    let n = 0; while (n < 10 && closePass(g, folds)) n++; return n > 0;
  }
  function closePass(g, folds) {           // moves things in the default view up into the space folding freed
    const o = { folds }, item = (i, w, full, now, move, group) => ({ i, w, full, now, move, group, y: i.y, to: i.y });
    const fns = g.nodes.map(n => { const h = sizeOf(g, n).h; return item(n, NODE_W, h, foldedIn(o, n, n.methods) ? card(g, n, n.methods, true).h : h, true, n.parent || null); });
    const I = [...fns, ...g.types.map(t => item(t, TYPE_W, typeH(t), typeH(t), true, null)), ...g.boxes.map(b => item(b, b.w, b.h, b.h, false, b.parent || null))];
    const S = [...I].sort((a, b) => a.y - b.y), wide = (a, b) => a.i.x < b.i.x + b.w && b.i.x < a.i.x + a.w;
    fns.forEach(a => { if (a.now < a.full && I.some(b => b !== a && b.move && wide(a, b) && b.y > a.y && b.y < a.y + a.full)) a.full = a.now; });   // something already sits inside its full height: that space is closed
    S.forEach((a, k) => {                  // columns: a card follows the one it sat just under; boxes stay and are only in the way
      if (!a.move) return; const up = S.slice(0, k).filter(b => wide(a, b) && (b.group === a.group || b.move && b.y + b.now <= a.y)); let p = null;
      for (const b of up) { const d = a.y - b.y - b.full; if (b.move && b.group === a.group && d >= 0 && d <= 30 && (!p || b.y + b.full > p.y + p.full)) p = b; }
      if (p) a.to = Math.min(a.y, Math.max(p.to + p.now + a.y - p.y - p.full, ...up.map(b => b.to + b.now + Math.min(16, a.y - b.y - b.now))));
    });
    const merge = l => l.sort((a, b) => a[0] - b[0]).reduce((m, [a, b]) => { const t = m.at(-1); if (t && a <= t[1]) t[1] = Math.max(t[1], b); else m.push([a, b]); return m; }, []);
    const solid = merge(I.flatMap(a => a.move ? [[a.to, a.to + a.now]] : [[a.y, a.y + 44], [a.y + a.now - 26, a.y + a.now]])), was = merge(fns.map(a => [a.y, a.y + a.full])), cuts = [];
    for (let k = 1; k < solid.length; k++) {   // bands: empty strips across the canvas lose what the full cards used to cover
      const a = solid[k - 1][1], b = solid[k][0], len = b - a; if (len <= 40) continue;
      const freed = was.reduce((s, [c, d]) => s + Math.max(0, Math.min(b, d) - Math.max(a, c)), 0), cut = len - Math.max(40, len - freed); if (cut > 0) cuts.push([b, cut]);
    }
    const lift = v => cuts.reduce((r, [b, cut]) => b <= v ? r - cut : r, v); let moved = false;
    for (const a of I) { const y = lift(a.to), h = a.move ? 0 : lift(a.y + a.now) - y; if (y !== a.y) { a.i.y = Math.round(y); moved = true; } if (!a.move && h !== a.now) { a.i.h = Math.round(h); moved = true; } }
    return moved;
  }

  // ---------- selecting several ----------
  const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const holds = (a, b) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
  const everything = g => new Map([...g.nodes, ...g.types, ...g.boxes].map(i => [i.id, i]));
  // What a dragged rectangle catches: cards it reaches into, but boxes only whole, or dragging inside a group would take the group.
  function within(scene, r) {
    const real = i => i.id && !i.ghost;
    return [...new Set([...scene.boxes.filter(b => real(b) && holds(r, b)), ...scene.cards.filter(c => real(c) && meets(r, c))].map(i => i.id))];
  }
  function moveSet(g, ids) {               // the selected things and all that is inside selected boxes, each once
    const all = everything(g), kids = new Map(), out = new Set();
    for (const i of [...g.boxes, ...g.nodes]) if (i.parent) (kids.get(i.parent) || kids.set(i.parent, []).get(i.parent)).push(i);
    const add = i => { if (!i || out.has(i)) return; out.add(i); (kids.get(i.id) || []).forEach(add); };
    for (const id of ids) add(all.get(id));
    return [...out];
  }
  function groupMembers(g, id) {           // everything inside a group box; null when id is anything else
    const box = g.boxes.find(b => b.id === id); if (box?.kind !== 'group') return null;
    const within = t => { const s = CG.anchorOf(g, t); return holds(box, { x: t.x + s.w / 2, y: t.y + s.h / 2, w: 0, h: 0 }); };   // types have no parent
    return new Set([...moveSet(g, [id]), ...g.types.filter(within)].map(i => i.id));
  }
  function tally(g, ids) {                 // '2 functions, 1 type, 1 box'
    const all = everything(g), n = { function: 0, type: 0, box: 0 };
    for (const id of ids) { const i = all.get(id); if (i) n[i.kind === 'function' ? 'function' : CG.isType(i) ? 'type' : 'box']++; }
    return Object.entries(n).filter(([, k]) => k).map(([w, k]) => `${k} ${w}${k > 1 ? w === 'box' ? 'es' : 's' : ''}`).join(', ');
  }
  function removal(g, ids) {               // what to ask before deleting, or null when no function is among them
    const all = everything(g), list = [...ids].filter(id => all.has(id)), gone = new Set(list), fns = g.nodes.filter(n => gone.has(n.id));
    if (!fns.length) return null;
    const one = list.length === 1, k = g.nodes.filter(n => !gone.has(n.id) && n.methods.some(m => m.calls.some(c => gone.has(c.node)))).length;
    return { title: one ? fns[0].name ? `Delete “${fns[0].name}”?` : 'Delete this function?' : `Delete ${tally(g, list)}?`, names: one ? [] : fns.map(n => n.name),
      note: k ? `${k} other function${k > 1 ? 's call' : ' calls'} ${fns.length > 1 ? 'them' : 'it'}, and will lose ${fns.length > 1 ? 'those calls' : 'that call'}.` : '' };
  }
  // Where a new group box goes so that it holds the selection, as drawn.
  function groupRect(g, scene, ids) {
    const sel = new Set(ids), drawn = [...scene.boxes, ...scene.cards].filter(i => sel.has(i.id));
    const x0 = Math.min(...drawn.map(i => i.x)), y0 = Math.min(...drawn.map(i => i.y)), x1 = Math.max(...drawn.map(i => i.x + i.w)), y1 = Math.max(...drawn.map(i => i.y + i.h));
    let l = x0 - 30, t = y0 - 50, r = x1 + 30, b = y1 + 30;   // the top leaves room for the title
    const all = everything(g), mid = [...sel].map(id => all.get(id)).filter(Boolean).map(i => { const s = CG.anchorOf(g, i); return { x: i.x + s.w / 2, y: i.y + s.h / 2, w: 0, h: 0 }; });
    const home = g.boxes.filter(q => !sel.has(q.id) && mid.every(p => holds(q, p))).sort((p, q) => p.w * p.h - q.w * q.h)[0];
    if (home) {                            // stay smaller than the box they were all in, or it would end up inside the new one
      l = Math.min(x0, Math.max(l, home.x + 1)); t = Math.min(y0, Math.max(t, home.y + 1));
      r = Math.max(x1, Math.min(r, home.x + home.w - 1)); b = Math.max(y1, Math.min(b, home.y + home.h - 1));
    }
    const low = g.boxes.filter(q => sel.has(q.id)).map(q => q.z || 0), z = home ? home.z || 0 : low.length ? Math.min(...low) : 0;
    return { x: l, y: t, w: r - l, h: b - t, ...(z && { z }) };
  }

  // ---------- wire geometry ----------
  const curvePts = (a, b) => { const d = Math.max(50, Math.abs(b.x - a.x) / 2); return [a, { x: a.x + d, y: a.y }, { x: b.x - d, y: b.y }, b]; };
  const curveBox = pts => ({ x0: Math.min(...pts.map(p => p.x)), y0: Math.min(...pts.map(p => p.y)), x1: Math.max(...pts.map(p => p.x)), y1: Math.max(...pts.map(p => p.y)) });
  function curveDist([a, b, c, d], p) {    // from p to the curve, measured along short straight pieces
    const n = Math.min(400, Math.max(32, Math.ceil((Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y) + Math.hypot(d.x - c.x, d.y - c.y)) / 12)));
    let x = a.x, y = a.y, best = Infinity;
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t, A = u * u * u, B = 3 * u * u * t, C = 3 * u * t * t, D = t * t * t, X = A * a.x + B * b.x + C * c.x + D * d.x, Y = A * a.y + B * b.y + C * c.y + D * d.y, dx = X - x, dy = Y - y, s = Math.max(0, Math.min(1, ((p.x - x) * dx + (p.y - y) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(p.x - x - s * dx, p.y - y - s * dy)); x = X; y = Y;
    }
    return best;
  }

  Object.assign(CG, { within, moveSet, groupMembers, tally, removal, groupRect, curvePts, curveBox, curveDist, scene: (g, view, o = {}) => (V[view] || V.default)(g, o), diff, plan, layers, closeGaps });
})(typeof module !== 'undefined' ? require('./gen.js') : CG);
if (typeof module !== 'undefined') module.exports = require('./core.js');
