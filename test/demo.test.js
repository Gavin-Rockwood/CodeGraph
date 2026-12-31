// The static demo on the docs site: its sample graph and the folder docs/build-demo.js assembles.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), vm = require('vm'), { spawnSync } = require('child_process');
const CG = require('../languages/index.js'), { tempDir } = require('./helpers.js');

const root = path.join(__dirname, '..');
const sample = () => CG.normalize(JSON.parse(fs.readFileSync(path.join(root, 'docs', 'demo', 'graph.json'), 'utf8')));
const errors = g => CG.validate(g).filter(p => p.level === 'error').map(p => p.msg);
const build = dir => spawnSync(process.execPath, [path.join(root, 'docs', 'build-demo.js'), dir], { encoding: 'utf8' });

test('the demo sample has no errors and generates code', () => {
  const g = sample();
  assert.deepStrictEqual(errors(g), []);
  const files = Object.keys(CG.generate(g));
  for (const f of ['AGENTS.md', 'weather_station/ingest.py', 'weather_station/julia_bridge.py', 'src/analysis.jl']) assert.ok(files.includes(f), f);
});

test('the demo proposals apply in either order', () => {
  const g = sample(), [a, b] = g.proposals;
  assert.strictEqual(g.proposals.length, 2);
  for (const order of [[a, b], [b, a]]) {
    const h = order.reduce((h, p) => CG.apply(h, p.ops), g);
    assert.deepStrictEqual(errors(h), []);
    assert.strictEqual(h.nodes.length, g.nodes.length + 1);
    CG.generate(h);
  }
});

test('the demo build loads the sample and the shim before the editor', t => {
  const dir = path.join(tempDir(t), 'demo');
  for (let i = 0; i < 2; i++) { const r = build(dir); assert.strictEqual(r.status, 0, r.stderr); }   // the second run clears the first
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['app.js', 'arrange.js', 'changes.js', 'core.js', 'demo.js', 'gen.js', 'index.html', 'languages', 'sample.js', 'views.js']);
  const page = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const scripts = html => [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]), loaded = scripts(page);
  // the editor's own list, with the sample and the shim put in just before the editor
  assert.deepStrictEqual(loaded, scripts(fs.readFileSync(path.join(root, 'index.html'), 'utf8')).flatMap(f => f === 'app.js' ? ['sample.js', 'demo.js', f] : [f]));
  assert.deepStrictEqual(loaded.slice(0, 2), ['core.js', 'gen.js']);
  assert.deepStrictEqual(loaded.slice(-3), ['sample.js', 'demo.js', 'app.js']);
  const at = f => { const i = loaded.indexOf(f); assert.ok(i >= 0, f + ' is not loaded'); return i; }, views = at('views.js');
  const languages = CG.langIds().map(l => at(`languages/${l}/language.js`)), bridges = loaded.flatMap((f, i) => f.startsWith('languages/bridges/') ? [i] : []);
  assert.strictEqual(bridges.length, CG.bridges().length);
  assert.ok(Math.max(...languages) < Math.min(...bridges, views) && bridges.every(i => i < views), loaded.join(' '));
  for (const f of fs.readdirSync(dir, { recursive: true }).filter(f => /\.\w+$/.test(f))) assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes('/Users/'), f);
  const window = {}; vm.runInNewContext(fs.readFileSync(path.join(dir, 'sample.js'), 'utf8'), { window });
  assert.strictEqual(window.CG_DEMO_GRAPH.name, 'Weather station');
});

test('the demo build leaves a folder with other files alone', t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'mine');
  const r = build(dir);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /keep\.txt/);
  assert.ok(fs.existsSync(path.join(dir, 'keep.txt')));
});
