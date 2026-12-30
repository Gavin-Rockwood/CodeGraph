// The right-click menu: which items each kind of target gets, and where a new card goes beside another.
const test = require('node:test'), assert = require('node:assert');
require('../languages/index.js');
const CG = require('../views.js');

const fn = (id, calls = []) => ({ id, name: id, inputs: [{ id: id + '_i', name: 'x', type: 'int' }], outputs: [{ id: id + '_o', name: 'y', type: 'int' }], calls, x: 0, y: 0 });
const g = CG.normalize({ version: 2, name: 'S', language: 'python', nodes: [fn('a', ['b']), fn('b')], types: [{ id: 't', name: 'T', x: 0, y: 0 }],
  boxes: ['class', 'module', 'group'].map(k => ({ id: k, kind: k, name: k, x: 0, y: 0, w: 300, h: 200 })), edges: [{ id: 'e', from: { node: 'a', port: 'a_o' }, to: { node: 'b', port: 'b_i' } }] });
const menu = t => CG.menuFor(g, t), on = (id, more) => menu({ kind: 'thing', id, ...more });

test('a function offers focus, outline, duplicate and delete', () => {
  assert.deepEqual(on('a'), ['focus', 'outline', 'duplicate', 'delete', 'add']);
  assert.deepEqual(on('a', { readonly: true }), ['focus', 'outline', 'add']);
});

test('types, boxes and connections can be deleted, except in Compare', () => {
  for (const id of ['t', 'class', 'module', 'group', 'e', 'call:a:m1:b']) {
    assert.deepEqual(on(id), ['delete', 'add'], id);
    assert.deepEqual(on(id, { readonly: true }), ['add'], id);
  }
});

test('a multiple selection offers only what something in it allows', () => {
  const many = (ids, more) => menu({ kind: 'thing', id: ids[0], ids, ...more });
  assert.deepEqual(many(['a', 't']), ['group', 'duplicate', 'delete', 'add']);
  assert.deepEqual(many(['t', 'group']), ['group', 'delete', 'add']);
  assert.deepEqual(many(['python:x.py', 'g_1']), ['group', 'add']);
  assert.deepEqual(many(['a', 'b'], { readonly: true }), ['add']);
});

test('tab groups, tab items, the empty canvas and things that are not in the graph', () => {
  assert.deepEqual(menu({ kind: 'tabGroup', id: 'g_1' }), ['ungroup', 'add']);
  assert.deepEqual(menu({ kind: 'item', id: 'python:x.py' }), ['add']);
  assert.deepEqual(menu({ kind: 'canvas' }), ['add', 'fit']);
  for (const t of [{ kind: 'thing', id: 'a', ghost: true }, { kind: 'thing', id: 'removed' }, { kind: 'thing', id: 'call:b:m1:a' }]) assert.deepEqual(menu(t), ['add', 'fit'], JSON.stringify(t));
});

const card = (x, y, w, h) => ({ x, y, w, h }), meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('a free spot is the place itself when nothing is there', () => {
  assert.deepEqual(CG.freeSpot({ cards: [] }, 10, 20, 100, 50), { x: 10, y: 20 });
  assert.deepEqual(CG.freeSpot({ cards: [card(500, 500, 100, 100)] }, 10, 20, 100, 50), { x: 10, y: 20 });
});

test('a free spot moves right or down, whichever is nearer, past every card in the way', () => {
  const s = { cards: [card(0, 0, 100, 1000)] }, p = CG.freeSpot(s, 0, 0, 100, 50);
  assert.ok(p.x > 100 && p.x <= 130 && p.y === 0, JSON.stringify(p));
  const q = CG.freeSpot({ cards: [card(0, 0, 1000, 60), card(0, 80, 1000, 60)] }, 0, 0, 100, 50);
  assert.ok(q.x === 0 && q.y > 140 && q.y <= 170, JSON.stringify(q));
});

test('a free spot on a large crowded graph is clear, never up or left, and quick', () => {
  const cards = Array.from({ length: 3000 }, (_, i) => card((i % 60) * 310, Math.floor(i / 60) * 120, 290, 100)), t = Date.now();
  for (const [x, y] of [[0, 0], [9000, 3000], [620, 240]]) {
    const p = CG.freeSpot({ cards }, x, y, 290, 100);
    assert.ok(p.x >= x && p.y >= y);
    assert.ok(!cards.some(c => meets(c, { ...p, w: 290, h: 100 })));
  }
  assert.ok(Date.now() - t < 2000, `took ${Date.now() - t} ms`);
});
