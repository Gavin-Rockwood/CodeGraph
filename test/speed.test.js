// The model's shortcuts (memoised parsing, heap-ordered topo, one pass per method) must not change any result.
const test = require('node:test'), assert = require('node:assert');
const CG = require('../languages/index.js');

// ---- generator ----
function generate(seed = 1, count = 150) {   // a Julia graph with every kind of thing validate complains about
  let s = seed; const rnd = n => (s = (s * 48271) % 2147483647) % n, one = l => l[rnd(l.length)];
  const TY = ['float', 'int', 'Real', 'Number', 'str', 'Any', 'list[float]', 'Vector{Int}', 'array[complex, 2]', 'dict[str, float]', 'Spec', 'Fit', 'Shape', 'Alias', 'T', 'float | None', 'Box2[int]'];
  const BAD = ['list[', 'dict[str]', 'int[float]', '', '3', 'Missing', 'list[Nowhere]', '`raw{x}`', 'a..b'];
  const type = () => rnd(9) ? one(TY) : one(BAD), port = (id, name, o) => ({ id, name, type: type(), ...o });
  const nodes = [...Array(count)].map((_, i) => {
    const methods = [...Array(rnd(4) ? 1 : 2 + rnd(3))].map((_, k) => {
      const id = 'm' + (k + 1), at = `${i}_${k}`, calls = [...new Set([...Array(rnd(3))].map(() => 'n' + rnd(count)))];
      return {
        id, params: rnd(5) ? [] : ['T<:Real'], inputs: [...Array(1 + rnd(3))].map((_, q) => port(`i${at}_${q}`, 'a' + q, q && !rnd(12) ? { default: '1' } : {})), outputs: [port('o' + at, 'out')], calls,
        outline: calls.slice(1).map((c, q) => ({ id: `s${at}_${q}`, kind: 'call', call: c, args: {} })),
      };
    });
    return { id: 'n' + i, name: rnd(40) ? 'f' + i : one(['f1', 'end', 'bad name', 'Spec']), description: rnd(6) ? 'Does a thing' : '', file: rnd(5) ? one(['a.jl', 'b.jl', 'sub/c', 'd.py']) : '', x: rnd(8) * 100, y: rnd(20) * 50, methods };
  });
  // Fixed cases: ambiguous, the same twice, and ambiguous but settled by a third method.
  const method = (id, ...types) => ({ id, inputs: types.map((t, q) => ({ id: id + q, name: 'x' + q, type: t })), outputs: [{ id: id + 'o', name: 'out', type: 'float' }] });
  const fixed = (id, name, ...methods) => ({ id, name, description: 'd', file: 'a.jl', x: 0, y: 2000, methods });
  nodes.push(fixed('amb', 'amb', method('p', 'float', 'Number'), method('q', 'Number', 'float')), fixed('twice', 'twice', method('r', 'int'), method('t', 'Int64')), fixed('settled', 'settled', method('u', 'float', 'Number'), method('v', 'Number', 'float'), method('w', 'float', 'float')));
  const edges = [...Array(count)].map((_, i) => { const a = nodes[rnd(count)], b = nodes[rnd(count)], m = one(a.methods), k = one(b.methods); return { id: 'e' + i, from: { node: a.id, port: m.outputs[0].id }, to: { node: b.id, port: one(k.inputs).id } }; });
  const loop = (i, a, b) => ({ id: 'loop' + i, from: { node: a, port: a === 'amb' ? 'po' : 'ro' }, to: { node: b, port: b === 'amb' ? 'p0' : 'r0' } });
  if (seed % 2) edges.push(loop(1, 'amb', 'twice'), loop(2, 'twice', 'amb')); else edges.splice(0, edges.length, ...edges.filter(e => +e.from.node.slice(1) < +e.to.node.slice(1)));
  const types = [
    { id: 't1', kind: 'abstract', name: 'Shape' }, { id: 't2', kind: 'record', name: 'Spec', super: 'Shape', fields: [{ name: 'a', type: 'float' }, { name: 'b', type: 'Fit' }] },
    { id: 't3', kind: 'record', name: 'Fit', fields: [{ name: 'c', type: 'list[' }, { name: 'd', type: 'Gone' }] }, { id: 't4', kind: 'alias', name: 'Alias', target: 'list[float]' },
    { id: 't5', kind: 'record', name: 'Box2', params: ['T'], super: 'Holder[T]', fields: [{ name: 'v', type: 'T' }] }, { id: 't6', kind: 'abstract', name: 'Holder', params: ['T'] },
    ...(seed % 3 ? [] : [{ id: 't7', kind: 'record', name: 'Ring', fields: [{ name: 'next', type: 'Link' }] }, { id: 't8', kind: 'record', name: 'Link', fields: [{ name: 'back', type: 'Ring' }] }]),
  ];
  return CG.normalize({ version: 2, language: 'julia', nodes, edges, types, boxes: [] });
}
// ---- end generator ----

const freeze = (t, seen = new Set()) => { if (t && typeof t === 'object' && !seen.has(t)) { seen.add(t); Object.values(t).forEach(v => freeze(v, seen)); Object.freeze(t); } return t; };
const message = src => { try { CG.parseType(src); return null; } catch (e) { return e.message; } };

test('a type that doesn’t parse throws the same message every time', () => {
  const expect = { 'list[': 'type is incomplete', 'dict[str]': 'wrong number of parameters for dict', 'int[float]': 'int takes no parameters', '3': 'a number is not a type', '': 'type is incomplete', 'a b': 'unexpected "b"' };
  for (const [src, m] of Object.entries(expect)) {
    for (let i = 0; i < 3; i++) assert.equal(message(src), m, src);
    assert.equal(message(`  ${src} `), m);
    assert.equal(CG.tryType(src), null);
    assert.equal(CG.canon(src), src);
  }
  assert.equal(CG.canon(' Vector{Float64} '), 'list[float]');
  assert.equal(CG.canon('Optional[int]'), 'int | None');
  assert.equal(CG.parseType('list[int]'), CG.parseType(' list[int] '));
});

test('the memo survives being filled up', () => {
  for (let i = 0; i < 20500; i++) CG.tryType('Thing' + i);
  assert.equal(CG.canon('Vector{Int}'), 'list[int]');
  assert.equal(message('list['), 'type is incomplete');
});

test('validate reports what it should', () => {
  const msgs = CG.validate(generate(1)).map(p => p.msg);
  for (const m of ['amb(float, Number) and amb(Number, float) are ambiguous: some calls match both and neither is more specific', 'twice(int) is defined twice', 'The data arrows form a loop', 'Fit.c: type is incomplete', 'Fit.d: type Gone isn’t defined']) assert.ok(msgs.includes(m), m);
  assert.ok(!msgs.some(m => m.startsWith('settled')), 'a third method settles the overlap');
  assert.ok(CG.validate(generate(3)).some(p => p.msg.startsWith('Types refer to each other in a circle')));
});

test('parsed trees can be frozen: nothing changes them', () => {
  const g = generate(1), before = CG.validate(g);
  for (const t of [...g.types, ...g.nodes.flatMap(n => n.methods.flatMap(m => [...m.inputs, ...m.outputs]))]) for (const src of [t.type, t.target, t.super, ...(t.fields || []).map(f => f.type)]) freeze(CG.tryType(src));
  assert.deepEqual(CG.validate(g), before);
  assert.deepEqual(CG.validate(CG.example()).filter(p => p.level === 'error'), []);
});

test('topo order: data arrows and calls first, ties by position', () => {
  const fn = (id, x, calls = []) => ({ id, name: id, x, y: 0, methods: [{ id: 'm1', inputs: [{ id: id + 'i', name: 'a', type: 'int' }], outputs: [{ id: id + 'o', name: 'b', type: 'int' }], calls }] });
  const edge = (a, b) => ({ id: a + b, from: { node: a, port: a + 'o' }, to: { node: b, port: b + 'i' } });
  const order = (nodes, edges = []) => { const r = CG.topo(CG.normalize({ version: 2, nodes, edges })); return { order: r.order.map(u => u.n.id).join(), cycle: r.cycle.join() }; };
  assert.deepEqual(order([fn('c', 2), fn('a', 0), fn('b', 1)]), { order: 'a,b,c', cycle: '' });
  assert.deepEqual(order([fn('a', 0), fn('b', 1), fn('c', 2)], [edge('c', 'a')]), { order: 'b,c,a', cycle: '' });
  assert.deepEqual(order([fn('a', 0, ['c']), fn('b', 1), fn('c', 2)]), { order: 'b,c,a', cycle: '' });
  assert.deepEqual(order([fn('a', 0, ['b']), fn('b', 1, ['a']), fn('c', 2)]), { order: 'c,a,b', cycle: '' });
  assert.deepEqual(order([fn('d', 0), fn('b', 2), fn('a', 1), fn('c', 3)], [edge('a', 'b'), edge('b', 'a'), edge('b', 'c')]), { order: 'd,a,b,c', cycle: 'a,b,c' });
  const g = generate(2), { order: o, cycle } = CG.topo(g), at = new Map(o.map((u, i) => [u.id, i]));
  assert.deepEqual(cycle, []);
  assert.equal(o.length, CG.units(g).length);
  for (const e of CG.unitEdges(g)) assert.ok(at.get(e.a) < at.get(e.b), e.e.id);
});
