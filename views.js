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

  // ---------- tabs ----------
  // Each arrangeable tab keeps its own places and groups in g.views[tab]. Default keeps g.boxes and x, y.
  const own = (o, k) => !!o && Object.hasOwn(o, k);
  const tabOf = (g, tab) => own(g.views, tab) ? g.views[tab] : null;
  const around = l => { const x = Math.min(...l.map(i => i.x)) - 30, y = Math.min(...l.map(i => i.y)) - 50; return { x, y, w: Math.max(...l.map(i => i.x + i.w)) + 30 - x, h: Math.max(...l.map(i => i.y + i.h)) + 30 - y }; };   // the top leaves room for the title
  const tabBox = (G, r, holds) => ({ key: G.id, id: G.id, kind: 'group', title: G.name, tab: true, ...r, holds, ...(G.color && { color: G.color }), ...(G.opacity !== undefined && { opacity: G.opacity }) });
  // Call, Types, Dependencies and Data flow: pinned places, then the tab's group boxes. Before any wire is drawn.
  function arrange(g, tab, cards, o) {
    const T = tabOf(g, tab), pos = T?.pos, boxes = []; cards.forEach(c => { c.item = c.key; });
    if (pos && Object.keys(pos).length) {
      const set = cards.filter(c => own(pos, c.item)), rest = cards.filter(c => !own(pos, c.item)); set.forEach(c => { [c.x, c.y] = pos[c.item]; });
      pack(rest, 1100, 24);                // what is new since goes in rows below everything else
      const x = set.length ? Math.min(...set.map(c => c.x)) : 0, y = set.length ? Math.max(...set.map(c => c.y + c.h)) + 60 : 0; rest.forEach(c => { c.x += x; c.y += y; });
    }
    for (const G of T?.groups || []) { const ids = new Set(G.items), all = cards.filter(c => ids.has(c.item)); if (!all.length) continue; const stay = all.filter(c => !o.loose?.has(c.item)); boxes.push(tabBox(G, around(stay.length ? stay : all), all.map(c => c.item))); }
    return boxes;
  }

  const V = {
    default(g, o) {
      const cards = [...g.nodes.map(n => fnCard(g, n, n.x, n.y, n.methods, '', o)), ...g.types.map(t => typeCard(g, t))], by = new Map(cards.map(c => [c.id, c])), boxes = g.boxes.map(b => ({ key: b.id, id: b.id, kind: b.kind, lang: b.lang, title: b.name, x: b.x, y: b.y, w: b.w, h: b.h, edit: true, ...(b.z && { z: b.z }), ...(b.kind === 'group' && b.color && { color: b.color }), ...(b.kind === 'group' && b.opacity !== undefined && { opacity: b.opacity }) })), bb = new Map(boxes.map(b => [b.id, b])), up = typeRef(g), wires = wiresFor(g, id => by.get(id));
      for (const t of g.types) for (const s of up(t)) { const A = by.get(t.id), B = by.get(s.id) || bb.get(s.id); if (B) wires.push({ key: 's' + t.id + s.id, id: null, kind: 'sub', a: { x: A.x, y: A.y + 17 }, b: { x: B.x + B.w, y: B.y + 17 }, ends: [t.id, s.id] }); } return { boxes, cards, wires, edit: true };
    },
    file(g, o) {
      const F = new Map(), at = (l, f) => { const k = l + ':' + f; return F.get(k) || F.set(k, { key: k, lang: l, file: f, fns: new Map(), types: [] }).get(k); };
      units(g).forEach(({ n, m }) => { const l = langOf(g, n), tag = CG.tagOf(g, n, m), f = at(l, tag ? fileOf(g, n, m) : ''); f.fns.set(n.id, [...(f.fns.get(n.id) || []), m]); }); for (const l of languages(g)) allTypes(g, l).forEach(t => at(l, t.kind === 'class' ? (t.file ? fileOf(g, t) : '') : t.file ? typeFile(g, t, l) : typeFile(g, t, l)).types.push(t));
      const many = units(g).length > 40, boxes = [], cards = [], home = new Map(), open = f => o.toggled?.has(f.key) ? many : !many;
      // The tree: a root for each language, its folders, and the files. In a folder the files come first, then the subfolders.
      const node = (key, kind, more) => ({ key, kind, kids: [], files: 0, ...more }), roots = [];
      const fill = (p, l, path, list) => { const here = list.filter(f => !f.file.slice(path.length).includes('/')), subs = [...new Set(list.filter(f => !here.includes(f)).map(f => f.file.slice(path.length).split('/')[0]))]; p.files = list.length; p.kids = [...here.map(f => node(f.key, 'file', { f, lang: l })), ...subs.map(s => { const q = path + s + '/', k = node('d' + l + q, 'folder', { title: s + '/', lang: l }); fill(k, l, q, list.filter(f => f.file.startsWith(q))); return k; })]; };
      for (const l of languages(g)) { const list = [...F.values()].filter(f => f.lang === l).sort((a, b) => a.file < b.file ? -1 : 1); if (!list.length) continue; const r = node('root' + l, 'root', { title: CG.lang(l).title(g), lang: l }); fill(r, l, '', list); roots.push(r); }
      // Groups are blocks in the tree, where their first member would be. What is inside a grouped folder stays with it.
      const T = tabOf(g, 'file'), pos = T?.pos, all = [], byKey = new Map(), groupOf = new Map(), member = new Map(), blocks = new Map(), parents = new Map(), under = new Map(), drawn = new Map();
      const walk = (n, up) => { n.up = up; all.push(n); byKey.set(n.key, n); parents.set(n.key, up?.key ?? null); n.kids.forEach(k => walk(k, n)); }; roots.forEach(r => walk(r, null));
      for (const G of T?.groups || []) for (const k of G.items) if (byKey.has(k) && byKey.get(k).kind !== 'root') groupOf.set(k, G);
      const grouped = n => { for (let p = n.up; p; p = p.up) if (groupOf.has(p.key)) return true; return false; }, shut = n => n.kind !== 'file' && !!o.toggled?.has(n.key), hidden = n => { for (let p = n.up; p; p = p.up) if (shut(p)) return true; return false; };
      for (const n of all) if (groupOf.has(n.key) && !grouped(n)) member.set(n.key, groupOf.get(n.key));
      const first = new Map(); for (const n of all) { const G = member.get(n.key); if (!G || hidden(n)) continue; let b = first.get(G); if (!b) { first.set(G, b = { G, list: [] }); blocks.set(n.key, b); } b.list.push(n); }
      const holds = n => n.kind === 'file' ? [...n.f.fns.keys(), ...n.f.types.map(t => t.id)] : n.kids.flatMap(holds);
      const fileCard = (f, x, y) => {      // closed: one card. Open: a box holding its type and function cards
        const count = f.fns.size, name = f.file.split('/').at(-1) || 'Unassigned';
        if (!open(f)) { const c = { key: f.key, item: f.key, id: null, file: f, kind: 'file', title: name, sub: `${count} function${count === 1 ? '' : 's'}${f.types.length ? `, ${f.types.length} type${f.types.length === 1 ? '' : 's'}` : ''}`, x, y, w: 220, h: 58, lang: f.lang }; f.fns.forEach((ms, id) => ms.forEach(m => home.set(id + '/' + m.id, c))); cards.push(c); return c; }
        const inner = [...f.types.map(t => typeCard(g, t, 0, 0)), ...[...f.fns].map(([id, ms]) => { const n = nodeOf(g, id), c = fnCard(g, n, 0, 0, ms, f.key, o); ms.forEach(m => home.set(id + '/' + m.id, c)); return c; })], s = pack(inner, inner.length > 4 ? 1000 : 660, 20), b = { key: 'f' + f.key, item: f.key, id: null, file: f, kind: 'file', title: name, x, y, w: Math.max(260, s.w + 40), h: Math.max(70, s.h + 64), lang: f.lang };
        boxes.push(b); inner.forEach(c => { c.x += x + 20; c.y += y + 44; c.host = f.key; cards.push(c); }); return b;
      };
      // Places n and what is under it. x, y is its automatic place and dx, dy the offsets carried down; returns the height it takes.
      const COL = 270, off = k => own(pos, k) ? pos[k] : [0, 0];
      const lay = (n, x, y, dx, dy, up) => {
        under.set(n.key, up);
        if (!member.has(n.key) || o.loose?.has(n.key)) { const [a, b] = off(n.key); dx += a; dy += b; }
        let c, h;
        if (n.kind === 'file') { c = fileCard(n.f, x + dx, y + dy); h = c.h; }
        else {
          c = { key: n.key, item: n.key, id: null, kind: 'folder', title: n.title, sub: `${n.files} file${n.files === 1 ? '' : 's'}`, open: !shut(n), root: n.kind === 'root', x: x + dx, y: y + dy, w: 200, h: 58, lang: n.lang }; cards.push(c); h = c.h;
          if (shut(n)) { c.fns = new Map(); const take = k => { if (k.kind !== 'file') return k.kids.forEach(take); k.f.fns.forEach((ms, id) => { c.fns.set(id, [...(c.fns.get(id) || []), ...ms]); ms.forEach(m => home.set(id + '/' + m.id, c)); }); }; take(n); }
          else { let at = y; for (const k of n.kids) { const b = blocks.get(k.key); if (!b && member.has(k.key)) continue; at += (b ? block(b, x + COL, at, dx, dy, n.key) : lay(k, x + COL, at, dx, dy, n.key)) + 24; } h = Math.max(h, at - 24 - y); }
        }
        drawn.set(n.key, c); return h;
      };
      const block = ({ G, list }, x, y, dx, dy, up) => {
        under.set(G.id, up); const [a, b] = off(G.id), c0 = cards.length, b0 = boxes.length; dx += a; dy += b;
        let at = y + 50; for (const m of list) at += lay(m, x, at, dx, dy, G.id) + 24;
        const inside = [...cards.slice(c0), ...boxes.slice(b0)], loose = i => { for (let k = i.item || i.host; k && k !== G.id; k = under.get(k)) if (o.loose?.has(k)) return true; return false; }, stay = o.loose ? inside.filter(i => !loose(i)) : inside;
        boxes.push(tabBox(G, around(stay.length ? stay : inside), list.flatMap(holds))); return at - 24 + 30 - y;
      };
      let y = 0; for (const r of roots) y += lay(r, 0, y, 0, 0, null) + 50;
      const tree = all.filter(n => n.up && drawn.has(n.key)).map(n => { const p = drawn.get(n.up.key), c = drawn.get(n.key); return { key: 't' + n.key, id: null, kind: 'tree', a: { x: p.x + p.w, y: p.y + 29 }, b: { x: c.x, y: c.y + 29 }, ends: [p.item, c.item] }; });
      return { boxes, cards, wires: [...tree, ...wiresFor(g, (id, m) => home.get(id + '/' + m.id))], files: true, tab: 'file', under, parents, holdsOf: new Map(all.map(n => [n.key, holds(n)])) };
    },
    call(g, o) {
      const P = callPairs(g), used = new Set(P.flatMap(c => [c.from.id, c.to.id])), ns = g.nodes.filter(n => used.has(n.id)), lone = g.nodes.filter(n => !used.has(n.id)), pos = layers(ns.map(n => n.id), P.map(c => [c.from.id, c.to.id]), () => ({ w: MINI, h: MH })), cards = ns.map(n => mini(g, n, pos.get(n.id).x, pos.get(n.id).y)), by = new Map(cards.map(c => [c.id, c])), seen = new Set(), wires = [], boxes = [], pinned = Object.keys(tabOf(g, 'call')?.pos || {}).length;
      if (lone.length) { const y = Math.max(0, ...cards.map(c => c.y + c.h)) + 60, l = lone.map(n => mini(g, n)), s = pack(l, 1100, 20); l.forEach(c => { c.x += 20; c.y += y + 44; cards.push(c); }); if (!pinned) boxes.push({ key: 'lone', id: null, kind: 'note', title: 'No calls in or out', x: 0, y, w: Math.max(260, s.w + 40), h: s.h + 64 }); }
      boxes.push(...arrange(g, 'call', cards, o));
      P.forEach(c => { const k = c.from.id + '>' + c.to.id; if (seen.has(k) || c.from === c.to) return; seen.add(k); wires.push({ key: k, id: null, kind: 'call', a: side(by.get(c.from.id), true), b: side(by.get(c.to.id), false), uncertain: c.uncertain, cross: cross(g, c.from, c.to), ends: [c.from.id, c.to.id], arrow: true }); });
      return { boxes, cards, wires, tab: 'call' };
    },
    type(g, o) {
      const all = [...g.types, ...g.boxes.filter(b => b.kind === 'class')], up = typeRef(g), E = all.flatMap(t => up(t).map(s => [s.id, t.id])), env = envOf(g), has = new Map(all.map(t => [t.id, { yes: [], no: [] }])), by = new Map(all.map(t => [t.id, t]));
      const takes = (n, t) => n.methods.filter(m => inputsOf(g, n, m).some(p => { const q = tryType(p.type); return q && q.n !== 'Any' && (names(q).has(t.name) || fits(t.name, q, env)); })), kids = t => all.filter(x => up(x).includes(t));
      for (const n of g.nodes) { const hit = all.filter(t => t.kind !== 'alias' && takes(n, t).length); hit.forEach(t => has.get(t.id).yes.push(n)); if (n.methods.length > 1 || CG.lang(langOf(g, n)).rules.methods === 'dispatch') hit.forEach(t => up(t).forEach(s => { if (takes(n, s).length) return; kids(s).forEach(k => { if (!hit.includes(k) && k.kind !== 'abstract' && !has.get(k.id).no.includes(n)) has.get(k.id).no.push(n); }); })); }
      const cards = all.map(t => { const c = typeCard(g, t, 0, 0), h = has.get(t.id), yes = h.yes.slice(0, 8), no = h.no.slice(0, 3); c.base = c.h; c.yes = yes; c.no = no; c.more = h.yes.length - yes.length; const n = yes.length + no.length + (c.more > 0 ? 1 : 0); c.h += n ? n * 20 + 28 : 0; return c; }), cb = new Map(cards.map(c => [c.id, c])), linked = new Set(E.flat()), pos = layers(all.filter(t => linked.has(t.id)).map(t => t.id), E, id => cb.get(id)); let y = 0; cards.forEach(c => { const p = pos.get(c.id); if (p) { c.x = p.x; c.y = p.y; y = Math.max(y, c.y + c.h); } }); const lone = cards.filter(c => !pos.has(c.id)); pack(lone, 1150, 24); lone.forEach(c => { c.y += y ? y + 60 : 0; });
      const boxes = arrange(g, 'type', cards, o);
      return { boxes, cards, tab: 'type', wires: E.map(([a, b]) => ({ key: a + b, id: null, kind: 'sub', a: side(cb.get(a), true), b: { x: cb.get(b).x, y: cb.get(b).y + 17 }, ends: [a, b], flip: true })) };
    },
    deps(g, o) {
      const D = deps(g), files = new Map(); units(g).forEach(({ n, m }) => { const f = fileOf(g, n, m); files.set(f, (files.get(f) || new Set()).add(n.id)); }); D.forEach(d => [d.a, d.b].forEach(f => files.has(f) || files.set(f, new Set()))); const ids = [...files.keys()].sort(), bad = new Map(); cycles(ids, D.map(d => [d.a, d.b])).forEach((c, i) => c.forEach(f => bad.set(f, i))); const pos = layers(ids, D.map(d => [d.a, d.b]), () => ({ w: 240, h: 58 }), 120), cards = ids.map(f => ({ key: f, id: null, kind: 'file', dep: true, file: { file: f, fns: files.get(f) }, title: f, sub: `${files.get(f).size} function${files.get(f).size === 1 ? '' : 's'}${bad.has(f) ? ', in a cycle' : ''}`, bad: bad.has(f), ...pos.get(f), w: 240, h: 58, lang: CG.langOfFile(f) || CG.langIds()[0] })), by = new Map(cards.map(c => [c.key, c])), boxes = arrange(g, 'deps', cards, o);
      return { boxes, cards, tab: 'deps', wires: D.map(d => ({ key: d.a + '>' + d.b, id: null, kind: 'dep', a: side(by.get(d.a), true), b: side(by.get(d.b), false), n: d.why.length, why: d.why, bad: bad.has(d.a) && bad.get(d.a) === bad.get(d.b), ends: [d.a, d.b], arrow: true })) };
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
      const E = CG.unitEdges(g), used = new Set(g.edges.flatMap(e => [e.from.node, e.to.node])), ns = g.nodes.filter(n => used.has(n.id)), cb = new Map(ns.map(n => [n.id, fnCard(g, n, 0, 0, n.methods, '', o)])), pos = layers(ns.map(n => n.id), g.edges.map(e => [e.from.node, e.to.node]), id => cb.get(id), 130, 40); cb.forEach((c, id) => Object.assign(c, pos.get(id))); const boxes = arrange(g, 'flow', [...cb.values()], o); return { boxes, tab: 'flow', cards: [...cb.values()], wires: wiresFor(g, id => cb.get(id)).filter(w => w.kind === 'data') };
    },
    compare(g, o) {
      const U = o.union || g, K = o.marks; if (changedOnly(U, K)) {      // large graph: only what changed, plus its neighbours
        const main = U.nodes.filter(n => K.has(n.id)), M = new Set(main.map(n => n.id)), E = [...callPairs(U).map(c => [c.from.id, c.to.id]), ...U.edges.map(e => [e.from.node, e.to.node])].filter(([a, b]) => M.has(a) || M.has(b)), near = [...new Set(E.flat())].filter(i => !M.has(i)), cb = new Map([...main.map(n => [n.id, fnCard(U, n, 0, 0)]), ...near.map(i => [i, mini(U, nodeOf(U, i))])]), pos = layers([...cb.keys()], E, i => cb.get(i)); cb.forEach((c, i) => Object.assign(c, pos.get(i))); const y = Math.max(0, ...[...cb.values()].map(c => c.y + c.h)) + 40, ty = U.types.filter(t => K.has(t.id)).map(t => typeCard(U, t, 0, 0)); pack(ty, 1100, 20); ty.forEach(t => { t.y += main.length ? y : 0; });
        return { boxes: [], cards: [...cb.values(), ...ty], wires: wiresFor(U, i => cb.get(i)).filter(w => w.ends.some(i => M.has(i))) };
      }
      // with no changed function to show, cards are as tall as arranging took them to be; nothing here can be unfolded
      const s = V.default(U, K && !marked(U, K) ? { folds: new Map() } : {}); s.edit = false; s.cards.forEach(c => { delete c.can; }); s.boxes.forEach(b => { b.edit = false; if (K?.has(b.id)) b.mark = K.get(b.id); }); return s; }
  };

  // ---------- compare ----------
  // A large graph is cut down to what changed, unless only boxes did: then there'd be nothing to show.
  const marked = (U, K) => [U.nodes, U.types, U.edges].some(l => l.some(i => K.has(i.id)));
  const changedOnly = (U, K) => !!K && U.nodes.length > 60 && marked(U, K);
  // What the lists of added, changed and removed don't say: things only changing place.
  function compareNotes({ base, to, union, marks }) {
    const was = new Map([...base.nodes, ...base.types].map(i => [i.id, i])), moved = l => l.filter(i => { const o = was.get(i.id); return o && (o.x !== i.x || o.y !== i.y); }).length;
    const counts = [[moved(to.nodes), 'function'], [moved(to.types), 'type']].filter(([n]) => n);
    if (!counts.length) return [];
    const one = counts.length === 1 && counts[0][0] === 1, out = [`${counts.map(([n, w]) => `${n} ${w}${n > 1 ? 's' : ''}`).join(' and ')} change${one ? 's' : ''} place.`];
    if (changedOnly(union, marks)) out.push('The drawing shows only what changed, so not the new arrangement. It is seen best by reviewing it on its own, with the design edits accepted or rejected first.');
    return out;
  }
  const strip = i => { const { x, y, w, h, parent, z, color, opacity, tags, ...r } = clone(i); if (r.methods) r.methods.forEach(m => { delete m.status; m.inputs.concat(m.outputs).forEach(p => delete p.id); CG.steps(m.outline, s => delete s.id); }); return r; };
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
    if (scene.tab) return [...new Set([...scene.boxes.filter(b => b.tab && holds(r, b)).map(b => b.id), ...[...scene.cards, ...scene.boxes].filter(i => i.item && !i.ghost && meets(r, i)).map(i => i.item)])];   // cards it reaches into, groups only whole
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

  // ---------- which wires to draw ----------
  // In Files the connections of a large graph would bury the tree, so past this many only those that matter now are drawn.
  const crowded = s => !!s.files && s.wires.filter(w => w.kind !== 'tree').length > 60;
  // `busy` is what a wire is being dragged for: the arrow being moved, or the function a new one starts at.
  function shownWires(s, { sel, chosen = [], hits, busy } = {}) {
    if (!crowded(s)) return s.wires;
    const picked = new Set([sel, ...chosen].filter(Boolean)), fns = new Set([...picked, ...[...picked].flatMap(k => s.holdsOf?.get(k) || []), ...(busy?.node ? [busy.node] : [])]);   // functions picked, or in a picked file or folder
    const group = s.boxes.find(b => b.tab && b.id === sel), inside = new Set(group?.holds);
    return s.wires.filter(w => w.kind === 'tree' || w.ghost || w.mark === 'added' || !!w.id && (picked.has(w.id) || !!hits?.has(w.id) || w.id === busy?.wire) || w.ends.some(i => fns.has(i)) || w.ends.every(i => inside.has(i)));
  }

  // ---------- the right-click menu ----------
  const rightPress = (e, mac) => e.button === 2 || mac && e.button === 0 && e.ctrlKey;   // a press that only asks for a menu
  // The items for what was clicked. t.kind is 'thing', 'item' (a file or folder), 'tabGroup' or 'canvas'; t.ids is a multiple selection.
  function menuFor(g, { kind, id, ids, ghost, readonly } = {}) {
    const edit = (...l) => readonly ? [] : l, none = ['add', 'fit'];
    if (ghost || kind === 'canvas') return none;
    if (ids?.length > 1) return [...edit('group', ...(ids.some(i => nodeOf(g, i)) ? ['duplicate'] : []), ...(ids.some(i => CG.byId(g, i)) ? ['delete'] : [])), 'add'];
    if (kind === 'tabGroup') return [...edit('ungroup'), 'add'];
    if (nodeOf(g, id)) return ['focus', 'outline', ...edit('duplicate', 'delete'), 'add'];
    const [, from, m, to] = /^call:([^:]+):([^:]+):(.+)$/.exec(id) || [], call = !!from && !!nodeOf(g, to) && !!nodeOf(g, from)?.methods.find(x => x.id === m)?.calls.some(c => c.node === to);
    if (call || CG.byId(g, id) || g.edges.some(e => e.id === id)) return [...edit('delete'), 'add'];
    return kind === 'item' ? ['add'] : none;   // not in the graph, e.g. only proposed: as the canvas
  }
  // The nearest spot at or right of and below x, y where a w by h card covers no card. It only ever has to try card edges.
  function freeSpot(scene, x, y, w, h, gap = 20) {
    const near = scene.cards.filter(c => c.x + c.w + gap > x && c.y + c.h + gap > y), open = [{ x, y, d: 0 }], seen = new Set();
    const push = (px, py) => { const k = px + ',' + py; if (!seen.has(k)) { seen.add(k); open.push({ x: px, y: py, d: Math.hypot(px - x, py - y) }); } };
    for (let n = 0; n < 4000 && open.length; n++) {
      let i = 0; for (let j = 1; j < open.length; j++) if (open[j].d < open[i].d) i = j;
      const p = open[i]; open[i] = open.at(-1); open.pop();
      const hit = near.find(c => p.x < c.x + c.w + gap && c.x < p.x + w + gap && p.y < c.y + c.h + gap && c.y < p.y + h + gap);
      if (!hit) return { x: p.x, y: p.y };
      push(hit.x + hit.w + gap, p.y); push(p.x, hit.y + hit.h + gap);
    }
    return { x, y: Math.max(y, ...near.map(c => c.y + c.h + gap)) };   // too crowded to search: below it all
  }
  const keepInside = (x, y, w, h, W, H) => ({ x: Math.max(8, Math.min(x, W - w - 8)), y: Math.max(8, Math.min(y, H - h - 8)) });

  // ---------- arranging a tab ----------
  // These change g.views and nothing else. `o` is the options the scene is drawn with, or a function (loose) => scene.
  const sceneFor = (g, tab, o, loose) => typeof o === 'function' ? o(loose) : V[tab](g, { ...o, loose });
  const itemsOf = s => new Map([...s.cards, ...s.boxes].filter(i => i.item && i.item !== '__proto__').map(i => [i.item, i]));
  const centreIn = (b, c) => holds(b, { x: c.x + c.w / 2, y: c.y + c.h / 2, w: 0, h: 0 });
  const inRect = (scene, r) => [...itemsOf(scene)].filter(([, c]) => !c.ghost && centreIn(r, c)).map(([k]) => k);
  const makeTab = (g, tab) => { const v = g.views ||= {}, T = own(v, tab) ? v[tab] : (v[tab] = {}); T.pos ||= {}; T.groups ||= []; return T; };
  function tidy(g) {                       // no empty objects are left behind
    for (const [tab, T] of Object.entries(g.views || {})) {
      for (const G of T.groups || []) if (!G.items.length && T.pos) delete T.pos[G.id];
      if (T.groups) T.groups = T.groups.filter(G => G.items.length); if (!T.groups?.length) delete T.groups;
      if (!Object.keys(T.pos || {}).length) delete T.pos; if (!T.groups && !T.pos) delete g.views[tab];
    }
    if (g.views && !Object.keys(g.views).length) delete g.views;
  }
  const nudge = (pos, k, dx, dy) => { const [a, b] = own(pos, k) ? pos[k] : [0, 0], x = Math.round(a + dx), y = Math.round(b + dy); if (x || y) pos[k] = [x, y]; else delete pos[k]; };
  // What a drag of `keys` moves: single items, groups taken by their title, and groups whose every member is taken.
  function picked(g, tab, keys, s) {
    const groups = tabOf(g, tab)?.groups || [], items = itemsOf(s), set = new Set(keys), files = tab === 'file';
    const membersOf = G => G.items.filter(k => items.has(k) && (!files || s.under.get(k) === G.id)), carried = k => { if (files) for (let p = s.under.get(k); p; p = s.under.get(p)) if (set.has(p)) return true; return false; };
    let named = groups.filter(G => set.has(G.id) && membersOf(G).length), free = [...set].filter(k => items.has(k) && !named.some(G => membersOf(G).includes(k))).filter(k => !carried(k));
    named = named.filter(G => !carried(G.id));
    const whole = groups.filter(G => !named.includes(G) && membersOf(G).length && membersOf(G).every(k => free.includes(k)));
    return { items, free, named, whole, membersOf };
  }
  function shiftItems(g, tab, keys, dx, dy, o) {      // moves items or groups; true if there was something to move
    const s = sceneFor(g, tab, o), p = picked(g, tab, keys, s); if (!p.free.length && !p.named.length) return false;
    const T = makeTab(g, tab);
    if (tab === 'file') {                  // offsets from the automatic place; a group moves as one
      const inWhole = new Set(p.whole.flatMap(p.membersOf));
      for (const k of [...[...p.named, ...p.whole].map(G => G.id), ...p.free.filter(k => !inWhole.has(k))]) nudge(T.pos, k, dx, dy);
    } else {                               // places: everything is pinned where it is, so nothing else shifts
      for (const [k, c] of p.items) T.pos[k] = [Math.round(c.x), Math.round(c.y)];
      for (const k of new Set([...p.free, ...p.named.flatMap(p.membersOf)])) T.pos[k] = [Math.round(p.items.get(k).x + dx), Math.round(p.items.get(k).y + dy)];
    }
    tidy(g); return true;
  }
  // The group an item dropped at `c` belongs to, or null. It stays in its own while its centre is inside that group's box as it
  // was before the drag (`home`) or as it is without what is dragged (`mine`); another group takes it from there only if smaller.
  function pick(c, own, boxes, home = own && boxes.find(b => b.id === own), mine) {
    const other = boxes.find(b => b.id !== own && centreIn(b, c)), at = home && centreIn(home, c);   // `boxes` are smallest first
    if (other && (!at || other.w * other.h < home.w * home.h)) return other.id;
    return own && (at || mine && centreIn(mine, c)) ? own : null;
  }
  const smallest = l => l.sort((a, b) => a.w * a.h - b.w * b.h);
  // Where each dragged item would end up. `was` maps a group's id to its box before the drag.
  function landing(g, tab, keys, o, was) {
    const s0 = sceneFor(g, tab, o), p = picked(g, tab, keys, s0), loose = new Set(p.free), s = sceneFor(g, tab, o, loose), items = itemsOf(s), moving = new Set([...p.named, ...p.whole].map(G => G.id));
    const carried = k => { if (s.under) for (; k; k = s.under.get(k)) if (loose.has(k) || moving.has(k)) return true; return false; };
    const boxes = smallest(s.boxes.filter(b => b.tab && !moving.has(b.id) && !carried(b.id))), groups = tabOf(g, tab)?.groups || [], to = new Map();
    for (const k of p.free) { const c = items.get(k); if (!c) continue; const own = groups.find(G => p.membersOf(G).includes(k))?.id; to.set(k, pick(c, own, boxes, own && was?.get(own), own && s.boxes.find(b => b.id === own))); }
    return { p, s, items, to };
  }
  const dropTargets = (g, tab, keys, o, was) => new Set([...landing(g, tab, keys, o, was).to.values()].filter(Boolean));
  // The same from the scene as the drag found it, moved by dx, dy: for scenes too large to lay out on every frame.
  function dropAt(s, groups, keys, dx, dy) {
    const set = new Set(keys), items = itemsOf(s), out = new Set();
    const carried = k => { for (; k; k = s.under?.get(k)) if (set.has(k)) return true; return false; };
    const boxes = smallest(s.boxes.filter(b => b.tab && !carried(b.id))), move = b => b && { x: b.x + dx, y: b.y + dy, w: b.w, h: b.h };
    for (const k of set) {
      const c = items.get(k); if (!c || groups.some(G => G.id === k)) continue;
      const G = groups.find(G => G.items.includes(k) && (!s.under || s.under.get(k) === G.id)), home = G && s.boxes.find(b => b.id === G.id), all = G && G.items.every(i => set.has(i) || !items.has(i));
      const t = pick(move(c), G?.id, boxes, home, all ? move(home) : undefined); if (t) out.add(t);
    }
    return out;
  }
  function dropItems(g, tab, keys, o, was) {    // after a drag: who joins a group, who leaves one
    const { p, s, items, to } = landing(g, tab, keys, o, was); if (!to.size && !p.named.length) return;
    const T = makeTab(g, tab), whole = new Set(p.whole.map(G => G.id)), joined = new Set();
    for (const [k, t] of to) {
      const had = T.groups.find(G => G.items.includes(k));
      if (t && s.under && s.under.get(k) !== t) { let in_ = s.under.get(k); while (in_ && in_ !== t) in_ = s.under.get(in_); if (in_) continue; }   // moved about inside a grouped folder
      if (had && (t ? had.id !== t : !whole.has(had.id))) had.items = had.items.filter(i => i !== k);
      if (t) { const G = T.groups.find(G => G.id === t); if (!G.items.includes(k)) G.items.push(k); joined.add(k); }
    }
    if (tab !== 'file') return tidy(g);
    for (const k of joined) delete T.pos[k];
    T.groups.filter(G => !G.items.length).forEach(G => delete T.pos[G.id]); T.groups = T.groups.filter(G => G.items.length);
    // The rest of what was dragged lands where it was let go, however the tree closed up around it.
    const now = sceneFor(g, tab, o), after = itemsOf(now), fix = (k, m) => { const a = items.get(m), b = after.get(m); if (a && b && (a.x !== b.x || a.y !== b.y)) nudge(T.pos, k, a.x - b.x, a.y - b.y); };
    for (const G of [...p.named, ...p.whole]) { const m = T.groups.includes(G) && G.items.find(k => now.under.get(k) === G.id && items.has(k)); if (m) fix(G.id, m); }
    const stayed = new Set(T.groups.flatMap(G => whole.has(G.id) ? G.items : []));
    for (const k of p.free) if (!joined.has(k) && !stayed.has(k)) fix(k, k);
    tidy(g);
  }
  function gather(T, want, s) {            // packs the members by the top left one, moved down until their box is clear
    const items = itemsOf(s), members = want.map(k => items.get(k)).filter(Boolean).sort((a, b) => a.y - b.y || a.x - b.x), at = members.reduce((a, c) => c.x + c.y < a.x + a.y ? c : a);
    const l = members.map(c => ({ k: c.item, w: c.w, h: c.h })), size = pack(l, Math.max(700, Math.sqrt(l.reduce((a, i) => a + (i.w + 20) * (i.h + 20), 0)) * 1.35), 20), ids = new Set(want);
    const others = [...s.cards.filter(c => !ids.has(c.item)), ...s.boxes.filter(b => b.tab && b.id !== T.groups.at(-1).id)]; let y = at.y;
    for (;;) { const r = { x: at.x - 30, y: y - 50, w: size.w + 60, h: size.h + 80 }, hit = others.filter(b => meets(r, b)); if (!hit.length) break; y = Math.max(...hit.map(b => b.y + b.h)) + 60; }
    for (const i of l) T.pos[i.k] = [Math.round(at.x + i.x), Math.round(y + i.y)];
  }
  function groupItems(g, tab, keys, name, o) {   // the new group's id, or null when there is nothing to group
    const s = sceneFor(g, tab, o), groups = tabOf(g, tab)?.groups || [], items = itemsOf(s), files = tab === 'file';
    let want = [...new Set([...keys].flatMap(k => groups.find(G => G.id === k)?.items || [k]))];
    if (files) {                           // roots can't be grouped, and what is inside a picked or grouped folder comes with it
      const all = new Set(want.filter(k => s.parents.get(k) != null)), taken = new Set([...all, ...groups.flatMap(G => G.items)]);
      want = [...all].filter(k => { for (let p = s.parents.get(k); p; p = s.parents.get(p)) if (s.parents.get(p) !== null && taken.has(p)) return false; return true; });
      if (!want.length) return null;
    } else if (!want.some(k => items.has(k))) return null;
    const T = makeTab(g, tab), id = CG.uid('g_'), set = new Set(want);
    for (const G of T.groups) G.items = G.items.filter(k => !set.has(k));
    T.groups.filter(G => !G.items.length).forEach(G => delete T.pos[G.id]); T.groups = T.groups.filter(G => G.items.length);
    T.groups.push({ id, name: String(name), description: '', items: want });
    if (files) want.forEach(k => delete T.pos[k]);
    else {
      for (const [k, c] of items) T.pos[k] = [Math.round(c.x), Math.round(c.y)];
      const now = sceneFor(g, tab, o), box = now.boxes.find(b => b.id === id);
      if (box && [...now.cards.filter(c => !set.has(c.item)), ...now.boxes.filter(b => b.tab && b !== box)].some(b => meets(box, b))) gather(T, want, now);
    }
    tidy(g); return id;
  }
  function ungroup(g, tab, id) {           // the group goes; what was in it stays
    const T = tabOf(g, tab); if (!T?.groups?.some(G => G.id === id)) return false;
    T.groups = T.groups.filter(G => G.id !== id); if (T.pos) delete T.pos[id]; tidy(g); return true;
  }
  function resetTab(g, tab) { if (g.views) delete g.views[tab]; tidy(g); }

  // ---------- filtering ----------
  // Default can hide things by file and by attribute, and what is hidden is a Set of keys. A file key is 'lang:path', 'lang:dir/'
  // for a folder or 'lang:' for a language; folders are kept as such, so a new file in a hidden one stays hidden. The others are
  // '@section:value', matched exactly, with an empty value for none.
  const pathTo = key => { const out = []; for (let i = key.indexOf(':'); i >= 0; i = key.indexOf('/', i + 1)) out.push(key.slice(0, i + 1)); if (out.at(-1) !== key) out.push(key); return out; };
  const isFolder = key => key.endsWith('/') || key.endsWith(':');
  const isHidden = (hidden, key) => hidden.size > 0 && (key[0] === '@' ? hidden.has(key) : pathTo(key).some(k => hidden.has(k)));
  function filterFiles(g) {                // item id -> the keys of the files it is written to
    const out = new Map(), add = (id, l, f) => (out.get(id) || out.set(id, new Set()).get(id)).add(l + ':' + f);
    for (const n of g.nodes) { const l = langOf(g, n); for (const m of n.methods) add(n.id, l, fileOf(g, n, m)); }
    for (const t of g.types) for (const l of CG.typeLangs(g, t)) add(t.id, l, typeFile(g, t, l));
    for (const b of g.boxes) if (b.kind === 'class') add(b.id, b.lang, fileOf(g, b));
    return out;
  }
  function filterTree(g) {                 // a root for each language, its folders and files; in a folder the files come first
    const paths = new Map(); for (const keys of filterFiles(g).values()) for (const k of keys) { const i = k.indexOf(':'), l = k.slice(0, i); (paths.get(l) || paths.set(l, new Set()).get(l)).add(k.slice(i + 1)); }
    const folder = (key, name, list) => {
      const here = [], subs = new Map(); for (const p of list) { const i = p.indexOf('/'), d = p.slice(0, i + 1); if (i < 0) here.push(p); else (subs.get(d) || subs.set(d, []).get(d)).push(p.slice(i + 1)); }
      return { key, name, files: list.length, kids: [...here.sort().map(f => ({ key: key + f, name: f, kids: [], files: 1 })), ...[...subs.keys()].sort().map(d => folder(key + d, d, subs.get(d)))] };
    };
    return CG.langIds().filter(l => paths.has(l)).map(l => folder(l + ':', CG.lang(l).title(g), [...paths.get(l)]));
  }
  const byKey = tree => { const m = new Map(), walk = n => { m.set(n.key, n); n.kids.forEach(walk); }; tree.forEach(walk); return m; };
  function setShown(tree, hidden, key, on) {   // a new Set, with `key` shown or hidden and nothing else changed
    const path = pathTo(key);
    if (!on && path.slice(0, -1).some(k => hidden.has(k))) return new Set(hidden);
    const next = new Set([...hidden].filter(h => h !== key && !(isFolder(key) && h.startsWith(key))));
    if (!on) return next.add(key);
    const at = byKey(tree); let split = false;   // a hidden folder above gives way to everything beside the path
    for (let i = 0; i < path.length - 1; i++) { if (next.delete(path[i])) split = true; if (split) for (const k of at.get(path[i])?.kids || []) if (k.key !== path[i + 1]) next.add(k.key); }
    return next;
  }
  function onlyShown(tree, key, hidden = []) {   // hides what is beside the path to `key`, at every level; attributes stay as they are
    const path = pathTo(key), at = byKey(tree), out = new Set([...[...hidden].filter(k => k[0] === '@'), ...tree.filter(r => r.key !== path[0]).map(r => r.key)]);
    for (let i = 0; i < path.length - 1; i++) for (const k of at.get(path[i])?.kids || []) if (k.key !== path[i + 1]) out.add(k.key);
    return out;
  }
  function onlyValue(values, hidden, key) {   // the same for an attribute: the other values of its section are hidden
    const pre = key.slice(0, key.indexOf(':') + 1);
    return new Set([...[...hidden].filter(k => !k.startsWith(pre)), ...values.filter(v => v.key !== key).map(v => v.key)]);
  }
  const statusOf = n => n.methods.every(m => m.status === 'tested') ? 'tested' : n.methods.every(m => m.status) ? 'implemented' : '';
  const tagKey = t => '@tag:' + t.toLowerCase(), tagKeys = l => l.length ? [...new Set(l.map(tagKey))] : ['@tag:'];
  // item id -> the keys it has in each section that applies to it. A method of a class also has the class's tags.
  function filterValues(g) {
    const files = filterFiles(g), out = new Map(), put = (id, kind, tags, more) => out.set(id, { kind: ['@kind:' + kind], tag: tagKeys(tags), file: [...files.get(id) || []], ...more });
    for (const n of g.nodes) put(n.id, 'function', [...n.tags || [], ...(n.parent && classOf(g, n)?.tags) || []], { status: ['@status:' + statusOf(n)], dec: n.decorators.length ? n.decorators.map(d => '@dec:' + d) : ['@dec:'] });
    for (const t of g.types) put(t.id, t.kind, t.tags || []);
    for (const b of g.boxes) if (b.kind === 'class') put(b.id, 'class', b.tags || []);
    return out;
  }
  const KINDS = ['function', 'record', 'enum', 'abstract', 'alias', 'class'], STATUSES = ['', 'implemented', 'tested'];
  function filterSections(g) {             // the values of each attribute with the number of cards that have them; none comes last
    const spelled = new Map(); for (const i of [...g.nodes, ...g.types, ...g.boxes]) for (const t of i.tags || []) if (!spelled.has(tagKey(t))) spelled.set(tagKey(t), t);
    const all = [...filterValues(g).values()], order = { kind: KINDS, status: STATUSES };
    return ['tag', 'kind', 'status', 'dec'].map(id => {
      const count = new Map(); for (const v of all) for (const k of v[id] || []) count.set(k, (count.get(k) || 0) + 1);
      const rank = v => order[id] ? order[id].indexOf(v.name) : v.name ? 0 : 1;
      const values = [...count].map(([key, n]) => ({ key, count: n, name: spelled.get(key) ?? key.slice(key.indexOf(':') + 1) }));
      return { id, values: values.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)) };
    });
  }
  function filterCount(g, hidden) {        // how many cards there are and how many show; a class box counts by its own attributes
    const { shows } = sift(g, hidden), all = [...g.nodes, ...g.types, ...g.boxes.filter(b => b.kind === 'class')];
    return { seen: all.filter(i => shows(i.id)).length, total: all.length };
  }
  function showKeys(g, hidden, keys) {     // a new Set with each of these shown
    const tree = filterTree(g);
    return keys.reduce((set, k) => k[0] === '@' ? (set.delete(k), set) : setShown(tree, set, k, true), new Set(hidden));
  }
  const centre = (g, t) => { const s = CG.anchorOf(g, t); return { x: t.x + s.w / 2, y: t.y + s.h / 2, w: 0, h: 0 }; };
  function sift(g, hidden) {               // which cards show, and which boxes; one pass, as this runs on every frame of a drag
    // every section that applies must have a value that isn't hidden
    const values = filterValues(g), seen = keys => !keys.length || keys.some(k => !isHidden(hidden, k)), shows = id => { const v = values.get(id); return !v || Object.values(v).every(seen); };
    const by = new Map(g.boxes.map(b => [b.id, b])), full = new Set(), live = new Set(), up = (id, set) => { while (by.has(id) && !set.has(id)) { set.add(id); id = by.get(id).parent; } };
    for (const n of g.nodes) { up(n.parent, full); if (shows(n.id)) up(n.parent, live); }
    for (const b of g.boxes) up(b.parent, full);
    for (const t of g.types) { const p = centre(g, t), on = shows(t.id); for (const b of g.boxes) if (holds(b, p)) { full.add(b.id); if (on) up(b.id, live); } }   // types have no parent
    for (const b of g.boxes) if (b.kind === 'class' ? shows(b.id) : !full.has(b.id)) up(b.id, live);   // a class has attributes; an empty box has nothing to hide
    return { values, shows, live };
  }
  function filterScene(g, s, hidden) {     // `g` is what the scene was made from; `all` and `allWires` are what it had before
    if (!hidden.size) return s;
    const { shows, live } = sift(g, hidden), cards = s.cards.filter(c => shows(c.id)), boxes = s.boxes.filter(b => live.has(b.id)), kept = new Set([...cards, ...boxes].map(i => i.id));
    return { ...s, cards, boxes, wires: s.wires.filter(w => w.ends.every(i => kept.has(i))), all: s.cards, allWires: s.wires };
  }
  // A function of an id: the keys to show so that it is seen, none when it already is. Only what blocks it: the sections
  // where all of its values are hidden.
  function toReveal(g, hidden) {
    const { values, shows, live } = sift(g, hidden), blocked = id => Object.values(values.get(id) || {}).flatMap(keys => keys.every(k => isHidden(hidden, k)) ? keys : []);
    return id => {
      const box = g.boxes.find(b => b.id === id);
      if (box ? live.has(id) : shows(id)) return [];
      if (!box || box.kind === 'class') return blocked(id);
      const inner = moveSet(g, [id]), boxes = inner.filter(i => g.boxes.includes(i)), types = g.types.filter(t => { const p = centre(g, t); return boxes.some(b => holds(b, p)); });
      return [...new Set([...inner, ...types].flatMap(i => blocked(i.id)))];
    };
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

  Object.assign(CG, { crowded, shownWires, dropAt, rightPress, menuFor, freeSpot, keepInside, inRect, shiftItems, dropItems, dropTargets, groupItems, ungroup, resetTab, within, moveSet, groupMembers, tally, removal, groupRect, filterFiles, filterTree, isHidden, setShown, onlyShown, onlyValue, statusOf, filterSections, filterCount, showKeys, filterScene, toReveal, curvePts, curveBox, curveDist, scene: (g, view, o = {}) => (V[view] || V.default)(g, o), diff, compareNotes, plan, layers, packRows: pack, closeGaps });
})(typeof module !== 'undefined' ? require('./gen.js') : CG);
if (typeof module !== 'undefined') module.exports = require('./core.js');
