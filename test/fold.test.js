// Collapsed function cards: geometry, box membership, merged call wires and closing the gaps.
const test = require('node:test'), assert = require('node:assert');
require('../languages/index.js');
const CG = require('../views.js');

const meth = (id, k, calls = []) => ({ id: 'm' + k, inputs: [{ id: `${id}_i${k}`, name: 'x', type: 'int' }], outputs: [{ id: `${id}_o${k}`, name: 'y', type: 'int' }], calls, file: k % 2 ? 'b.jl' : 'a.jl' });
const fn = (id, count, x, y, calls = () => []) => ({ id, name: id, file: 'a.jl', methods: Array.from({ length: count }, (_, k) => meth(id, k, calls(k))), x, y });
const graph = (nodes, more = {}) => CG.normalize({ version: 2, language: 'julia', nodes, ...more });
const folded = (g, folds, view = 'default', o = {}) => CG.scene(g, view, { folds, ...o });
const all = (g, v) => new Map(g.nodes.map(n => [n.id, v]));
const full = (g, id) => CG.card(g, CG.nodeOf(g, id)).h, shut = (g, id) => CG.card(g, CG.nodeOf(g, id), undefined, true).h;

test('a folded card keeps every port, at the one row', () => {
  const g = graph([{ ...fn('a', 5, 0, 0), parent: 'c', description: 'd' }], { boxes: [{ id: 'c', kind: 'class', name: 'C', lang: 'julia', x: -20, y: -50, w: 400, h: 900 }] }), n = g.nodes[0];
  const open = CG.card(g, n), c = CG.card(g, n, n.methods, true), y = CG.HEAD + 14;
  assert.deepEqual([...c.port.keys()].sort(), [...open.port.keys()].sort());
  assert.ok(c.port.has('self') && c.port.has('self:m4'));
  assert.deepEqual(c.port.get('self:m4'), { x: 0, y }); assert.deepEqual(c.port.get('calls:m2'), { x: 0, y }); assert.deepEqual(c.port.get('a_o3'), { x: CG.NODE_W, y }); assert.deepEqual(c.port.get('fn'), open.port.get('fn'));
  assert.deepEqual(c.rows, [{ kind: 'folded', ms: n.methods, y: CG.HEAD }]);
  assert.equal(c.folded, true); assert.equal(c.desc, CG.HEAD + CG.ROW + 4); assert.equal(c.h, CG.HEAD + CG.ROW + 46);
});

test('the height first drawn folds from four methods', () => {
  const g = graph([fn('a', CG.MANY - 1, 0, 0), fn('b', CG.MANY, 400, 0)]);
  assert.equal(CG.MANY, 4); assert.equal(CG.shownH(g, g.nodes[0]), full(g, 'a')); assert.equal(CG.shownH(g, g.nodes[1]), shut(g, 'b'));
});

test('box membership does not depend on folding', () => {
  const g = graph([fn('a', 6, 20, 40)], { boxes: [{ id: 'b', kind: 'group', name: 'B', x: 0, y: 0, w: 340, h: 200 }] }), n = g.nodes[0];
  assert.ok(full(g, 'a') > 400); assert.deepEqual(CG.anchorOf(g, n), { w: CG.NODE_W, h: shut(g, 'a') }); assert.equal(n.parent, 'b');
  assert.equal(CG.sizeOf(g, n).h, full(g, 'a'));
  const one = graph([fn('s', 1, 0, 0)]); assert.deepEqual(CG.anchorOf(one, one.nodes[0]), CG.sizeOf(one, one.nodes[0]));
  assert.deepEqual(CG.anchorOf(g, g.boxes[0]), { w: 340, h: 200 });
});

const sample = () => graph([fn('t', 1, 0, 0), fn('two', 2, 400, 0), fn('many', 4, 800, 0, () => [{ node: 't' }])], { edges: [{ id: 'e1', from: { node: 't', port: 't_o0' }, to: { node: 'many', port: 'many_i3' } }] });
const cardOf = (s, id) => s.cards.find(c => c.id === id);

test('default, focus and flow fold by the number of methods or the choice made', () => {
  const g = sample();
  for (const view of ['default', 'focus', 'flow']) {
    const s = folded(g, new Map(), view, { focus: 'many' }), c = cardOf(s, 'many');
    assert.ok(c.geo.folded, view); assert.equal(c.h, shut(g, 'many')); assert.equal(c.can, true);
    assert.ok(!cardOf(folded(g, all(g, false), view, { focus: 'many' }), 'many').geo.folded);
  }
  const s = folded(g, new Map());
  assert.ok(!cardOf(s, 'two').geo.folded); assert.equal(cardOf(s, 'two').can, true); assert.ok(!('can' in cardOf(s, 't')));
  assert.ok(cardOf(folded(g, new Map([['two', true]])), 'two').geo.folded);
});

test('the file view folds by the methods in that file', () => {
  const g = sample(), s = folded(g, new Map(), 'file'), parts = s.cards.filter(c => c.id === 'many');
  assert.equal(parts.length, 2); parts.forEach(c => { assert.equal(c.ms.length, 2); assert.ok(!c.geo.folded); assert.equal(c.can, true); });
  folded(g, all(g, true), 'file').cards.filter(c => c.id === 'many').forEach(c => assert.ok(c.geo.folded));
});

test('compare never folds, and no folds means nothing folds', () => {
  const g = sample();
  for (const s of [folded(g, all(g, true), 'compare'), CG.scene(g, 'default')]) { const c = cardOf(s, 'many'); assert.ok(!c.geo.folded); assert.ok(!c.can); }
});

test('unfolded scenes are the same with and without a choice map, apart from can', () => {
  const g = sample(), bare = s => JSON.stringify({ ...s, cards: s.cards.map(({ can, geo, ...c }) => ({ ...c, geo: geo && { ...geo, port: [...geo.port] } })) });
  for (const view of ['default', 'file', 'focus', 'flow']) assert.equal(bare(folded(g, all(g, false), view, { focus: 'many' })), bare(CG.scene(g, view, { focus: 'many' })), view);
});

test('calls from one folded card to the same function are one wire', () => {
  const g = sample(), calls = s => s.wires.filter(w => w.kind === 'call');
  assert.equal(calls(CG.scene(g, 'default')).length, 4);
  let w = calls(folded(g, new Map()));
  assert.equal(w.length, 1); assert.equal(w[0].id, null); assert.ok(!w[0].uncertain);
  g.nodes[2].methods.forEach((m, k) => { if (k) m.calls[0].uncertain = true; }); assert.ok(!calls(folded(g, new Map()))[0].uncertain);
  g.nodes[2].methods[0].calls[0].uncertain = true; assert.equal(calls(folded(g, new Map()))[0].uncertain, true);
  g.nodes[2].methods.forEach((m, k) => { if (k) m.calls = []; });
  w = calls(folded(g, new Map())); assert.equal(w[0].id, 'call:many:m0:t');
});

// Laid out as an import does it at full height: stacks 16 apart, in a class box and beside it, then a row and the types underneath.
function packed() {
  const g = graph([fn('a', 8, 25, 44), fn('b', 1, 25, 0), fn('c', 6, 400, 0), fn('d', 2, 400, 0), fn('e', 1, 400, 0), fn('f', 1, 0, 0), fn('h', 5, 800, 0), fn('i', 1, 800, 0)], { types: [{ id: 'ty', name: 'Ty', kind: 'record', x: 400, y: 0 }], boxes: [{ id: 'k', kind: 'class', name: 'K', x: 0, y: 0, w: 340, h: 100 }] });
  const N = id => CG.nodeOf(g, id), stack = (y, ...ids) => ids.reduce((y, id) => { N(id).y = y; return y + full(g, id) + 16; }, y) - 16;
  const bk = stack(44, 'a', 'b'); g.boxes[0].h = bk + 26; const bottom = Math.max(g.boxes[0].h, stack(0, 'c', 'd', 'e'), stack(0, 'h', 'i'));
  N('f').y = bottom + 40; g.types[0].y = bottom + 40; CG.reparent(g); return g;
}
const rects = (g, folds) => { const s = CG.scene(g, 'default', { folds }); return s.cards.map(c => ({ id: c.id, x: c.x, y: c.y, w: c.w, h: c.h })); };
const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const state = g => JSON.stringify([g.nodes.map(n => [n.x, n.y]), g.types.map(t => [t.x, t.y]), g.boxes.map(b => [b.x, b.y, b.w, b.h])]);

test('closing gaps moves cards up, and twice is the same as once', () => {
  const g = packed(), folds = new Map(), N = id => CG.nodeOf(g, id), before = { boxes: g.boxes[0].h, f: N('f').y };
  assert.equal(CG.closeGaps(g, folds), true);
  assert.equal(N('b').y, N('a').y + shut(g, 'a') + 16); assert.equal(N('d').y, N('c').y + shut(g, 'c') + 16);
  assert.ok(g.boxes[0].h < before.boxes); assert.ok(N('f').y < before.f);
  const once = state(g); assert.equal(CG.closeGaps(g, folds), false); assert.equal(state(g), once);
});

test('closing gaps makes no new overlap and keeps every box membership', () => {
  for (const folds of [new Map(), new Map([['a', false]]), new Map([['c', false], ['d', true]])]) {
    const g = packed(), was = rects(g, folds), parents = g.nodes.map(n => n.parent);
    CG.closeGaps(g, folds); const now = rects(g, folds);
    for (let i = 0; i < now.length; i++) for (let j = i + 1; j < now.length; j++) if (!hit(was[i], was[j])) assert.ok(!hit(now[i], now[j]), `${now[i].id} and ${now[j].id}`);
    CG.reparent(g); assert.deepEqual(g.nodes.map(n => n.parent), parents); assert.ok(parents.includes('k'));
  }
});

test('nothing moves when nothing is folded', () => {
  const g = packed(), was = state(g);
  assert.equal(CG.closeGaps(g, all(g, false)), false); assert.equal(CG.closeGaps(g, null), false); assert.equal(state(g), was);
});

test('a type inside a box is not run into', () => {
  const g = graph([fn('a', 8, 20, 50), fn('b', 1, 20, 0)], { types: [{ id: 'ty', name: 'Ty', kind: 'record', x: 20, y: 0 }], boxes: [{ id: 'k', kind: 'group', name: 'K', x: 0, y: 0, w: 340, h: 2000 }] });
  g.types[0].y = 50 + shut(g, 'a') + 60; g.nodes[1].y = 50 + full(g, 'a') + 16; CG.reparent(g);
  CG.closeGaps(g, new Map()); const r = rects(g, new Map()); assert.ok(!hit(r.find(c => c.id === 'b'), r.find(c => c.id === 'ty')));
});
