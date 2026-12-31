// The editor's files: no language is named in them, and every script the page loads is served and shipped.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const { tempDir } = require('./helpers.js');
const { openStore } = require('../store.js'), { createEditor } = require('../server.js');

const root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
const scripts = [...read('index.html').matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(m => m[1]);

test('the editor scripts name no language', () => {
  for (const f of ['app.js', 'views.js', 'changes.js', 'arrange.js']) assert.deepStrictEqual(read(f).match(/['"`](python|julia)['"`]|\b(python|julia)\s*:|['"`]\.(py|jl)\b/gi) || [], [], f);
});

test('every script in index.html ships in the package', () => {
  const [{ files }] = JSON.parse(execSync('npm pack --dry-run --json', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  const shipped = new Set(files.map(f => f.path));
  for (const f of ['index.html', ...scripts]) assert.ok(shipped.has(f), f);
});

test('every script in index.html is served', async t => {
  const editor = createEditor(openStore(tempDir(t)));
  await new Promise(done => editor.server.listen(0, '127.0.0.1', done));
  t.after(() => editor.close());
  for (const f of scripts) {
    const r = await fetch(`http://127.0.0.1:${editor.server.address().port}/${f}`);
    assert.strictEqual(r.status, 200, f);
    assert.strictEqual(await r.text(), read(f), f);
  }
});
