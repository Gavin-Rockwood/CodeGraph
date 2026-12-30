// Rebuild: what an edited graph changes against the one it started from, how to draw that,
// undo one item, and put it into words for an agent. No DOM: the page, the server and the tests share this.
(CG => {
  const { nodeOf, classOf, langOf, fileOf, modulesOf, chain, inputsOf, findPort, methodLabel, canon, clone, steps, normalize } = CG;

  // ---------- faces: each thing as strings, leaving out what isn't a change (positions, ids, build status) ----------
  const nodeMap = g => new Map(g.nodes.map(n => [n.id, n]));
  const label = (g, n) => (classOf(g, n) ? classOf(g, n).name + '.' : '') + n.name;
  const ports = l => l.map(p => [p.name, canon(p.type), p.default, p.kw, p.star].join('\x01')).join('\x02');
  const stepFace = s => [s.kind, s.text, s.out, s.call, Object.keys(s.args).sort().map(k => [k, s.args[k]]), s.body.map(stepFace), s.orelse.map(stepFace), !!s.pass];
  const list = a => a && a.length ? JSON.stringify(a) : '';
  const modules = (g, i) => i.parent ? modulesOf(g, i).map(b => b.name).join('.') : '';

  function methodFace(g, n, m, cls) {
    const file = fileOf(g, n, m);
    return {
      description: m.description, params: list(m.params), inputs: ports(m.inputs), outputs: ports(m.outputs), errors: list(m.errors), tests: list(m.tests),
      outline: m.outline.length ? JSON.stringify(m.outline.map(stepFace)) : '',
      file: cls && file === fileOf(g, cls) ? '' : file,        // a method that follows its class only moves when the class does
    };
  }
  function fnFace(g, n) {
    const cls = n.parent ? classOf(g, n) : null;
    return { name: n.name, description: n.description, decorators: list(n.decorators), async: n.async ? 'async' : '', language: langOf(g, n), class: cls ? cls.id : '', module: modules(g, n), methods: new Map(n.methods.map(m => [m.id, methodFace(g, n, m, cls)])) };
  }
  const TYPE_KEYS = { kind: 'kind', name: 'name', description: 'description', lang: 'language', file: 'file', super: 'supertype', params: 'type parameters', fields: 'fields', values: 'values', target: 'target', mutable: 'mutable', decorators: 'decorators', module: 'module' };
  function typeFace(g, t) {
    const f = {};
    for (const k of Object.keys(TYPE_KEYS)) f[k] = k === 'module' ? modules(g, t) : k === 'fields' ? JSON.stringify((t.fields || []).map(x => [x.name, canon(x.type), x.default])) : JSON.stringify(t[k] ?? '');
    return f;
  }
  const codeBoxes = g => g.boxes.filter(b => b.kind === 'class' || b.kind === 'module');   // group boxes leave no trace in the code

  // ---------- connections ----------
  const arrowKey = e => e.from.node + '/' + e.from.port + '>' + e.to.node + '/' + e.to.port;
  const inputKey = e => e.to.node + '/' + e.to.port;
  const sourceKey = e => e.from.node + '/' + e.from.port;
  const callKey = (from, m, to) => from + ':' + m + ':' + to;
  const callId = c => 'call:' + callKey(c.from, c.m, c.to);
  // An arrow with the functions and methods at its ends, or null when a port is gone.
  function arrowOf(g, e, nodes) {
    const a = findPort(g, e.from, nodes), b = findPort(g, e.to, nodes);
    return a && b ? { e, from: a.n.id, fm: a.m.id, to: b.n.id, tm: b.m.id } : null;
  }

  function changeBase(base) {
    const nodes = nodeMap(base);
    const ix = { graph: base, nodes, fns: new Map(), types: new Map(), boxes: new Map(), arrows: new Map(), calls: new Map(), lists: new Map() };
    for (const n of base.nodes) {
      ix.fns.set(n.id, fnFace(base, n));
      for (const m of n.methods) {
        const to = m.calls.map(c => c.node).filter(id => nodes.has(id));
        ix.lists.set(n.id + ':' + m.id, to);
        for (const id of to) ix.calls.set(callKey(n.id, m.id, id), { from: n.id, m: m.id, to: id });
      }
    }
    for (const t of base.types) ix.types.set(t.id, { item: t, face: typeFace(base, t) });
    for (const b of codeBoxes(base)) ix.boxes.set(b.id, { item: b, face: typeFace(base, b) });
    for (const e of base.edges) { const a = arrowOf(base, e, nodes); if (a) ix.arrows.set(arrowKey(e), a); }
    return ix;
  }

  // ---------- changes ----------
  function fnWhat(old, now) {
    const what = new Set();
    if (old.name !== now.name) what.add('renamed from ' + old.name);
    for (const k of ['description', 'decorators', 'async', 'language', 'class', 'module']) if (old[k] !== now[k]) what.add(k);
    for (const [id, m] of now.methods) {
      const o = old.methods.get(id);
      if (!o) { what.add('new method'); continue; }
      for (const k in m) if (o[k] !== m[k]) what.add(k === 'params' ? 'type parameters' : k);
    }
    for (const id of old.methods.keys()) if (!now.methods.has(id)) what.add('method removed');
    return [...what];
  }

  // Outlines compared with every step that touches a changed callee blanked: is there anything else in the difference?
  function sameBut(a, b, callees) {
    return a.length === b.length && a.every((x, i) => {
      const y = b[i], touched = callees.has(x.call) || callees.has(y.call);
      if (!touched && JSON.stringify(stepFace({ ...x, body: [], orelse: [] })) !== JSON.stringify(stepFace({ ...y, body: [], orelse: [] }))) return false;
      return sameBut(x.body, y.body, callees) && sameBut(x.orelse, y.orelse, callees);
    });
  }
  function onlyFollows(ix, n, callees) {
    const old = ix.nodes.get(n.id);
    return n.methods.every(m => { const o = old.methods.find(x => x.id === m.id); return o && sameBut(o.outline, m.outline, callees); });
  }

  function arrowChanges(ix, g, nodes) {
    const seen = new Set(), gained = [];
    for (const e of g.edges) {
      const k = arrowKey(e); if (seen.has(k)) continue; seen.add(k);
      if (!ix.arrows.has(k)) { const a = arrowOf(g, e, nodes); if (a) gained.push(a); }
    }
    const lost = new Set(); for (const [k, a] of ix.arrows) if (!seen.has(k)) lost.add(a);
    const moved = [], added = [];
    // first the arrows that changed their source (same input), then those that changed their target (same source)
    const byInput = new Map([...lost].map(a => [inputKey(a.e), a]));
    let rest = [];
    for (const a of gained) {
      const o = byInput.get(inputKey(a.e));
      if (o && lost.has(o)) { lost.delete(o); moved.push({ now: a, old: o, sameTarget: true }); } else rest.push(a);
    }
    const group = l => { const m = new Map(); for (const a of l) m.set(sourceKey(a.e), [...(m.get(sourceKey(a.e)) || []), a]); return m; };
    const from = group(lost), to = group(rest);
    for (const [k, l] of to) {
      const o = from.get(k);
      if (l.length === 1 && o?.length === 1) { lost.delete(o[0]); moved.push({ now: l[0], old: o[0] }); } else added.push(...l);
    }
    return { added, removed: [...lost], moved };
  }

  function callChanges(ix, g, nodes) {
    const seen = new Set(), added = [], moved = [], replaced = new Set();
    for (const n of g.nodes) for (const m of n.methods) {
      const now = []; for (const c of m.calls) if (nodes.has(c.node)) now.push(c.node);
      const was = ix.lists.get(n.id + ':' + m.id) || [];
      now.forEach((to, i) => {
        const k = callKey(n.id, m.id, to); if (seen.has(k)) return; seen.add(k);
        if (ix.calls.has(k)) return;
        const c = { from: n.id, m: m.id, to }, b = was[i];
        if (b !== undefined && !now.includes(b)) { const old = ix.calls.get(callKey(n.id, m.id, b)); replaced.add(old); moved.push({ now: c, old }); }
        else added.push(c);
      });
    }
    const removed = []; for (const [k, c] of ix.calls) if (!seen.has(k) && !replaced.has(c)) removed.push(c);
    return { added, removed, moved };
  }

  function changes(ix, g) {
    const base = ix.graph, nodes = nodeMap(g), items = [], marks = new Map();
    const ghosts = { arrows: [], calls: [], nodes: [], types: [], boxes: [] }, fresh = { arrows: [], calls: [] };
    const item = (mark, kind, id, name, extra) => { const x = { key: kind + ':' + id, mark, kind, id, name, what: [], minor: false, ...extra }; items.push(x); return x; };

    // connections first: whether an outline change is minor depends on them
    const arrows = arrowChanges(ix, g, nodes), calls = callChanges(ix, g, nodes);
    const changedCalls = new Map();                 // caller -> callees that came or went
    const touch = c => { const s = changedCalls.get(c.from) || changedCalls.set(c.from, new Set()).get(c.from); s.add(c.to); };
    [...calls.added, ...calls.removed].forEach(touch); calls.moved.forEach(x => { touch(x.now); touch(x.old); });

    // functions
    for (const n of g.nodes) {
      const old = ix.fns.get(n.id);
      if (!old) { item('added', 'function', n.id, label(g, n)); marks.set(n.id, 'added'); continue; }
      const what = fnWhat(old, fnFace(g, n)); if (!what.length) continue;
      const minor = what.length === 1 && what[0] === 'outline' && changedCalls.has(n.id) && onlyFollows(ix, n, changedCalls.get(n.id));
      item('changed', 'function', n.id, label(g, n), { what, minor }); marks.set(n.id, 'changed');
    }
    for (const n of base.nodes) if (!nodes.has(n.id)) { item('removed', 'function', n.id, label(base, n)); marks.set(n.id, 'removed'); ghosts.nodes.push(n); }

    // types and boxes
    const things = (now, was, kindOf, ghostList, present) => {
      const ids = new Set();
      for (const t of now) {
        ids.add(t.id);
        const o = was.get(t.id);
        if (!o) { item('added', kindOf(t), t.id, t.name); marks.set(t.id, 'added'); continue; }
        const face = typeFace(g, t), what = [];
        for (const k in face) if (face[k] !== o.face[k]) what.push(k === 'name' ? 'renamed from ' + o.item.name : TYPE_KEYS[k]);
        if (what.length) { item('changed', kindOf(t), t.id, t.name, { what }); marks.set(t.id, 'changed'); }
      }
      for (const [id, o] of was) if (!ids.has(id)) { item('removed', kindOf(o.item), id, o.item.name); marks.set(id, 'removed'); if (!present.has(id)) ghostList.push(o.item); }
    };
    things(g.types, ix.types, () => 'type', ghosts.types, new Set(g.types.map(t => t.id)));
    things(codeBoxes(g), ix.boxes, b => b.kind, ghosts.boxes, new Set(g.boxes.map(b => b.id)));

    // connection items
    const fnName = (h, map, id) => label(h, map.get(id));
    const port = (h, map, ref) => { const p = findPort(h, ref, map); return p ? label(h, p.n) + '.' + p.p.name : '?'; };
    const arrowName = (h, map, a) => `${port(h, map, a.e.from)} → ${port(h, map, a.e.to)}`;
    const callName = (h, map, c) => { const n = map.get(c.from); return `${methodLabel(h, n, n.methods.find(m => m.id === c.m) || n.methods[0])} calls ${fnName(h, map, c.to)}`; };
    const gone = (a, b) => !nodes.has(a) || !nodes.has(b);       // a removed function implies the connection goes
    const ghostArrow = a => { const id = 'old:' + a.e.id; ghosts.arrows.push({ id, e: a.e }); return id; };
    const ghostCall = c => { const id = 'old:' + callId(c); ghosts.calls.push({ id, from: c.from, m: c.m, to: c.to }); return id; };
    const newArrow = a => { marks.set(a.e.id, 'added'); fresh.arrows.push(a); };
    const newCall = c => { marks.set(callId(c), 'added'); fresh.calls.push(c); };

    for (const a of arrows.added) { newArrow(a); item('added', 'arrow', a.e.id, arrowName(g, nodes, a), { key: 'arrow:' + arrowKey(a.e), now: a }); }
    for (const { now, old, sameTarget } of arrows.moved) {
      newArrow(now);
      item('moved', 'arrow', now.e.id, arrowName(g, nodes, now), { key: 'arrow:' + arrowKey(now.e), oldId: ghostArrow(old), was: port(base, ix.nodes, sameTarget ? old.e.from : old.e.to), now, old });
    }
    for (const a of arrows.removed) { const id = ghostArrow(a); item('removed', 'arrow', id, arrowName(base, ix.nodes, a), { key: 'arrow:' + arrowKey(a.e), oldId: id, minor: gone(a.from, a.to), old: a }); }
    for (const c of calls.added) { newCall(c); item('added', 'call', callId(c), callName(g, nodes, c), { now: c, key: callId(c) }); }
    for (const { now, old } of calls.moved) { newCall(now); item('moved', 'call', callId(now), callName(g, nodes, now), { key: callId(now), oldId: ghostCall(old), was: fnName(base, ix.nodes, old.to), now, old }); }
    for (const c of calls.removed) { const id = ghostCall(c); item('removed', 'call', id, callName(base, ix.nodes, c), { key: callId(c), oldId: id, minor: gone(c.from, c.to), old: c }); }

    let count = 0; for (const x of items) if (!x.minor) count++;
    return { items, count, marks, ghosts, fresh };
  }

  // ---------- drawing ----------
  function withGhosts(g, ch) {             // the live objects are shared, never copied
    const { nodes, types, boxes } = ch.ghosts;
    return nodes.length || types.length || boxes.length ? { ...g, nodes: [...g.nodes, ...nodes], types: [...g.types, ...types], boxes: [...g.boxes, ...boxes] } : g;
  }

  // Where a connection meets the cards of a scene: the same anchors as wiresFor in views.js.
  const side = (c, right) => ({ x: c.x + (right ? c.w : 0), y: c.y + (c.kind === 'fn' ? CG.HEAD / 2 : c.h / 2) });
  function cardFinder(scene) {
    const byMethod = new Map(), byId = new Map();
    for (const c of scene.cards) {
      const fns = c.kind === 'file' ? c.file?.fns : c.kind === 'folder' ? c.fns : null;   // a closed file or folder stands for what it holds
      if (fns) fns.forEach?.((ms, id) => { if (Array.isArray(ms)) { ms.forEach(m => byMethod.set(id + '/' + m.id, c)); if (!byId.has(id)) byId.set(id, c); } });
      else if (c.kind === 'fn') { c.ms.forEach(m => byMethod.set(c.id + '/' + m.id, c)); byId.set(c.id, c); }
      else if (c.kind === 'mini') byId.set(c.id, c);
    }
    return (id, m) => byMethod.get(id + '/' + m) || byId.get(id);
  }
  // An arrow's end on a card. A port the card no longer has goes to the same row (clamped), else the card's side.
  function portPoint(card, ref, mid, out, graph, nodes) {
    let p = card.geo?.port.get(ref.port);
    if (!p && card.geo) {
      const row = card.geo.rows.find(r => r.kind === 'ports' && r.m.id === mid), here = row && (out ? row.o : row.i);
      const was = here?.length && graph && findPort(graph, ref, nodes);
      if (was) { const all = out ? was.m.outputs : inputsOf(graph, was.n, was.m); p = card.geo.port.get(here[Math.min(all.findIndex(q => q.id === ref.port), here.length - 1)].id); }
      else if (card.geo.folded) p = { x: out ? card.w : 0, y: CG.HEAD + 14 };
    }
    return p ? { x: card.x + p.x, y: card.y + p.y } : side(card, out);
  }
  function arrowEnds(at, a, graph, nodes) {
    const A = at(a.from, a.fm), B = at(a.to, a.tm); if (!A || !B || A === B && !A.geo) return null;
    return { a: portPoint(A, a.e.from, a.fm, true, graph, nodes), b: portPoint(B, a.e.to, a.tm, false, graph, nodes) };
  }
  function callEnds(at, c) {               // the wire runs callee → caller, into the caller's “calls” row
    const A = at(c.to), B = at(c.from, c.m); if (!A || !B || A === B) return null;
    const q = B.geo?.port.get('calls:' + c.m);
    return { a: side(A, true), b: q ? { x: B.x, y: B.y + q.y } : side(B, false) };
  }

  function ghostWires(scene, view, ch, base) {
    if (!['default', 'file', 'focus', 'flow', 'call'].includes(view)) return [];
    const at = cardFinder(scene), nodes = nodeMap(base), W = [], seen = new Set();
    if (view !== 'call') for (const { id, e } of ch.ghosts.arrows) {
      const a = arrowOf(base, e, nodes), p = a && arrowEnds(at, a, base, nodes);
      if (p) W.push({ key: id, id, kind: 'data', ...p, type: findPort(base, e.from, nodes).p.type, e, ends: [a.from, a.to], ghost: true });
    }
    if (view !== 'flow') for (const c of ch.ghosts.calls) {
      if (view === 'call') {
        const A = at(c.from), B = at(c.to), k = c.from + '>' + c.to; if (!A || !B || A === B || seen.has(k)) continue; seen.add(k);
        W.push({ key: 'old:' + k, id: c.id, kind: 'call', a: side(A, true), b: side(B, false), ends: [c.from, c.to], arrow: true, ghost: true });
      } else {
        const p = callEnds(at, c);
        if (p) W.push({ key: c.id, id: c.id, kind: 'call', ...p, ends: [c.to, c.from], ghost: true });
      }
    }
    return view === 'focus' ? W.filter(w => w.ends.includes(scene.center)) : W;
  }

  function markScene(scene, ch) {
    const ghost = new Set([...ch.ghosts.nodes, ...ch.ghosts.types, ...ch.ghosts.boxes].map(i => i.id));
    for (const c of [...scene.boxes, ...scene.cards]) {
      if (!c.id) continue;
      if (ghost.has(c.id)) { c.ghost = true; if (scene.boxes.includes(c)) c.edit = false; }
      else if (ch.marks.has(c.id)) c.mark = ch.marks.get(c.id);
    }
    // New wires are found by where they run, which also covers wires merged on folded and closed cards.
    const at = cardFinder(scene), spots = new Set(), pairs = new Set();
    const spot = (kind, p) => p && spots.add([kind, p.a.x, p.a.y, p.b.x, p.b.y].join());
    for (const a of ch.fresh.arrows) spot('data', arrowEnds(at, a));
    for (const c of ch.fresh.calls) { spot('call', callEnds(at, c)); pairs.add(c.from + '>' + c.to); }
    for (const w of scene.wires) {
      if (w.ghost) continue;
      const fresh = w.kind === 'call' && w.arrow ? pairs.has(w.ends.join('>')) : ch.marks.get(w.id) === 'added' || spots.has([w.kind, w.a.x, w.a.y, w.b.x, w.b.y].join());
      if (fresh) w.mark = 'added';
    }
    return scene;
  }

  // ---------- editing ----------
  // Point a step at another function, keeping the arguments it still takes and filling what it can.
  function retarget(g, n, m, s, to) {
    const t = nodeOf(g, to), takes = new Set(t.methods.flatMap(x => inputsOf(g, t, x).map(p => p.name)));
    s.call = to; s.args = Object.fromEntries(Object.entries(s.args).filter(([k]) => takes.has(k)));
    CG.autoArgs(g, n, m, s);
  }
  function asText(g, s) {                  // what is left of a placed call whose connection is gone
    const t = nodeOf(g, s.call);
    s.kind = s.kind === 'call' ? 'step' : s.kind; s.text = s.text || (t ? `was a call to ${t.name}` : 'call a function that was deleted'); s.call = ''; s.args = {};
  }
  function recall(g, fnId, methodId, oldCallee, newCallee) {
    const n = nodeOf(g, fnId), m = n?.methods.find(x => x.id === methodId);
    if (!m) return 'That function is gone';
    if (!nodeOf(g, newCallee)) return 'There’s no function to connect that call to';
    const i = m.calls.findIndex(c => c.node === oldCallee);
    if (i < 0) return 'That call isn’t listed';
    if (oldCallee === newCallee) return null;
    if (m.calls.some(c => c.node === newCallee)) return 'That call is already listed';
    m.calls[i] = { node: newCallee };
    steps(m.outline, s => { if (s.call === oldCallee) retarget(g, n, m, s, newCallee); });
    return null;
  }

  // ---------- put back ----------
  const baseMethod = (ix, c) => ix.nodes.get(c.from)?.methods.find(m => m.id === c.m);
  const methodOf = (g, c) => nodeOf(g, c.from)?.methods.find(m => m.id === c.m);
  const lists = (m, id) => m.calls.some(c => c.node === id);
  // Where the outline still has the base's shape, the steps that touch these callees go back to what they were.
  function syncSteps(g, m, now, was, callees) {
    if (now.length !== was.length) return;
    now.forEach((s, i) => {
      const b = was[i];
      if ((callees.has(b.call) || callees.has(s.call)) && (!b.call || lists(m, b.call))) Object.assign(s, { kind: b.kind, text: b.text, out: b.out, call: b.call, args: clone(b.args) });
      syncSteps(g, m, s.body, b.body, callees); syncSteps(g, m, s.orelse, b.orelse, callees);
    });
  }
  function dropCall(g, ix, c) {
    const m = methodOf(g, c); if (!m) return;
    m.calls = m.calls.filter(x => x.node !== c.to);
    const was = baseMethod(ix, c); if (was) syncSteps(g, m, m.outline, was.outline, new Set([c.to]));
    steps(m.outline, s => { if (s.call === c.to) asText(g, s); });
  }
  function addCall(g, ix, c) {             // back in the base's place in the list
    const m = methodOf(g, c); if (!m || !nodeOf(g, c.to)) return;
    const was = baseMethod(ix, c);
    if (!lists(m, c.to)) m.calls.splice(Math.max(0, was.calls.findIndex(x => x.node === c.to)), 0, { node: c.to });
    syncSteps(g, m, m.outline, was.outline, new Set([c.to]));
  }
  // The base's outline, without making calls the function no longer lists.
  function baseOutline(g, n, m, was) {
    m.outline = clone(was.outline);
    steps(m.outline, s => {
      if (!s.call || lists(m, s.call)) return;
      const now = m.calls[was.calls.findIndex(c => c.node === s.call)]?.node;
      if (now && !was.calls.some(c => c.node === now) && nodeOf(g, now)) retarget(g, n, m, s, now); else asText(g, s);
    });
  }

  // A port that was deleted and made again has a new id: give it the old one back.
  function portBack(g, ix, ref, out) {
    if (findPort(g, ref)) return true;
    const was = findPort(ix.graph, ref, ix.nodes), n = nodeOf(g, ref.node), m = n?.methods.find(x => x.id === was.m.id);
    const p = m && (out ? m.outputs : m.inputs).find(x => x.name === was.p.name); if (!p) return false;
    for (const e of g.edges) for (const end of [e.from, e.to]) if (end.node === n.id && end.port === p.id) end.port = ref.port;
    p.id = ref.port; return true;
  }
  function addArrow(g, ix, e) {
    if (!portBack(g, ix, e.from, true) || !portBack(g, ix, e.to, false)) return false;
    g.edges = g.edges.filter(x => inputKey(x) !== inputKey(e));      // an input has one source
    g.edges.push({ id: g.edges.some(x => x.id === e.id) ? CG.uid('e_') : e.id, from: { ...e.from }, to: { ...e.to } });
    return true;
  }

  // Which boxes the code sees around an item.
  const codeChain = (g, i) => chain(g, i).filter(b => b.kind === 'class' || b.kind === 'module').map(b => b.id).join();
  // Membership goes by position, so an item moved into another class or module goes back by moving.
  // A card's height depends on its class, so a position only holds if a second look agrees with the first.
  function holds(g, i, want) {
    CG.reparent(g); const first = codeChain(g, i); CG.reparent(g);
    return first === want && codeChain(g, i) === want;
  }
  function place(g, ix, i, was) {
    const want = codeChain(ix.graph, was);
    if (holds(g, i, want)) return;
    const bb = chain(ix.graph, was).find(b => b.kind === 'class' || b.kind === 'module'), box = bb && g.boxes.find(b => b.id === bb.id);
    const x = box ? box.x + was.x - bb.x : was.x, y = box ? box.y + was.y - bb.y : was.y, dx = x - i.x, dy = y - i.y;
    const inside = i.kind === 'function' ? [] : [...g.nodes, ...g.boxes].filter(o => chain(g, o).includes(i));
    const shift = (dx, dy) => { for (const o of [i, ...inside]) { o.x += dx; o.y += dy; } };
    shift(dx, dy);
    if (holds(g, i, want)) return;
    if (box) {                             // the box shrank, or a group box has grown over the spot: make room
      const over = chain(g, i).at(-1), s = i.kind === 'function' ? CG.anchorOf(g, i) : i;
      box.w = Math.max(box.w, i.x - box.x + s.w + 20, over ? over.x + over.w / 2 - box.x + 20 : 0);
      box.h = Math.max(box.h, i.y - box.y + s.h + 60, over ? over.y + over.h / 2 - box.y + 20 : 0);
    } else if (!want) shift(0, Math.max(...g.boxes.map(b => b.y + b.h)) + 40 - i.y);
    CG.reparent(g);
  }

  function removeFunction(g, ix, id) {
    for (const n of g.nodes) for (const m of n.methods) if (n.id !== id && lists(m, id)) dropCall(g, ix, { from: n.id, m: m.id, to: id });
    g.nodes = g.nodes.filter(n => n.id !== id);
  }
  function restoreFunction(g, ix, id) {
    const was = ix.nodes.get(id); if (!was || nodeOf(g, id)) return;
    const replaced = changes(ix, g).items.filter(x => x.mark === 'moved').map(x => x.kind === 'call' ? callKey(x.old.from, x.old.m, x.old.to) : arrowKey(x.old.e));
    const skip = new Set(replaced), n = clone(was);
    g.nodes.push(n);
    for (const m of n.methods) {
      const b = was.methods.find(x => x.id === m.id);
      m.calls = m.calls.filter(c => nodeOf(g, c.node) && !skip.has(callKey(n.id, m.id, c.node)));
      baseOutline(g, n, m, b);
    }
    for (const c of ix.calls.values()) if (c.to === id && c.from !== id && !skip.has(callKey(c.from, c.m, c.to))) addCall(g, ix, c);
    for (const [k, a] of ix.arrows) if ((a.from === id || a.to === id) && !skip.has(k) && !g.edges.some(e => inputKey(e) === inputKey(a.e))) addArrow(g, ix, a.e);
    place(g, ix, n, was);
  }

  function restoreFields(g, ix, n) {
    const was = ix.nodes.get(n.id), old = ix.fns.get(n.id), now = fnFace(g, n);
    for (const k of ['name', 'description', 'async']) if (old[k] !== now[k]) n[k] = was[k];
    if (old.decorators !== now.decorators) n.decorators = clone(was.decorators);
    if (old.language !== now.language) n.lang = was.lang;
    const moved = [...now.methods].some(([id, m]) => old.methods.has(id) && old.methods.get(id).file !== m.file);
    if (moved) n.file = was.file;
    n.methods = was.methods.map(b => {
      let m = n.methods.find(x => x.id === b.id);
      if (!m) { m = clone(b); m.calls = m.calls.filter(c => nodeOf(g, c.node)); baseOutline(g, n, m, b); return m; }
      const o = old.methods.get(b.id), f = now.methods.get(b.id);
      for (const k of ['description', 'params', 'inputs', 'outputs', 'errors', 'tests']) if (o[k] !== f[k]) m[k] = clone(b[k]);
      if (moved) m.file = b.file;
      if (o.outline !== f.outline) baseOutline(g, n, m, b);
      return m;
    });
    place(g, ix, n, was);
  }

  function restoreThing(g, ix, item) {     // a type, class or module
    const isType = item.kind === 'type', was = (isType ? ix.types : ix.boxes).get(item.id)?.item, all = isType ? g.types : g.boxes;
    const now = all.find(t => t.id === item.id);
    if (item.mark === 'added') { if (isType) g.types = g.types.filter(t => t !== now); else g.boxes = g.boxes.filter(b => b !== now); return; }
    if (!was) return;
    if (!now) { all.push(clone(was)); return; }
    const { x, y, w, h, parent, z, tags } = now;          // tags aren't part of a rebuild, so they stay as they are
    Object.assign(now, clone(was), isType ? { x, y } : { x, y, w, h, parent });
    CG.setTags(now, tags);
    if (!isType) {                         // the layer stays where it is now, like the position; only groups have a colour
      if (z) now.z = z; else delete now.z;
      if (now.kind !== 'group') { delete now.color; delete now.opacity; }
      place(g, ix, now, was);
    }
  }

  function restoreConnection(g, ix, item) {
    const { now, old, mark } = item;
    if (item.kind === 'arrow') {
      const drop = () => { g.edges = g.edges.filter(e => arrowKey(e) !== arrowKey(now.e)); };
      if (mark === 'added') return drop();
      if (!portBack(g, ix, old.e.from, true) || !portBack(g, ix, old.e.to, false)) return;
      if (mark === 'moved') drop();
      addArrow(g, ix, old.e);
      return;
    }
    if (mark === 'added') return dropCall(g, ix, now);
    if (mark === 'removed') return addCall(g, ix, old);
    const n = nodeOf(g, old.from), m = methodOf(g, old); if (!m || !nodeOf(g, old.to)) return;
    const i = m.calls.findIndex(c => c.node === now.to); if (i < 0) return;
    if (lists(m, old.to)) return dropCall(g, ix, now);
    m.calls[i] = { node: old.to };
    syncSteps(g, m, m.outline, baseMethod(ix, old).outline, new Set([old.to, now.to]));
    steps(m.outline, s => { if (s.call === now.to) retarget(g, n, m, s, old.to); });
  }

  function putBack(g, ix, item) {          // undo one item of `changes`, in place
    const before = JSON.stringify(g), { kind, mark, id } = item;
    if (kind === 'arrow' || kind === 'call') restoreConnection(g, ix, item);
    else if (kind !== 'function') restoreThing(g, ix, item);
    else if (mark === 'added') removeFunction(g, ix, id);
    else if (mark === 'removed') restoreFunction(g, ix, id);
    else { const n = nodeOf(g, id); if (n && ix.nodes.has(id)) restoreFields(g, ix, n); }
    CG.reparent(g);
    return JSON.stringify(g) !== before;
  }

  // ---------- for the agent ----------
  // Types and classes under one roof, since both are named by ports.
  const typesOf = g => [...g.types, ...g.boxes.filter(b => b.kind === 'class')];
  const fnFiles = (g, n) => n.methods.map(m => fileOf(g, n, m));
  const typeFiles = (g, t) => t.kind === 'class' ? [fileOf(g, t)] : CG.typeLangs(g, t).map(l => CG.typeFile(g, t, l));
  const portNames = (g, n) => new Set(n.methods.flatMap(m => [...inputsOf(g, n, m), ...m.outputs].flatMap(p => { const t = CG.tryType(p.type); return t ? [...CG.names(t)] : []; })));
  const calleesOf = n => n.methods.flatMap(m => m.calls.map(c => c.node));
  const TYPE_KINDS = ['type', 'class'];

  function scopeOf(base, target) {         // both normalized
    const ch = changes(changeBase(base), target), graphs = [base, target], maps = graphs.map(nodeMap);
    const main = new Set(), ripple = new Set(), files = new Set();
    const fn = (set, id) => graphs.forEach((g, k) => { const n = maps[k].get(id); if (n) { set.add(label(g, n)); fnFiles(g, n).forEach(f => files.add(f)); } });
    const callers = id => graphs.forEach(g => g.nodes.forEach(n => { if (n.id !== id && calleesOf(n).includes(id)) fn(ripple, n.id); }));
    const typeNames = new Set();
    for (const x of ch.items) {
      if (x.kind === 'function') {
        if (!x.minor) fn(main, x.id);
        if (x.mark === 'removed' || x.what.some(w => /^renamed from |^(inputs|outputs|file|class|module)$/.test(w))) callers(x.id);
      } else if (x.kind === 'call') [x.now, x.old].forEach(c => c && fn(main, c.from));
      else if (x.kind === 'arrow') for (const a of [x.now, x.old]) { if (a) for (const id of [a.from, a.to]) { fn(main, id); callers(id); } }
      else if (TYPE_KINDS.includes(x.kind)) for (const g of graphs) {
        const t = typesOf(g).find(t => t.id === x.id); if (!t) continue;
        main.add(t.name); typeFiles(g, t).forEach(f => files.add(f));
        if (x.mark !== 'added') typeNames.add(t.name);
      }
    }
    if (typeNames.size) graphs.forEach(g => g.nodes.forEach(n => { const used = portNames(g, n); if ([...typeNames].some(t => used.has(t))) fn(ripple, n.id); }));
    return { main, ripple, files, ch };
  }
  function changeScope(base, target) { const { main, ripple, files } = scopeOf(normalize(base), normalize(target)); return { main, ripple, files }; }

  const signature = (g, n, m) => `${n.async ? 'async ' : ''}${n.name}(${inputsOf(g, n, m).map(p => `${p.kw ? '[keyword] ' : ''}${p.star}${p.name}: ${canon(p.type) || 'Any'}${p.default ? ' = ' + p.default : ''}`).join(', ')}) -> (${m.outputs.map(p => `${p.name}: ${canon(p.type) || 'Any'}`).join(', ')})`;
  const oneLine = s => String(s || '').trim().replace(/\s+/g, ' ');
  const bullets = (title, l) => l.length ? [`${title}:`, ...l.map(x => '- ' + x)] : [];
  const outlineBlock = (g, n, m) => { const o = CG.outlineLines(g, n, m); return o.length ? ['Outline:', ...o] : []; };
  const callList = (g, n, m) => `Calls after the change: ${m.calls.map(c => nodeOf(g, c.node)).filter(Boolean).map(t => '`' + label(g, t) + '`').join(', ') || 'none'}`;

  function functionText(base, target, x) {
    const n = nodeOf(target, x.id), old = nodeOf(base, x.id);
    const lines = [`### \`${x.name}\``, `node id \`${n.id}\`, file \`${[...new Set(fnFiles(target, n))].join('`, `')}\`, ${langOf(target, n)}`];
    if (x.what.length) lines.push('Changed: ' + x.what.join(', '));
    if (n.decorators.length || old?.decorators.length) lines.push(`Decorators: ${n.decorators.join(', ') || 'none'}`);
    if (n.description) lines.push('Description: ' + oneLine(n.description));
    for (const m of n.methods) {
      const was = old?.methods.find(o => o.id === m.id), now = signature(target, n, m), then = was && signature(base, old, was);
      if (n.methods.length > 1) lines.push('', `Method \`(${CG.sigText(target, n, m)})\`${was ? '' : ' (new)'}`);
      lines.push(!then || then === now ? `Signature: \`${now}\`` : `Signature: \`${then}\` → \`${now}\``);
      if (m.params.length) lines.push('Type parameters: ' + m.params.join(', '));
      if (m.description) lines.push('Method description: ' + oneLine(m.description));
      lines.push(...bullets('Errors it raises', m.errors), ...bullets('Tests it must pass', m.tests), ...outlineBlock(target, n, m), callList(target, n, m));
    }
    for (const m of old?.methods || []) if (!n.methods.some(o => o.id === m.id)) lines.push(`Remove the method \`${signature(base, old, m)}\``);
    return lines.join('\n');
  }

  function typeText(base, target, x) {
    const g = x.mark === 'removed' ? base : target, t = g.types.find(t => t.id === x.id) || g.boxes.find(b => b.id === x.id);
    const head = `- ${{ added: 'Add', removed: 'Remove', changed: 'Change' }[x.mark]} ${x.kind === 'type' ? t.kind + ' type' : x.kind} \`${x.name}\`${x.what.length ? ` (${x.what.join(', ')})` : ''}`;
    if (x.mark === 'removed' || x.kind === 'module') return head;
    const lines = [head, `    node id \`${t.id}\`, file \`${typeFiles(g, t).join('`, `')}\``];
    if (t.description) lines.push('    ' + oneLine(t.description));
    if (t.super) lines.push('    subtype of ' + t.super);
    if (t.params.length) lines.push('    type parameters: ' + t.params.join(', '));
    if (t.fields.length) lines.push('    fields: ' + t.fields.map(f => `${f.name}: ${canon(f.type)}${f.default ? ' = ' + f.default : ''}`).join(', '));
    if (t.kind === 'enum') lines.push('    values: ' + t.values.join(', '));
    if (t.kind === 'alias') lines.push('    means ' + canon(t.target));
    if (t.mutable) lines.push('    mutable');
    return lines.join('\n');
  }

  function connectionText(base, target, x) {
    const q = s => '`' + s + '`';
    if (x.kind === 'call') {
      const [caller, callee] = x.name.split(' calls ');
      if (x.mark === 'moved') return `- ${q(caller)} calls ${q(callee)} instead of ${q(x.was)}`;
      return x.mark === 'added' ? `- New: ${q(caller)} calls ${q(callee)}` : `- Removed: ${q(caller)} no longer calls ${q(callee)}`;
    }
    const a = x.now || x.old, g = x.now ? target : base, type = canon(findPort(g, a.e.from).p.type) || 'Any';
    if (x.mark !== 'moved') return `- ${x.mark === 'added' ? 'New' : 'Removed'} arrow: ${q(x.name)} (${type})`;
    return `- Reconnected arrow: ${q(x.name)} (${type}), ${a.to === x.old.to && a.e.to.port === x.old.e.to.port ? 'it came from' : 'it went to'} ${q(x.was)} before`;
  }

  function changeText(baseGraph, targetGraph, { id, note } = {}) {
    const base = normalize(baseGraph), target = normalize(targetGraph), { ripple, main, ch } = scopeOf(base, target);
    const shown = ch.items.filter(x => !x.minor), pick = (kind, mark) => shown.filter(x => x.kind === kind && x.mark === mark);
    const out = [`# Rebuild${id ? ' ' + id : ''}: ${target.name}`];
    if (note) out.push('', 'From the person: ' + note);
    out.push('', 'The graph was edited. Change the code to match these edits and nothing else.');
    const section = (title, parts, gap = '\n\n') => { if (parts.length) out.push('', '## ' + title, '', parts.join(gap)); };

    section('Functions to add', pick('function', 'added').map(x => functionText(base, target, x)));
    section('Functions to change', pick('function', 'changed').map(x => functionText(base, target, x)));
    section('Functions to remove', pick('function', 'removed').map(x => { const n = nodeOf(base, x.id); return `- \`${x.name}\` in \`${[...new Set(fnFiles(base, n))].join('`, `')}\` (node id \`${n.id}\`)`; }), '\n');
    section('Types and classes', shown.filter(x => ['type', 'class', 'module'].includes(x.kind)).map(x => typeText(base, target, x)), '\n');
    section('Connections', shown.filter(x => x.kind === 'call' || x.kind === 'arrow').map(x => connectionText(base, target, x)), '\n');

    // functions whose connections change but that aren't written out above
    const written = new Set(shown.filter(x => x.kind === 'function').map(x => x.id)), touched = new Set();
    for (const x of ch.items) if (x.kind === 'call' || x.kind === 'arrow') for (const c of [x.now, x.old]) if (c) { touched.add(c.from); if (x.kind === 'arrow') touched.add(c.to); }
    section('Functions whose connections change', [...touched].filter(i => !written.has(i)).map(i => nodeOf(target, i)).filter(Boolean).map(n => [
      `### \`${label(target, n)}\``, `node id \`${n.id}\`, file \`${[...new Set(fnFiles(target, n))].join('`, `')}\``,
      ...n.methods.flatMap(m => [`Signature: \`${signature(target, n, m)}\``, ...outlineBlock(target, n, m), callList(target, n, m)])].join('\n')));

    // where else the edits can reach
    const where = new Map();
    for (const g of [target, base]) {
      for (const n of g.nodes) { const l = label(g, n); if (ripple.has(l) && !main.has(l) && !where.has(l) && (g === target || nodeOf(target, n.id))) where.set(l, [...new Set(fnFiles(g, n))]); }
    }
    if (where.size) out.push('', 'May also need edits, only where the changes above force it:', ...[...where].map(([l, f]) => `- \`${l}\` in \`${f.join('`, `')}\``));
    out.push('', '## Rules', '', '- Everything else stays byte for byte as it is: no reformatting, no unrelated fixes.',
      '- Where functions in the code carry `# node <id>` comments, keep them, and give each new function one with its node id.');
    return out.join('\n') + '\n';
  }

  Object.assign(CG, { changeBase, changes, withGhosts, ghostWires, markScene, recall, putBack, changeText, changeScope });
})(typeof module !== 'undefined' ? require('./views.js') : CG);
if (typeof module !== 'undefined') module.exports = require('./core.js');
