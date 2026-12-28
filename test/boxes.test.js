// A group box's own colour, background opacity and place in the layer order.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
require('../languages/index.js');
const CG = require('../changes.js');

const graph = boxes => CG.normalize({ version: 2, name: 'B', language: 'python', nodes: [], boxes });
const box = (id, x, y, w, h, more = {}) => ({ id, kind: 'group', name: id, x, y, w, h, ...more });
const one = more => graph([box('a', 0, 0, 300, 200, more)]).boxes[0];
const keys = b => ['color', 'opacity', 'z'].filter(k => k in b);
const order = g => CG.boxOrder(g.boxes).map(b => b.id).join('');
const zs = g => Object.fromEntries(g.boxes.filter(b => 'z' in b).map(b => [b.id, b.z]));

test('a colour is a preset name or a six-digit hex, and nothing else', () => {
  assert.ok(CG.BOX_COLORS.length >= 8);
  for (const c of CG.BOX_COLORS) assert.equal(one({ color: c }).color, c);
  assert.equal(one({ color: '#A1b2C3' }).color, '#a1b2c3');
  for (const bad of ['red;background:url(x)', '#fff;background:url(x)', '#123456;', '#123456\n', '#fff', 'url(x)', 'Red', '', null, 5, ['blue'], {}]) assert.deepEqual(keys(one({ color: bad })), [], JSON.stringify(bad));
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  for (const c of CG.BOX_COLORS) assert.ok(html.includes(`--box-${c}:light-dark(`), c);
});

test('opacity is a whole number from 0 to 100', () => {
  assert.equal(one({ opacity: 40 }).opacity, 40); assert.equal(one({ opacity: '33' }).opacity, 33); assert.equal(one({ opacity: 12.6 }).opacity, 13);
  assert.equal(one({ opacity: -5 }).opacity, 0); assert.equal(one({ opacity: 250 }).opacity, 100);
  for (const bad of [undefined, null, '', ' ', 'x', NaN, true, [], {}]) assert.deepEqual(keys(one({ opacity: bad })), [], String(bad));
});

test('z is a whole number, dropped when 0, on any kind; colour and opacity are for groups only', () => {
  assert.equal(one({ z: 3 }).z, 3); assert.equal(one({ z: -2 }).z, -2);
  for (const bad of [0, null, '', 'x', 0.2]) assert.deepEqual(keys(one({ z: bad })), [], String(bad));
  for (const kind of ['class', 'module']) assert.deepEqual(keys(one({ kind, lang: kind === 'module' ? 'julia' : 'python', color: 'blue', opacity: 50, z: 2 })), ['z'], kind);
});

test('opacity 0 and the rest survive saving and loading', () => {
  const g = graph([box('a', 0, 0, 300, 200, { color: '#000000', opacity: 0, z: 1 })]), again = CG.normalize(JSON.parse(JSON.stringify(CG.pack(g)))).boxes[0];
  assert.deepEqual([again.color, again.opacity, again.z], ['#000000', 0, 1]);
});

test('an untouched graph gains no keys', () => {
  const g = CG.example();
  for (const b of [...g.boxes, ...CG.pack(g).boxes]) assert.deepEqual(keys(b), []);
  for (const b of CG.scene(g, 'default').boxes) assert.deepEqual(keys(b), []);
});

test('with no z the order is large boxes first, then as listed', () => {
  const g = graph([box('a', 0, 0, 200, 100), box('b', 0, 0, 500, 500), box('c', 0, 0, 125, 160), box('d', 900, 0, 300, 300)]);
  assert.equal(order(g), [...g.boxes].sort((a, b) => b.w * b.h - a.w * a.h).map(b => b.id).join(''));
  assert.equal(order(g), 'bdac');
});

test('z comes before size', () => {
  assert.equal(order(graph([box('a', 0, 0, 500, 500, { z: 1 }), box('b', 0, 0, 200, 200), box('c', 0, 0, 300, 300, { z: -1 })])), 'cba');
});

// a, b and c overlap in a row; far touches none of them and lies between them in size.
const row = () => graph([box('a', 0, 0, 400, 400), box('b', 100, 100, 350, 350), box('far', 2000, 0, 330, 330), box('c', 200, 200, 300, 300)]);

test('forward and backward step past the nearest overlapping box', () => {
  const g = row(); assert.equal(order(g), 'abfarc');
  assert.equal(CG.moveBox(g, 'b', 'forward'), true); assert.equal(order(g), 'afarcb');
  assert.equal(CG.moveBox(g, 'b', 'backward'), true); assert.equal(order(g), 'afarbc'); assert.deepEqual(zs(g), { b: 1, c: 1 });   // b now sits above the larger far
  assert.equal(CG.moveBox(g, 'c', 'backward'), true); assert.equal(order(g), 'afarcb');
});

test('a step with no overlapping box that way changes nothing', () => {
  const g = row(), before = JSON.stringify(g);
  for (const [id, where] of [['far', 'forward'], ['far', 'backward'], ['c', 'forward'], ['a', 'backward'], ['c', 'front'], ['a', 'back'], ['nope', 'front']]) assert.equal(CG.moveBox(g, id, where), false, id + ' ' + where);
  assert.equal(JSON.stringify(g), before);
  const apart = graph([box('a', 0, 0, 200, 200), box('b', 200, 0, 200, 200)]);   // edges touching is not overlapping
  assert.equal(CG.moveBox(apart, 'a', 'forward'), false);
});

test('to front and to back go to the very end, with as little z as will do', () => {
  const g = row();
  assert.equal(CG.moveBox(g, 'a', 'front'), true); assert.equal(order(g), 'bfarca'); assert.deepEqual(zs(g), { a: 1 });
  assert.equal(CG.moveBox(g, 'a', 'back'), true); assert.equal(order(g), 'abfarc'); assert.deepEqual(zs(g), {});
  assert.equal(CG.moveBox(g, 'c', 'back'), true); assert.equal(order(g), 'cabfar'); assert.deepEqual(zs(g), { a: 1, b: 1, far: 1 });
});

test('nested boxes in natural order carry no z', () => {
  const g = graph([box('in', 50, 50, 200, 150, { z: 7 }), box('out', 0, 0, 600, 500, { z: 3 }), box('mid', 20, 20, 400, 300, { z: 5 })]);
  assert.equal(order(g), 'outmidin');
  assert.equal(CG.moveBox(g, 'in', 'backward'), true); assert.equal(order(g), 'outinmid'); assert.deepEqual(zs(g), { mid: 1 });
  assert.equal(CG.moveBox(g, 'in', 'forward'), true); assert.equal(order(g), 'outmidin'); assert.deepEqual(zs(g), {});
});

test('colour, opacity and layer are not design changes', () => {
  const a = graph([box('g', 0, 0, 300, 200), box('k', 400, 0, 300, 200, { kind: 'class', lang: 'python' })]), b = CG.clone(a);
  Object.assign(b.boxes[0], { color: 'blue', opacity: 0, z: 2 }); b.boxes[1].z = 1;
  assert.deepEqual(CG.diff(a, b).list, []); assert.deepEqual(CG.diff(b, a).list, []);
  assert.deepEqual(CG.changes(CG.changeBase(a), b).items, []);
});

test('the default and compare views carry them to the drawing', () => {
  const g = graph([box('g', 0, 0, 300, 200, { color: 'teal', opacity: 0, z: 2 })]);
  for (const view of ['default', 'compare']) { const [b] = CG.scene(g, view).boxes; assert.deepEqual([b.color, b.opacity, b.z], ['teal', 0, 2], view); }
});

test('putting back a class box keeps its layer, and drops a group’s colour', () => {
  const base = graph([box('k', 0, 0, 300, 200, { kind: 'class', lang: 'python', z: 1 })]), g = CG.clone(base);
  Object.assign(g.boxes[0], { kind: 'group', lang: '', color: 'blue', opacity: 60 }); delete g.boxes[0].z;
  const ix = CG.changeBase(base), item = CG.changes(ix, g).items.find(i => i.id === 'k');
  assert.equal(CG.putBack(g, ix, item), true); assert.equal(g.boxes[0].kind, 'class'); assert.deepEqual(keys(g.boxes[0]), []);
});

test('a selected group keeps only the connections with both ends inside it', () => {
  const p = id => [{ id, name: 'x', type: 'int' }];
  const fn = (id, x, y) => ({ id, name: id, inputs: p(id + '_i'), outputs: p(id + '_o'), x, y });
  const edge = (a, b) => ({ id: a + b, from: { node: a, port: a + '_o' }, to: { node: b, port: b + '_i' } });
  const g = CG.normalize({ version: 2, name: 'W', language: 'python',
    boxes: [box('g', 0, 0, 2000, 1000), box('nest', 500, 20, 500, 600), box('cls', 1100, 20, 400, 600, { kind: 'class', lang: 'python' }), box('other', 3000, 0, 800, 600)],
    types: [{ id: 'tin', name: 'In', x: 40, y: 800 }, { id: 'tout', name: 'Out', x: 3000, y: 800 }],
    nodes: [fn('a', 40, 60), fn('b', 540, 60), fn('m', 1150, 60), fn('out', 3100, 60), fn('far', 3400, 60)],
    edges: [edge('a', 'b'), edge('b', 'm'), edge('a', 'out'), edge('out', 'far')] });
  const inside = CG.groupMembers(g, 'g'), kept = () => g.edges.filter(e => inside.has(e.from.node) && inside.has(e.to.node)).map(e => e.id);
  assert.deepEqual(kept(), ['ab', 'bm']);   // inside; not the one crossing the edge or the one wholly outside
  for (const id of ['nest', 'b', 'cls', 'm', 'tin']) assert.ok(inside.has(id), id);
  for (const id of ['out', 'far', 'other', 'tout']) assert.ok(!inside.has(id), id);
  assert.deepEqual([...CG.groupMembers(g, 'nest')].filter(id => id !== 'nest'), ['b']);
  for (const id of ['cls', 'a', 'tin', 'ab', 'nope', null]) assert.equal(CG.groupMembers(g, id), null, String(id));
});
