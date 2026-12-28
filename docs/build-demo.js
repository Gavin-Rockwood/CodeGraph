// Assembles the static demo into docs/public/demo/ (or the folder given): the editor's own page and
// scripts, plus docs/demo/demo.js and the sample graph.
const fs = require('fs'), path = require('path');

const root = path.join(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(__dirname, 'public', 'demo'));
const EDITOR = ['core.js', 'gen.js', 'views.js', 'changes.js', 'app.js'], FILES = ['index.html', ...EDITOR, 'demo.js', 'sample.js'];
const fail = why => { console.error('Demo build failed: ' + why); process.exit(1); };
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

const tag = f => `<script src="${f}"></script>`;
let page = read('index.html');
const found = [...page.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(m => m[1]);
if (found.join() !== EDITOR.join() || !EDITOR.every(f => page.includes(tag(f)))) fail(`index.html should load exactly these scripts, in this order: ${EDITOR.map(tag).join(' ')}. It loads: ${found.join(', ') || 'none'}. Update docs/build-demo.js to match.`);
if (!page.includes('</head>')) fail('index.html has no </head> tag.');
page = page.replace('</head>', () => '<link rel="icon" href="data:,"></head>').replace(tag('app.js'), () => ['sample.js', 'demo.js', 'app.js'].map(tag).join('\n'));

// The folder is emptied first, but never one that holds something this script didn't write.
const extra = fs.existsSync(out) ? fs.readdirSync(out).filter(f => !FILES.includes(f) && f !== '.DS_Store') : [];
if (extra.length) fail(`${out} holds other files (${extra.join(', ')}), so it wasn't cleared.`);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

fs.writeFileSync(path.join(out, 'index.html'), page);
for (const f of EDITOR) fs.copyFileSync(path.join(root, f), path.join(out, f));
fs.copyFileSync(path.join(root, 'docs', 'demo', 'demo.js'), path.join(out, 'demo.js'));
fs.writeFileSync(path.join(out, 'sample.js'), `window.CG_DEMO_GRAPH = ${JSON.stringify(JSON.parse(read('docs', 'demo', 'graph.json')))};\n`);
console.log('Demo built in ' + (path.relative(process.cwd(), out) || '.'));
