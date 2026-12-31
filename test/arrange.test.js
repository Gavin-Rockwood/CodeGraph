// The arrange edit: groups in the Default view, placed by the program, with nothing the code sees changed.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
require('../languages/index.js');
require('../changes.js');
const CG = require('../arrange.js');

const fn = (id, x, y, more = {}) => ({ id, name: id, x, y, inputs: [{ id: id + '_i', name: 'x', type: 'int' }], outputs: [{ id: id + '_o', name: 'y', type: 'int' }], ...more });
const box = (id, x, y, w, h, more = {}) => ({ id, kind: 'group', name: id, x, y, w, h, ...more });
const edge = (a, b) => ({ id: a + '_' + b, from: { node: a, port: a + '_o' }, to: { node: b, port: b + '_i' } });
const make = ({ nodes = [], boxes = [], types = [], edges = [], language = 'python' }) => CG.normalize({ version: 2, name: 'A', language, nodes, boxes, types, edges });
const arrange = (g, op) => CG.apply(g, [{ op: 'arrange', ...op }]);
const flat = () => make({ nodes: ['load', 'parse', 'fit', 'plot', 'save', 'log'].map((id, i) => fn(id, i * 400, 0)), edges: [edge('load', 'parse'), edge('parse', 'fit'), edge('fit', 'plot')], types: [{ id: 't1', name: 'Data', x: 0, y: 600 }] });

const item = (g, ref) => CG.byId(g, ref) || [...g.boxes, ...g.nodes, ...g.types].find(i => i.name === ref);
const at = (g, ref) => { const i = item(g, ref); return [i.x, i.y]; };
const rect = (g, i) => ({ x: i.x, y: i.y, ...(i.kind === 'function' ? { w: CG.NODE_W, h: Math.max(CG.shownH(g, i), CG.anchorOf(g, i).h) } : CG.isType(i) ? { w: CG.TYPE_W, h: CG.typeH(i) } : { w: i.w, h: i.h }) });
const home = (g, i) => CG.isType(i) ? g.boxes.filter(b => { const r = rect(g, i), x = r.x + r.w / 2, y = r.y + r.h / 2; return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h; }).sort((a, b) => a.w * a.h - b.w * b.h)[0]?.id || null : i.parent || null;
const homeName = (g, ref) => { const h = home(g, item(g, ref)); return h ? item(g, h).name : null; };
const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function noOverlaps(g, ids) {
  const all = [...g.boxes, ...g.nodes, ...g.types];
  for (const a of all) for (const b of all) {
    if (a === b || a.id > b.id || home(g, a) !== home(g, b) || (ids && !ids.has(a.id) && !ids.has(b.id))) continue;
    assert.ok(!meet(rect(g, a), rect(g, b)), `${a.name} overlaps ${b.name}`);
  }
}
const stripped = g => JSON.parse(JSON.stringify(g, (k, v) => ['x', 'y', 'w', 'h', 'z', 'parent'].includes(k) ? undefined : v));
const rest = g => { const s = stripped(g); s.boxes = s.boxes.filter(b => b.kind !== 'group'); return s; };
const code = g => { const f = CG.generate(g); delete f['AGENTS.md']; delete f['graph.json']; return f; };

test('new groups are made, filled and laid out without overlaps', () => {
  const g = flat(), h = arrange(g, { groups: [{ name: 'Loading', description: 'Read files.', color: 'blue', members: ['load', 'parse', 'Data'] }, { name: 'Fitting', members: ['fit', 'plot'] }] });
  for (const [id, group] of [['load', 'Loading'], ['parse', 'Loading'], ['Data', 'Loading'], ['fit', 'Fitting'], ['plot', 'Fitting'], ['save', null]]) assert.equal(homeName(h, id), group, id);
  const b = item(h, 'Loading');
  assert.deepEqual([b.description, b.color], ['Read files.', 'blue']);
  assert.ok(item(h, 'load').x < item(h, 'parse').x, 'data flows left to right');
  assert.ok(item(h, 'Data').y > item(h, 'load').y, 'types go last');
  noOverlaps(h);
  assert.deepEqual(rest(h), rest(g));
  assert.deepEqual([at(h, 'save'), at(h, 'log')], [at(g, 'save'), at(g, 'log')], 'what isn’t mentioned stays');
  assert.equal(g.boxes.length, 0, 'the graph given is untouched');
});

test('the same graph and request give the same places', () => {
  const op = { groups: [{ name: 'A', new_id: 'b_a', members: ['load', 'parse', 'save'] }] };
  const made = () => { const { uuid, ...h } = arrange(flat(), op); return h; };
  assert.deepEqual(made(), made());
  assert.equal(arrange(flat(), op).boxes[0].id, 'b_a');
});

test('groups nest, in either order, and members may be groups', () => {
  const inner = { name: 'Inner', inside: 'Outer', members: ['load'] }, outer = { name: 'Outer', members: ['parse'] };
  for (const groups of [[inner, outer], [outer, inner], [{ name: 'Inner', members: ['load'] }, { name: 'Outer', members: ['parse', 'Inner'] }]]) {
    const h = arrange(flat(), { groups });
    assert.equal(homeName(h, 'Inner'), 'Outer'); assert.equal(homeName(h, 'load'), 'Inner'); assert.equal(homeName(h, 'parse'), 'Outer');
    noOverlaps(h);
  }
});

test('an existing group is extended, and what it held does not move within it', () => {
  const g = make({ boxes: [box('G', 0, 0, 900, 300)], nodes: [fn('a', 30, 50), fn('b', 500, 90), fn('c', 2000, 0)] });
  const h = arrange(g, { groups: [{ name: 'G', members: ['c'] }] });
  assert.equal(h.boxes.length, 1);
  assert.equal(homeName(h, 'c'), 'G');
  assert.deepEqual([at(h, 'a'), at(h, 'b'), at(h, 'G')], [at(g, 'a'), at(g, 'b'), at(g, 'G')]);
  assert.equal(item(h, 'c').x, 30);
  assert.ok(item(h, 'c').y > item(h, 'b').y);
  assert.ok(item(h, 'G').w >= 900 && item(h, 'G').h > 300, 'grows, never shrinks');
  assert.deepEqual(arrange(h, { groups: [{ name: 'G', members: ['c'] }] }), h, 'asking again moves nothing');
});

test('a grown group that would cover something else moves to free room', () => {
  const g = make({ boxes: [box('G', 0, 0, 340, 240)], nodes: [fn('a', 25, 50), fn('near', 0, 300), fn('c', 2000, 0)] });
  const h = arrange(g, { groups: [{ name: 'G', members: ['c'] }] });
  assert.deepEqual(at(h, 'near'), at(g, 'near'));
  assert.equal(homeName(h, 'near'), null);
  assert.equal(homeName(h, 'a'), 'G');
  noOverlaps(h);
});

test('an existing group is renamed by id, recoloured and nested', () => {
  const g = make({ boxes: [box('b_1', 0, 0, 400, 300, { name: 'Old' }), box('b_2', 900, 0, 800, 600, { name: 'Big' })], nodes: [fn('a', 30, 50)] });
  const h = arrange(g, { groups: [{ id: 'b_1', name: 'New', color: '#AABBCC', inside: 'Big' }] });
  assert.deepEqual([item(h, 'b_1').name, item(h, 'b_1').color, homeName(h, 'New'), homeName(h, 'a')], ['New', '#aabbcc', 'Big', 'New']);
  assert.throws(() => arrange(g, { groups: [{ id: 'nope', name: 'x' }] }), /no group with the id/);
  assert.throws(() => arrange(g, { groups: [{ id: 'a', name: 'x' }] }), /no group with the id/);
});

test('removing a group leaves everything where it is', () => {
  const g = make({ boxes: [box('Out', 0, 0, 1000, 800), box('In', 100, 100, 500, 400)], nodes: [fn('a', 130, 150)], types: [{ id: 't', name: 'T', x: 130, y: 400 }] });
  const h = arrange(g, { remove_groups: ['In'] });
  assert.equal(h.boxes.length, 1);
  assert.deepEqual([homeName(h, 'a'), homeName(h, 'T')], ['Out', 'Out']);
  assert.deepEqual([at(h, 'a'), at(h, 'T'), at(h, 'Out')], [at(g, 'a'), at(g, 'T'), at(g, 'Out')]);
  assert.throws(() => arrange(g, { remove_groups: ['a'] }), /not a group/);
  assert.throws(() => arrange(g, { remove_groups: ['In'], groups: [{ name: 'x', inside: 'In' }] }), /to be removed/);
  assert.throws(() => arrange(g, { remove_groups: ['In'], ungroup: ['In'] }), /to be removed/);
});

test('ungroup takes things out to the module or the top', () => {
  const g = make({ language: 'julia', boxes: [box('M', 0, 0, 1500, 1000, { kind: 'module', lang: 'julia' }), box('G', 100, 100, 600, 500)], nodes: [fn('a', 130, 150, { lang: 'julia' }), fn('b', 130, 350, { lang: 'julia' })] });
  const h = arrange(g, { ungroup: ['a'] });
  assert.deepEqual([homeName(h, 'a'), homeName(h, 'b')], ['M', 'G']);
  assert.deepEqual(at(h, 'b'), at(g, 'b'));
  noOverlaps(h);
});

test('move_rest lays out what is not mentioned as well, keeping boxes whole', () => {
  const g = make({ boxes: [box('K', 3000, 2000, 400, 300)], nodes: [fn('k', 3030, 2050), fn('a', 0, 0), fn('b', 5000, 0), fn('c', 9000, 4000)] });
  const h = arrange(g, { move_rest: true, groups: [{ name: 'G', members: ['a'] }] });
  assert.deepEqual([item(h, 'k').x - item(h, 'K').x, item(h, 'k').y - item(h, 'K').y], [30, 50]);
  noOverlaps(h);
  const span = l => Math.max(...l.map(i => i.x)) - Math.min(...l.map(i => i.x));
  assert.ok(span(h.nodes) < span(g.nodes) / 2);
  const tidy = arrange(make({ boxes: [box('G', 0, 0, 3000, 2000)], nodes: [fn('a', 30, 50), fn('z', 4000, 0)] }), { move_rest: true, groups: [{ name: 'G', members: ['z'] }] });
  assert.ok(item(tidy, 'G').w < 1000, 'a touched box is sized to fit');
});

test('a name must say one thing, and nothing may be asked twice', () => {
  const g = make({ nodes: [fn('a', 0, 0), fn('n1', 400, 0, { name: 'Model' }), fn('n2', 800, 0, { name: 'twin' }), fn('n3', 1200, 0, { name: 'twin' })], types: [{ id: 't', name: 'Model', x: 0, y: 500 }], boxes: [box('b1', 0, 900, 200, 100, { name: 'D' }), box('b2', 500, 900, 200, 100, { name: 'D' })] });
  const bad = (op, why) => assert.throws(() => arrange(g, op), why);
  bad({ groups: [{ name: 'x', members: ['Model'] }] }, /matches 2 things; use an id: function n1, type t/);
  bad({ groups: [{ name: 'x', members: ['twin'] }] }, /function n2, function n3/);
  bad({ groups: [{ name: 'x', members: ['gone'] }] }, /Nothing called “gone”/);
  bad({ groups: [{ name: 'D' }] }, /2 groups called “D”; give the id: b1, b2/);
  bad({ groups: [{ name: 'x', members: ['a'] }, { name: 'y', members: ['a'] }] }, /listed in both “x” and “y”/);
  bad({ groups: [{ name: 'x' }, { name: 'x' }] }, /listed twice/);
  bad({ groups: [{ id: 'b1' }, { id: 'b1' }] }, /listed twice/);
  bad({ groups: [{ name: 'x', members: ['x'] }] }, /inside itself/);
  bad({ groups: [{ name: 'x', inside: 'y' }, { name: 'y', inside: 'x' }] }, /inside itself/);
  bad({ groups: [{ name: 'x', inside: 'a' }] }, /not a group or module/);
  bad({ groups: [{ name: 'x', members: ['a'] }], ungroup: ['a'] }, /both put in a group and taken out/);
  bad({ groups: [{ name: 'x', color: 'mauve' }] }, /isn’t a colour/);
  bad({ groups: [{}] }, /needs a name/);
  bad({}, /Nothing to arrange/);
  assert.equal(homeName(arrange(g, { groups: [{ name: 'x', members: ['n1'] }] }), 'n1'), 'x', 'an exact id wins');
});

const coded = () => make({ language: 'julia', boxes: [
  box('C', 0, 0, 400, 500, { kind: 'class', name: 'Cls', lang: 'python' }), box('M', 600, 0, 900, 600, { kind: 'module', name: 'tools', lang: 'julia' }), box('N', 2000, 0, 900, 600, { kind: 'module', name: 'other', lang: 'julia' })
], nodes: [fn('meth', 30, 60, { lang: 'python' }), fn('m1', 630, 60, { lang: 'julia' }), fn('m2', 630, 300, { lang: 'julia' }), fn('n1', 2030, 60, { lang: 'julia' }), fn('free', 4000, 0, { lang: 'julia' })] });

test('nothing enters or leaves a class or a module', () => {
  const g = coded(), bad = (op, why) => assert.throws(() => arrange(g, op), why);
  bad({ groups: [{ name: 'x', members: ['Cls.meth'] }] }, /method of the class Cls; move the class Cls instead/);
  bad({ groups: [{ name: 'x', members: ['free'], inside: 'tools' }] }, /into the module tools/);
  bad({ groups: [{ name: 'x', members: ['m1', 'free'] }] }, /out of the module tools/);
  bad({ groups: [{ name: 'x', members: ['m1', 'n1'] }] }, /out of the module/);
  bad({ groups: [{ name: 'x', members: ['m1'], inside: 'other' }] }, /module/);
});

test('a group of one module’s things is made inside it, and a class moves whole', () => {
  const g = coded(), h = arrange(g, { groups: [{ name: 'x', members: ['m1', 'm2'] }, { name: 'y', members: ['Cls', 'free'] }] });
  assert.equal(homeName(h, 'x'), 'tools');
  assert.equal(homeName(h, 'Cls'), 'y');
  assert.equal(homeName(h, 'meth'), 'Cls');
  assert.deepEqual([item(h, 'meth').x - item(h, 'C').x, item(h, 'meth').y - item(h, 'C').y], [30, 60]);
  noOverlaps(h);
  const deeper = arrange(g, { groups: [{ name: 'outer', members: ['inner'] }, { name: 'inner', members: ['m1'] }] });
  assert.deepEqual([homeName(deeper, 'outer'), homeName(deeper, 'inner')], ['tools', 'outer']);
});

test('a box put into another is not drawn behind it', () => {
  const g = make({ boxes: [box('Up', 0, 0, 800, 600, { z: 3 }), box('Low', 2000, 0, 300, 200), box('Sub', 2030, 50, 200, 100)] });
  const h = arrange(g, { groups: [{ name: 'Up', members: ['Low'] }] });
  assert.deepEqual([item(h, 'Low').z, item(h, 'Sub').z, item(h, 'Up').z], [3, 3, 3]);
  assert.equal(homeName(h, 'Sub'), 'Low');
});

test('an empty group may be made', () => {
  const h = arrange(flat(), { groups: [{ name: 'Later' }] });
  assert.deepEqual([item(h, 'Later').w, item(h, 'Later').h], [340, 240]);
  noOverlaps(h);
  assert.deepEqual(CG.layoutOf(h).empty.map(b => b.name), ['Later']);
});

test('grouping leaves each function’s code and a rebuild plan alone', () => {
  const g = CG.example(), h = arrange(g, { move_rest: true, groups: [{ name: 'Measuring', members: ['NetworkAnalyzer'] }, { name: 'Peak finding and fitting', members: ['Spectrum', 'LineShape'] }] });
  assert.deepEqual(stripped(h).nodes, stripped(g).nodes);
  assert.deepEqual(h.edges, g.edges);
  assert.equal(CG.changes(CG.changeBase(g), h).count, 0);
  assert.deepEqual(rest(h), rest(g));
  // fresh code puts functions under a comment for their group, so only the order and those comments may differ
  const lines = files => Object.fromEntries(Object.entries(files).map(([f, t]) => [f, t.split('\n').filter(l => l && !l.startsWith('# --- ')).sort()]));
  assert.deepEqual(lines(code(h)), lines(code(g)));
});

test('arranging groups that the code does not name changes no generated file', () => {
  const g = CG.example();
  assert.deepEqual(code(arrange(g, { move_rest: true, groups: [{ name: 'Peak finding and fitting', color: 'blue' }] })), code(g));
});

test('it survives saving and loading', () => {
  const h = arrange(coded(), { groups: [{ name: 'x', members: ['m1'] }, { name: 'y', color: 'red', members: ['Cls', 'free'] }] });
  const again = CG.normalize(JSON.parse(JSON.stringify(CG.pack(h))));
  assert.deepEqual(again.boxes, h.boxes);
  assert.deepEqual(again.nodes.map(n => [n.x, n.y, n.parent]), h.nodes.map(n => [n.x, n.y, n.parent]));
});

test('the request is put in words, with names for ids', () => {
  const g = make({ boxes: [box('b_1', 0, 0, 400, 300, { name: 'Old' })], nodes: [fn('n_1', 30, 50, { name: 'fit_dip' })] });
  const op = { op: 'arrange', groups: [{ name: 'Fitting', new_id: 'b_new', members: ['n_1'] }, { name: 'Analysis', members: ['b_new'] }], remove_groups: ['b_1'], ungroup: ['n_1'] };
  assert.deepEqual(CG.arrangeLines(g, op), ['Fitting (new): fit_dip', 'Analysis (new): Fitting', 'Remove the group Old', 'Out of their groups: fit_dip']);
  assert.equal(CG.describeOp(op), 'Arrange the Default view: Fitting (1), Analysis (1), remove b_1, ungroup n_1');
  assert.doesNotThrow(() => CG.arrangeLines(g, { op: 'arrange', groups: [null, { id: 'gone', members: ['what'] }] }));
});

test('a thousand functions are arranged quickly', () => {
  const nodes = [], edges = [];
  for (let i = 0; i < 1000; i++) { nodes.push(fn('f' + i, (i % 25) * 340, Math.floor(i / 25) * 240)); if (i % 3) edges.push(edge('f' + (i - 1), 'f' + i)); }
  const g = make({ nodes, edges }), groups = Array.from({ length: 10 }, (_, k) => ({ name: 'G' + k, members: nodes.slice(k * 100, k * 100 + 100).map(n => n.id) }));
  const start = Date.now(), h = arrange(g, { groups });
  const took = Date.now() - start;
  assert.ok(took < 3000, took + ' ms');
  noOverlaps(h);
});

// ---------- order ----------
test('groups sit in the order listed, however the wires run between them', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const nodes = ids.map((id, i) => fn(id, i * 400, 0));
  // against the listed order, and round in a circle
  const edges = [edge('e', 'd'), edge('d', 'c'), edge('c', 'b'), edge('b', 'a'), edge('a', 'e'), edge('g', 'f')];
  const g = make({ nodes, edges });
  const reading = (h, names) => names.map(n => h.boxes.find(b => b.name === n)).sort((a, b) => a.y - b.y || a.x - b.x).map(b => b.name);
  const names = ['1. load', '2. clean', '3. fit', '4. plot', '5. save'];
  const flatly = CG.apply(g, [{ op: 'arrange', groups: names.map((name, i) => ({ name, members: [ids[i]] })) }]);
  assert.deepEqual(reading(flatly, names), names);
  // loose cards in the same container come after the boxes
  const all = CG.apply(g, [{ op: 'arrange', move_rest: true, groups: names.map((name, i) => ({ name, members: [ids[i]] })) }]);
  assert.deepEqual(reading(all, names), names);
  const bottom = Math.max(...all.boxes.map(b => b.y + b.h));
  assert.ok(all.nodes.filter(n => n.id === 'f' || n.id === 'g').every(n => n.y >= bottom));

  const inner = ['z', 'y', 'x', 'w'];
  const nested = CG.apply(g, [{ op: 'arrange', groups: [{ name: 'Outer' }, ...inner.map((name, i) => ({ name, inside: 'Outer', members: [ids[i]] }))] }]);
  assert.deepEqual(reading(nested, inner), inner);
});

// ---------- the compare view ----------
function compared(ops) {
  const nodes = Array.from({ length: 80 }, (_, i) => fn('f' + i, (i % 10) * 340, Math.floor(i / 10) * 240));
  const g = make({ nodes, boxes: [box('Old', 0, 3000, 400, 300)], types: [{ id: 't1', name: 'Data', x: 0, y: 2500 }] }), to = CG.apply(g, ops);
  const cmp = { ...CG.diff(g, to), base: g, to };
  return { cmp, scene: CG.scene(to, 'compare', { union: cmp.union, marks: cmp.marks }) };
}

test('an arrangement of a large graph is drawn whole in the compare view', () => {
  const made = compared([{ op: 'arrange', groups: [{ name: 'New', members: ['f1', 'f2', 'Data'] }] }]);
  assert.equal(made.scene.cards.length, 81);
  assert.deepEqual(made.scene.boxes.map(b => [b.title, b.mark]).sort(), [['New', 'added'], ['Old', undefined]]);
  assert.equal(made.cmp.marks.get(made.cmp.to.boxes.find(b => b.name === 'New').id), 'added');
  assert.deepEqual(CG.compareNotes(made.cmp), ['2 functions and 1 type change place.']);

  const into = compared([{ op: 'arrange', groups: [{ name: 'Old', members: ['f1'] }] }]);
  assert.equal(into.scene.cards.length, 81);
  assert.deepEqual(into.cmp.list.filter(d => d.kind !== 'box'), []);
  assert.deepEqual(CG.compareNotes(into.cmp), ['1 function changes place.']);

  const gone = compared([{ op: 'arrange', remove_groups: ['Old'] }]);
  assert.equal(gone.scene.cards.length, 81);
  assert.deepEqual(CG.compareNotes(gone.cmp), []);
});

test('with design edits as well, only what changed is drawn, and the panel says so', () => {
  const mixed = compared([{ op: 'update_function', function: 'f5', description: 'Other.' }, { op: 'arrange', groups: [{ name: 'New', members: ['f1'] }] }]);
  assert.deepEqual(mixed.scene.cards.map(c => c.id), ['f5']);
  const notes = CG.compareNotes(mixed.cmp);
  assert.equal(notes[0], '1 function changes place.');
  assert.match(notes[1], /only what changed.*on its own/);
});

test('the preview of an arrangement draws functions with many methods as tall as arranging took them to be', () => {
  const method = (id, k) => ({ id: id + 'm' + k, inputs: [{ id: id + k + 'i', name: 'x', type: 'int' }], outputs: [{ id: id + k + 'o', name: 'y', type: 'int' }] });
  const many = (id, i) => ({ id, name: id, x: i * 400, y: 0, methods: Array.from({ length: 6 }, (_, k) => method(id, k)) });
  const g = make({ nodes: ['a', 'b', 'c', 'd', 'e', 'f'].map(many), language: 'julia' });
  const to = CG.apply(g, [{ op: 'arrange', move_rest: true, groups: [{ name: 'One', members: ['a', 'b', 'c'] }] }]);
  const preview = after => { const d = CG.diff(g, after); return CG.scene(after, 'compare', { union: d.union, marks: d.marks }); };
  const { cards } = preview(to);
  const over = cards.flatMap((a, i) => cards.slice(i + 1).filter(b => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).map(b => a.id + b.id));
  assert.deepEqual(over, []);
  assert.ok(cards.every(c => c.geo.folded && !c.can));

  // a design edit shows every method
  const edited = preview(CG.apply(to, [{ op: 'update_function', function: 'a', description: 'Other.' }]));
  assert.ok(edited.cards.every(c => !c.geo.folded && !c.can));
});

// ---------- files ----------
const inFile = (id, file, x, y, more = {}) => fn(id, x, y, { file, ...more });
const filedGraph = () => make({
  nodes: [inFile('a', 'analysis/fit.py', 0, 0), inFile('b', 'analysis/fit.py', 400, 0), inFile('c', 'analysis/deep/peak.py', 800, 0), inFile('d', 'analysis_old.py', 1200, 0), inFile('meth', 'analysis/model.py', 30, 960), inFile('held', 'analysis/fit.py', 2030, 60)],
  types: [{ id: 't1', name: 'Fit', file: 'analysis/fit.py', x: 1600, y: 0 }],
  boxes: [box('C', 0, 900, 400, 500, { kind: 'class', name: 'Model', lang: 'python', file: 'analysis/model.py' }), box('K', 2000, 0, 400, 400, { name: 'Kept' })]
});
const held = (g, group) => [...g.nodes, ...g.types, ...g.boxes].filter(i => homeName(g, i.id) === group).map(i => i.id).sort();

test('files takes what is loose in a folder, classes with their methods', () => {
  for (const path of ['analysis', 'analysis/', './analysis/']) {
    const g = filedGraph(), h = arrange(g, { groups: [{ name: 'A', files: [path] }] });
    assert.deepEqual(held(h, 'A'), ['C', 'a', 'b', 'c', 't1'], path);
    assert.deepEqual([homeName(h, 'meth'), homeName(h, 'held'), homeName(h, 'd')], ['Model', 'Kept', null]);
    assert.deepEqual(rest(h), rest(g));
    noOverlaps(h);
  }
});

test('the longest path wins, and what is named otherwise is left to that', () => {
  const g = filedGraph(), h = arrange(g, { groups: [{ name: 'All', files: ['analysis'] }, { name: 'Deep', files: ['analysis/deep/'] }, { name: 'One', files: ['analysis/fit.py'], members: ['Model'] }, { name: 'Own', members: ['a'] }] });
  assert.deepEqual([held(h, 'All'), held(h, 'Deep'), held(h, 'One'), held(h, 'Own')], [[], ['c'], ['C', 'b', 't1'], ['a']]);
  const u = arrange(g, { ungroup: ['held'], groups: [{ name: 'A', files: ['analysis/fit.py'] }] });
  assert.equal(homeName(u, 'held'), null, 'what is taken out in the same request stays out');
});

test('a removed group’s things are loose, so files may take them', () => {
  const g = filedGraph(), h = arrange(g, { remove_groups: ['Kept'], groups: [{ name: 'A', files: ['analysis/fit.py'] }] });
  assert.deepEqual(held(h, 'A'), ['a', 'b', 'held', 't1']);
  assert.ok(!h.boxes.some(b => b.name === 'Kept'));
});

test('a path must find something loose, and belongs to one entry', () => {
  const g = filedGraph(), bad = (groups, why) => assert.throws(() => arrange(g, { groups }), why);
  bad([{ name: 'x', files: ['nothing/'] }], /No function, type or class is in “nothing”/);
  bad([{ name: 'x', files: ['analysis/fi'] }], /No function, type or class/);
  bad([{ name: 'x', files: ['analysis'] }, { name: 'y', files: ['analysis/'] }], /in the files of both “x” and “y”/);
  bad([{ name: 'x', files: 'analysis' }], /files must be a list/);
  const all = arrange(g, { groups: [{ name: 'A', files: ['analysis'] }] });
  assert.throws(() => arrange(all, { groups: [{ name: 'B', files: ['analysis'] }] }), /already in a group. Use members to move things, or remove_groups/);
});

test('files keeps to the module rules', () => {
  const g = coded();
  g.nodes.forEach(n => { n.file = n.id === 'free' ? 'loose.jl' : n.id.startsWith('m') && n.id !== 'meth' ? 'tools.jl' : n.id === 'n1' ? 'other.jl' : 'cls.py'; });
  assert.equal(homeName(arrange(g, { groups: [{ name: 'x', files: ['tools.jl'] }] }), 'x'), 'tools');
  assert.throws(() => arrange(g, { groups: [{ name: 'x', inside: 'other', files: ['tools.jl'] }] }), /out of the module tools/);
});

test('files is put in words with a count, and long lists are cut', () => {
  const g = filedGraph(), op = { op: 'arrange', groups: [{ name: 'A', members: ['a'], files: ['analysis/', 'analysis_old.py'] }] };
  assert.deepEqual(CG.arrangeLines(g, op), ['A (new): a; everything loose in analysis/ (4); everything loose in analysis_old.py (1)']);
  assert.equal(CG.describeOp(op), 'Arrange the Default view: A (1 + files analysis/, analysis_old.py)');
  const many = make({ nodes: Array.from({ length: 244 }, (_, i) => fn('f' + i, i * 300, 0)) }), members = many.nodes.map(n => n.id);
  assert.match(CG.arrangeLines(many, { groups: [{ name: 'A', members }] })[0], /, f29, and 214 more$/);
  assert.match(CG.arrangeLines(many, { ungroup: members })[0], /f29, and 214 more$/);
  assert.match(CG.describeOp({ op: 'arrange', ungroup: members }), /and 236 more$/);
  assert.equal(CG.arrangeLines(g, { groups: [{ name: 'A', files: ['gone'] }] })[0], 'A (new): everything loose in gone/');
});

// ---------- random requests ----------
const seeded = seed => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
function synthetic(random) {
  const nodes = [], boxes = [], types = [];
  const pickInt = n => Math.floor(random() * n);
  // a row of top-level boxes, some holding a box of their own
  for (let k = 0; k < 5; k++) {
    const kind = ['group', 'group', 'class', 'module', 'group'][k], x = k * 1400;
    boxes.push(box('top' + k, x, 0, 1200, 1000, { kind, lang: kind === 'class' ? 'python' : kind === 'module' ? 'julia' : '' }));
    if (kind !== 'class' && random() < 0.7) boxes.push(box('sub' + k, x + 40, 500, 700, 400));
    for (let j = 0; j < 2; j++) nodes.push(fn(`a${k}_${j}`, x + 40 + j * 340, 60, { lang: kind === 'module' ? 'julia' : 'python' }));
    if (boxes.at(-1).id === 'sub' + k) nodes.push(fn(`s${k}`, x + 70, 560, { lang: kind === 'module' ? 'julia' : 'python' }));
  }
  for (let i = 0; i < 8; i++) nodes.push(fn('free' + i, pickInt(8) * 340, 1300 + i * 200));
  for (let i = 0; i < 4; i++) types.push({ id: 'ty' + i, name: 'ty' + i, x: i * 1400 + 800, y: 250 });
  const edges = [];
  for (let i = 0; i < 12; i++) { const a = nodes[pickInt(nodes.length)], b = nodes[pickInt(nodes.length)]; if (a !== b && !edges.some(e => e.to.node === b.id) && nodes.indexOf(a) < nodes.indexOf(b)) edges.push(edge(a.id, b.id)); }
  return make({ nodes, boxes, types, edges });
}
function scatter(g) {                    // give everything a file, for `files` requests
  [...g.nodes, ...g.types, ...g.boxes.filter(b => b.kind === 'class')].forEach((i, k) => { i.file = ['src/a/one.py', 'src/a/more.py', 'src/b/two.py', 'src/c.py'][k % 4]; });
  return g;
}
function request(g, random) {
  const some = (l, p) => l.filter(() => random() < p), one = l => l[Math.floor(random() * l.length)];
  const all = [...g.nodes, ...g.types, ...g.boxes], groups = g.boxes.filter(b => b.kind === 'group'), holders = g.boxes.filter(b => b.kind === 'group' || b.kind === 'module');
  const names = [...Array.from({ length: 1 + Math.floor(random() * 4) }, (_, i) => 'R' + i), ...some(groups.map(b => b.id), 0.2)];
  const taken = new Set();
  const op = { groups: names.map(n => ({ ...(n.startsWith('R') ? { name: n } : { id: n }), members: some(all, 0.08).filter(i => !taken.has(i.id) && taken.add(i.id)).map(i => i.id) })) };
  for (const e of op.groups) if (holders.length && random() < 0.15) e.inside = one(holders).id;
  for (const e of op.groups) if (random() < 0.2) e.files = [one(['src', 'src/a', 'src/a/one.py', 'src/b', 'src/b/two.py'])];
  if (random() < 0.3 && groups.length) op.remove_groups = [one(groups).id];
  if (random() < 0.3) op.ungroup = some(all, 0.05).map(i => i.id);
  if (random() < 0.25) op.move_rest = true;
  return op;
}

test('random requests either keep every rule or are refused with a reason', () => {
  const random = seeded(12345);
  const demo = CG.normalize(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'demo', 'graph.json'), 'utf8')));
  const bases = [() => CG.example(), () => demo, () => synthetic(random), () => synthetic(random)];
  const chainOf = (g, i) => CG.chain(g, { parent: home(g, i) }).filter(b => b.kind !== 'group').map(b => b.id).join();
  let done = 0, refused = 0, tookFiles = 0;
  const reasons = new Map();
  for (let run = 0; run < 1500; run++) {
    let g = scatter(CG.clone(bases[run % bases.length]())), h;
    // sometimes a second request on top of the first
    for (let step = 0; step < 2; step++) {
      const op = request(g, random);
      try { h = arrange(g, op); }
      catch (e) {
        assert.ok(!/^Cannot|is not a function|of undefined|of null|Maximum call/.test(e.message), e.stack);
        refused++; const why = e.message.replace(/“[^”]*”/g, '“_”').slice(0, 70); reasons.set(why, (reasons.get(why) || 0) + 1);
        break;
      }
      done++;
      const where = `run ${run}: ${JSON.stringify(op)}`, removed = new Set(op.remove_groups || []), before = new Map([...g.nodes, ...g.boxes, ...g.types].map(i => [i.id, i])), after = [...h.nodes, ...h.boxes, ...h.types];
      const touched = new Set();
      for (const e of op.groups) for (const m of e.members) touched.add(m);
      for (const e of op.groups) if (e.inside) touched.add(e.id || after.find(i => i.name === e.name).id);
      for (const id of op.ungroup || []) touched.add(id);
      // what `files` took: loose before, in a named file, and now in that group
      for (const e of op.groups.filter(e => e.files)) {
        const path = e.files[0], target = e.id || after.find(i => i.name === e.name).id;
        for (const i of after) {
          const was = before.get(i.id);
          if (!was || touched.has(i.id) || i.kind === 'group' || i.kind === 'module' || !(was.file === path || was.file?.startsWith(path + '/'))) continue;
          if (home(h, i) === target && home(g, was) !== target) { touched.add(i.id); tookFiles++; assert.ok(!CG.chain(g, { parent: home(g, was) }).some(b => (b.kind === 'group' && !removed.has(b.id)) || b.kind === 'class'), where); }
        }
      }
      for (const i of after) {
        const was = before.get(i.id);
        if (!was) continue;
        assert.equal(chainOf(h, i), chainOf(g, was), where);
        if (touched.has(i.id)) continue;
        let p = home(g, was);
        while (p && removed.has(p)) p = before.get(p).parent || null;
        assert.equal(home(h, i), p, `${i.name} changed box. ${where}`);
      }
      for (const e of op.groups) for (const m of e.members) assert.equal(home(h, after.find(i => i.id === m)), e.id || after.find(i => i.name === e.name).id, where);
      assert.equal(after.length, before.size - removed.size + op.groups.filter(e => !e.id && !g.boxes.some(b => b.kind === 'group' && b.name === e.name)).length, where);
      assert.deepEqual(h.edges, g.edges, where);
      // no thing that changed place may sit on a sibling
      const moved = new Set(after.filter(i => { const w = before.get(i.id); return !w || w.x !== i.x || w.y !== i.y; }).map(i => i.id));
      for (const a of after) for (const b of after) {
        if (a === b || !moved.has(a.id) || home(h, a) !== home(h, b) || !meet(rect(h, a), rect(h, b))) continue;
        // unless both were carried along inside the same box
        const wa = before.get(a.id), wb = before.get(b.id);
        assert.ok(wa && wb && a.x - wa.x === b.x - wb.x && a.y - wa.y === b.y - wb.y, `${a.name} overlaps ${b.name}. ${where}`);
      }
      g = h;
    }
  }
  if (process.env.SHOW) console.log(done, refused, [...reasons].sort((a, b) => b[1] - a[1]));
  assert.ok(done > 300, `only ${done} applied, ${refused} refused`);
  assert.ok(tookFiles > 50, `files took only ${tookFiles}`);
});

// ---------- the draft of a reorganization ----------
test('the draft is the waiting arrangements in order, without design edits', () => {
  const round = (id, ops) => ({ id, by: 'agent', summary: id, ops });
  const g = make({ nodes: ['a', 'b', 'c'].map((id, i) => fn(id, i * 400, 0)) });
  g.proposals = [
    round('p1', [{ op: 'arrange', groups: [{ name: 'One', new_id: 'b_one', members: ['a'] }] }]),
    round('p2', [{ op: 'set_description', function: 'c', description: 'Changed.' }]),
    round('p3', [{ op: 'arrange', groups: [{ name: 'One', members: ['b'] }] }]),
    round('p4', [{ op: 'arrange', ungroup: ['nothing'] }]),
    round('p5', [{ op: 'arrange', groups: [{ name: 'Two', members: ['c'] }] }, { op: 'remove', function: 'c' }])
  ];
  const before = JSON.stringify(g), draft = CG.arrangeDraft(g);
  assert.deepEqual(draft.proposals.map(p => p.id), ['p1', 'p3']);
  assert.deepEqual(draft.errors.map(e => e.id), ['p4']);
  assert.deepEqual(['a', 'b', 'c'].map(id => CG.byId(draft.graph, id).parent || null), ['b_one', 'b_one', null]);
  assert.equal(CG.byId(draft.graph, 'c').description || '', '', 'design edits are not in it');
  assert.equal(JSON.stringify(g), before);
  assert.equal(CG.draftSummary(g, draft), '1 group, 2 functions change place');

  const { graph, ids } = CG.acceptDraft(g);
  assert.deepEqual(ids, ['p1', 'p3']);
  assert.deepEqual(graph.proposals.map(p => p.id), ['p2', 'p4', 'p5']);
  assert.equal(CG.byId(graph, 'a').parent, 'b_one');

  assert.match(CG.roundLines(g, 'p3').join('\n'), /One: b/);
  assert.doesNotMatch(CG.roundLines(g, 'p3').join('\n'), /new/, 'the group is there from the round before');
  assert.equal(CG.aboutLine([draft.graph, g], ['b_one', 'a', 'gone']), 'About: group “One” (id b_one); function “a” (id a)');
  const messages = [{ id: 'm1', node: ':arrange', from: 'person' }, { id: 'm2', node: ':arrange', from: 'agent', proposal: 'p1' }, { id: 'm3', node: ':arrange', from: 'agent' }, { id: 'm4', node: ':arrange', from: 'agent', proposal: 'p3' }];
  assert.equal(CG.roundOf(messages, messages[3]), 2);
});

test('the zoomed-out map counts what each box holds and writes only names that can be read', () => {
  const box = (id, x, y, w, h, parent) => ({ id, title: id, x, y, w, h, parent });
  const drawn = [box('Big', 0, 0, 4000, 3000), box('Small', 6000, 0, 400, 300), box('In', 100, 700, 2000, 1500, 'Big'), box('Tiny', 3000, 2500, 200, 200, 'Big')];
  const g = { boxes: drawn, nodes: ['In', 'In', 'Big', 'Tiny', 'Small', ''].map((parent, i) => ({ id: 'n' + i, parent })) };
  const items = CG.overviewBoxes(g, drawn);
  assert.deepEqual(items.map(b => [b.id, b.depth, b.top, b.count]), [['Big', 0, 'Big', 4], ['Small', 0, 'Small', 1], ['In', 1, 'Big', 2], ['Tiny', 1, 'Big', 1]]);

  const area = { x0: 0, y0: 0, x1: 1000, y1: 800 }, width = s => s.length * 8;
  const at = view => CG.chooseLabels(items, view, area, width);
  const apart = list => list.every((a, i) => list.slice(i + 1).every(b => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y));
  const far = at({ x: 20, y: 60, k: .05 });      // Big is 200px wide, Small 20px, the nested ones smaller still
  assert.deepEqual(far.map(l => l.text), ['Big · 4', 'Small · 1', 'In · 2']);
  assert.ok(far[1].w > 400 * .05, 'a top-level name may stick out of its box');
  assert.ok(far[0].size > far[2].size && far.every(l => l.full.includes(' · ')) && apart(far));
  const near = at({ x: 20, y: 60, k: .15 });
  assert.ok(near.some(l => l.id === 'In'), 'nested names appear on zooming in');
  assert.ok(!near.some(l => l.id === 'Tiny'), 'but not where they don’t fit');
  const panned = at({ x: -300, y: 60, k: .15 }).find(l => l.id === 'Big');
  assert.ok(panned.x >= 0 && panned.x < 20, 'a box partly off screen keeps its name on screen');
  assert.ok(apart(at({ x: 20, y: 60, k: .004 })), 'crowded names never overlap');
  assert.deepEqual(at({ x: 5000, y: 60, k: .05 }), []);
});

test('the zoomed-out map keeps the busiest lines between top-level groups, those of a picked one first', () => {
  const link = (a, b, count) => ({ from: { id: a }, to: { id: b }, count });
  const links = [link('a', 'b', 9), link('b', 'a', 7), link('c', 'd', 4), link('a', 'c', 1)];
  const all = CG.groupLines(links, new Set());
  assert.deepEqual(all.map(l => [l.a, l.b, l.count, l.hot]), [['a', 'b', 16, false], ['c', 'd', 4, false], ['a', 'c', 1, false]]);
  assert.ok(all[0].width > all[1].width && all[1].width > all[2].width);
  assert.deepEqual(CG.groupLines(links, new Set(['c']), 2).map(l => [l.a, l.b, l.hot]), [['c', 'd', true], ['a', 'c', true]]);
  const taken = [{ x: 40, y: -10, w: 20, h: 20 }];
  const spot = CG.spotOnLine({ x: 0, y: 0 }, { x: 100, y: 0 }, 10, 10, taken);
  assert.ok(spot.x + spot.w < 40, 'a count steps along its line to stay off a name');
  assert.equal(taken.length, 2);
});
