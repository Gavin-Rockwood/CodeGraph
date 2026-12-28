// Each arrangeable tab keeps its own places and groups; Files is a tree; Default is left alone.
const test = require('node:test'), assert = require('node:assert');
require('../languages/index.js');
const CG = require('../views.js');
require('../changes.js');

const TABS = ['file', 'call', 'type', 'deps', 'flow'];
const fn = (id, file, calls = [], more = {}) => ({ id, name: id, file, inputs: [{ id: id + '_i', name: 'x', type: 'int' }], outputs: [{ id: id + '_o', name: 'y', type: 'int' }], calls, x: 0, y: 0, ...more });
const edge = (a, b) => ({ id: a + '_' + b, from: { node: a, port: a + '_o' }, to: { node: b, port: b + '_i' } });
const sample = (more = {}) => CG.normalize({ version: 2, name: 'S', language: 'python',
  nodes: [fn('main', 'app.py', ['load', 'fit']), fn('load', 'io/read.py'), fn('save', 'io/write.py'), fn('fit', 'math/fit.py', ['peak']), fn('peak', 'math/deep/peak.py'), fn('idle', 'util.py')],
  types: [{ id: 't_a', kind: 'abstract', name: 'Shape', file: 'math/fit.py', x: 900, y: 0 }, { id: 't_b', name: 'Dip', super: 'Shape', file: 'math/fit.py', x: 900, y: 100 }],
  boxes: [{ id: 'b', kind: 'group', name: 'Hand made', x: -20, y: -50, w: 500, h: 300 }], edges: [edge('load', 'fit'), edge('fit', 'save')], ...more });

const ROOT = 'rootpython', IO = 'dpythonio/', MATH = 'dpythonmath/', DEEP = 'dpythonmath/deep/', F = p => 'python:' + p;
const scene = (g, tab, o = {}) => CG.scene(g, tab, o);
const items = s => new Map([...s.cards, ...s.boxes].filter(i => i.item).map(i => [i.item, i]));
const box = (s, id) => s.boxes.find(b => b.id === id);
const at = (s, k) => { const i = items(s).get(k) || box(s, k); return i && [i.x, i.y]; };
const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (b, c) => { const x = c.x + c.w / 2, y = c.y + c.h / 2; return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h; };
const apart = list => { for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) assert.ok(!meets(list[i], list[j]), `${list[i].key} overlaps ${list[j].key}`); };
const units = s => [...s.cards.filter(c => !c.host), ...s.boxes.filter(b => !b.tab)];   // what takes its own room in a tab
const drag = (g, tab, keys, dx, dy, o = {}) => { CG.shiftItems(g, tab, keys, dx, dy, o); CG.dropItems(g, tab, keys, o); };
const dragTo = (g, tab, key, x, y, o = {}) => { const [a, b] = at(scene(g, tab, o), key); drag(g, tab, [key], x - a, y - b, o); };
const bare = s => JSON.stringify({ ...s, under: undefined, parents: undefined, cards: s.cards.map(({ geo, ...c }) => c) });

test('views are cleaned on load, and a graph without them has no key at all', () => {
  const plain = sample();
  assert.ok(!('views' in plain));
  for (const junk of [undefined, null, 4, 'x', [], {}, { file: 3 }, { focus: { pos: { a: [1, 2] } } }, { call: { pos: { a: [1], b: ['1', 2], c: [1, null] }, groups: [null, 5, { id: 'g', items: [] }, { id: 'g2', items: [7, '__proto__'] }] } }]) {
    const g = CG.normalize({ ...CG.pack(plain), views: junk });
    assert.ok(!('views' in g), JSON.stringify(junk));
    assert.equal(JSON.stringify(CG.pack(g)), JSON.stringify(CG.pack(plain)));
  }
  const views = JSON.parse('{"call":{"pos":{"main":[1.5,2],"__proto__":[1,2],"parent":[3,4],"constructor":[5,6]},"groups":[' +
    '{"id":"main","name":"Taken","items":["load","load","fit"],"color":"red","opacity":250,"z":3},' +
    '{"id":"g1","name":"A","items":["fit","save"],"color":"url(x)","opacity":""},{"id":"g1","items":["idle"],"color":"#AABBCC","opacity":0}]},"nope":{"pos":{"a":[1,2]}}}');
  const g = CG.normalize({ ...CG.pack(plain), views }), [a, b, c] = g.views.call.groups;
  assert.deepEqual(Object.keys(g.views), ['call']);
  assert.deepEqual(g.views.call.pos, { main: [1.5, 2], parent: [3, 4], constructor: [5, 6] });
  assert.equal(Object.getPrototypeOf(g.views.call.pos), Object.prototype);
  assert.ok(a.id !== 'main' && b.id === 'g1' && c.id !== 'g1');
  assert.deepEqual([a.items, b.items, c.items], [['load', 'fit'], ['save'], ['idle']]);   // in one group only
  assert.deepEqual([a.color, a.opacity, 'z' in a], ['red', 100, false]);
  assert.ok(!('color' in b) && !('opacity' in b) && c.color === '#aabbcc' && c.opacity === 0);
  const once = JSON.stringify(CG.pack(g));
  assert.equal(JSON.stringify(CG.pack(CG.normalize(JSON.parse(once)))), once);
  assert.deepEqual(JSON.parse(once).views, g.views);
  assert.deepEqual(CG.apply(g, [{ op: 'set_description', function: 'main', description: 'd' }]).views, g.views);
  const other = CG.convert(sample({ views: { call: { pos: { main: [1, 2] } }, file: { pos: { [IO]: [1, 2] } }, deps: { pos: { 'app.py': [1, 2] } } } }), 'julia').graph;
  assert.deepEqual(Object.keys(other.views), ['call']);
});

test('no tab operation changes Default, its boxes or any other tab', () => {
  const g = sample(), stored = () => JSON.stringify([g.nodes, g.types, g.boxes, g.edges]), was = stored(), drawn = bare(scene(g, 'default'));
  const keys = { file: [F('app.py'), F('util.py')], call: ['main', 'peak'], type: ['t_a', 't_b'], deps: ['app.py', 'util.py'], flow: ['load', 'save'] };
  for (const tab of TABS) {
    const others = () => JSON.stringify(Object.entries(g.views || {}).filter(([t]) => t !== tab)), before = others();
    drag(g, tab, [keys[tab][0]], 700, 40);
    assert.ok(CG.groupItems(g, tab, keys[tab], 'Pair', {}), tab);
    drag(g, tab, [g.views[tab].groups[0].id], 30, 30);
    assert.equal(others(), before, tab);
  }
  assert.equal(stored(), was);
  assert.equal(bare(scene(g, 'default')), drawn);
  assert.ok(!('tab' in scene(g, 'default')) && scene(g, 'default').edit);
  for (const tab of TABS) assert.ok(!scene(g, tab).edit && scene(g, tab).tab === tab);
  for (const tab of TABS) CG.resetTab(g, tab);
  assert.ok(!('views' in g));
});

test('an arranged tab leaves every other tab as it was', () => {
  const g = sample(), was = TABS.map(t => bare(scene(g, t)));
  drag(g, 'call', ['main'], 50, 60);
  TABS.forEach((t, i) => t === 'call' ? assert.notEqual(bare(scene(g, t)), was[i]) : assert.equal(bare(scene(g, t)), was[i], t));
});

test('Files is a tree: folders by depth, files before subfolders, nothing overlapping', () => {
  const g = sample(), s = scene(g, 'file'), m = items(s);
  assert.deepEqual([ROOT, MATH, DEEP].map(k => m.get(k).x), [0, 270, 540]);
  assert.equal(m.get(MATH).title, 'math/'); assert.equal(m.get(MATH).sub, '2 files'); assert.equal(m.get(ROOT).sub, '6 files');
  assert.equal(m.get(F('app.py')).y, m.get(ROOT).y, 'level with its first child');
  assert.ok(m.get(F('app.py')).y < m.get(F('util.py')).y && m.get(F('util.py')).y < m.get(IO).y && m.get(IO).y < m.get(MATH).y);
  assert.ok(s.cards.filter(c => c.kind === 'folder').every(c => c.w === 200 && c.id === null));
  apart(units(s));
  const lines = s.wires.filter(w => w.kind === 'tree'), line = lines.find(w => w.ends[1] === F('math/fit.py'));
  assert.equal(lines.length, items(s).size - 1); assert.ok(lines.every(w => w.id === null));
  assert.deepEqual(line.ends, [MATH, F('math/fit.py')]);
  assert.deepEqual(line.a, { x: m.get(MATH).x + 200, y: m.get(MATH).y + 29 });
  assert.deepEqual(line.b, { x: m.get(F('math/fit.py')).x, y: m.get(F('math/fit.py')).y + 29 });
  const shut = new Set([F('math/fit.py'), F('app.py')]), c = scene(g, 'file', { toggled: shut });   // few functions: toggling closes
  assert.equal(items(c).get(F('math/fit.py')).h, 58); apart(units(c));
});

test('a closed folder hides what is in it, and wires end on its card', () => {
  const g = sample(), s = scene(g, 'file', { toggled: new Set([MATH]) }), m = items(s), card = m.get(MATH);
  assert.equal(card.open, false); assert.ok(!m.has(F('math/fit.py')) && !m.has(DEEP));
  assert.ok(!s.cards.some(c => c.id === 'fit' || c.id === 'peak' || c.id === 't_a'));
  const call = s.wires.find(w => w.id === 'call:main:m1:fit');
  assert.deepEqual(call.a, { x: card.x + card.w, y: card.y + card.h / 2 });
  assert.ok(!s.wires.some(w => w.id === 'call:fit:m1:peak'), 'both ends inside');
  assert.ok(s.wires.some(w => w.id === 'fit_save'));
  const none = scene(g, 'file', { toggled: new Set([ROOT]) });
  assert.deepEqual(none.cards.map(c => c.item), [ROOT]); assert.equal(none.wires.length, 0);
});

test('in Files a moved folder takes its subtree with it', () => {
  const g = sample(), was = items(scene(g, 'file'));
  drag(g, 'file', [MATH, F('math/fit.py')], 40, 500);   // the file is inside the folder: moved once
  assert.deepEqual(g.views.file.pos, { [MATH]: [40, 500] });
  for (const [k, c] of items(scene(g, 'file'))) { const w = was.get(k), moved = [MATH, DEEP, F('math/fit.py'), F('math/deep/peak.py')].includes(k) || k === F('math/fit.py'); assert.deepEqual([c.x - w.x, c.y - w.y], moved ? [40, 500] : [0, 0], k); }
  drag(g, 'file', [MATH], -40, -500);
  assert.ok(!('views' in g), 'back where it was leaves nothing behind');
});

test('a group is a block in the tree, where its first member was', () => {
  const g = sample(), was = items(scene(g, 'file'));
  const id = CG.groupItems(g, 'file', [F('util.py'), DEEP, ROOT, F('math/deep/peak.py')], 'Tools', {});
  assert.deepEqual(g.views.file.groups[0].items.sort(), [DEEP, F('util.py')].sort(), 'no root, and nothing already in a picked folder');
  const s = scene(g, 'file'), m = items(s), b = box(s, id);
  assert.deepEqual([b.tab, b.kind, b.title], [true, 'group', 'Tools']);
  assert.equal(m.get(F('util.py')).x, 270); assert.equal(m.get(F('util.py')).y, was.get(F('util.py')).y + 50);
  assert.equal(m.get(DEEP).x, 270, 'stacked with it');
  assert.ok(m.get(DEEP).y > m.get(F('util.py')).y);
  for (const k of [F('util.py'), DEEP, F('math/deep/peak.py')]) assert.ok(inside(b, m.get(k)), k + ' is in the box');
  for (const k of [ROOT, F('app.py'), IO, MATH, F('math/fit.py')]) assert.ok(!meets(b, m.get(k)), k + ' is not');
  apart(units(s));
  assert.ok(b.holds.includes('peak') && b.holds.includes('idle') && !b.holds.includes('main'));
  assert.deepEqual(s.wires.find(w => w.ends[1] === DEEP).ends, [MATH, DEEP], 'the line still runs from the real folder');
  const open = scene(g, 'file', { toggled: new Set([F('util.py')]) }); assert.ok(box(open, id).h !== b.h, 'it changes with its files');
  apart(units(open));
  drag(g, 'file', [id], 500, 20);
  assert.deepEqual(g.views.file.pos, { [id]: [500, 20] });
  assert.deepEqual(at(scene(g, 'file'), F('util.py')), [m.get(F('util.py')).x + 500, m.get(F('util.py')).y + 20]);
  CG.ungroup(g, 'file', id);
  assert.ok(!('views' in g));
});

test('what is in a grouped folder stays with it', () => {
  const g = sample({ views: { file: { groups: [{ id: 'one', items: [MATH] }, { id: 'two', items: [F('math/fit.py'), F('app.py')] }] } } });
  const s = scene(g, 'file');
  assert.ok(inside(box(s, 'one'), items(s).get(F('math/fit.py'))));
  assert.ok(!box(s, 'two').holds.includes('fit'));
  assert.equal(CG.groupItems(g, 'file', [F('math/fit.py')], 'No', {}), null);
  assert.equal(CG.groupItems(g, 'file', [ROOT], 'No', {}), null);
});

test('in Files a file joins a group when dropped in it, and lands where it is dropped when taken out', () => {
  const g = sample(), o = { toggled: new Set([F('app.py'), F('util.py'), F('io/read.py'), F('io/write.py')]) };
  const id = CG.groupItems(g, 'file', [F('io/read.py'), F('io/write.py')], 'Disk', o);
  drag(g, 'file', [id], 600, 0, o);
  const b = box(scene(g, 'file', o), id);
  dragTo(g, 'file', F('util.py'), b.x + 40, b.y + 60, o);
  assert.ok(g.views.file.groups[0].items.includes(F('util.py')));
  assert.ok(!(F('util.py') in (g.views.file.pos || {})), 'a joiner keeps no offset');
  assert.ok(inside(box(scene(g, 'file', o), id), items(scene(g, 'file', o)).get(F('util.py'))));
  for (const k of [F('util.py'), F('io/read.py')]) {
    dragTo(g, 'file', k, 1500, 40, o);
    assert.deepEqual(at(scene(g, 'file', o), k), [1500, 40], k);
    assert.ok(!g.views.file.groups[0].items.includes(k));
  }
  dragTo(g, 'file', F('app.py'), 1500, 900, o);
  assert.deepEqual(at(scene(g, 'file', o), F('app.py')), [1500, 900], 'a plain file too');
  const last = F('io/write.py'), was = at(scene(g, 'file', o), last);
  drag(g, 'file', [last], 900, 300, o);                      // all of the members: the group goes along
  assert.deepEqual(g.views.file.groups[0].items, [last]);
  assert.deepEqual(at(scene(g, 'file', o), last), [was[0] + 900, was[1] + 300]);
});

test('a drag that takes the only member into another group removes the emptied one', () => {
  const g = sample(), a = CG.groupItems(g, 'file', [F('app.py')], 'A', {}), c = CG.groupItems(g, 'file', [F('util.py'), F('math/fit.py')], 'B', {});
  const b = box(scene(g, 'file'), c);
  dragTo(g, 'file', F('app.py'), b.x + 20, b.y + 40);
  assert.deepEqual(g.views.file.groups.map(q => q.id), [c]);
  assert.ok(!g.views.file.pos?.[a]);
});

test('in the other tabs: pinned, grouped, joined and left', () => {
  const g = sample(), before = items(scene(g, 'call'));
  assert.ok(scene(g, 'call').boxes.some(b => b.kind === 'note'));
  CG.shiftItems(g, 'call', ['main'], 10, 20, {});
  assert.deepEqual(g.views.call.pos.main, [before.get('main').x + 10, before.get('main').y + 20]);
  assert.equal(Object.keys(g.views.call.pos).length, before.size, 'everything is pinned');
  assert.ok(!scene(g, 'call').boxes.some(b => b.kind === 'note'));
  const id = CG.groupItems(g, 'call', ['main', 'idle'], 'G', {});
  const s = scene(g, 'call'), b = box(s, id), m = items(s);
  assert.deepEqual(b.holds.sort(), ['idle', 'main']);
  for (const [k, c] of m) assert.equal(meets(b, c), k === 'main' || k === 'idle', k + ': gather leaves no other card inside');
  dragTo(g, 'call', 'save', 4000, 4000);
  assert.deepEqual(at(scene(g, 'call'), 'save'), [4000, 4000]);
  const mid = box(scene(g, 'call'), id);
  dragTo(g, 'call', 'save', mid.x + 40, mid.y + 60);
  assert.ok(g.views.call.groups[0].items.includes('save'));
  dragTo(g, 'call', 'save', 4000, 4000);
  assert.ok(!g.views.call.groups[0].items.includes('save'));
  const all = items(scene(g, 'call'));
  drag(g, 'call', ['main', 'idle'], 300, 3000);             // every member: the group keeps them
  assert.deepEqual(g.views.call.groups[0].items.sort(), ['idle', 'main']);
  assert.deepEqual(at(scene(g, 'call'), 'idle'), [all.get('idle').x + 300, all.get('idle').y + 3000]);
  drag(g, 'call', [id], 5, 5);
  assert.deepEqual(at(scene(g, 'call'), 'idle'), [all.get('idle').x + 305, all.get('idle').y + 3005]);
  const merged = CG.groupItems(g, 'call', [id, 'fit'], 'Both', {});
  assert.deepEqual(g.views.call.groups.map(q => [q.id, q.items.sort()]), [[merged, ['fit', 'idle', 'main']]]);
  const kept = at(scene(g, 'call'), 'fit');
  CG.ungroup(g, 'call', merged);
  assert.deepEqual(at(scene(g, 'call'), 'fit'), kept, 'the cards stay');
});

test('dragged cards are left out of their group’s box, unless all are dragged', () => {
  const g = sample(), id = CG.groupItems(g, 'type', ['t_a', 't_b'], 'G', {});
  const full = box(scene(g, 'type'), id), one = box(scene(g, 'type', { loose: new Set(['t_b']) }), id), both = box(scene(g, 'type', { loose: new Set(['t_a', 't_b']) }), id);
  assert.ok(one.w * one.h < full.w * full.h);
  assert.deepEqual(both, full);
});

test('a new function in an arranged tab goes below everything', () => {
  const g = sample();
  drag(g, 'call', ['main'], 30, 400);
  CG.groupItems(g, 'call', ['fit', 'peak'], 'G', {});
  const low = Math.max(...[...scene(g, 'call').cards, ...scene(g, 'call').boxes].map(i => i.y + i.h));
  const h = CG.apply(g, [{ op: 'add_function', name: 'fresh', file: 'app.py', id: 'fresh' }, { op: 'add_call', function: 'main', call: 'fresh' }]);
  const s = scene(h, 'call'), c = items(s).get('fresh');
  assert.ok(c.y >= low); apart(s.cards);
});

test('a rebuild’s removed things still draw, and old wires end on a closed folder', () => {
  const base = sample(), g = CG.normalize(CG.pack(base));
  CG.OPS.remove_call(g, { function: 'main', call: 'fit' });
  const ch = CG.changes(CG.changeBase(base), g), o = { toggled: new Set([MATH]) }, s = CG.scene(CG.withGhosts(g, ch), 'file', o);
  CG.markScene(s, ch);
  const [w] = CG.ghostWires(s, 'file', ch, base), card = items(s).get(MATH);
  assert.deepEqual(w.a, { x: card.x + card.w, y: card.y + 29 });
});

test('what a rectangle catches in a tab, and what asks for the menu', () => {
  const g = sample(), s = scene(g, 'file'), m = items(s);
  const id = CG.groupItems(g, 'file', [F('util.py')], 'G', {}), t = scene(g, 'file');
  const c = m.get(F('app.py'));
  assert.deepEqual(CG.within(s, { x: c.x + 5, y: c.y + 5, w: 5, h: 5 }), [F('app.py')]);
  assert.ok(CG.within(t, { x: -100, y: -100, w: 3000, h: 3000 }).includes(id));
  assert.ok(!CG.within(t, { x: items(t).get(F('util.py')).x, y: items(t).get(F('util.py')).y, w: 5, h: 5 }).includes(id), 'a group only whole');
  assert.ok(CG.within(t, { x: -100, y: -100, w: 3000, h: 3000 }).every(k => k === id || items(t).has(k)), 'no function cards in Files');
  assert.deepEqual(CG.inRect(s, { x: c.x, y: c.y, w: c.w, h: c.h }), [F('app.py')]);

  assert.ok(CG.rightPress({ button: 2 }, false) && CG.rightPress({ button: 0, ctrlKey: true }, true));
  assert.ok(!CG.rightPress({ button: 0, ctrlKey: true }, false) && !CG.rightPress({ button: 0 }, true) && !CG.rightPress({ button: 1 }, true));
  assert.equal(CG.menuTarget(g, 'main'), 'main');
  for (const [k, ghost] of [['t_a'], ['b'], ['gone'], [undefined], [ROOT], ['main', true]]) assert.equal(CG.menuTarget(g, k, ghost), null, String(k));
  assert.deepEqual(CG.keepInside(790, 590, 170, 90, 800, 600), { x: 622, y: 502 });
  assert.deepEqual(CG.keepInside(-5, 20, 170, 90, 800, 600), { x: 8, y: 20 });
});

const rects = s => new Map(s.boxes.filter(b => b.tab).map(b => [b.id, { x: b.x, y: b.y, w: b.w, h: b.h }]));
// A drag as the editor does it, with the boxes as they were before it. Returns what was highlighted and the members after.
const nudge = (g, tab, id, k, dx, dy, o = {}) => {
  const s = scene(g, tab, o), was = rects(s), aimed = CG.dropAt(s, g.views[tab].groups, [k], dx, dy);
  CG.shiftItems(g, tab, [k], dx, dy, o); const over = CG.dropTargets(g, tab, [k], o, was); CG.dropItems(g, tab, [k], o, was);
  assert.deepEqual([...aimed], [...over], 'the large-scene highlight agrees');
  return [over.has(id), g.views[tab].groups.find(q => q.id === id).items.includes(k)];
};

for (const [tab, a, b] of [['call', 'main', 'idle'], ['file', F('app.py'), F('util.py')]]) test(`the outermost member stays when nudged and leaves when dragged well out (${tab})`, () => {
  const g = sample(), id = CG.groupItems(g, tab, [a, b], 'G', {}), m = items(scene(g, tab));
  const last = [a, b].sort((p, q) => m.get(q).y - m.get(p).y || m.get(q).x - m.get(p).x)[0], was = at(scene(g, tab), last);
  for (const [dx, dy] of [[0, 10], [10, 0]]) {
    assert.deepEqual(nudge(g, tab, id, last, dx, dy), [true, true]);
    if (tab === 'file') assert.deepEqual(at(scene(g, tab), last), was, 'it keeps its slot in the tree');
  }
  assert.deepEqual(nudge(g, tab, id, last, 2000, 2000), [false, false]);
});

test('another group takes a member from inside its own box only if it is smaller', () => {
  // main and idle make a large box; the other group lies over it, smaller than it or larger.
  for (const [others, taken] of [[{ save: [300, 200] }, true], [{ save: [-200, -200], peak: [1400, 900] }, false]]) {
    const g = sample({ views: { call: { pos: { main: [0, 0], idle: [800, 500], fit: [3000, 0], load: [3300, 0], ...others }, groups: [{ id: 'mine', items: ['main', 'idle'] }, { id: 'other', items: Object.keys(others) }] } } });
    const to = items(scene(g, 'call')).get('save');
    const [, kept] = nudge(g, 'call', 'mine', 'main', taken ? to.x : 200, taken ? to.y : 150);
    assert.equal(kept, !taken); assert.equal(g.views.call.groups.find(q => q.id === 'other').items.includes('main'), taken);
  }
});

test('a crowded Files view draws only the connections that matter now', () => {
  const many = Array.from({ length: 62 }, (_, i) => fn('n' + i, `a/f${i}.py`, ['hub']));
  const g = CG.normalize({ version: 2, language: 'python', nodes: [...many, fn('hub', 'b/hub.py'), fn('x', 'b/x.py', ['y']), fn('y', 'c/y.py')], edges: [edge('n0', 'n1')] });
  const s = scene(g, 'file'), show = o => CG.shownWires(s, o).filter(w => w.kind !== 'tree').map(w => w.id).sort();
  assert.ok(CG.crowded(s));
  assert.deepEqual(show(), []);
  assert.equal(CG.shownWires(s).length, s.wires.filter(w => w.kind === 'tree').length, 'the tree stays');
  const xy = 'call:x:m1:y', n0 = ['call:n0:m1:hub', 'n0_n1'];
  assert.deepEqual(show({ sel: 'n0' }), n0);
  assert.deepEqual(show({ sel: xy }), [xy]);
  assert.deepEqual(show({ hits: new Set([xy]) }), [xy]);
  assert.deepEqual(show({ sel: F('a/f0.py') }), n0);
  assert.deepEqual(show({ sel: 'dpythonc/' }), [xy]);
  assert.deepEqual(show({ chosen: new Set(['y', F('a/f0.py')]) }), [xy, ...n0].sort());
  assert.deepEqual(show({ busy: { wire: 'n0_n1' } }), ['n0_n1']);
  assert.deepEqual(show({ busy: { node: 'y' } }), [xy]);
  s.wires.find(w => w.id === xy).mark = 'added'; assert.deepEqual(show(), [xy]); delete s.wires.find(w => w.id === xy).mark;
  s.wires.find(w => w.id === xy).ghost = true; assert.deepEqual(show(), [xy]); delete s.wires.find(w => w.id === xy).ghost;
  const id = CG.groupItems(g, 'file', ['dpythonb/', 'dpythonc/'], 'G', {}), t = scene(g, 'file');
  assert.deepEqual(CG.shownWires(t, { sel: id }).filter(w => w.kind !== 'tree').map(w => w.id), [xy], 'both ends in the group');
  const few = scene(sample(), 'file');
  assert.ok(!CG.crowded(few) && CG.shownWires(few) === few.wires);
  assert.ok(!CG.crowded(scene(g, 'default')), 'only Files');
});
