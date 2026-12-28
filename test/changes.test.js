// Rebuild: what counts as a change, how it is drawn, undone and described.
const test = require('node:test'), assert = require('node:assert');
require('../languages/index.js');
const CG = require('../changes.js');

const port = (id, name, type = 'int') => ({ id, name, type });
const fn = (id, x, y, more = {}) => ({ id, name: id, description: 'Does ' + id, file: 'a.py', inputs: [port(id + '_i', 'x'), port(id + '_j', 'y')], outputs: [port(id + '_o', 'out')], x, y, ...more });
const edge = (id, a, b, slot = 'i') => ({ id, from: { node: a, port: a + '_o' }, to: { node: b, port: b + '_' + slot } });
const callStep = (t, more = {}) => ({ id: 's_' + t, kind: 'call', call: t, args: { x: 'x', y: 'y' }, out: 'r_' + t, ...more });
// a, b feed c; main calls a and b; K is a class with one method; other sits beside everything.
function sample() {
  return CG.normalize({ version: 2, name: 'S', language: 'python',
    types: [{ id: 't_s', name: 'Spec', fields: [{ name: 'v', type: 'int' }], x: 0, y: 900 }],
    boxes: [{ id: 'k', kind: 'class', name: 'K', file: 'k.py', x: 1200, y: 0, w: 500, h: 600 }, { id: 'g1', kind: 'group', name: 'G', x: -40, y: -40, w: 900, h: 700 }],
    nodes: [fn('a', 0, 0), fn('b', 0, 300), fn('c', 400, 0), fn('main', 800, 0, { calls: ['a', 'b'], outline: [callStep('a'), { id: 's9', text: 'keep it' }, callStep('b')] }),
      fn('meth', 1225, 50, { file: '' }), fn('other', 2000, 0, { inputs: [port('other_i', 'x', 'Spec')], calls: ['meth'] })],
    edges: [edge('e1', 'a', 'c'), edge('e2', 'b', 'c', 'j'), edge('e3', 'c', 'main')] });
}
const freeze = (t, seen = new Set()) => { if (t && typeof t === 'object' && !seen.has(t)) { seen.add(t); Object.values(t).forEach(v => freeze(v, seen)); Object.freeze(t); } return t; };
const setup = (edit = () => {}, base = sample()) => { const g = CG.clone(base); edit(g); return { base, g, ix: CG.changeBase(base), ch: CG.changes(CG.changeBase(base), g) }; };
const node = (g, id) => CG.nodeOf(g, id);
const brief = ch => ch.items.map(x => `${x.mark} ${x.kind} ${x.name}${x.was ? ' was ' + x.was : ''}${x.what.length ? ' [' + x.what.join(', ') + ']' : ''}${x.minor ? ' (minor)' : ''}`).sort();
const remove = (g, id) => { g.nodes = g.nodes.filter(n => n.id !== id); CG.prune(g); };

test('nothing, moving, status and ids are not changes', () => {
  const { ch } = setup(g => {
    node(g, 'a').x += 40; g.boxes[1].x += 10; g.boxes[1].name = 'renamed group'; g.boxes[0].w += 50; g.types[0].x = 7;
    node(g, 'main').methods[0].status = 'tested'; node(g, 'main').methods[0].outline[0].id = 'zz'; node(g, 'c').exported = true;
    node(g, 'main').methods[0].calls[0].uncertain = true; g.edges[0].id = 'new_edge'; node(g, 'c').methods[0].outputs[0].type = 'Int64';
  });
  assert.deepEqual(brief(ch), []); assert.equal(ch.count, 0); assert.equal(ch.marks.size, 0);
});

test('functions: added, renamed, ports, file, class by moving, methods', () => {
  let r = setup(g => { g.nodes.push(CG.newNode({ id: 'n', name: 'fresh', file: 'a.py' })); });
  assert.deepEqual(brief(r.ch), ['added function fresh']); assert.equal(r.ch.marks.get('n'), 'added');
  r = setup(g => { const a = node(g, 'a'); a.name = 'a2'; a.methods[0].inputs[0].type = 'float'; a.methods[0].errors = ['ValueError']; a.file = 'z.py'; });
  assert.deepEqual(brief(r.ch), ['changed function a2 [renamed from a, inputs, errors, file]']);
  r = setup(g => { const a = node(g, 'a'); a.x = 1500; a.y = 400; CG.reparent(g); });
  assert.deepEqual(brief(r.ch), ['changed function K.a [class, file]']);
  r = setup(g => { node(g, 'a').methods.push(CG.newMethod({ id: 'm2' })); }); assert.deepEqual(brief(r.ch), ['changed function a [new method]']);
  r = setup(g => { node(g, 'meth').file = 'ignored.py'; }); assert.deepEqual(brief(r.ch), []);       // a Python method follows its class
});

test('types and boxes', () => {
  let r = setup(g => { g.types[0].fields.push({ name: 'w', type: 'float', default: '' }); g.boxes[0].name = 'K2'; });
  assert.deepEqual(brief(r.ch), ['changed class K2 [renamed from K]', 'changed type Spec [fields]']);
  r = setup(g => { g.types = []; g.types.push(CG.newType({ id: 't2', name: 'T2', x: 0, y: 0 })); });
  assert.deepEqual(brief(r.ch), ['added type T2', 'removed type Spec']);
  r = setup(g => { g.boxes.push(CG.newBox({ id: 'm', kind: 'module', name: 'Mod', x: 3000, y: 0 })); g.boxes = g.boxes.filter(b => b.id !== 'g1'); });
  assert.deepEqual(brief(r.ch), ['added module Mod']);
});

test('arrows: added, removed, reconnected at either end', () => {
  let r = setup(g => { g.edges = g.edges.filter(e => e.id !== 'e2'); });
  assert.deepEqual(brief(r.ch), ['removed arrow b.out → c.y']); assert.equal(r.ch.items[0].id, 'old:e2'); assert.equal(r.ch.items[0].oldId, 'old:e2'); assert.equal(r.ch.ghosts.arrows.length, 1);
  r = setup(g => { g.edges.push(edge('e9', 'other', 'main', 'j')); });
  assert.deepEqual(brief(r.ch), ['added arrow other.out → main.y']); assert.equal(r.ch.marks.get('e9'), 'added');
  r = setup(g => { g.edges[0] = edge('e9', 'other', 'c'); });                 // another source into the same input
  assert.deepEqual(brief(r.ch), ['moved arrow other.out → c.x was a.out']);
  assert.equal(r.ch.items[0].id, 'e9'); assert.equal(r.ch.items[0].oldId, 'old:e1'); assert.equal(r.ch.ghosts.arrows[0].id, 'old:e1'); assert.equal(r.ch.count, 1);
  r = setup(g => { g.edges[2] = edge('e9', 'c', 'other'); });                 // the same source to another input
  assert.deepEqual(brief(r.ch), ['moved arrow c.out → other.x was main.x']);
});

test('calls: added, removed, reconnected; outline that only follows is minor', () => {
  let r = setup(g => { node(g, 'a').methods[0].calls.push({ node: 'b' }); });
  assert.deepEqual(brief(r.ch), ['added call a calls b']); assert.equal(r.ch.items[0].id, 'call:a:m1:b'); assert.equal(r.ch.marks.get('call:a:m1:b'), 'added');
  r = setup(g => { assert.equal(CG.recall(g, 'main', 'm1', 'a', 'c'), null); });
  assert.deepEqual(brief(r.ch), ['changed function main [outline] (minor)', 'moved call main calls c was a']); assert.equal(r.ch.count, 1);
  assert.equal(r.ch.items.find(x => x.kind === 'call').oldId, 'old:call:main:m1:a'); assert.deepEqual(r.ch.ghosts.calls, [{ id: 'old:call:main:m1:a', from: 'main', m: 'm1', to: 'a' }]);
  r = setup(g => { CG.recall(g, 'main', 'm1', 'a', 'c'); node(g, 'main').methods[0].outline[1].text = 'something else'; });
  assert.ok(!r.ch.items.find(x => x.kind === 'function').minor, 'an edit of its own keeps it listed');
  r = setup(g => { CG.OPS.remove_call(g, { function: 'main', call: 'a' }); });
  assert.deepEqual(brief(r.ch), ['changed function main [outline] (minor)', 'removed call main calls a']);
});

test('a removed function hides its connections but keeps their ghosts', () => {
  const { ch, base, g } = setup(g => remove(g, 'a'));
  assert.deepEqual(brief(ch), ['changed function main [outline] (minor)', 'removed arrow a.out → c.x (minor)', 'removed call main calls a (minor)', 'removed function a']);
  assert.equal(ch.count, 1); assert.equal(ch.ghosts.nodes[0], base.nodes[0]); assert.equal(ch.ghosts.arrows.length, 1); assert.equal(ch.ghosts.calls.length, 1); assert.equal(ch.marks.get('a'), 'removed');
  const u = CG.withGhosts(g, ch);
  assert.notEqual(u, g); assert.equal(u.nodes.length, g.nodes.length + 1); assert.equal(u.nodes[0], g.nodes[0]); assert.equal(u.nodes.at(-1), base.nodes[0]); assert.equal(u.edges, g.edges);
});

test('withGhosts gives the graph itself when nothing is removed', () => {
  const { ch, g } = setup(g => { g.edges = []; });
  assert.equal(CG.withGhosts(g, ch), g);
});

const draw = (g, ch, base, view, o) => { const scene = CG.scene(CG.withGhosts(g, ch), view, o); CG.markScene(scene, ch); return { scene, ghosts: CG.ghostWires(scene, view, ch, base) }; };

test('ghost wires run where the old wires ran, in every view', () => {
  const base = sample();
  const edited = g => { g.edges = g.edges.filter(e => e.id === 'e2'); node(g, 'main').methods[0].calls = []; node(g, 'other').methods[0].calls = []; };
  const { ch, g } = setup(edited, base);
  for (const [view, o] of [['default'], ['file'], ['file', { toggled: new Set(['python:a.py']) }], ['focus', { focus: 'main' }], ['flow'], ['call']]) {
    const was = CG.scene(base, view, o), { ghosts, scene } = draw(g, ch, base, view, o);
    if (view === 'call' || view === 'flow') {
      // these views lay out by the live connections, so only compare what each ghost runs between
      const at = new Map(scene.cards.map(c => [c.id, c]));
      for (const w of ghosts) { const [from, to] = w.ends, A = at.get(from), B = at.get(to); assert.equal(w.a.x, A.x + A.w, view); assert.equal(w.b.x, B.x, view); assert.ok(w.ghost); }
      continue;
    }
    const strip = w => ({ kind: w.kind, a: w.a, b: w.b });
    if (view !== 'focus') assert.ok(ghosts.length, view + ' has ghosts');
    for (const w of ghosts) assert.ok(was.wires.some(v => JSON.stringify(strip(v)) === JSON.stringify(strip(w))), `${view}: ${w.id} ${JSON.stringify(strip(w))}`);
    for (const w of ghosts) { assert.ok(w.ghost && w.id.startsWith('old:') && w.key); assert.equal(w.ends.length, 2); }
    const gone = was.wires.filter(v => v.kind !== 'sub' && !scene.wires.some(w => JSON.stringify(strip(w)) === JSON.stringify(strip(v))));
    if (view !== 'focus') assert.ok(gone.every(v => ghosts.some(w => JSON.stringify(strip(w)) === JSON.stringify(strip(v)))), view + ': every old wire is there');
  }
  const d = draw(g, ch, base, 'default').ghosts.find(w => w.id === 'old:e1');
  assert.equal(d.type, 'int'); assert.equal(d.e.id, 'e1'); assert.equal(d.kind, 'data');
  assert.deepEqual(draw(g, ch, base, 'call').ghosts.map(w => [w.ends, w.arrow]).sort(), [[['main', 'a'], true], [['main', 'b'], true], [['other', 'meth'], true]]);
  assert.deepEqual(CG.ghostWires(CG.scene(g, 'type'), 'type', ch, base), []);
  // focus lays out by the live connections: the old wire shows when both its ends are still neighbours
  const f = setup(g => { g.nodes.find(n => n.id === 'c').methods[0].calls.push({ node: 'a' }); g.edges = g.edges.filter(e => e.id !== 'e1'); }, base);
  const near = draw(f.g, f.ch, base, 'focus', { focus: 'c' });
  assert.deepEqual(near.ghosts.map(w => w.id), ['old:e1']);
  assert.ok(CG.scene(base, 'focus', { focus: 'c' }).wires.some(w => w.id === 'e1'));
});

test('focus gives the other end of an old call a card, from the caller and from the callee', () => {
  const look = (r, focus) => draw(r.g, r.ch, r.base, 'focus', { focus, near: r.ch.ghosts.calls.map(c => [c.to, c.from]) });
  const moved = setup(g => { CG.recall(g, 'main', 'm1', 'a', 'meth'); });
  const removed = setup(g => { CG.OPS.remove_call(g, { function: 'main', call: 'a' }); });
  for (const [what, r] of [['reconnected', moved], ['removed', removed]]) for (const focus of ['main', 'a']) {
    const { scene, ghosts } = look(r, focus), where = `${what}, focus on ${focus}`;
    assert.ok(scene.cards.some(c => c.id === (focus === 'main' ? 'a' : 'main')), where + ': the old neighbour has a card');
    assert.equal(ghosts.filter(w => w.id === 'old:call:main:m1:a').length, 1, where);
    assert.ok(!scene.wires.some(w => w.id === 'call:main:m1:a'), where + ': no live wire for the old call');
  }
  assert.ok(look(moved, 'main').scene.cards.some(c => c.id === 'meth'), 'the new neighbour still shows');
  assert.ok(!CG.scene(moved.g, 'focus', { focus: 'main' }).cards.some(c => c.id === 'a'), 'without near, as before');
  const odd = CG.scene(moved.g, 'focus', { focus: 'main', near: [['main', 'main'], ['gone', 'main'], ['main', 'gone']] });
  assert.deepEqual(odd.cards.map(c => c.id), CG.scene(moved.g, 'focus', { focus: 'main' }).cards.map(c => c.id));
});

test('ghost wires: a port that is gone, a removed function, a closed file holding both ends', () => {
  const base = sample();
  let { ch, g } = setup(g => { node(g, 'c').methods[0].inputs.shift(); CG.prune(g); }, base);
  let { ghosts, scene } = draw(g, ch, base, 'default');
  const c = scene.cards.find(x => x.id === 'c'), slot = c.geo.port.get('c_j');
  assert.deepEqual(ghosts[0].b, { x: c.x + slot.x, y: c.y + slot.y }, 'same row, clamped');
  ({ ch, g } = setup(g => remove(g, 'a'), base));
  ({ ghosts, scene } = draw(g, ch, base, 'default'));
  assert.equal(scene.cards.find(x => x.id === 'a').ghost, true); assert.equal(ghosts.length, 2);
  ({ scene, ghosts } = draw(g, ch, base, 'file', { toggled: new Set(['python:a.py']) }));
  assert.deepEqual(ghosts, [], 'both ends on one closed file card');
});

test('markScene marks new and changed cards, new wires, and ghost boxes', () => {
  const base = sample();
  const { ch, g } = setup(g => { g.edges[0] = edge('e9', 'other', 'c'); node(g, 'a').description = 'x'; CG.recall(g, 'main', 'm1', 'b', 'c'); g.boxes = g.boxes.filter(b => b.id !== 'k'); CG.reparent(g); }, base);
  for (const view of ['default', 'file', 'call', 'focus']) {
    const { scene } = draw(g, ch, base, view, { focus: 'main' }), fresh = scene.wires.filter(w => w.mark === 'added');
    assert.ok(fresh.length >= 1, view);
    if (view === 'call') assert.deepEqual(fresh.map(w => w.ends), [['main', 'c']]);
  }
  const { scene } = draw(g, ch, base, 'default');
  assert.equal(scene.cards.find(x => x.id === 'a').mark, 'changed');
  const k = scene.boxes.find(b => b.id === 'k'); assert.equal(k.ghost, true); assert.equal(k.edit, false);
  assert.deepEqual(scene.wires.filter(w => w.mark).map(w => w.id).sort(), ['call:main:m1:c', 'e9']);
});

test('recall replaces in place, keeps the arguments that fit, and says why not', () => {
  const g = sample(); node(g, 'c').methods[0].inputs[1].name = 'z';
  const m = () => node(g, 'main').methods[0];
  assert.equal(CG.recall(g, 'main', 'm1', 'a', 'b'), 'That call is already listed');
  assert.ok(CG.recall(g, 'main', 'm1', 'c', 'other')); assert.ok(CG.recall(g, 'main', 'm1', 'a', 'gone'));
  assert.equal(CG.recall(g, 'main', 'm1', 'a', 'c'), null);
  assert.deepEqual(m().calls.map(c => c.node), ['c', 'b']);
  assert.equal(m().outline[0].call, 'c'); assert.equal(m().outline[0].args.x, 'x'); assert.ok(!('y' in m().outline[0].args), 'c has no y'); assert.equal(m().outline[0].out, 'r_a');
});

test('putBack undoes one item and keeps the rest', () => {
  const base = sample(), { g, ix } = setup(g => { node(g, 'b').description = 'new'; remove(g, 'a'); node(g, 'c').x += 30; }, base);
  const pick = (mark, kind) => CG.changes(ix, g).items.find(x => x.mark === mark && x.kind === kind);
  assert.equal(CG.putBack(g, ix, pick('removed', 'function')), true);
  assert.deepEqual(brief(CG.changes(ix, g)), ['changed function b [description]']);
  assert.equal(node(g, 'c').x, 430); assert.deepEqual(node(g, 'main').methods[0].outline.map(s => s.call), ['a', '', 'b']);
  const item = pick('changed', 'function');
  assert.equal(CG.putBack(g, ix, item), true); assert.equal(CG.putBack(g, ix, item), false); assert.equal(CG.changes(ix, g).count, 0);
});

test('putBack of a description leaves a reconnected call alone', () => {
  const { g, ix } = setup(g => { node(g, 'main').description = 'new'; CG.recall(g, 'main', 'm1', 'a', 'c'); node(g, 'main').methods[0].outline[1].text = 'edited'; });
  CG.putBack(g, ix, CG.changes(ix, g).items.find(x => x.kind === 'function'));
  assert.deepEqual(node(g, 'main').methods[0].calls.map(c => c.node), ['c', 'b']);
  assert.deepEqual(brief(CG.changes(ix, g)), ['changed function main [outline] (minor)', 'moved call main calls c was a']);
  CG.putBack(g, ix, CG.changes(ix, g).items.find(x => x.kind === 'call'));
  assert.deepEqual(brief(CG.changes(ix, g)), []);
});

test('putBack after a port was deleted and made again', () => {
  const { g, ix } = setup(g => { node(g, 'c').methods[0].inputs[0].id = 'again'; CG.prune(g); });
  CG.putBack(g, ix, CG.changes(ix, g).items[0]);
  assert.deepEqual(brief(CG.changes(ix, g)), []);
});

// ---------- random edits ----------
function random(seed, lang) {
  let s = seed; const rnd = n => (s = (s * 48271) % 2147483647) % n, one = l => l[rnd(l.length)];
  const ext = lang === 'julia' ? '.jl' : '.py', names = 'f0 f1 f2 f3 f4 f5 f6 f7 f8 f9 f10 f11 m0 m1'.split(' ');
  const nodes = names.map((id, i) => fn(id, i < 12 ? (i % 4) * 400 : 2025, i < 12 ? Math.floor(i / 4) * 450 : 50 + (i - 12) * 300, { file: i < 12 ? one(['a', 'b']) + ext : '' }));
  for (const n of nodes) {
    const to = [...new Set([one(names), one(names)])].filter(t => t !== n.id && rnd(2));
    n.calls = to; n.outline = [...to.map((t, i) => ({ id: n.id + 's' + i, kind: 'call', call: t, args: { x: 'x' }, out: 'r' + i })), { id: n.id + 't', text: 'finish' }];
    if (rnd(3) === 0) n.outline = [{ id: n.id + 'f', kind: 'for', text: 'v in x', body: n.outline }];
  }
  const edges = []; for (let i = 0; i < 12; i++) { const a = rnd(11), b = a + 1 + rnd(11 - a), slot = one(['i', 'j']); if (!edges.some(e => e.to.node === 'f' + b && e.to.port.endsWith(slot))) edges.push(edge('e' + i, 'f' + a, 'f' + b, slot)); }
  const g = CG.normalize({ version: 2, language: lang, nodes, edges,
    types: [{ id: 't1', name: 'Spec', fields: [{ name: 'v', type: 'int' }], x: 0, y: 2000 }, { id: 't2', kind: 'abstract', name: 'Shape', x: 400, y: 2000 }],
    boxes: [{ id: 'k', kind: 'class', name: 'K', file: 'k' + ext, x: 2000, y: 0, w: 400, h: 700 }, ...(lang === 'julia' ? [{ id: 'mo', kind: 'module', name: 'Mod', x: -50, y: -60, w: 760, h: 430 }] : []), { id: 'gr', kind: 'group', name: 'G', x: 750, y: -60, w: 700, h: 430 }] });
  return { g, rnd, one, ext };
}
function mutate({ g, rnd, one, ext }, step) {
  const n = () => one(g.nodes), m = () => one(n().methods), uid = 'x' + step;
  const acts = [
    () => { const t = n(); CG.OPS.add_function(g, { id: uid, name: uid, file: 'a' + ext, inputs: [port(uid + '_i', 'x'), port(uid + '_j', 'y')], outputs: [port(uid + '_o', 'out')] }); if (rnd(2)) CG.recall(g, t.id, t.methods[0].id, t.methods[0].calls[0]?.node, uid); },
    () => remove(g, n().id), () => remove(g, n().id),
    () => { n().name = uid; }, () => { n().description = uid; }, () => { m().errors.push(uid); }, () => { n().async = !n().async; },
    () => { m().inputs.push(port(uid, uid)); }, () => { m().inputs.shift(); CG.prune(g); }, () => { m().outputs.pop(); CG.prune(g); }, () => { const p = m().inputs[0]; if (p) p.type = 'float'; },
    () => { m().outline.push(CG.newStep({ text: uid })); }, () => { m().outline.shift(); },
    () => { const t = n(), x = m(); if (!x.calls.some(c => c.node === t.id)) x.calls.push({ node: t.id }); },
    () => { const f = n(), x = f.methods[0], t = n(); if (!x.calls.some(c => c.node === t.id)) { x.calls.push({ node: t.id }); x.outline.push(CG.newStep({ kind: 'call', call: t.id })); } },
    () => { const f = n(), x = f.methods[0]; if (x.calls.length) CG.OPS.remove_call(g, { function: f.id, call: one(x.calls).node }); },
    () => { const x = m(); if (x.calls.length) x.calls.splice(rnd(x.calls.length), 1); },
    () => { const f = n(), x = f.methods[0]; if (x.calls.length) CG.recall(g, f.id, x.id, one(x.calls).node, n().id); },
    () => { const f = n(), x = f.methods[0]; if (x.calls.length) CG.recall(g, f.id, x.id, one(x.calls).node, n().id); },
    () => { g.edges.splice(rnd(g.edges.length || 1), 1); },
    () => { const e = one(g.edges), a = n(), o = a.methods[0].outputs[0]; if (e && o) e.from = { node: a.id, port: o.id }; },
    () => { const e = one(g.edges), a = n(), p = a.methods[0].inputs[rnd(2)]; if (e && p && !g.edges.some(x => x.to.port === p.id)) e.to = { node: a.id, port: p.id }; },
    () => { const a = n().methods[0].outputs[0], b = n(), p = b.methods[0].inputs[rnd(2)]; if (a && p && !g.edges.some(x => x.to.port === p.id)) g.edges.push({ id: uid, from: { node: a.id.slice(0, -2), port: a.id }, to: { node: b.id, port: p.id } }); },
    () => { const f = n(), k = one(g.boxes); if (k) { f.x = k.x + 20 + rnd(50); f.y = k.y + 40 + rnd(200); } },
    () => { const f = n(); f.x = 5000 + rnd(500); f.y = rnd(500); },
    () => { n().file = 'c' + ext; }, () => { m().file = 'd' + ext; }, () => { n().decorators = ['cache']; },
    () => { n().methods.push(CG.newMethod({ id: uid, inputs: [port(uid + 'i', 'z')], calls: [n().id] })); }, () => { const f = n(); if (f.methods.length > 1) { f.methods.pop(); CG.prune(g); } },
    () => { g.types.push(CG.newType({ id: uid, name: 'T' + step, x: 800, y: 2000 })); }, () => { g.types.shift(); }, () => { const t = one(g.types); if (t) t.name = 'R' + step; },
    () => { g.boxes = g.boxes.filter(b => b.id !== one(g.boxes).id); }, () => { const b = one(g.boxes); if (b) b.name = 'B' + step; },
    () => { const b = one(g.boxes); if (b) { b.w = 200 + rnd(800); b.h = 150 + rnd(700); } },
    () => { g.boxes.push(CG.newBox({ id: uid, kind: one(['class', 'module', 'group']), name: 'N' + step, x: rnd(1500), y: rnd(900), w: 500, h: 500 }, g.language)); },
  ];
  const i = rnd(acts.length); if (g.nodes.length) acts[i](); CG.reparent(g);
  return i;
}

test('putting back every item, in any order that applies, returns to no changes', () => {
  for (let seed = 1; seed <= 600; seed++) {
    const r = random(seed, seed % 2 ? 'python' : 'julia'), base = freeze(CG.clone(r.g)), ix = CG.changeBase(base), done = [];
    assert.deepEqual(brief(CG.changes(ix, r.g)), [], 'seed ' + seed);
    for (let k = 0, n = 1 + r.rnd(12); k < n; k++) done.push(mutate(r, k));
    const g = r.g;
    CG.changes(ix, g); freeze(CG.clone(g));
    for (let k = 0; ; k++) {
      const items = CG.changes(ix, g).items; if (!items.length) break;
      const start = r.rnd(items.length);
      const applied = items.some((_, i) => CG.putBack(g, ix, items[(start + i) % items.length]));
      assert.ok(applied && k < 200, `seed ${seed} (edits ${done}) is stuck at ${JSON.stringify(brief(CG.changes(ix, g)))}`);
    }
    assert.equal(g.nodes.length, base.nodes.length, 'seed ' + seed); assert.equal(g.edges.length, base.edges.length, 'seed ' + seed);
  }
});

test('the inputs are never changed, and drawing does not change them either', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = random(seed * 7, seed % 2 ? 'python' : 'julia'), base = freeze(CG.clone(r.g));
    for (let k = 0; k < 8; k++) mutate(r, k);
    const g = freeze(r.g), ix = freeze(CG.changeBase(base)), ch = CG.changes(ix, g);
    CG.withGhosts(g, ch);
    for (const view of ['default', 'file', 'focus', 'flow', 'call']) draw(g, ch, base, view, { focus: g.nodes[0]?.id });
    CG.changeText(base, g, { id: 'r' }); CG.changeScope(base, g);
  }
});

test('changeText says what to do', () => {
  const base = freeze(sample()), { g } = setup(g => {
    g.nodes.push(CG.newNode({ id: 'n_new', name: 'fresh', file: 'a.py', description: 'Brand new', methods: [{ id: 'm1', inputs: [port('p1', 'q', 'Float64')], outputs: [port('p2', 'r', 'str')], errors: ['ValueError'], tests: ['works'] }] }));
    node(g, 'c').methods[0].inputs[0].type = 'float'; remove(g, 'b'); CG.recall(g, 'main', 'm1', 'a', 'c'); g.edges = [edge('e9', 'other', 'c')];
    g.types[0].fields[0].type = 'float';
  }, base);
  const text = CG.changeText(base, g, { id: 'r_1', note: 'Careful' });
  for (const want of ['# Rebuild r_1', 'Careful', '## Functions to add', 'node id `n_new`, file `a.py`, python', 'fresh(q: float) -> (r: str)', 'ValueError', '- works', '## Functions to change',
    'c(x: int, y: int) -> (out: int)` → `c(x: float, y: int)', '## Functions to remove', '- `b` in `a.py`', '## Types and classes', 'Change record type `Spec` (fields)', '## Connections',
    '- `main` calls `c` instead of `a`', 'Reconnected arrow: `other.out → c.x` (int), it came from `a.out` before', '### `main`', 'Calls after the change: `c`', 'Outline:', 'byte for byte', '# node <id>']) assert.ok(text.includes(want), want + '\n' + text);
  assert.ok(!text.includes('—'));
  const none = CG.changeText(base, base, {});
  assert.ok(!none.includes('## Functions') && !none.includes('## Connections') && !none.includes('May also'));
  assert.equal(CG.changeText(CG.pack(base), CG.pack(g), { id: 'r_1', note: 'Careful' }), text, 'packed graphs work too');
});

test('changeScope: what changes and where it can reach', () => {
  const base = freeze(sample()), { g } = setup(g => { node(g, 'meth').name = 'meth2'; g.types[0].fields = []; g.edges = g.edges.filter(e => e.id !== 'e3'); }, base);
  const { main, ripple, files } = CG.changeScope(base, g);
  assert.deepEqual([...main].sort(), ['K.meth', 'K.meth2', 'Spec', 'c', 'main']);
  assert.ok(ripple.has('other'), 'calls the renamed function and uses the changed type');
  assert.deepEqual([...files].sort(), ['a.py', 'datatypes.py', 'k.py']);
  const gone = CG.changeScope(base, setup(g => remove(g, 'a'), base).g);
  assert.ok(gone.main.has('a') && gone.main.has('main') && gone.ripple.has('main'));
});

test('changes stays fast on a large graph', t => {
  const boxes = [...Array(40)].map((_, i) => ({ id: 'b' + i, kind: i % 2 ? 'class' : 'group', name: 'B' + i, x: (i % 8) * 2000, y: Math.floor(i / 8) * 2000, w: 1900, h: 1900 }));
  const nodes = [...Array(800)].map((_, i) => {
    const calls = [1, 7, 31].slice(0, i < 600 ? 3 : 2).map(k => 'f' + ((i + k) % 800));
    return fn('f' + i, (i % 32) * 400, Math.floor(i / 32) * 350, { calls, outline: calls.map((c, k) => ({ id: `s${i}_${k}`, kind: 'call', call: c, args: { x: 'x', y: 'y' }, out: 'r' })) });
  });
  const edges = [...Array(1200)].map((_, i) => edge('e' + i, 'f' + (i % 800), 'f' + ((i + 3 + Math.floor(i / 800)) % 800), i < 800 ? 'i' : 'j'));
  const base = CG.normalize({ version: 2, language: 'python', nodes, boxes, edges });
  assert.equal(base.nodes.reduce((a, n) => a + n.methods[0].calls.length, 0), 2200);
  const g = CG.clone(base);
  for (let i = 0; i < 40; i++) { node(g, 'f' + i * 3).description = 'edited'; const m = node(g, 'f' + (i * 5 + 1)).methods[0]; CG.recall(g, 'f' + (i * 5 + 1), 'm1', m.calls[0].node, 'f' + (i * 11 + 400)); }
  for (let i = 0; i < 10; i++) remove(g, 'f' + (500 + i));
  let t0 = performance.now(); const ix = CG.changeBase(base), built = performance.now() - t0;
  const time = f => { for (let i = 0; i < 5; i++) f(); const all = [...Array(15)].map(() => { const a = performance.now(); f(); return performance.now() - a; }).sort((a, b) => a - b); return all[7]; };
  const ms = time(() => CG.changes(ix, g)), ch = CG.changes(ix, g);
  const scene = CG.scene(CG.withGhosts(g, ch), 'default'), gw = time(() => { CG.markScene(scene, ch); CG.ghostWires(scene, 'default', ch, base); });
  const text = time(() => CG.changeText(base, g, {}));
  t0 = performance.now(); CG.putBack(g, ix, ch.items.find(x => x.mark === 'removed' && x.kind === 'function')); const back = performance.now() - t0;
  t.diagnostic(`changeBase ${built.toFixed(1)} ms, changes ${ms.toFixed(1)} ms (${ch.items.length} items), markScene + ghostWires ${gw.toFixed(1)} ms, changeText ${text.toFixed(1)} ms, putBack of a removed function ${back.toFixed(1)} ms`);
  assert.ok(ms < 60, `changes took ${ms.toFixed(1)} ms`);
});
