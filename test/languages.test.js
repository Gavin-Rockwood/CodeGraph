// The registry, and `languages/check.js`: installed languages pass it, and broken copies of Toy fail it.
// Julia's check is slow, so it has its own file (check-julia.test.js).
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const { CG, sync } = require('../project.js');
const { checkLanguage } = require('../languages/check.js');
const { tempDir, cleanEnv, hasCommand } = require('./helpers.js');

const CHECK = path.join(__dirname, '..', 'languages', 'check.js'), TOY = path.join(__dirname, 'fixtures', 'languages', 'toy');
const failures = results => results.filter(r => !r.ok).map(r => `${r.what}: ${r.why}`);

for (const id of CG.langIds().filter(l => l !== 'julia')) {
  const { command } = CG.lang(id).reader;
  test(`${id} passes the language check`, { skip: !hasCommand(process.env[command.env] || command.program) && `${command.program} is not installed` },
    () => assert.deepStrictEqual(failures(checkLanguage(CG, id)), []));
}

// Runs the check, as a person would, on a copy of Toy with `edits` made to it.
function checkCopy(t, edits, { name = 'toy', env } = {}) {
  const dir = path.join(tempDir(t), name);
  fs.cpSync(TOY, dir, { recursive: true });
  for (const [file, from, to] of edits) {
    const f = path.join(dir, file);
    if (from === null) { fs.rmSync(f); continue; }
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(text.includes(from), `${file} no longer contains ${from}`);
    fs.writeFileSync(f, text.replace(from, () => to));
  }
  return new Promise(done => {
    const child = spawn(process.execPath, [CHECK, dir], { env: cleanEnv(env), timeout: 60000 });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', status => done({ status, out }));
  });
}

// name of the breakage: [edits, the check that fails, what it says, options]
const BROKEN = {
  'a faint colour': [[['language.js', "'#0f766e'", "'#99f6e4'"]], 'colours are readable', /3:1: color\.light is #99f6e4/],
  'a label with a full stop': [[['language.js', "label: 'Record'", "label: 'Record.'"]], 'node labels are sentence case', /nodes\.record\.label is “Record\.”/],
  '"as" without an article': [[['language.js', "as: 'a record'", "as: 'record'"]], 'each "as" starts with a or an', /nodes\.record\.as/],
  'a record missing from the toolbar': [[['language.js', "as: 'a record', tool: true", "as: 'a record', tool: false"]], 'function and record are on the toolbar', /tool: true: record/],
  'no keywords': [[['language.js', "names: { keywords: KEYWORDS,", "names: { keywords: [],"]], 'keywords are refused', /list the reserved words/],
  'names that may hold spaces': [[['language.js', "valid: s => /^[A-Za-z_]\\w*$/.test(s)", "valid: s => !!s"]], 'names.valid accepts', /false for "" and "a b"/],
  'Node used in the browser file': [[['language.js', "  const KEYWORDS", "  require('fs');\n  const KEYWORDS"]], 'language.js runs in a browser', /require is not defined/],
  'no reader': [[['reader.js', null]], 'the folder holds', /reader\.js/],
  'a folder named differently': [[], 'the folder is named after the id', /rename the folder toylang to toy/, { name: 'toylang' }],
  'a missing parser program': [[], 'the parser runs', /need `\/no\/such\/program` to be installed.*CODEGRAPH_TOY/, { env: { CODEGRAPH_TOY: '/no/such/program' } }],
  'a type spelled as nothing': [[['language.js', 'const type = t => show(rename(t));', "const type = t => t.n === 'bytes' ? '' : show(rename(t));"]], 'type() spells every neutral type', /bytes/],
  'no node marker': [[['language.js', "return `${mark('toy', n, m)}\\n${header", "return `${header"]], 'each function and type is where', /lacks CG\.gen\.mark/],
  'placeholders not read as stubs': [[['parse.js', "const stub = body.length === 4 &&", "const stub = false &&"]], 'the parser finds every function', /isn’t marked as a stub/],
  'offsets in UTF-16 units': [[['parse.js', 'offset += [...between].length;', 'offset += between.length;'], ['parse.js', 'const length = [...match[0]].length;', 'const length = match[0].length;']], 'offsets count code points', /end in code points/],
  'syntax errors swallowed': [[['parse.js', 'return { file, error: e.message };', 'return { file };']], 'a syntax error is reported', /parse\(\) should return "error"/]
};

test('the check, on broken copies of Toy', { concurrency: 8 }, async t => {
  await Promise.all([
    t.test('an unchanged copy passes', async t => {
      const r = await checkCopy(t, []);
      assert.strictEqual(r.status, 0, r.out);
    }),
    ...Object.entries(BROKEN).map(([name, [edits, what, why, options]]) => t.test(name, async t => {
      const r = await checkCopy(t, edits, options);
      assert.strictEqual(r.status, 1, r.out);
      const lines = r.out.split('\n'), at = lines.findIndex(l => l.startsWith('  ✗ ' + what));
      assert.ok(at >= 0, r.out);
      assert.match(lines[at + 1], why);
    }))
  ]);
});

test('addLanguage says which field is wrong', () => {
  const { reader, ...python } = CG.lang('python'), base = { ...python, id: 'x', ext: '.x', tag: 'x' };
  const bad = (change, message) => assert.throws(() => { const def = { ...base, ...change }; for (const k in def) if (def[k] === undefined) delete def[k]; CG.addLanguage(def); }, { message });
  bad({ comment: undefined }, 'Language "x": missing "comment" (a string)');
  bad({ emptyBody: undefined }, 'Language "x": missing "emptyBody" (a string)');
  bad({ gap: '1' }, 'Language "x": "gap" should be a number');
  bad({ extra: 1 }, 'Language "x": unknown field "extra"');
  bad({ id: 'python' }, 'Language "python": that id is already registered');
  bad({ ext: '.py' }, 'Language "x": "ext" .py is already used by Python');
  bad({ nodes: { thing: {} } }, /Language "x": unknown field "nodes\.thing"/);
  assert.ok(!CG.langIds().includes('x'));
});

test('addReader and addBridge say what is wrong', () => {
  const reader = CG.lang('python').reader;
  assert.throws(() => CG.addReader('python', { ...reader, parse: 'no' }), { message: 'Language "python": reader "parse" should be a function' });
  assert.throws(() => CG.addReader('python', { command: reader.command, locate: reader.locate }), { message: 'Language "python": reader is missing "parse" (a function)' });
  assert.throws(() => CG.addReader('python', { ...reader, extra: 1 }), { message: 'Language "python": reader has an unknown field "extra"' });
  assert.strictEqual(CG.lang('python').reader, reader);
  assert.throws(() => CG.addBridge({ between: ['python', 'nope'], from: {} }), { message: 'Bridge "python-nope": the language “nope” isn’t installed' });
  assert.throws(() => CG.addBridge({ between: ['python', 'julia'], from: { python: CG.bridge('python', 'julia') } }), { message: 'Bridge "python-julia": there is already a bridge from python to julia' });
});

test('a language that isn’t installed is named, and its imports text is kept', () => {
  assert.throws(() => CG.normalize({ version: 2, nodes: [{ id: 'n_a', name: 'load', lang: 'rust' }] }), { message: 'Function load uses the language “rust”, which isn’t installed' });
  assert.throws(() => CG.normalize({ version: 2, language: 'rust', nodes: [] }), { message: 'This project uses the language “rust”, which isn’t installed' });
  assert.throws(() => CG.lang('rust'), { message: 'The language “rust” isn’t installed' });
  const g = CG.normalize({ version: 2, nodes: [], imports: { rust: 'use std::fs;' } });
  assert.strictEqual(CG.pack(g).imports.rust, 'use std::fs;');
});

test('sync places a file by its extension when two languages generate into one folder', t => {
  const g = CG.normalize({ version: 2, name: 'x', language: 'python', nodes: [{ id: 'n_a', name: 'a', lang: 'julia', file: 'other' }, { id: 'n_b', name: 'b', lang: 'python' }] });
  g.packages = { python: 'src', pydir: 'lib/src', julia: 'X', known: [] };
  const { files } = sync(g, tempDir(t), { dry: true });
  assert.ok(files.includes('src/other.jl') && files.includes('lib/src/core.py'), files.join(' '));
});
