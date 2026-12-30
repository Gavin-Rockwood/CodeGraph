// Filtering the default view by file or folder: the keys, the tree, showing and hiding, and what the scene keeps.
const test = require('node:test'), assert = require('node:assert');
require('../languages/index.js');
const CG = require('../views.js');

const fn = (id, file, more = {}) => ({ id, name: id, file, inputs: [{ id: id + '_i', name: 'x', type: 'int' }], outputs: [{ id: id + '_o', name: 'y', type: 'int' }], calls: [], x: 0, y: 0, ...more });
const graph = (more = {}) => CG.normalize({ version: 2, name: 'S', language: 'python', nodes: [], types: [], boxes: [], edges: [], ...more });
const base = () => graph({ nodes: [fn('a', 'main.py'), fn('b', 'io/read.py'), fn('c', 'io/deep/x.py'), fn('d', 'iox/y.py')] });
const H = (...k) => new Set(k), list = s => [...s].sort();
const scene = (g, hidden) => CG.filterScene(g, CG.scene(g, 'default'), hidden), ids = l => l.map(i => i.id).sort();
const leaves = n => n.kids.length ? n.kids.flatMap(leaves) : [n.key];
const visible = (g, hidden) => CG.filterTree(g).flatMap(leaves).filter(k => !CG.isHidden(hidden, k)).sort();
const P = 'python:';

test('the tree has a root for the language, files before folders, and counts', () => {
  const [r, ...rest] = CG.filterTree(base());
  assert.equal(rest.length, 0); assert.equal(r.key, P); assert.equal(r.files, 4);
  assert.deepEqual(r.kids.map(k => [k.key, k.name, k.files]), [[P + 'main.py', 'main.py', 1], [P + 'io/', 'io/', 2], [P + 'iox/', 'iox/', 1]]);
  assert.deepEqual(r.kids[1].kids.map(k => k.key), [P + 'io/read.py', P + 'io/deep/']);
});

test('a folder key hides what is under it, not a sibling with the same start', () => {
  const h = H(P + 'io/');
  for (const k of ['io/read.py', 'io/deep/x.py', 'io/deep/', 'io/']) assert.equal(CG.isHidden(h, P + k), true, k);
  for (const k of ['iox/y.py', 'iox/', 'main.py', '']) assert.equal(CG.isHidden(h, P + k), false, k);
  assert.equal(CG.isHidden(H(P + 'io'), P + 'io/read.py'), false);
  assert.equal(CG.isHidden(H(P), P + 'io/read.py'), true);
  assert.deepEqual(ids(scene(base(), h).cards), ['a', 'd']);
});

test('a new file stays hidden in a hidden folder and shows elsewhere', () => {
  const g = base(), h = H(P + 'io/');
  g.nodes.push(CG.newNode({ id: 'n', name: 'n', file: 'io/new.py' }, 'python'), CG.newNode({ id: 'm', name: 'm', file: 'other/new.py' }, 'python'));
  assert.deepEqual(ids(scene(g, h).cards), ['a', 'd', 'm']);
});

test('a function with methods in several files shows if any of them does', () => {
  const g = base(), n = g.nodes[0];
  n.methods.push({ ...structuredClone(n.methods[0]), id: 'm2', file: 'io/read.py' });
  assert.deepEqual(list(CG.filterFiles(g).get('a')), [P + 'io/read.py', P + 'main.py']);
  assert.ok(ids(scene(g, H(P + 'main.py')).cards).includes('a'));
  assert.ok(!ids(scene(g, H(P + 'main.py', P + 'io/')).cards).includes('a'));
});

test('hiding and showing again goes back to nothing hidden', () => {
  const g = base(), t = CG.filterTree(g), none = H();
  for (const k of [P, P + 'io/', P + 'io/deep/x.py', P + 'main.py']) {
    const h = CG.setShown(t, none, k, false);
    assert.deepEqual(list(h), [k]);
    assert.deepEqual(list(CG.setShown(t, h, k, true)), [], k);
  }
  assert.equal(none.size, 0, 'the old set is left alone');
  assert.deepEqual(list(CG.setShown(t, H(P + 'io/read.py', P + 'io/deep/x.py', P + 'main.py'), P + 'io/', false)), [P + 'io/', P + 'main.py']);
  assert.deepEqual(list(CG.setShown(t, H(P + 'io/'), P + 'io/read.py', false)), [P + 'io/']);
});

test('showing one file in a hidden folder changes nothing else', () => {
  const g = base(), t = CG.filterTree(g);
  for (const from of [H(P + 'io/'), H(P), H(P + 'io/', P + 'main.py')]) {
    const h = CG.setShown(t, from, P + 'io/deep/x.py', true);
    assert.deepEqual(visible(g, h), [...visible(g, from), P + 'io/deep/x.py'].sort());
  }
  assert.deepEqual(list(CG.setShown(t, H(P + 'io/'), P + 'io/deep/x.py', true)), [P + 'io/read.py']);
});

test('showing a file the tree does not have still shows it', () => {
  const g = base(), t = CG.filterTree(g);
  for (const k of [P + 'io/gone.py', P + 'new/dir/z.py', 'other:q']) {
    const from = k.startsWith(P) ? H(P) : H('other:'), h = CG.setShown(t, from, k, true);
    assert.equal(CG.isHidden(h, k), false, k);
    if (k.startsWith(P)) assert.deepEqual(visible(g, h), [], k);
  }
});

test('only one file or folder', () => {
  const g = base(), t = CG.filterTree(g);
  assert.deepEqual(visible(g, CG.onlyShown(t, P + 'io/read.py')), [P + 'io/read.py']);
  assert.deepEqual(visible(g, CG.onlyShown(t, P + 'io/')), [P + 'io/deep/x.py', P + 'io/read.py']);
  assert.deepEqual(visible(g, CG.onlyShown(t, P)), visible(g, H()));
});

test('two languages have a root each, and only hides the other', () => {
  const g = base(); g.nodes.push(CG.newNode({ id: 'j', name: 'j', lang: 'julia', file: 'io/read.jl' }, 'julia'));
  const t = CG.filterTree(g);
  assert.deepEqual(t.map(r => r.key).sort(), ['julia:', P]);
  assert.deepEqual(ids(scene(g, H(P + 'io/')).cards), ['a', 'd', 'j']);
  assert.deepEqual(ids(scene(g, CG.onlyShown(t, 'julia:io/')).cards), ['j']);
});

test('wires need both ends, and boxes need something visible inside', () => {
  const g = graph({ nodes: [fn('a', 'main.py', { calls: ['b'], x: 40, y: 60 }), fn('b', 'io/read.py', { x: 640, y: 60 })],
    boxes: [['g1', 'group', 0], ['g2', 'group', 600], ['g3', 'module', 2000]].map(([id, kind, x]) => ({ id, kind, name: id, x, y: 0, w: 400, h: 500 })),
    edges: [{ id: 'e', from: { node: 'a', port: 'a_o' }, to: { node: 'b', port: 'b_i' } }] });
  assert.equal(scene(g, H()).wires.length, 2);
  const s = scene(g, H(P + 'io/'));
  assert.deepEqual(ids(s.cards), ['a']); assert.deepEqual(ids(s.all), ['a', 'b']);
  assert.deepEqual(ids(s.boxes), ['g1', 'g3'], 'an empty box stays');
  assert.equal(s.wires.length, 0); assert.equal(s.allWires.length, 2);
});

test('a class box shows by its own file, or by what is in it', () => {
  const g = graph({ boxes: [{ id: 'c', kind: 'class', name: 'C', file: 'io/c.py', x: 0, y: 0, w: 500, h: 400 }, { id: 'out', kind: 'group', name: 'out', x: -50, y: -60, w: 700, h: 600 }] });
  assert.deepEqual(ids(scene(g, H(P + 'main.py')).boxes), ['c', 'out']);
  assert.deepEqual(ids(scene(g, H(P + 'io/')).boxes), [], 'the group has something in it, all hidden');
});

test('types count as inside the group their centre is in', () => {
  const g = graph({ types: [{ id: 't', name: 'T', file: 'io/t.py', x: 40, y: 60 }], boxes: [{ id: 'g1', kind: 'group', name: 'g1', x: 0, y: 0, w: 600, h: 400 }], nodes: [fn('a', 'main.py', { x: 2000 })] });
  assert.deepEqual(ids(scene(g, H(P + 'main.py')).boxes), ['g1']);
  assert.deepEqual(ids(scene(g, H(P + 'io/')).boxes), []);
});

test('what to show so that a hidden thing is seen', () => {
  const g = graph({ nodes: [fn('a', 'main.py'), fn('b', 'io/read.py', { x: 640, y: 60 })], types: [{ id: 't', name: 'T', file: 'io/t.py', x: 640, y: 300 }],
    boxes: [{ id: 'g1', kind: 'group', name: 'g1', x: 600, y: 0, w: 400, h: 600 }] });
  const need = CG.toReveal(g, H(P + 'io/'));
  assert.deepEqual(need('a'), []); assert.deepEqual(need('nothing'), []);
  assert.deepEqual(need('b'), [P + 'io/read.py']);
  assert.deepEqual(need('g1').sort(), [P + 'io/read.py', P + 'io/t.py']);
});

test('nothing hidden leaves the scene as it is, and the graph is never changed', () => {
  const g = base(), was = JSON.stringify(g), s = CG.scene(g, 'default');
  assert.equal(CG.filterScene(g, s, H()), s);
  const n = s.cards.length; CG.filterScene(g, s, H(P + 'io/')); CG.onlyShown(CG.filterTree(g), P + 'main.py');
  assert.equal(s.cards.length, n); assert.equal(JSON.stringify(g), was);
});

test('3000 cards are filtered quickly', () => {
  const g = graph({ nodes: Array.from({ length: 3000 }, (_, i) => fn('n' + i, `d${i % 30}/f${i % 300}.py`, { x: (i % 60) * 300, y: Math.floor(i / 60) * 200 })),
    boxes: Array.from({ length: 100 }, (_, i) => ({ id: 'b' + i, kind: 'group', name: 'b' + i, x: i * 900, y: 0, w: 800, h: 900 })) });
  const s = CG.scene(g, 'default'), hidden = new Set(Array.from({ length: 150 }, (_, i) => P + `d${i % 30}/f${i}.py`));
  const t = performance.now(), out = CG.filterScene(g, s, hidden), took = performance.now() - t;
  assert.ok(out.cards.length > 0 && out.cards.length < 3000);
  assert.ok(took < 200, `${took} ms`);
});

// ---------- tags and the other attributes ----------
const tagged = () => graph({ nodes: [fn('a', 'main.py', { tags: ['IO', 'slow'], decorators: ['cache'], status: 'tested' }), fn('b', 'io/read.py', { tags: ['io'], status: 'implemented', x: 640 }),
  fn('c', 'io/deep/x.py', { x: 1300 }), fn('d', 'iox/y.py', { x: 1900 })], types: [{ id: 't', name: 'T', file: 'io/t.py', tags: ['ui/web'], x: 0, y: 900 }, { id: 'e', name: 'E', kind: 'enum', values: ['a'], x: 700, y: 900 }] });
const shown = (g, h) => ids(scene(g, h).cards);
const section = (g, id) => CG.filterSections(g).find(s => s.id === id).values.map(v => [v.key, v.count]);

test('each section lists its values with the cards that have them', () => {
  const g = tagged();
  assert.deepEqual(section(g, 'tag'), [['@tag:io', 2], ['@tag:slow', 1], ['@tag:ui/web', 1], ['@tag:', 3]]);
  assert.equal(CG.filterSections(g)[0].values[0].name, 'IO', 'the first spelling');
  assert.deepEqual(section(g, 'kind'), [['@kind:function', 4], ['@kind:record', 1], ['@kind:enum', 1]]);
  assert.deepEqual(section(g, 'status'), [['@status:', 2], ['@status:implemented', 1], ['@status:tested', 1]]);
  assert.deepEqual(section(g, 'dec'), [['@dec:cache', 1], ['@dec:', 3]]);
});

test('an item shows when every section has a value of it that is not hidden', () => {
  const g = tagged();
  assert.deepEqual(shown(g, H('@tag:io')), ['a', 'c', 'd', 'e', 't'], 'a has another tag');
  assert.deepEqual(shown(g, H('@tag:io', '@tag:slow')), ['c', 'd', 'e', 't']);
  assert.deepEqual(shown(g, H('@tag:')), ['a', 'b', 't']);
  assert.deepEqual(shown(g, H('@tag:io', '@tag:slow', P + 'iox/')), ['c', 'e', 't']);
  assert.deepEqual(shown(g, H('@kind:function')), ['e', 't']);
  assert.deepEqual(shown(g, H('@status:')), ['a', 'b', 'e', 't'], 'types have no status');
  assert.deepEqual(shown(g, H('@dec:')), ['a', 'e', 't'], 'decorators are for functions');
});

test('an @ key matches exactly, so a slash in a tag is not a folder', () => {
  const g = tagged();
  assert.equal(CG.isHidden(H('@tag:ui/'), '@tag:ui/web'), false);
  assert.equal(CG.isHidden(H('@tag:'), '@tag:io'), false);
  assert.ok(shown(g, H('@tag:ui/')).includes('t'));
  assert.ok(!shown(g, H('@tag:ui/web')).includes('t'));
});

test('a method in a class has the tags of the class, and the class box follows its own', () => {
  const g = graph({ boxes: [{ id: 'k', kind: 'class', name: 'K', file: 'k.py', tags: ['db'], x: 0, y: 0, w: 500, h: 600 }], nodes: [fn('m', '', { x: 20, y: 60 })] });
  assert.deepEqual(section(g, 'tag'), [['@tag:db', 2]]);
  assert.deepEqual(shown(g, H('@tag:db')), []); assert.deepEqual(ids(scene(g, H('@tag:db')).boxes), []);
  assert.deepEqual(ids(scene(g, H('@kind:class')).boxes), ['k'], 'something visible inside');
});

test('only one value leaves the other sections alone', () => {
  const g = tagged(), t = CG.filterTree(g);
  assert.deepEqual(list(CG.onlyValue(CG.filterSections(g)[0].values, H(P + 'iox/', '@kind:enum', '@tag:gone'), '@tag:slow')), ['@kind:enum', '@tag:', '@tag:io', '@tag:ui/web', P + 'iox/']);
  const h = CG.onlyShown(t, P + 'main.py', H('@tag:io', P + 'main.py'));
  assert.ok(h.has('@tag:io') && !CG.isHidden(h, P + 'main.py') && CG.isHidden(h, P + 'io/read.py'));
});

test('revealing shows only what blocks the thing', () => {
  const g = tagged(), from = H('@tag:io', '@status:implemented', '@kind:enum', P + 'iox/');
  const need = CG.toReveal(g, from);
  assert.deepEqual(need('a'), [], 'it has a visible tag');
  assert.deepEqual(need('b').sort(), ['@status:implemented', '@tag:io']);
  assert.deepEqual(need('e'), ['@kind:enum']); assert.deepEqual(need('d'), [P + 'iox/y.py']);
  assert.deepEqual(list(CG.showKeys(g, from, need('b'))), ['@kind:enum', P + 'iox/']);
  assert.deepEqual(list(CG.showKeys(g, from, need('d'))), ['@kind:enum', '@status:implemented', '@tag:io']);
});

test('keys for values that are gone hide nothing', () => {
  const g = tagged();
  assert.equal(scene(g, H('@tag:gone', '@dec:gone', '@kind:alias')).cards.length, 6);
});

// ---------- tags in the model ----------
test('tags are cleaned on functions, types and class boxes, and on nothing else', () => {
  const raw = [' #io ', 'IO', '', '  ', 'Slow', '#', 7];
  const g = graph({ nodes: [fn('a', '', { tags: raw })], types: [{ id: 't', name: 'T', tags: raw }], boxes: [{ id: 'k', kind: 'class', name: 'K', tags: raw }, { id: 'm', kind: 'group', name: 'g', tags: raw }] });
  for (const i of [g.nodes[0], g.types[0], g.boxes[0]]) assert.deepEqual(i.tags, ['io', 'Slow', '7'], i.id);
  assert.ok(!('tags' in g.boxes[1]));
  assert.ok(!('tags' in CG.newNode({}, 'python')), 'no key unless set');
  assert.deepEqual(CG.cleanTags('io'), []);
});

test('a graph without tags is stored as before, and tags survive a round trip', () => {
  const g = CG.example(), was = JSON.stringify(CG.pack(g));
  assert.ok(!was.includes('"tags"'));
  assert.equal(JSON.stringify(CG.pack(CG.normalize(JSON.parse(was)))), was);
  g.nodes[0].tags = ['io']; g.types[0].tags = ['x']; g.boxes.find(b => b.kind === 'class').tags = ['y'];
  const h = CG.normalize(JSON.parse(JSON.stringify(CG.pack(g))));
  assert.deepEqual([h.nodes[0].tags, h.types[0].tags, h.boxes.find(b => b.kind === 'class').tags], [['io'], ['x'], ['y']]);
});

const tagAll = g => { const h = structuredClone(g); for (const i of [...h.nodes, ...h.types, ...h.boxes.filter(b => b.kind === 'class')]) i.tags = ['z']; return h; };

test('tags change no code, no rebuild plan and no comparison', () => {
  require('../changes.js');
  const g = CG.example(), h = tagAll(g);
  const code = x => Object.entries(CG.generate(x)).filter(([f]) => f !== 'graph.json');
  assert.deepEqual(code(h), code(g));
  assert.deepEqual(CG.changes(CG.changeBase(g), h).items, []);
  assert.deepEqual(CG.diff(g, h).list, []);
});

test('undoing a change to a type in a rebuild keeps its tags', () => {
  require('../changes.js');
  const g = CG.example(), ix = CG.changeBase(structuredClone(g));
  g.types[0].description = 'Other'; g.types[0].tags = ['z'];
  assert.ok(CG.putBack(g, ix, CG.changes(ix, g).items[0]));
  assert.deepEqual(g.types[0].tags, ['z']); assert.notEqual(g.types[0].description, 'Other');
});

test('tags survive conversion to another language', () => {
  const h = CG.convert(tagAll(CG.example()), 'julia').graph;
  for (const i of [...h.nodes, ...h.types, ...h.boxes.filter(b => b.kind === 'class')]) assert.deepEqual(i.tags, ['z'], i.name);
});

test('set_tags replaces the list of a function, type or class', () => {
  const g = CG.example(), n = g.nodes[0].name, t = g.types[0].name, k = g.boxes.find(b => b.kind === 'class').name;
  const h = CG.apply(g, [{ op: 'set_tags', function: n, tags: ['#a', 'A', 'b'] }, { op: 'set_tags', type: t, tags: ['c'] }, { op: 'set_tags', type: k, tags: ['d'] }]);
  assert.deepEqual([h.nodes[0].tags, h.types[0].tags, h.boxes.find(b => b.name === k).tags], [['a', 'b'], ['c'], ['d']]);
  assert.deepEqual(CG.apply(h, [{ op: 'set_tags', function: n, tags: [] }]).nodes[0].tags, undefined);
  assert.throws(() => CG.apply(g, [{ op: 'set_tags', function: n, tags: 'a' }]), /list/);
  assert.equal(CG.describeOp({ op: 'set_tags', function: n, tags: ['a', 'b'] }), `Tag ${n}: a, b`);
  assert.equal(CG.describeOp({ op: 'set_tags', function: n, tags: [] }), `Remove the tags of ${n}`);
});
