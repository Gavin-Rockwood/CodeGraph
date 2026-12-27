// The static demo on the docs site: a sample project, downloads through the browser, and a strip with Reset.
// Loaded after core.js and before app.js. There is no server and no model, so only `downloads` is supplied.
{
const sample = window.CG_DEMO_GRAPH;       // set by sample.js, which docs/build-demo.js writes from graph.json
CG.example = () => CG.normalize(JSON.parse(JSON.stringify(sample)));
document.title = 'Code Graph demo';

async function save({ filename, data }) {
  const type = /\.zip$/.test(filename) ? 'application/zip' : /\.json$/.test(filename) ? 'application/json' : 'application/octet-stream';
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
window.claude = { use: async name => name === 'downloads' ? { save } : null };

function reset() {
  // The app writes unsaved edits back as the page unloads, so its writes have to be stopped first.
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) { if (!String(k).startsWith('codegraph:')) set.call(this, k, v); };
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('codegraph:')) localStorage.removeItem(k); } catch { /* storage is blocked, so nothing was kept */ }
  location.reload();
}

const style = document.createElement('style');
style.textContent = `
#demoBar{display:flex;align-items:center;gap:4px 10px;flex:none;padding:4px 10px;background:var(--card);color:var(--ink);border-bottom:1px solid var(--line);font-size:13px}
#demoBar p{flex:1;margin:0;line-height:1.3}
#demoBar button,#demoBar a{flex:none;min-height:30px;padding:0 10px;border:1px solid var(--line);border-radius:6px;font:inherit;color:inherit;line-height:28px;white-space:nowrap;text-decoration:none}
#demoBar button:hover,#demoBar a:hover{background:var(--bg)}
#toolBtn{display:none!important}`;
document.head.append(style);

const bar = document.createElement('div'); bar.id = 'demoBar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'About this demo');   // not an aside: the page styles those as its side panel
const text = document.createElement('p'); text.textContent = 'Demo: changes stay in this browser';
const button = document.createElement('button'); button.type = 'button'; button.id = 'demoReset'; button.textContent = 'Reset'; button.title = 'Discard your changes and load the sample again'; button.onclick = reset;
const docs = document.createElement('a'); docs.href = '../'; docs.textContent = 'Back to docs';
bar.append(text, button, docs);
document.body.prepend(bar);
}
