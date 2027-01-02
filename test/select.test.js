// Selecting several things at once: what a dragged rectangle catches, what moves together, and grouping.
const test = require('node:test'), assert = require('node:assert');
require('../languages/index.js');
const CG = require('../views.js');

const item = (id, x, y, w, h, more) => ({ id, x, y, w, h, ...more });
const rect = (x, y, w, h) => ({ x, y, w, h });
const fn = (id, x, y) => ({ id, name: id, inputs: [], outputs: [], x, y });
const box = (id, x, y, w, h, more = {}) => ({ id, kind: 'group', name: id, x, y, w, h, ...more });
const graph = (boxes, nodes = [], types = []) => CG.normalize({ version: 2, name: 'S', language: 'python', boxes, nodes, types });
const ids = l => l.map(i => i.id).sort();

test('a card is caught when the rectangle touches into it, a box only when wholly inside', () => {
  const scene = { boxes: [item('big', 0, 0, 1000, 800), item('in', 100, 100, 200, 100), item('part', 350, 100, 200, 100)], cards: [item('a', 120, 120, 50, 50), item('b', 380, 120, 100, 50), item('far', 900, 700, 50, 50)] };
  assert.deepEqual(CG.within(scene, rect(90, 90, 300, 130)).sort(), ['a', 'b', 'in']);
});

test('the box’s own edge counts as inside; a card merely touching the edge is not caught', () => {
  const scene = { boxes: [item('k', 0, 0, 100, 100)], cards: [item('a', 100, 0, 50, 50)] };
  assert.deepEqual(CG.within(scene, rect(0, 0, 100, 100)), ['k']);
});

test('ghosts and things without an id are never caught, and nothing is listed twice', () => {
  const scene = { boxes: [item(null, 0, 0, 10, 10), item('g', 0, 0, 10, 10, { ghost: true })], cards: [item('a', 0, 0, 10, 10), item('a', 20, 0, 10, 10), item('z', 0, 0, 10, 10, { ghost: true })] };
  assert.deepEqual(CG.within(scene, rect(-5, -5, 100, 100)), ['a']);
});

test('what moves: the selection and everything inside selected boxes, each once', () => {
  const g = graph([box('out', 0, 0, 900, 700), box('in', 20, 40, 500, 400)], [fn('a', 40, 80), fn('b', 600, 80), fn('c', 1500, 0)], [{ id: 't', name: 'T', x: 2000, y: 0 }]);
  assert.deepEqual(ids(CG.moveSet(g, new Set(['out', 'a', 'in', 't']))), ['a', 'b', 'in', 'out', 't']);
  assert.deepEqual(ids(CG.moveSet(g, ['c', 'gone'])), ['c']);
  assert.equal(CG.moveSet(g, ['out'])[0], g.boxes[0]);   // the live objects
});

test('types move with the smallest box around their centre, each once', () => {
  const t = (id, x, y) => ({ id, name: id, x, y });
  const g = graph([box('out', 0, 0, 900, 700), box('in', 20, 40, 400, 300)], [], [t('top', 500, 400), t('deep', 40, 80), t('away', 2000, 0)]);
  assert.deepEqual(ids(CG.moveSet(g, ['out', 'top'])), ['deep', 'in', 'out', 'top']);
  assert.deepEqual(ids(CG.moveSet(g, ['in'])), ['deep', 'in']);
  assert.ok(g.types.every(i => !('parent' in i)));
  const h = graph([box('big', 0, 0, 900, 700), box('small', 750, 0, 400, 300)], [], [t('shared', 740, 80), t('own', 40, 80)]);   // 'shared' has its centre in both
  assert.deepEqual(ids(CG.moveSet(h, ['big'])), ['big', 'own']);
  assert.deepEqual(ids(CG.moveSet(h, ['small'])), ['shared', 'small']);
});

test('the count by kind', () => {
  const g = graph([box('k', 0, 0, 300, 200)], [fn('a', 1000, 0), fn('b', 2000, 0)], [{ id: 't', name: 'T', x: 3000, y: 0 }]);
  assert.equal(CG.tally(g, ['a', 'b', 't', 'k']), '2 functions, 1 type, 1 box');
  assert.equal(CG.tally(g, ['a', 'k']), '1 function, 1 box');
});

const calling = (id, ...to) => ({ ...fn(id, 0, 0), methods: [{ id: 'm_' + id, calls: to.map(node => ({ node })) }] });

test('nothing to ask about without a function', () => {
  const g = graph([box('k', 0, 0, 300, 200)], [fn('a', 1000, 0)], [{ id: 't', name: 'T', x: 3000, y: 0 }]);
  assert.equal(CG.removal(g, ['k', 't']), null);
  assert.equal(CG.removal(g, ['gone']), null);
  assert.equal(CG.removal(g, []), null);
});

test('one function is asked about by name', () => {
  const g = graph([], [fn('a', 0, 0)]);
  assert.deepEqual(CG.removal(g, ['a']), { title: 'Delete “a”?', names: [], note: '' });
  g.nodes[0].name = '';
  assert.equal(CG.removal(g, ['a']).title, 'Delete this function?');
});

test('several things are counted, and the functions among them listed in graph order', () => {
  const g = graph([box('k', 0, 0, 300, 200)], [fn('a', 1000, 0), fn('b', 2000, 0)], [{ id: 't', name: 'T', x: 3000, y: 0 }]);
  assert.deepEqual(CG.removal(g, new Set(['t', 'b', 'k', 'a'])), { title: 'Delete 2 functions, 1 type, 1 box?', names: ['a', 'b'], note: '' });
});

test('functions that lose a call are counted once each, leaving out the deleted ones', () => {
  const g = graph([], [fn('a', 0, 0), calling('b', 'a'), calling('c', 'a', 'b'), calling('d', 'b')]);
  assert.equal(CG.removal(g, ['a']).note, '2 other functions call it, and will lose that call.');
  assert.equal(CG.removal(g, ['a', 'b']).note, '2 other functions call them, and will lose those calls.');
  assert.equal(CG.removal(g, ['a', 'b', 'd']).note, '1 other function calls them, and will lose those calls.');
  assert.equal(CG.removal(g, ['b', 'c', 'd']).note, '');
});

test('one caller is worded in the singular', () => {
  const g = graph([box('k', 0, 0, 300, 200)], [fn('a', 1000, 0), calling('b', 'a')]);
  assert.equal(CG.removal(g, ['a']).note, '1 other function calls it, and will lose that call.');
  assert.equal(CG.removal(g, ['a', 'k']).note, '1 other function calls it, and will lose that call.');
});

const grouped = (g, sel) => { const scene = CG.scene(g, 'default'), r = CG.groupRect(g, scene, sel), b = CG.newBox({ id: 'new', ...r }); g.boxes.push(b); CG.reparent(g); return b; };
const parents = g => Object.fromEntries([...g.boxes, ...g.nodes].map(i => [i.id, i.parent]));

test('the group goes round the selection with room for its title', () => {
  const g = graph([], [fn('a', 0, 0), fn('b', 500, 300)]), scene = CG.scene(g, 'default'), r = CG.groupRect(g, scene, ['a', 'b']), bottom = Math.max(...scene.cards.map(c => c.y + c.h));
  assert.deepEqual(r, { x: -30, y: -50, w: 500 + CG.NODE_W + 60, h: bottom + 80 });
  grouped(g, ['a', 'b']); assert.deepEqual(parents(g), { new: null, a: 'new', b: 'new' });
});

test('selected boxes end up inside the new group', () => {
  const g = graph([box('k', 0, 0, 300, 200)], [fn('a', 500, 0)]);
  grouped(g, ['k', 'a']); assert.deepEqual(parents(g), { k: 'new', new: null, a: 'new' });
});

test('things that all sat in one bigger box stay in it, even when padding would not fit', () => {
  for (const [w, h] of [[1400, 900], [CG.NODE_W * 2 + 40, 200]]) {   // roomy, and barely holding them
    const g = graph([box('big', 0, 0, w, h)], [fn('a', 10, 40), fn('b', CG.NODE_W + 30, 40)]), b = grouped(g, ['a', 'b']);
    assert.deepEqual(parents(g), { big: null, new: 'big', a: 'new', b: 'new' }, `${w}x${h}`);
    assert.ok(b.w * b.h < w * h);
  }
});

test('the group takes the layer of the box it is in, so it is not drawn underneath', () => {
  const g = graph([box('big', 0, 0, 1400, 900, { z: 3 })], [fn('a', 40, 60), fn('b', 500, 60)]);
  assert.equal(grouped(g, ['a', 'b']).z, 3);
});
