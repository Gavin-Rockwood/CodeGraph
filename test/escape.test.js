// A graph from elsewhere must not be able to write outside its project.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { CG, openStore } = require('../store.js');

test('file tags cannot climb out of the project', () => {
  for (const f of ['../x.py', '....//x.py', 'a/../../x.py', '/x.py', '..\\x.py']) assert.ok(!CG.cleanFile(f, 'python').split('/').includes('..'), f);
  assert.equal(CG.cleanFile('analysis//fit', 'python'), 'analysis/fit.py');
});

test('sync refuses a package folder outside the project', () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-escape-')), root = path.join(top, 'proj');
  try {
    const store = openStore(root);
    store.createBlank({ language: 'python' });
    const g = CG.apply(store.load(), [{ op: 'add_function', name: 'f', description: 'x', file: 'a.py' }]);
    g.packages = { python: 'evil', julia: '', pydir: '../evil', imported: true, known: [] };
    store.save(g);
    assert.throws(() => store.syncAndRecord(false), /outside the project/);
    assert.ok(!fs.existsSync(path.join(top, 'evil')));
  } finally { fs.rmSync(top, { recursive: true, force: true }); }
});
