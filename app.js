// The editor: drawing, pointer input, inspector, expanded functions, proposals and saving.
// The model is in core.js, code generation in gen.js and the views in views.js.
{
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) k === 'class' ? e.className = v : k === 'style' ? e.style.cssText = v : k.includes('-') ? e.setAttribute(k, v) : e[k] = v; e.append(...kids.flat(9).filter(x => x != null && x !== false)); return e; };
const { clone, nodeOf, classOf, langOf, fileOf, inputsOf, findPort, methodLabel, canon, cleanTags, setTags, statusOf } = CG;
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } } };
const fill = (id, ...kids) => $(id).replaceChildren(...kids.flat(9).filter(x => x != null && x !== false));
const cut = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s, cap = s => s[0].toUpperCase() + s.slice(1), LANG = CG.lang, label = l => LANG(l).label;
// What a language calls a kind of node; the kind itself when it has no word for it.
const nodeLabel = (k, l) => (l && LANG(l).nodes[k]?.label) || cap(k);
const andList = (l, and = ' and ') => l.length > 1 ? l.slice(0, -1).join(', ') + and + l.at(-1) : l.join('');

let g = CG.example(), pid = null;          // pid null: the example, not stored until it is edited
let sel = null, chosen = new Set(), tool = 'select', view = { x: 30, y: 90, k: .8 }, wire = null, probs = [], scene = null, cards = new Map();
let vname = 'default', overlay = store.get('codegraph:overlay') || 'language', lang = CG.langIds()[0], focusId = null, toggled = new Set(), cmpWith = 'proposals', cmp = null, hits = new Set();
// Agent Reorganization is the Compare drawing of the draft arrangement, with the chat open beside it.
let reorg = false, reorgBefore = false, draft = null, rounds = 0, about = new Set();
let drafted = null, fitted = '';           // which draft was last drawn, and where Fit last left the view
let undo = [], redo = [], lastTag = null, lastJson = JSON.stringify(g), focusFrom = null;   // focusFrom: the view Focus was opened from, and its pan and zoom
let foldKey = null, foldMap = new Map(), foldT = -1e9;   // which cards are folded: view state, kept per project in this browser
let filterKey = null, filterSet = new Set();             // what Default hides, kept the same way
const narrow = () => innerWidth <= 860;
let sideFolded = store.get('codegraph:side') === 'folded';   // the details panel, collapsed on a wide screen

// ---------- history ----------
function commit(tag) {                     // call after every change to g
  CG.reparent(g); const now = JSON.stringify(g); if (now === lastJson) return tag ? undefined : draw();
  if (!(tag && tag === lastTag)) { undo.push(lastJson); if (undo.length > (lastJson.length > 1e6 ? 15 : 200)) undo.shift(); }
  lastTag = tag || null; redo = []; lastJson = now; save(); tag ? typed() : draw();
}
function step(from, to) { if (!from.length) return; to.push(lastJson); lastJson = from.pop(); g = JSON.parse(lastJson); lastTag = null; if (sel && !find(sel)) sel = null; save(); draw(); side(); if ($('fn').open) nodeOf(g, fnSt.n) ? drawFn() : $('fn').close(); }
const callOf = id => { const m = /^call:([^:]+):([^:]+):(.+)$/.exec(id || ''); if (!m) return null; const n = nodeOf(g, m[1]), q = n?.methods.find(x => x.id === m[2]), t = nodeOf(g, m[3]); return q && t && q.calls.some(c => c.node === t.id) ? { n, m: q, t } : null; };
// In an arrangeable tab, files, folders and dependencies can be selected by their keys, and the tab has groups of its own.
const tabGroup = id => { const G = g.views?.[vname]?.groups?.find(G => G.id === id); return G || null; };
const isItem = id => !!id && !!scene?.tab && (!!scene.parents?.has(id) || scene.cards.some(c => c.item === id));
const picks = id => !!(CG.byId(g, id) || tabGroup(id) || isItem(id));
const find = id => CG.byId(g, id) || g.edges.find(e => e.id === id) || callOf(id) || ghostAt(id) || (tabGroup(id) ? { tabGroup: tabGroup(id) } : isItem(id) ? { item: id } : null);

// ---------- selection ----------
// Two or more selected things are held in `chosen`, and then sel is null. One is an ordinary sel.
const isSel = id => !!id && (sel === id || chosen.has(id) || reorg && about.has(id));
function only(id) { sel = id; chosen.clear(); }
function pruneChosen() {                   // after g changed under the selection
  if (!chosen.size) return; const have = new Set([...g.nodes, ...g.types, ...g.boxes].map(i => i.id)); for (const id of chosen) if (!have.has(id) && !tabGroup(id) && !isItem(id)) chosen.delete(id);
  if (chosen.size < 2) only([...chosen][0] || null);
}

// ---------- colours ----------
const hash = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7), PC = { float: 145, int: 200, index: 230, str: 330, bool: 25, complex: 285, bytes: 60 };
const ok = (h, l = .55, d = .76) => `light-dark(oklch(${l} .16 ${h}),oklch(${d} .14 ${h}))`;
function color(type) { const t = CG.tryType(type); if (!t) return type ? 'var(--hot)' : 'var(--mute)'; const c = ['list', 'array', 'set'].includes(t.n) && t.a[0] ? t.a[0].n : t.n; return c === 'Any' ? 'var(--mute)' : ok(PC[c] ?? hash(c)); }
for (const l of CG.langIds()) document.documentElement.style.setProperty('--lang-' + l, `light-dark(${LANG(l).color.light}, ${LANG(l).color.dark})`);
const LC = l => `var(--lang-${l})`, ST = { '': ['Not started', 'var(--mute)'], implemented: ['Implemented', 'var(--chg)'], tested: ['Tests passing', 'var(--add)'] };
function overlayMap() {                    // node id -> [label, colour] for the chosen colouring
  const m = new Map(); if (vname === 'compare' && cmp) { const L = { added: ['Added', 'var(--add)'], changed: ['Changed', 'var(--chg)'], removed: ['Removed', 'var(--del)'] }; cmp.marks.forEach((k, id) => m.set(id, L[k])); return m; }
  if (overlay === 'language' && CG.languages(g).length > 1) { for (const n of g.nodes) m.set(n.id, [label(langOf(g, n)), LC(langOf(g, n))]); for (const t of g.types) if (t.lang) m.set(t.id, [label(t.lang), LC(t.lang)]); }
  if (overlay === 'file') { const F = [...new Set(CG.units(g).map(u => fileOf(g, u.n, u.m)))].sort(); for (const n of g.nodes) { const f = fileOf(g, n, n.methods[0]); m.set(n.id, [f, ok(Math.round(F.indexOf(f) * 137.5) % 360)]); } }
  if (overlay === 'status') for (const n of g.nodes) m.set(n.id, ST[statusOf(n)]);
  if (overlay === 'review') CG.review(g).forEach(r => r.ids.forEach(id => m.has(id) || m.set(id, [r.kind, ok(hash(r.kind))]))); return m;
}

// ---------- folded cards ----------
function folds() {                         // node id -> the choice made; read again when another project is open
  const k = 'codegraph:folds:' + (g.uuid || pid); if (k !== foldKey) { foldKey = k; let o = []; try { o = Object.entries(JSON.parse(store.get(k)) || {}); } catch { /* unreadable: start over */ } foldMap = new Map(o.filter(([, v]) => typeof v === 'boolean')); } return foldMap;
}
function keepFold(ids, value) { const m = folds(); ids.forEach(id => m.set(id, value)); store.set(foldKey, JSON.stringify(Object.fromEntries(m))); }
function setFold(ids, value, key) {        // redraws without commit: no undo entry, no save. The card `key` stays where it is on screen
  keepFold(ids, value); const was = cards.get(key); scene = mkScene(); cards = new Map(scene.cards.map(c => [c.key, c])); const now = cards.get(key);
  if (was && now) { view.x += (was.x - now.x) * view.k; view.y += (was.y - now.y) * view.k; } drawHalo(); drawItems(); drawWires(); drawView(); if (sel && ids.includes(sel)) side();
}
function toggleFold(id, key) { const c = cards.get(key); foldT = performance.now(); if (c?.geo) setFold([id], !c.geo.folded, key); }

// ---------- the filter ----------
// Default can leave things out, by file or attribute. It is view state: nothing in the graph changes, and there is nothing to undo.
const filterOpen = new Map(); let filterSig = '';   // folders opened or closed by hand in the panel
function filterOf() {                      // the hidden keys; read again when another project is open
  const k = 'codegraph:filter:' + (g.uuid || pid); if (k !== filterKey) { filterKey = k; let a = []; try { a = JSON.parse(store.get(k)); } catch { /* unreadable: show all */ } filterSet = new Set(Array.isArray(a) ? a.filter(v => typeof v === 'string') : []); } return filterSet;
}
function keepFilter(next) { filterOf(); filterSet = next; store.set(filterKey, JSON.stringify([...next])); }
const wholeG = () => plan?.ch ? CG.withGhosts(g, plan.ch) : g;   // what Default draws: what a rebuild removed is filtered too
const endsOf = id => { const e = g.edges.find(x => x.id === id), m = /^call:([^:]+):[^:]+:(.+)$/.exec(id); return e ? [e.from.node, e.to.node] : m ? [m[1], m[2]] : scene?.allWires?.find(w => w.id === id)?.ends || [id]; };   // a wire is seen when both its ends are
function reveal(id, said = []) {           // shows the files of a hidden thing; true if the filter changed
  const now = filterOf(); if (!now.size) return false;
  const h = wholeG(), keys = CG.toReveal(h, now)(id); if (!keys.length) return false;
  keepFilter(CG.showKeys(h, now, keys)); said.push(...keys.map(k => keyName(h, k))); return true;
}
// What the filter's words are: the toolbar's names for kinds, the build statuses, and the language's word for decorators.
const kindName = (k, langs) => nodeLabel(k, langs.find(l => LANG(l).nodes[k]) || CG.langIds().find(l => LANG(l).nodes[k]));
const decoratorWord = langs => langs.length === 1 && LANG(langs[0]).words.decorators || 'Decorators';
const NONE = { tag: 'No tags', dec: 'No decorators' };
function valueName(section, v, langs) { return section === 'kind' ? kindName(v.name, langs) : section === 'status' ? ST[v.name]?.[0] || v.name : v.name || NONE[section]; }
function keyName(h, key) {                 // for the toast: a file is its path
  const m = /^@(\w+):/.exec(key); if (!m) return key.slice(key.indexOf(':') + 1);
  const section = m[1], v = CG.filterSections(h).find(s => s.id === section)?.values.find(v => v.key === key) || { name: key.slice(m[0].length) };
  if (!v.name && NONE[section]) return `“${NONE[section]}”`;
  return `the ${{ tag: 'tag', kind: 'kind', status: 'status', dec: 'decorator' }[section]} ${valueName(section, v, CG.languages(h))}`;
}
function uncover(id) {                     // for something the person is being taken to: show it, and say what else came back
  const said = []; endsOf(id).forEach(i => reveal(i, said)); if (!said.length) return false;
  draw(); toast(`Also showing ${andList(said.length > 3 ? [...said.slice(0, 3), `${said.length - 3} more`] : said)}, which ${said.length > 1 ? 'were' : 'was'} hidden`); return true;
}
function revealSelected() {                // a selected card must not vanish, say while its file field is being typed in
  if (!filterOf().size) return; const ids = chosen.size ? [...chosen] : sel ? [sel] : []; if (!ids.length) return;
  const need = CG.toReveal(wholeG(), filterOf()); ids.flatMap(endsOf).filter(i => need(i).length).forEach(i => reveal(i));
}
function dropHidden() {                    // lets go of what the filter hides; true if something was let go
  if (!filterOf().size) return false; const need = CG.toReveal(wholeG(), filterOf()), gone = id => endsOf(id).some(i => need(i).length); let lost = false;
  for (const id of [...chosen]) if (gone(id)) { chosen.delete(id); lost = true; }
  if (sel && gone(sel)) { sel = null; lost = true; }
  pruneChosen(); return lost;
}
function setFilter(next) {                 // the person's own choice: the selection gives way to it, not the other way round
  keepFilter(next); const lost = dropHidden(); draw(); side(lost && narrow() ? false : undefined);
}
const leaves = n => n.kids.length ? n.kids.flatMap(leaves) : [n.key];
function filterBar() {                     // the toolbar buttons and the panel, on every draw
  const b = $('filterBtn'); if (!b) return;
  const tree = CG.filterTree(g), sections = CG.filterSections(g), hidden = filterOf(), { seen, total } = CG.filterCount(g, hidden), on = seen < total, open = !$('filter').hidden;
  const worth = sections.some(s => s.values.length > 1) || tree.flatMap(leaves).length > 1;
  b.textContent = on ? `Filter: ${seen} of ${total} cards` : 'Filter'; b.classList.toggle('on', on); b.hidden = !worth && !on && !open; b.setAttribute('aria-expanded', String(open)); $('filterAllBtn').hidden = !on;
  if (open) { placeFilter(); filterRows(tree, sections, hidden); }
}
function placeFilter() { const top = $('tools').offsetTop + $('tools').offsetHeight + 6, p = $('filter').style; p.top = top + 'px'; p.maxHeight = `calc(100% - ${top + 10}px)`; }   // under the toolbar, however it wraps
new ResizeObserver(placeFilter).observe($('tools'));
function filterRows(tree, sections, hidden) {   // rebuilt only when something in it changed, keeping focus and scroll
  const q = $('filterIn').value.trim().toLowerCase(), langs = CG.languages(g), files = tree.flatMap(leaves), total = files.length;
  const sig = JSON.stringify([tree, sections, [...hidden], q, [...filterOpen], langs]);
  const anyHidden = files.some(k => CG.isHidden(hidden, k)) || sections.some(s => s.values.some(v => hidden.has(v.key)));
  $('filterAll').disabled = !anyHidden; if (sig === filterSig) return; filterSig = sig;
  const box = $('filterRows'), top = box.scrollTop, at = box.contains(document.activeElement) && { k: document.activeElement.dataset.k, c: document.activeElement.className }, rows = [];
  const found = n => !q || n.key.slice(n.key.indexOf(':') + 1).toLowerCase().includes(q) || n.kids.some(found);
  const cardCount = n => `${n} card${n === 1 ? '' : 's'}`;
  const line = (depth, key, name, path, twist, check, count, only) => el('div', { class: 'fr', style: `padding-left:${depth * 16}px` }, twist || el('span', { class: 'tw' }),
    el('label', { title: path }, check, el('span', { textContent: name })), count && el('span', { class: 'n', textContent: count }),
    el('button', { class: 'only', 'data-k': key, textContent: 'Only', 'aria-label': `Show only ${path}`, onclick: only }));
  const tick = (key, checked, some, onchange) => el('input', { type: 'checkbox', class: 'ck', 'data-k': key, checked, indeterminate: some, onchange });
  const head = (id, name) => {               // a section, closed or open; a search opens them all
    const open = !!q || (filterOpen.get('#' + id) ?? true);
    rows.push(el('button', { class: 'sec', 'data-k': '#' + id, disabled: !!q, 'aria-expanded': String(open), onclick: () => { filterOpen.set('#' + id, !open); filterBar(); } }, el('span', { textContent: open ? '▾' : '▸', 'aria-hidden': 'true' }), name));
    return open;
  };
  for (const s of sections) {
    if (s.values.length < 2 && !s.values.some(v => hidden.has(v.key)) || q && s.id !== 'tag' && s.id !== 'dec') continue;
    const list = s.values.map(v => ({ ...v, label: valueName(s.id, v, langs) })).filter(v => !q || v.label.toLowerCase().includes(q)); if (!list.length) continue;
    if (!head(s.id, { tag: 'Tags', kind: 'Kind', status: 'Build status', dec: decoratorWord(langs) }[s.id])) continue;
    for (const v of list) rows.push(line(0, v.key, v.label, v.label, null, tick(v.key, !hidden.has(v.key), false, e => { const next = new Set(filterOf()); e.target.checked ? next.delete(v.key) : next.add(v.key); setFilter(next); }), cardCount(v.count), () => showOnly(CG.onlyValue(s.values, filterOf(), v.key))));
  }
  const row = (n, depth) => {
    if (!found(n)) return;
    const path = n.key.slice(n.key.indexOf(':') + 1) || n.name, dir = n.kids.length > 0, under = leaves(n), seen = under.filter(k => !CG.isHidden(hidden, k)).length;
    const open = dir && (!!q || (filterOpen.get(n.key) ?? (total <= 40 || n.key.split('/').length <= 2)));   // many files: only the top folders are open
    const twist = dir && el('button', { class: 'tw', 'data-k': n.key, textContent: open ? '▾' : '▸', disabled: !!q, 'aria-expanded': String(open), 'aria-label': `${open ? 'Collapse' : 'Expand'} ${path}`, onclick: () => { filterOpen.set(n.key, !open); filterBar(); } });
    rows.push(line(depth, n.key, n.name, path, twist, tick(n.key, seen === under.length, seen > 0 && seen < under.length, e => setFilter(CG.setShown(CG.filterTree(g), filterOf(), n.key, e.target.checked))), dir && `${n.files} file${n.files === 1 ? '' : 's'}`, () => showOnly(CG.onlyShown(CG.filterTree(g), n.key, filterOf()))));
    if (open) n.kids.forEach(k => row(k, depth + 1));
  };
  const top1 = tree.length === 1 ? tree[0].kids : tree;
  if ((total > 1 || files.some(k => CG.isHidden(hidden, k))) && top1.some(found) && head('file', 'Files')) top1.forEach(n => row(n, 0));
  box.replaceChildren(...(rows.length ? rows : [el('p', { class: 'sub', textContent: q ? 'No tag, file or folder matches.' : 'Nothing to filter by yet.' })])); box.scrollTop = top;
  if (at) box.querySelector(`.${at.c.split(' ')[0]}[data-k="${CSS.escape(at.k)}"]`)?.focus({ preventScroll: true });
}
function showOnly(next) {
  setFilter(next); home();
  const b = bounds(), edge = $('filter').offsetLeft + $('filter').offsetWidth + 16; if (b && SW - edge > 320 && b.x0 * view.k + view.x < edge) { view.x = edge - b.x0 * view.k; drawView(); }   // out from under the panel, where there is room
}
const fineFocus = () => $(matchMedia('(pointer:fine)').matches ? 'filterIn' : 'filterClose').focus({ preventScroll: true });   // no keyboard popping up on a phone
function openFilter() { $('filter').hidden = false; filterSig = ''; filterBar(); fineFocus(); }
function shutFilter(back) { if ($('filter').hidden) return; $('filter').hidden = true; filterBar(); if (back) $('filterBtn')?.focus({ preventScroll: true }); }
function showAll(from) { setFilter(new Set()); from(); }   // the button pressed is gone or disabled now, so focus moves on
$('filterIn').oninput = filterBar; $('filterClose').onclick = () => shutFilter(true); $('filterAll').onclick = () => showAll(fineFocus);
$('filter').addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shutFilter(true); } });

// ---------- drawing ----------
const NS = 'http://www.w3.org/2000/svg', S = (t, a, st) => { const p = document.createElementNS(NS, t); for (const k in a) p.setAttribute(k, a[k]); if (st) Object.assign(p.style, st); return p; };
let SW = $('stage').clientWidth, SH = $('stage').clientHeight, tint = new Map(), multi = false;   // stage size; colouring, worked out once per draw
const near = (x, y, w, h) => { const W = SW / view.k, H = SH / view.k, X = -view.x / view.k, Y = -view.y / view.k; return x < X + 1.5 * W && x + w > X - .5 * W && y < Y + 1.5 * H && y + h > Y - .5 * H; };
const big = () => scene.cards.length > 260, lite = () => view.k < .3 && scene.cards.length > 80;
function drawHalo() {                      // same colours overlap into one region, because opacity applies to the whole group
  const m = tint, part = scene.cards.length > 1000, by = new Map(), key = new Map(); if (overlay !== 'none' || vname === 'compare') for (const c of scene.cards) { const v = c.id ? m.get(c.id) : overlay === 'language' && c.lang && multi ? [label(c.lang), LC(c.lang)] : null; if (!v || part && !near(c.x, c.y, c.w, c.h)) continue; by.set(v[1], [...(by.get(v[1]) || []), c]); key.set(v[0], v[1]); }
  $('halo').replaceChildren(...[...by].map(([col, l]) => { const q = S('g', {}); l.forEach(c => q.append(S('rect', { x: c.x - 24, y: c.y - 24, width: c.w + 48, height: c.h + 48, rx: 26 }, { fill: col }))); return q; }));
  const show = overlay === 'language' && vname !== 'compare' ? key.size > 1 : key.size > 0; $('key').hidden = !show; fill('key', ...[...key].slice(0, 14).map(([k, c]) => el('div', {}, el('i', { style: `background:${c}` }), cut(k, 30))), key.size > 14 ? el('div', { textContent: `and ${key.size - 14} more` }) : null);
}
// Wires are painted on one screen-sized canvas. prepWires works out how each one looks; paintWires only culls and strokes.
const cv = $('wires'), ctx = cv.getContext('2d'), probe = document.body.appendChild(el('span', { style: 'display:none' })), rgb = new Map();
const css = c => { let v = rgb.get(c); if (!v) { probe.style.color = c; rgb.set(c, v = getComputedStyle(probe).color); } return v; };   // the canvas can't read var() or light-dark()
let pre = [], moving = false, frameId = 0, settleT = 0, seen = '', last = null, shownLite = false, pending = false;
function prepWires() {
  const compare = vname === 'compare', lit = sel && (scene.wires.some(w => w.ends.includes(sel)) ? sel : null), crowd = scene.wires.filter(w => w.kind !== 'tree').length > 60;
  const mine = scene.boxes.find(b => b.tab && b.id === sel), kept = mine ? new Set(mine.holds) : scene.boxes.some(b => b.id === sel) && CG.groupMembers(shown, sel);   // a selected group shows only its own connections
  const hiding = CG.crowded(scene), drawn = CG.shownWires(scene, { sel, chosen, hits, busy: act?.kind === 'rewire' ? { wire: act.id } : wire && { node: wire.ref.node } });
  pre = (kept ? drawn.filter(w => w.kind === 'tree' || w.ends.every(i => kept.has(i))) : drawn).map(w => {
    if (w.kind === 'tree') { const stroke = css('var(--mute)'), pts = CG.curvePts(w.a, w.b); return { id: null, pts, box: CG.curveBox(pts), stroke, on: false, width: 1.6, alpha: .8, cap: 'butt', dash: null, key: `${stroke} tree` }; }   // the folder lines: always there, and quiet
    const gh = !!w.ghost, fresh = !compare && w.mark === 'added', sub = w.kind === 'sub', call = w.kind === 'call', pts = sub && !w.flip ? CG.curvePts(w.b, w.a) : CG.curvePts(w.a, w.b), on = !!w.id && (sel === w.id || hits.has(w.id)), faint = !hiding && !!lit && crowd && !gh && !fresh && !w.ends.includes(lit);
    let bad = false; if (w.e && !gh) { const a = findPort(g, w.e.from), b = findPort(g, w.e.to); bad = !CG.fits(a?.p.type, b?.p.type, CG.withVars(env, a?.m.params || [], b?.m.params || [])); }
    const mark = compare && cmp?.marks.get(w.id); let stroke;
    if (on && !gh) stroke = css('var(--hot)'); else if (fresh) stroke = css('var(--add)'); else if (mark) stroke = css({ added: 'var(--add)', removed: 'var(--del)', changed: 'var(--chg)' }[mark]);
    else if (w.cross && overlay === 'language' && !compare) { stroke = ctx.createLinearGradient(w.a.x, w.a.y, w.b.x, w.b.y + .01); stroke.addColorStop(.15, css(LC(w.cross[0]))); stroke.addColorStop(.85, css(LC(w.cross[1]))); }
    else stroke = css(w.kind === 'data' ? color(w.type) : sub ? 'var(--class)' : w.bad ? 'var(--hot)' : 'var(--mute)');
    const o = { id: w.id, pts, box: CG.curveBox(pts), stroke, on, width: on && !gh ? 5 : (call ? 3 : sub ? 1.8 : 2.5) + (fresh ? 1 : on ? 1.5 : 0), alpha: gh ? on ? .9 : .4 : faint ? .12 : w.uncertain ? .45 : 1, cap: call ? 'round' : 'butt', dash: bad ? [6, 5] : call ? [2, 5] : null };
    if (act?.kind === 'rewire' && act.moved && w.id === act.id) Object.assign(o, { alpha: .28, width: 3, on: false });
    o.key = typeof stroke === 'string' ? `${stroke} ${o.width} ${o.alpha} ${o.cap} ${o.dash}` : o;
    if (fresh || gh && on) o.glow = css(gh ? 'var(--hot)' : 'var(--add)');   // many types are green already, so new wires get a halo, and so does a picked old one
    if (w.cross && !gh) o.dot = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
    if (w.arrow || sub) o.head = { p: sub && w.flip ? w.a : w.b, s: sub ? 1 : -1, fill: css(sub ? 'var(--card)' : fresh ? 'var(--add)' : w.bad ? 'var(--hot)' : 'var(--mute)'), line: sub && css('var(--class)'), alpha: gh ? o.alpha : faint ? .12 : 1 };
    return o;
  });
}
function strokeAll(list, flat) {           // wires that share a style; see-through ones go singly, so overlaps still darken
  const o = list[0], dash = o.dash || [], f = flat && o.dash, step = o.alpha < 1 ? 1 : 64;
  ctx.strokeStyle = o.stroke; ctx.lineWidth = o.width; ctx.lineCap = o.cap; ctx.setLineDash(f ? [] : dash);
  ctx.globalAlpha = o.alpha * (f ? Math.min(1, (dash[0] + (o.cap === 'round' ? .8 * o.width : 0)) / (dash[0] + dash[1])) : 1);   // same overall tone as dashes
  for (let i = 0; i < list.length; i += step) { ctx.beginPath(); for (const { pts: [a, b, c, d] } of list.slice(i, i + step)) { ctx.moveTo(a.x, a.y); ctx.bezierCurveTo(b.x, b.y, c.x, c.y, d.x, d.y); } ctx.stroke(); }
}
function marks(o) {                        // the cross-language circle and the arrowhead
  ctx.setLineDash([]); ctx.lineCap = 'butt';
  if (o.dot) { ctx.globalAlpha = 1; ctx.fillStyle = css('var(--card)'); ctx.strokeStyle = css('var(--ink)'); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(o.dot.x, o.dot.y, 6, 0, 7); ctx.fill(); ctx.stroke(); }
  if (o.head) { const { p, s, fill, line, alpha } = o.head; ctx.globalAlpha = alpha; ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(p.x + s * 11, p.y - 6); ctx.lineTo(p.x, p.y); ctx.lineTo(p.x + s * 11, p.y + 6); ctx.closePath(); ctx.fill(); if (line) { ctx.strokeStyle = line; ctx.lineWidth = 1.8; ctx.stroke(); } }
}
function paintWires() {
  const r = devicePixelRatio || 1, k = view.k, W = Math.round(SW * r), H = Math.round(SH * r); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H); ctx.setTransform(r * k, 0, 0, r * k, r * view.x, r * view.y); ctx.miterLimit = 4;
  if (overviewing()) return;                 // zoomed out, only the lines between groups are drawn, by overview()
  const flat = k < .3 || moving || !!act?.moved && (act.kind === 'wire' || act.kind === 'move' || act.kind === 'arrange'), x0 = -view.x / k - 16, y0 = -view.y / k - 16, x1 = (SW - view.x) / k + 16, y1 = (SH - view.y) / k + 16;
  const vis = pre.filter(({ box: b }) => b.x1 > x0 && b.x0 < x1 && b.y1 > y0 && b.y0 < y1), rest = vis.filter(o => !o.on), by = new Map();
  for (const o of rest) by.get(o.key)?.push(o) || by.set(o.key, [o]);
  for (const o of vis) if (o.glow) strokeAll([{ pts: o.pts, stroke: o.glow, width: o.width + 8, alpha: .22 * o.alpha, cap: 'round', dash: null }]);
  by.forEach(l => strokeAll(l, flat)); rest.forEach(marks); vis.forEach(o => { if (o.on) { strokeAll([o], flat); marks(o); } });
  placeHandles();
  if (wire?.at) strokeAll([{ pts: wire.out ? CG.curvePts(wire.p, wire.at) : CG.curvePts(wire.at, wire.p), stroke: css('var(--hot)'), width: wire.fn ? 3 : 2.5, alpha: 1, cap: wire.fn ? 'round' : 'butt', dash: wire.fn ? [2, 5] : null }]);
}
const repaint = () => { frameId ||= requestAnimationFrame(frame); };
function drawWires() { prepWires(); repaint(); }
const edgeAt = p => overviewing() ? undefined : pre.findLast(o => o.id && p.x > o.box.x0 - 9 && p.x < o.box.x1 + 9 && p.y > o.box.y0 - 9 && p.y < o.box.y1 + 9 && CG.curveDist(o.pts, p) <= 9)?.id;
const retheme = () => { rgb.clear(); if (scene) drawWires(); };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', retheme); new MutationObserver(retheme).observe(document.documentElement, { attributeFilter: ['data-theme'] });
new ResizeObserver(() => { SW = $('stage').clientWidth; SH = $('stage').clientHeight; last = null; if (scene) { cancelAnimationFrame(frameId); frame(); } }).observe($('stage'));   // at once, because resizing clears the canvas
const langTag = l => el('span', { class: 'lang', style: `--lc:${LC(l)}`, textContent: LANG(l).tag });
function drawCard(c, bad, two) {
  const mark = vname === 'compare' ? ' ' + (cmp?.marks.get(c.id) || '') : c.ghost ? ' ghost' : c.mark ? ' ' + c.mark : '', cls = `node ${c.kind === 'file' ? 'filec' + (c.bad ? ' bad' : '') : c.kind}${isSel(c.id) ? ' sel' : ''}${hits.has(c.id) ? ' hit' : ''}${mark}`, st = `left:${c.x}px;top:${c.y}px;width:${c.w}px;height:${c.h}px`, sg = shown;
  if (c.kind === 'file') return el('div', { class: cls, style: st, 'data-key': c.key }, el('h3', { textContent: c.title, title: c.title }), el('p', { textContent: c.sub }));
  if (c.kind === 'folder') return el('div', { class: cls + (c.root ? ' root' : ''), style: st, 'data-key': c.key }, el('h3', { title: c.title }, el('span', { textContent: c.open ? '▾ ' : '▸ ', 'aria-hidden': 'true' }), c.title), el('p', { textContent: c.sub }));
  if (c.kind === 'mini') return el('div', { class: cls, style: st, 'data-key': c.key, 'data-id': c.id }, el('h3', { textContent: c.title }), el('p', { textContent: c.sub }), two && langTag(langOf(sg, c.n)));
  if (c.kind === 'type') { const t = c.t, L = t.kind === 'enum' ? t.values.slice(0, 7) : t.kind === 'alias' ? ['= ' + t.target] : t.fields?.length ? t.fields.slice(0, 7).map(f => [f.name, f.type]) : ['no fields'], extra = c.yes ? [...c.yes.map(n => el('li', { textContent: 'ƒ ' + n.name })), c.more > 0 ? el('li', { textContent: `and ${c.more} more` }) : null, ...c.no.map(n => el('li', { class: 'no', textContent: 'no method: ' + n.name }))] : []; return el('div', { class: cls + (bad.has(c.id) ? ' err' : ''), style: st, 'data-key': c.key, 'data-id': c.id }, el('h3', {}, el('small', { textContent: t.kind }), t.name + (t.params?.length ? `[${t.params.join(', ')}]` : '')), t.lang && two && langTag(t.lang), el('ul', {}, (t.kind === 'class' ? L.slice(0, 1) : L).map(f => Array.isArray(f) ? el('li', {}, f[0] + ' ', el('em', { textContent: canon(f[1]) })) : el('li', {}, el('em', { textContent: f })))), extra.length > 0 && el('ul', { class: 'acc' }, extra)); }
  const n = c.n, wired = drawCard.wired, port = (p, y, out) => el('div', { class: `port ${out ? 'o' : 'i'}${wired.has(n.id + '.' + p.id) ? ' on' : ''}`, style: `top:${y}px;--t:${color(p.type)}`, title: `${p.name}: ${canon(p.type) || 'no type'}`, 'data-node': n.id, 'data-port': p.id, 'data-out': out ? 1 : 0 }, el('i'), el('span', {}, (p.star || '') + (p.name || '?'), el('em', { textContent: ' ' + (canon(p.type) || 'no type') + (p.default ? ' = ' + p.default : '') })));
  if (lite()) return el('div', { class: cls, style: st, 'data-key': c.key, 'data-id': c.id }, el('h3', { textContent: n.name || 'unnamed' }));
  const shut = !!c.geo.folded, fold = (cls, textContent, top) => el('button', { class: cls, style: top ? `top:${top}px` : '', textContent, 'data-fold': n.id, 'aria-expanded': String(!shut), 'aria-label': `${shut ? 'Show' : 'Collapse'} methods of ${n.name}`, onclick: e => { if (e.detail) return; toggleFold(n.id, c.key); onCards.get(c.key)?.querySelector('.fold')?.focus(); } });   // the pointer is handled by the stage; this is the keyboard
  const files = shut ? new Set(c.ms.map(m => fileOf(sg, n, m))).size : 0;
  return el('div', { class: cls + (bad.has(n.id) ? ' err' : '') + (c.can ? ' can' + (!shut && n.methods.length >= CG.MANY ? ' raised' : '') : ''), style: st, 'data-key': c.key, 'data-id': c.id }, c.can && fold('fold', shut ? '▸' : '▾'), el('h3', { textContent: n.name || 'unnamed', title: n.name }), langTag(langOf(sg, n)),
    el('div', { class: 'port o fn', title: 'Drag to another function’s calls', 'data-node': n.id, 'data-fn': 1, 'data-out': 1 }, el('i')),
    c.geo.rows.flatMap(r => r.kind === 'folded' ? [fold('folded', `${r.ms.length} methods` + (files > 1 ? ` in ${files} files` : ''), r.y)] : r.kind === 'method' ? [el('div', { class: 'mh', style: `top:${r.y}px`, textContent: `(${CG.sigText(sg, n, r.m)})` + (r.m.file ? ' ' + r.m.file : '') })] : r.kind === 'ports' ? [...r.i.map((p, i) => port(p, r.y + i * CG.ROW + 2, false)), ...r.o.map((p, i) => port(p, r.y + i * CG.ROW + 2, true))] : [el('div', { class: 'port i calls' + (r.m.calls.length ? ' on' : ''), style: `top:${r.y + 2}px`, 'data-node': n.id, 'data-calls': r.m.id, 'data-out': 0 }, el('i'), el('span', { textContent: r.m.calls.length ? 'calls ' + cut(r.m.calls.map(q => nodeOf(sg, q.node)?.name).join(', '), 30) : 'function calls' })), el('button', { class: 'open', style: `top:${r.y + 2}px`, textContent: r.m.outline.length ? 'Open' : 'Outline', 'data-open': n.id, 'data-m': r.m.id })]),
    n.description && el('p', { class: 'd', textContent: n.description }));
}
function boxLook(d, b) {                    // a group's own colour and opacity; a compare or rebuild mark keeps its own colour
  const group = b.kind === 'group', c = group && !b.mark && b.color, a = group ? b.opacity : undefined, custom = !!c && c[0] === '#';
  c ? d.style.setProperty('--c', custom ? c : `var(--box-${c})`) : d.style.removeProperty('--c');
  a === undefined ? d.style.removeProperty('--a') : d.style.setProperty('--a', a + '%');
  d.classList.toggle('custom', custom); d.classList.toggle('solid', a > 35);   // on a strong background the title gets a backing
  return d;
}
const drawBox = b => { const d = el('div', { class: `box ${b.kind}${b.edit ? ' ed' : ''}${b.tab || b.item ? ' drag' : ''}${b.ghost ? ' ghost' : b.mark ? ' ' + b.mark : ''}${isSel(b.id) || isSel(b.item) ? ' sel' : ''}`, style: `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`, 'data-box': b.id || '', 'data-key': b.key }, el('div', { class: 'tag' }, ['class', 'module', 'group'].includes(b.kind) && el('small', { textContent: nodeLabel(b.kind, b.lang).toLowerCase() }), b.title || 'unnamed'), b.edit && el('div', { class: 'rs', 'data-rs': b.id })); if (b.item) d.dataset.item = b.item; if (reorg) overviewBox(d, b.id); return boxLook(d, b); };
function mountCard(c) {                    // a card's element; one that can be arranged in this tab carries its item key
  const d = drawCard(c, info.bad, info.two); if (c.item) { d.dataset.item = c.item; if (isSel(c.item)) d.classList.add('sel'); } d.small = lite(); return d;
}
// Only what is near the viewport is mounted on a big graph. These map a key to its element.
const onBoxes = new Map(), onCards = new Map(); let info, listed = null, boxList, cardList;
function lists() {                         // boxes large first, cards in scene order, each with a key of its own
  if (listed === scene) return; listed = scene;
  const keyed = l => { const n = new Map(); return l.map(i => { const c = n.get(i.key) || 0; n.set(i.key, c + 1); return [c ? i.key + '#' + c : i.key, i]; }); };
  boxList = keyed(CG.boxOrder(scene.boxes)); cardList = keyed(scene.cards);
}
const held = d => act && (d === act.el || act.port && d.contains(act.port) || act.ids?.has(d.dataset.id || d.dataset.box));   // being dragged or wired
function sync(parent, on, list, make, cost, stale, budget) {   // mount what came into range, drop what left
  const cull = big(), want = cull ? list.filter(([, i]) => near(i.x, i.y, i.w, i.h)) : list, keys = new Set(want.map(([k]) => k));
  for (const [k, d] of on) if (!keys.has(k) && !held(d)) { d.remove(); on.delete(k); }
  let need = want.filter(([k, i]) => { const d = on.get(k); return !d || stale(d, i) && !held(d); }), left = 0;
  if (need.reduce((s, [, i]) => s + cost(i), 0) > budget) {   // too many for one frame: nearest the centre first
    const cx = (SW / 2 - view.x) / view.k, cy = (SH / 2 - view.y) / view.k, far = ([, i]) => Math.hypot(i.x + i.w / 2 - cx, i.y + i.h / 2 - cy);
    need.sort((a, b) => far(a) - far(b)); let n = 0, spent = 0; while (n < need.length && spent < budget) spent += cost(need[n++][1]); left = need.length - n; need = need.slice(0, n);
  }
  const fresh = new Set(), made = need.map(([k, i]) => { const d = make(i), old = on.get(k); if (old) old.replaceWith(d); else fresh.add(d); on.set(k, d); return d; });
  if (fresh.size) { let next = null; for (let j = list.length; j--;) { const d = on.get(list[j][0]); if (!d) continue; if (fresh.has(d)) parent.insertBefore(d, next); next = d; } }
  return { made, left };
}
function cullItems(budget = 40) {
  lists(); shownLite = lite(); last = { ...view };
  sync($('boxes'), onBoxes, boxList, drawBox, () => 0, () => false, budget);
  const small = shownLite, { made, left } = sync($('nodes'), onCards, cardList, mountCard, c => small || c.kind === 'mini' || c.kind === 'file' || c.kind === 'folder' ? .2 : 1, (d, c) => c.kind === 'fn' && d.small !== small, budget);
  pending = left > 0; if (wire && made.length) markPorts(made);
}
function drawItems() {                     // everything again, after the data changed
  info = { bad: new Set(probs.filter(p => p.level === 'error').map(p => p.id)), two: multi }; drawCard.wired = new Set(g.edges.flatMap(e => [e.from.node + '.' + e.from.port, e.to.node + '.' + e.to.port]));
  listed = null; onBoxes.clear(); onCards.clear(); $('boxes').replaceChildren(); $('nodes').replaceChildren(); cullItems(Infinity); if (wire) markPorts(); else $('stage').classList.remove('wiring');
}
const far = () => !last || Math.abs(view.x - last.x) > SW / 4 || Math.abs(view.y - last.y) > SH / 4 || Math.abs(view.k / last.k - 1) > .2;
function recull() { cullItems(); if (scene.cards.length > 1000) drawHalo(); }
function frame() {                         // one paint however many events arrived
  frameId = 0; if (!scene) return;
  if (lite() !== shownLite || big() && far()) recull(); else if (pending) cullItems();
  paintWires(); overview(); if (pending) repaint();
}
function stopped() { moving = false; if (!scene) return; if (big()) recull(); repaint(); }   // the view has stopped: dashes come back
const refOf = p => ({ node: p.dataset.node, port: p.dataset.port, fn: !!p.dataset.fn, calls: p.dataset.calls, out: p.dataset.out === '1' });
function why(a, b, h = g) {                // reason two ports can't be joined, or null
  if (a.out === b.out) return 'Connect an output to an input'; const o = a.out ? a : b, i = a.out ? b : a; if (o.fn !== !!i.calls) return o.fn ? 'Drop a function on another function’s calls' : 'Only a function can go into function calls'; if (o.fn) return null; return CG.canConnect(h, o, i, env);
}
function markPorts(within) {               // while wiring, fade every port that would be refused
  $('stage').classList.toggle('wiring', !!wire); if (!wire) { document.querySelectorAll('.port.no,.port.from').forEach(p => p.classList.remove('no', 'from')); return; }
  for (const p of within ? within.flatMap(d => [...d.querySelectorAll('.port')]) : document.querySelectorAll('#nodes .port')) { const r = refOf(p), me = r.node === wire.ref.node && r.port === wire.ref.port && r.fn === wire.ref.fn && r.calls === wire.ref.calls; p.classList.toggle('from', me); p.classList.toggle('no', !me && !!why(wire.ref, r, wire.g)); }
}
function drawView() {
  $('world').style.transform = $('world2').style.transform = `translate(${view.x}px,${view.y}px) scale(${view.k})`; const s = $('stage').style, d = 24 * view.k * (view.k < .5 ? 2 : 1); s.backgroundSize = `${d}px ${d}px`; s.backgroundPosition = `${view.x}px ${view.y}px`; $('stage').classList.remove('onwire');
  const at = `${view.x} ${view.y} ${view.k}`; if (at !== seen) { closeMenu(); seen = at; moving = true; clearTimeout(settleT); settleT = setTimeout(stopped, 120); } repaint();
}
// Whole-graph work waits for a pause: drawT is the pending redraw after typing, checkT the pending validation.
let env = CG.envOf(g), drawT = 0, checkT = 0, unchecked = false;
function typed() {                         // a key in a field: only the edited card and the header change now
  refreshCard(sel); $('title').textContent = titleText(); $('undo').disabled = !undo.length; $('redo').disabled = !redo.length;
  clearTimeout(checkT); unchecked = true; drawLater();
}
function drawLater() { clearTimeout(drawT); drawT = setTimeout(() => act || wire ? drawLater() : draw(), 150); }   // never under a drag or a wire
function flushDraw() { if (drawT) draw(); }   // before anything reads scene or cards
function checkLater() { unchecked = true; clearTimeout(checkT); checkT = setTimeout(() => act ? checkLater() : runChecks(), 200); }
function checked() { if (unchecked) runChecks(); }   // before anything reads probs
function refreshCard(id) {                 // rebuild the mounted card of one function or type, where it is
  if (!scene || vname === 'compare' || !(nodeOf(g, id) || g.types.some(t => t.id === id))) return;   // compare draws from a copy
  for (const [k, d] of onCards) {
    if (d.dataset.id !== id || held(d)) continue; const c = cardList.find(q => q[0] === k)?.[1]; if (!c) continue;
    if (c.kind === 'fn') { c.geo = CG.card(g, c.n, c.ms, c.geo.rows[0]?.kind === 'folded'); c.h = c.geo.h; }
    else if (c.kind === 'type') { const h = CG.typeH(c.t); if (c.base) { c.h += h - c.base; c.base = h; } else c.h = h; }   // the Types view adds a list below
    else if (c.kind === 'mini') c.title = (classOf(g, c.n) ? classOf(g, c.n).name + '.' : '') + c.n.name;
    const e = mountCard(c); d.replaceWith(e); onCards.set(k, e); if (wire) markPorts([e]);
  }
}
function runChecks() {                     // problems, the badge, red cards and the suggestion lists
  clearTimeout(checkT); checkT = 0; unchecked = false; probs = CG.validate(g);
  const E = probs.filter(p => p.level === 'error'); $('probBtn').textContent = E.length ? `${E.length} problem${E.length > 1 ? 's' : ''}` : narrow() ? 'Problems' : 'No problems';
  if (info) { info.bad = new Set(E.map(p => p.id)); for (const d of onCards.values()) if (d.classList.contains('type') || d.classList.contains('fn') && !d.small) d.classList.toggle('err', info.bad.has(d.dataset.id)); }
  $('typelist').replaceChildren(...[...g.types.map(t => t.name), ...g.boxes.filter(b => b.kind === 'class').map(b => b.name), 'float', 'int', 'index', 'str', 'bool', 'complex', 'Any', 'None', 'list[float]', 'dict[str, float]', 'array[float, 1]', 'array[complex, 2]', 'tuple[float, float]'].map(v => el('option', { value: v }))); $('filelist').replaceChildren(...[...new Set([...CG.units(g).map(u => fileOf(g, u.n, u.m)), ...g.types.map(t => t.file).filter(Boolean)])].sort().map(v => el('option', { value: v })));
}
function draw() {
  clearTimeout(drawT); drawT = 0; env = CG.envOf(g); checkLater(); planSync(); if (vname === 'compare') cmp = compareTo(); if (vname === 'default') revealSelected(); scene = mkScene(); pruneChosen(); cards = new Map(scene.cards.map(c => [c.key, c])); multi = CG.languages(g).length > 1; tint = overlayMap(); $('stage').classList.toggle('edit', !!scene.edit); drawHalo(); drawItems(); drawWires(); drawView();
  focusOption(); $('title').textContent = titleText(); $('undo').disabled = !undo.length; $('redo').disabled = !redo.length; $('propBtn').hidden = !g.proposals.length; $('propBtn').textContent = `${g.proposals.length} proposal${g.proposals.length > 1 ? 's' : ''}`;
  const empty = !scene.cards.length && !scene.boxes.length; $('hint').hidden = !empty; $('hint').textContent = !empty ? '' : scene.all && (scene.all.length || g.boxes.length) ? 'The filter hides everything. Choose Show all to bring it back.' : vname === 'default' ? `Pick ${nodeLabel('function', lang)} and tap the canvas to add your first node, or right-click it and choose Add. Pick ${andList([...boxKinds(), 'group'].map(k => nodeLabel(k, LANG(lang).nodes[k]?.tool ? lang : boxLang(k))), ' or ')} and drag to draw a box around nodes.` : vname === 'flow' ? 'No data arrows yet. Connect an output to an input in the default view.' : 'Nothing to show in this view yet.';
  chatDraw(); planDrawn(); filterBar(); reorgBar(); refit();
}
function toast(m) { if (m === 'A new proposal arrived' && Date.now() < toast.keep) return; const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 3600); }
function bounds() { flushDraw(); const all = [...scene.boxes, ...scene.cards]; return all.length ? { x0: Math.min(...all.map(i => i.x)), y0: Math.min(...all.map(i => i.y)), x1: Math.max(...all.map(i => i.x + i.w)), y1: Math.max(...all.map(i => i.y + i.h)) } : null; }
function fit() { const b = bounds(), r = clearArea(); if (!b) { view = { x: 40, y: 80, k: 1 }; return drawView(); } const top = $('tools').offsetHeight + 24, k = Math.max(reorg ? .004 : .06, Math.min(1.1, (r.width - 40) / (b.x1 - b.x0), (r.height - top - 74) / (b.y1 - b.y0))); view = { k, x: (r.width - (b.x1 - b.x0) * k) / 2 - b.x0 * k, y: top + Math.max(0, (r.height - top - 70 - (b.y1 - b.y0) * k) / 2) - b.y0 * k }; fitted = viewAt(); drawView(); }
const viewAt = () => `${view.x} ${view.y} ${view.k}`;
function clearArea() {                     // the stage, less what the reorganization chat covers
  const r = $('stage').getBoundingClientRect(); if (!reorg || !chatOpen) return r; const c = $('chat').getBoundingClientRect();
  return narrow() ? { width: r.width, height: c.top - r.top } : { width: c.left - r.left, height: r.height };
}
function home() { fit(); const b = bounds(); if (view.k >= .5 || !b) return; view.k = vname === 'default' && g.nodes.length < 40 ? .72 : Math.max(view.k, .5); view.x = 26 - b.x0 * view.k; view.y = $('tools').offsetHeight + 34 - b.y0 * view.k; drawView(); }
function center(id) { flushDraw(); const spot = () => { const w = scene.wires.find(w => w.id === id); return scene.cards.find(c => c.id === id) || scene.boxes.find(b => b.id === id) || w && { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2, w: 0, h: 0 }; }; let c = spot(); if (!c && vname === 'default' && uncover(id)) c = spot(); if (!c) return false; const r = $('stage').getBoundingClientRect(); view.k = Math.max(view.k, .7); view.x = r.width / 2 - (c.x + c.w / 2) * view.k; view.y = narrow() ? $('tools').offsetHeight + 50 - c.y * view.k : r.height / 2 - (c.y + Math.min(c.h, 200) / 2) * view.k; drawView(); return true; }
function zoomAt(k, cx, cy) { k = Math.max(reorg ? .004 : .05, Math.min(2.5, k)); view.x = cx - (cx - view.x) * k / view.k; view.y = cy - (cy - view.y) * k / view.k; view.k = k; drawView(); }

// ---------- views ----------
const VIEWS = [['default', 'Default'], ['file', 'Files'], ['focus', 'Focus'], ['call', 'Calls'], ['type', 'Types'], ['deps', 'Dependencies'], ['compare', 'Compare'], ['flow', 'Data flow']], OVER = [['none', 'Nothing'], ['language', 'Language'], ['file', 'File'], ['status', 'Build status'], ['review', 'Review']];
$('view').replaceChildren(...VIEWS.filter(([v]) => v !== 'focus').map(([v, n]) => el('option', { value: v, textContent: n }))); $('overlay').replaceChildren(...OVER.map(([v, n]) => el('option', { value: v, textContent: n })));
function focusOption() {                   // Focus is in the View list only while it is showing, so the list always says where you are
  $('view').querySelector('[value=reorg]')?.remove(); if (reorg) { $('view').append(el('option', { value: 'reorg', textContent: 'Reorganization' })); $('view').value = 'reorg'; }
  let o = $('view').querySelector('[value=focus]'); if (vname !== 'focus') return o?.remove();
  if (!o) $('view').append(o = el('option', { value: 'focus' })); o.textContent = `Focus: ${cut(nodeOf(shown, scene.center)?.name || 'unnamed', 24)}`; $('view').value = 'focus';
}
function backFromFocus() { const f = focusFrom; setView(f?.v || 'default', !!f); if (f) { view = { ...f.view }; drawView(); } $('stage').focus({ preventScroll: true }); }
// Arriving in Default with something hidden selected drops the selection and leaves the filter alone.
function setView(v, keep, enter) { const left = reorg && !enter; reorg = !!enter; reorgBefore = false; about.clear(); closeMenu(); if (v === 'focus' && vname !== 'focus') focusFrom = { v: vname, view: { ...view } }; chosen.clear(); if (sel && (tabGroup(sel) || isItem(sel) && !CG.byId(g, sel))) sel = null; if (v !== 'compare' && cmpWith === 'plan') cmpWith = 'proposals'; const was = vname; vname = v; $('view').value = v; if (v !== 'default') shutFilter(); else if (was !== v) dropHidden(); if (v === 'focus') { focusId = nodeOf(g, sel) ? sel : nodeOf(g, focusId) ? focusId : g.nodes[0]?.id; } hits = new Set(); if (v !== 'default') setTool('select', true); drawTools(); draw(); if (!keep) home(); if (v === 'compare') { only(null); drawWires(); if (cmpWith !== 'plan') planOpen = false; side(narrow() ? 'force' : true); } else side(narrow() ? undefined : true); if (v === 'focus' && focusId) center(focusId); if (left && chatNode === CG.ARRANGE_CHAT) chatHide(); }
$('view').onchange = e => setView(e.target.value); $('overlay').value = overlay; $('overlay').onchange = e => { overlay = e.target.value; store.set('codegraph:overlay', overlay); draw(); };
function compareTo() { if (reorg) return compareDraft(); const own = cmpWith === 'plan' && plan?.base, saved = cmpWith === 'baseline' && g.baseline, base = own ? plan.base : saved ? g.baseline.graph : g, to = own || saved ? g : CG.withProposals(g); return { ...CG.diff(base, to), base, to }; }

function compareDraft() {
  draft = CG.arrangeDraft(g); if (draft.proposals.length > rounds) reorgBefore = false; rounds = draft.proposals.length;   // a new round is shown at once
  const to = reorgBefore ? g : draft.graph; return { ...CG.diff(g, to), base: g, to };
}

// ---------- tools ----------
const toolsOf = l => [['select', 'Select'], ['area', 'Select area'], ...Object.entries(LANG(l).nodes).filter(([, n]) => n.tool).map(([k, n]) => [k, n.label]), ['group', 'Group']];
function drawTools() { const again = chat && el('button', { id: 'reorgBtn', onclick: () => reorg ? setView('default') : reorgStart() }); if (reorg) { $('tools').replaceChildren(again); return reorgBar(); } const s = el('select', { id: 'langSel', 'aria-label': 'Language for new nodes', title: 'Language for new nodes' }, CG.langIds().map(l => el('option', { value: l, textContent: label(l), selected: l === lang }))); s.onchange = () => { lang = s.value; if (!g.nodes.length && !g.boxes.length) { g.language = lang; commit(); side(); } setTool('select', true); }; $('tools').replaceChildren(...[vname === 'focus' && el('button', { id: 'backBtn', textContent: `← Back to ${VIEWS.find(v => v[0] === (focusFrom?.v || 'default'))[1]}`, onclick: backFromFocus }), s].filter(Boolean), ...toolsOf(lang).map(([t, n]) => el('button', { textContent: n, onclick: () => setTool(t), 'data-t': t, 'aria-pressed': t === tool })), ...(vname === 'default' ? [el('button', { id: 'filterBtn', textContent: 'Filter', 'aria-controls': 'filter', onclick: () => $('filter').hidden ? openFilter() : shutFilter(true) }), el('button', { id: 'filterAllBtn', textContent: 'Show all', hidden: true, onclick: () => showAll(() => $('filterBtn')?.focus()) }), ...(again ? [again] : [])] : []), el('button', { id: 'manyBtn', onclick: () => side('force') })); manyBar(); filterBar(); reorgBar(); }
// A narrow screen doesn't open the panel over the canvas by itself, so this opens it for several things.
function manyBar() { const b = $('manyBtn'); if (b) { b.hidden = chosen.size < 2 || !narrow(); b.textContent = `${chosen.size} selected`; } }
function setTool(t, quiet) { if (!quiet) flushDraw(); if (t !== 'select' && vname !== 'default' && !(scene?.tab && (t === 'area' || t === 'group'))) { setView('default'); } tool = t; wire = null; $('stage').classList.toggle('draw', t !== 'select'); drawTools(); if (!quiet) { markPorts(); drawWires(); } }
function select(id, open = true, many = []) { flushDraw(); if (picked) { hits = new Set(); picked = false; for (const d of onCards.values()) d.classList.remove('hit'); } only(id); for (const i of many) chosen.add(i); lastTag = null; for (const d of [...onBoxes.values(), ...onCards.values()]) { const i = d.dataset.id || d.dataset.box || d.dataset.item; d.classList.toggle('sel', isSel(i)); if (d.dataset.id) d.classList.toggle('hit', hits.has(i)); } drawWires(); side(open); }
function selectMany(ids, open) { const l = [...new Set(ids)].filter(picks); l.length > 1 ? select(null, open, l) : select(l[0] || null, open); }
const current = () => chosen.size ? [...chosen] : sel && picks(sel) ? [sel] : [];
const toggle = id => { const s = new Set(current()); s.delete(id) || s.add(id); selectMany(s); };
const fresh = (base, used) => { let n = base, k = 2; while (used.includes(n)) n = base + '_' + k++; return n; };
function addNode(x, y) { const n = CG.newNode({ name: fresh('new_function', g.nodes.map(n => n.name)), lang, x: Math.round(x - CG.NODE_W / 2), y: Math.round(y - 20) }, lang); const near = g.boxes.filter(b => b.kind !== 'group' && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h).sort((a, b) => a.w * a.h - b.w * b.h)[0]; const mate = near && g.nodes.find(q => q.parent === near.id && q.file); if (mate && langOf(g, mate) === lang) n.file = mate.file; g.nodes.push(n); added(n.id); }
function addType(kind, x, y, name) { const names = [...g.types, ...g.boxes].map(t => t.name), t = CG.newType({ kind, name: name || fresh({ record: 'NewType', enum: 'NewEnum', abstract: 'AbstractThing', alias: 'NewAlias' }[kind], names), x: x == null ? null : Math.round(x - 100), y: y == null ? null : Math.round(y - 16) }); g.types.push(t); CG.placeTypes(g); CG.reparent(g); reveal(t.id); only(t.id); setTool('select', true); commit(); if (vname !== 'default') setView('default'); side('force'); if (x == null) center(t.id); if (!name) focusName(); }
function addBox(kind, r) { const names = [...g.boxes, ...g.types].map(b => b.name), b = CG.newBox({ kind, name: kind === 'class' ? fresh('NewClass', names) : kind === 'module' ? fresh('NewModule', names) : fresh('New group', names), lang, ...r }, lang); g.boxes.push(b); added(b.id); }
function added(id) { CG.reparent(g); reveal(id); only(id); setTool('select', true); commit(); side(true); focusName(); }   // commit draws it selected
function focusName() { const i = $('f-name'); if (i && matchMedia('(pointer:fine)').matches) { i.focus(); i.select(); } }
let doomed = null;                         // ids waiting for the popup's Delete; looked up again then, as g may have been replaced
function remove(id) { if (!find(id)?.ghost) askDelete([id]); }
function askDelete(ids) { const r = CG.removal(g, ids); if (!r) return destroy(ids); doomed = ids; const n = r.names.length; $('delH').textContent = r.title; $('delText').textContent = [r.note, 'You can undo this.'].filter(Boolean).join(' '); $('delList').replaceChildren(...r.names.slice(0, 8).map(t => el('li', { textContent: t || 'Unnamed function' })), ...(n > 8 ? [el('li', { textContent: `and ${n - 8} more` })] : [])); $('delList').hidden = !n; $('del').showModal(); }
function destroy(ids) { const c = ids.length === 1 && callOf(ids[0]); if (c) CG.OPS.remove_call(g, { function: c.n.id, method: c.m.id, call: c.t.id }); else { const s = new Set(ids); for (const k of ['nodes', 'boxes', 'types', 'edges']) g[k] = g[k].filter(i => !s.has(i.id)); CG.prune(g); } only(null); commit(); side(false); }
function copyOf(n) { const c = clone(n); c.id = CG.uid('n_'); c.name = fresh(n.name, g.nodes.map(x => x.name)); c.x += 30; c.y += 30; c.methods.forEach(m => m.status = ''); g.nodes.push(c); return c.id; }
function duplicate(id) { const n = nodeOf(g, id); if (!n) return; const c = copyOf(n); CG.reparent(g); reveal(c); only(c); commit(); side(true); }
function duplicateChosen() { const list = g.nodes.filter(n => chosen.has(n.id)); if (!list.length) return; const ids = list.map(copyOf); CG.reparent(g); ids.forEach(id => reveal(id)); commit(); selectMany(ids); }
function removeChosen() { const ids = [...chosen].filter(i => CG.byId(g, i)); if (ids.length) askDelete(ids); }
function groupChosen() { flushDraw(); if (scene.tab) return groupInTab(current()); addBox('group', CG.groupRect(g, scene, chosen)); }
function groupInTab(keys) {                // a group that exists only in this tab
  const id = CG.groupItems(g, vname, keys.filter(k => isItem(k) || tabGroup(k)), fresh('New group', (g.views?.[vname]?.groups || []).map(G => G.name)), mkScene);
  if (id) {                                // it may have been put below everything, out of sight
    added(id); const b = scene.boxes.find(b => b.id === id), x = b && b.x * view.k + view.x, y = b && b.y * view.k + view.y;
    if (b && (x < 0 || y < $('tools').offsetHeight || x + b.w * view.k > SW || y + b.h * view.k > SH)) center(id); return;
  }
  setTool('select', true); toast('Nothing there to group');
}
function dropGroup(id) { CG.ungroup(g, vname, id); only(null); commit(); side(false); }
function join(a, b) { const no = why(a, b); if (no) return toast(no); const o = a.out ? a : b, i = a.out ? b : a; if (o.fn) { const n = nodeOf(g, i.node), m = n.methods.find(x => x.id === i.calls), c = m.calls.find(c => c.node === o.node); if (c && !c.uncertain) return toast('That call is already listed'); if (c) delete c.uncertain; else m.calls.push({ node: o.node }); commit(); return toast(`${n.name} can call ${nodeOf(g, o.node).name}. Open ${n.name} to place it`); } g.edges = g.edges.filter(e => !(e.to.node === i.node && e.to.port === i.port)); g.edges.push({ id: CG.uid('e_'), from: { node: o.node, port: o.port }, to: { node: i.node, port: i.port } }); commit(); }

// ---------- pointer input ----------
const stage = $('stage'), ptr = new Map(); let act = null;
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const world = e => { const r = stage.getBoundingClientRect(); return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k }; };
const portAt = e => document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.port');
const inside = b => { const kids = [...g.boxes, ...g.nodes].filter(i => i.parent === b.id); return kids.concat(kids.filter(k => k.kind !== 'function').flatMap(inside)); };
const portXY = el => { const r = el.querySelector('i').getBoundingClientRect(), s = stage.getBoundingClientRect(); return { x: (r.left + r.width / 2 - s.left - view.x) / view.k, y: (r.top + r.height / 2 - s.top - view.y) / view.k }; };
document.addEventListener('pointerdown', () => { if (!act) flushDraw(); }, true);   // costs nothing when nothing is pending
stage.addEventListener('pointerdown', e => {
  if (CG.rightPress(e, mac) || e.target.closest('#tools,#zoom,#key,#chat,#filter')) return; if (document.activeElement && document.activeElement !== stage) document.activeElement.blur(); stage.focus({ preventScroll: true }); stage.setPointerCapture(e.pointerId); ptr.set(e.pointerId, e);
  if (ptr.size === 2) { if (act?.items) act.items.forEach(s => { s.i.x = s.x; s.i.y = s.y; }); if (act?.kind === 'size') { act.b.w = act.w; act.b.h = act.h; } const moved = act?.moved && act.kind !== 'pan' && act.kind !== 'marquee'; wire = null; $('ghost').hidden = true; act = pinch(); if (moved) { g = JSON.parse(lastJson); draw(); } else markPorts(); return; }
  if (ptr.size > 2) return; const p = world(e), t = e.target.isConnected ? e.target : document.elementFromPoint(e.clientX, e.clientY) || stage;   /* the flush above may have replaced the target */ act = { sx: e.clientX, sy: e.clientY, p, moved: false }; stage.classList.remove('onwire'); const port = t.closest('.port'), node = t.closest('.node'), edge = !node && edgeAt(p), rs = edge ? null : t.closest('.rs'), tag = edge ? null : t.closest('.tag'), ed = scene.edit;   // a wire lies over boxes, under nodes
  const band = tool === 'area' || tool === 'select' && e.shiftKey && (ed || scene.tab) && !t.closest('.node,.port,.tag,.rs,.handle');
  const title = tag?.parentNode, item = scene.tab && (node ? node.dataset.item : title && (title.dataset.item || tabGroup(title.dataset.box) && title.dataset.box));   // what a drag would arrange
  if (e.button === 1) act.kind = 'pan'; else if (band) { act.kind = 'marquee'; act.add = e.shiftKey; act.edge = edge; } else if (tool !== 'select') act.kind = 'draw'; else if (t.closest('.handle')) { act.kind = 'rewire'; act.id = sel; act.end = t.closest('.handle').dataset.end; }
  else if (node?.classList.contains('ghost')) { act.kind = 'pan'; act.card = node.dataset; act.vx = view.x; act.vy = view.y; } else if (tag?.parentNode.classList.contains('ghost')) { act.kind = 'pan'; act.box = tag.parentNode.dataset.box; act.vx = view.x; act.vy = view.y; }
  else if (t.dataset?.open) { act.kind = 'open'; act.id = t.dataset.open; act.m = t.dataset.m; } else if (t.dataset?.fold) { act.kind = 'fold'; act.id = t.dataset.fold; act.key = node.dataset.key; } else if (port && vname !== 'compare') { act.kind = 'wire'; act.prev = wire; act.port = port; }
  else if (item) { act.kind = 'arrange'; act.id = item; act.shift = e.shiftKey; act.many = chosen.has(item); act.keys = act.many ? [...chosen].filter(k => isItem(k) || tabGroup(k)) : [item]; act.before = JSON.stringify(g.views || null); act.dx = act.dy = 0; act.was = new Map(scene.boxes.filter(b => b.tab).map(b => [b.id, { x: b.x, y: b.y, w: b.w, h: b.h }])); }
  else if (node && node.dataset.id && ed) { act.kind = 'move'; act.id = node.dataset.id; const n = CG.byId(g, act.id); dragSet([n], e.shiftKey); } else if (node && scene.files && nodeOf(g, node.dataset.id)) { act.kind = 'refile'; act.id = node.dataset.id; act.key = node.dataset.key; act.el = node; }
  else if (rs) { act.kind = 'size'; act.b = CG.byId(g, rs.dataset.rs); act.id = act.b.id; act.w = act.b.w; act.h = act.b.h; } else if (tag && ed) { act.kind = 'move'; act.id = tag.parentNode.dataset.box; const b = CG.byId(g, act.id); dragSet([b, ...inside(b)], e.shiftKey); }
  else { act.kind = 'pan'; act.edge = edge; act.box = edge ? null : t.closest('.box,.lbl')?.dataset.box; act.card = node?.dataset; } if (['pan', 'open', 'fold'].includes(act.kind)) { act.vx = view.x; act.vy = view.y; }
});
function dragSet(items, shift) {             // what a drag of act.id moves: all of the selection, when it is part of one
  act.shift = shift; act.many = chosen.has(act.id); if (act.many) items = CG.moveSet(g, chosen);
  act.items = items.map(i => ({ i, x: i.x, y: i.y })); act.ids = new Set(items.map(i => i.id));
}
function pinch() { const [a, b] = [...ptr.values()], r = stage.getBoundingClientRect(); return { kind: 'pinch', d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), k: view.k, cx: (a.clientX + b.clientX) / 2 - r.left, cy: (a.clientY + b.clientY) / 2 - r.top }; }
const rect = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
stage.addEventListener('pointermove', e => {
  if (!ptr.has(e.pointerId) || !act) return; ptr.set(e.pointerId, e);
  if (act.kind === 'pinch') { if (ptr.size < 2) return; const q = pinch(); view.x += q.cx - act.cx; view.y += q.cy - act.cy; act.cx = q.cx; act.cy = q.cy; return zoomAt(act.k * q.d / Math.max(20, act.d), q.cx, q.cy); }
  if (!act.moved && Math.hypot(e.clientX - act.sx, e.clientY - act.sy) < 5) return; const first = !act.moved; act.moved = true; const p = world(e), dx = p.x - act.p.x, dy = p.y - act.p.y;
  if (['pan', 'open', 'fold'].includes(act.kind)) { stage.classList.add('pan'); view.x = act.vx + e.clientX - act.sx; view.y = act.vy + e.clientY - act.sy; drawView(); }
  else if (act.kind === 'move') {
    for (const s of act.items) { s.i.x = Math.round(s.x + dx); s.i.y = Math.round(s.y + dy); const k = CSS.escape(s.i.id), d = document.querySelector(`#nodes [data-id="${k}"],#boxes [data-box="${k}"]`); if (d) { d.style.left = s.i.x + 'px'; d.style.top = s.i.y + 'px'; } } if (!act.busy) { act.busy = true; requestAnimationFrame(() => { if (act) act.busy = false; if (act?.kind !== 'move') return; if (scene.cards.length < 400) { scene = mkScene(); drawWires(); drawHalo(); } if (!act.many) hover(CG.byId(g, act.id)); }); }
  } else if (act.kind === 'arrange') { act.dx = dx; act.dy = dy; arrangeMove(act); }
  else if (act.kind === 'refile') { act.el.style.transform = `translate(${dx}px,${dy}px)`; act.el.style.zIndex = 9; const f = fileAt(p); act.to = f; document.querySelectorAll('#boxes .box').forEach(d => d.classList.toggle('over', !!f && d.dataset.key === f.key)); document.querySelectorAll('.filec').forEach(d => d.classList.toggle('hit', !!f && d.dataset.key === f.key)); }
  else if (act.kind === 'size') { act.b.w = Math.max(120, Math.round(act.w + dx)); act.b.h = Math.max(80, Math.round(act.h + dy)); const d = document.querySelector(`#boxes [data-box="${CSS.escape(act.id)}"]`); d.style.width = act.b.w + 'px'; d.style.height = act.b.h + 'px'; }
  else if (act.kind === 'marquee' || act.kind === 'draw' && ['class', 'module', 'group'].includes(tool)) { const r = rect(act.p, p), s = $('ghost').style; $('ghost').hidden = false; s.left = r.x + 'px'; s.top = r.y + 'px'; s.width = r.w + 'px'; s.height = r.h + 'px'; }
  else if (act.kind === 'rewire') { if (first) rewireGrab(act); rewireMove(act, e, p); }
  else if (act.kind === 'wire') {
    if (first) { const ref = refOf(act.port), old = !ref.out && !ref.calls && g.edges.find(x => x.to.node === ref.node && x.to.port === ref.port); if (old) { const src = document.querySelector(`#nodes .port[data-node="${CSS.escape(old.from.node)}"][data-port="${CSS.escape(old.from.port)}"]`); g.edges = g.edges.filter(x => x !== old); wire = { ref: { ...old.from, out: true, fn: false }, out: true, p: src ? portXY(src) : portXY(act.port), fn: false }; act.old = old; scene = mkScene(); drawItems(); drawWires(); } else wire = { ref, out: ref.out, p: portXY(act.port), fn: ref.fn || !!ref.calls }; markPorts(); drawWires(); }
    wire.at = p; repaint(); document.querySelector('.port.aim')?.classList.remove('aim'); const o = portAt(e); if (o && !o.classList.contains('no')) o.classList.add('aim');
  }
});
// ----- arranging a tab -----
const restore = a => { const v = JSON.parse(a.before); if (v) g.views = v; else delete g.views; };   // as the drag found them
const mounted = () => [...$('boxes').children, ...$('nodes').children];
function arrangeMove(a) {                  // while dragging: under 400 cards the tab is laid out again each frame, over that only what is held moves
  if (scene.cards.length >= 400) {
    const at = new Map([...scene.boxes, ...scene.cards].map(i => [i.key, i])), held = new Set([...a.keys, ...scene.boxes.filter(b => b.tab && a.keys.includes(b.id) && !scene.files).flatMap(b => b.holds)]);
    const moves = i => { for (let k = i.item || i.host || i.id; k; k = scene.under?.get(k)) if (held.has(k)) return true; return false; };
    const over = CG.dropAt(scene, g.views?.[vname]?.groups || [], a.keys, a.dx, a.dy);
    for (const d of mounted()) { const i = at.get(d.dataset.key); if (!i) continue; if (i.tab) d.classList.toggle('over', over.has(i.id)); if (moves(i)) { d.style.left = i.x + a.dx + 'px'; d.style.top = i.y + a.dy + 'px'; } }
    return;
  }
  if (a.busy) return; a.busy = true;
  requestAnimationFrame(() => {
    a.busy = false; if (act !== a) return; restore(a); CG.shiftItems(g, vname, a.keys, a.dx, a.dy, mkScene); scene = mkScene(new Set(a.keys)); cards = new Map(scene.cards.map(c => [c.key, c]));
    const at = new Map([...scene.boxes, ...scene.cards].map(i => [i.key, i])), over = g.views?.[vname]?.groups ? CG.dropTargets(g, vname, a.keys, mkScene, a.was) : new Set();
    for (const d of mounted()) { const i = at.get(d.dataset.key); if (!i) continue; d.style.left = i.x + 'px'; d.style.top = i.y + 'px'; if (d.classList.contains('box')) { d.style.width = i.w + 'px'; d.style.height = i.h + 'px'; d.classList.toggle('over', over.has(i.id)); } }
    drawWires(); drawHalo();
  });
}
function arrangeDrop(a) {                  // let go: one undo step
  restore(a); CG.shiftItems(g, vname, a.keys, a.dx, a.dy, mkScene); CG.dropItems(g, vname, a.keys, mkScene, a.was); if (!a.many) only(a.id); commit(); side(false);
}
function arrangeTap(a) {                   // a press without a drag
  if (a.shift) return toggle(a.id);
  const c = scene.cards.find(c => c.item === a.id) || scene.boxes.find(b => b.item === a.id);
  if (c?.dep) { hits = new Set(); only(a.id); drawWires(); return side(depPanel(c)); }
  if (c?.kind === 'folder' || c?.kind === 'file') { toggled.has(a.id) ? toggled.delete(a.id) : toggled.add(a.id); hits = new Set(); only(a.id); draw(); return side(); }   // selected too, so its connections show
  select(a.id);
}

const fileAt = p => { const h = [...scene.cards.filter(c => c.kind === 'file'), ...scene.boxes.filter(b => b.kind === 'file')].find(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h); return h ? { key: h.key, file: h.file.file, lang: h.lang } : null; };
function hover(i) { if (!i) return; const s = CG.anchorOf(g, i), x = i.x + s.w / 2, y = i.y + s.h / 2, isBox = ['class', 'module', 'group'].includes(i.kind), skip = new Set(isBox ? [i.id, ...inside(i).map(k => k.id)] : []), min = isBox ? i.w * i.h : 0, b = CG.isType(i) ? null : g.boxes.filter(b => !skip.has(b.id) && b.w * b.h > min && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h).sort((a, b) => a.w * a.h - b.w * b.h)[0]; document.querySelectorAll('.box').forEach(d => d.classList.toggle('over', !!b && d.dataset.box === b.id)); }
const shutAt = e => { const c = cards.get(document.elementFromPoint(e.clientX, e.clientY)?.closest?.('#nodes .node')?.dataset.key); return c?.geo?.folded ? c : null; };   // the folded card under the pointer
const shutHint = c => toast(`Show the methods of ${c.n.name} first, then pick the one to connect`);
function up(e) {
  if (!ptr.delete(e.pointerId)) return; stage.classList.remove('pan'); const a = act; if (!a) return; if (a.kind === 'pinch') { if (!ptr.size) act = null; return; } act = null; if (e.type === 'pointercancel') { $('ghost').hidden = true; wire = null; g = JSON.parse(lastJson); return draw(); } const p = world(e);
  if (a.kind === 'marquee') {
    $('ghost').hidden = true; if (wire) { wire = null; markPorts(); drawWires(); } if (tool === 'area') setTool('select', true);
    if (a.moved) selectMany([...(a.add ? current() : []), ...CG.within(scene, rect(a.p, p))]); else if (a.add && a.edge) select(a.edge); return;
  }
  if (a.kind === 'draw') { $('ghost').hidden = true; if (tool === 'group' && scene.tab) return groupInTab(CG.inRect(scene, rect(a.p, p))); if (tool === 'function') return addNode(p.x, p.y); if (['record', 'enum', 'abstract', 'alias'].includes(tool)) return addType(tool, p.x, p.y); const r = rect(a.p, p); return addBox(tool, r.w > 60 && r.h > 50 ? { ...r, w: Math.max(120, r.w), h: Math.max(80, r.h) } : { x: a.p.x - 20, y: a.p.y - 20, w: 340, h: 240 }); }
  if (a.kind === 'wire') {
    if (a.moved) { const w = wire, o = portAt(e); wire = null; const n = g.edges.length; const shut = !o && shutAt(e); if (o && w) { const r = refOf(o); if (r.node !== w.ref.node || r.port !== w.ref.port || r.calls !== w.ref.calls) join(w.ref, r); } else if (shut && shut.id !== w?.ref.node) shutHint(shut); if (a.old && g.edges.length === n && (o || shut)) g.edges.push(a.old); a.old ? commit() : draw(); return; }
    const ref = refOf(a.port); if (a.prev) { const q = a.prev.ref; wire = null; if (q.node !== ref.node || q.port !== ref.port || q.calls !== ref.calls || q.fn !== ref.fn) join(q, ref); return draw(); } wire = { ref, out: ref.out, p: portXY(a.port), fn: ref.fn || !!ref.calls }; markPorts(); return toast(ref.fn ? `Now tap the calls row of the function that should call ${nodeOf(g, ref.node).name}` : ref.calls ? 'Now tap the diamond at the top right of the function to call' : `${findPort(g, ref).p.name}: ${canon(findPort(g, ref).p.type) || 'no type'}. Now tap a port to connect it to`);
  }
  if (a.kind === 'rewire') return a.moved ? rewireDrop(a, e) : undefined;
  if (wire) { const shut = !a.moved && a.kind !== 'fold' && shutAt(e); if (shut && shut.id !== wire.ref.node) shutHint(shut); wire = null; markPorts(); drawWires(); }
  if (reorg) { if (!a.moved) reorgPick(a.id || a.card?.id || a.box || null, e.shiftKey); return; }
  if (a.kind === 'arrange') return a.moved ? arrangeDrop(a) : arrangeTap(a);
  if (a.kind === 'fold' && !a.moved) return toggleFold(a.id, a.key);
  if (a.kind === 'open' && !a.moved) { if (chosen.size) select(a.id, false); only(a.id); drawWires(); if (vname === 'compare') return select(a.id); return openFn(a.id, a.m); }
  if (a.kind === 'refile' && a.moved) { const c = cards.get(a.key), n = nodeOf(g, a.id), l = langOf(g, n); if (a.to && a.to.key !== c.key.slice(c.id.length + 1)) { if (a.to.lang !== l) toast(`${n.name} is ${label(l)}, so it can’t go in a ${label(a.to.lang)} file`); else if (LANG(l).rules.classes === 'scope' && classOf(g, n)) toast(`${n.name} is a method. Move its class instead`); else { if (c.ms.length === n.methods.length) { n.file = a.to.file; n.methods.forEach(m => m.file = ''); } else c.ms.forEach(m => m.file = a.to.file === n.file ? '' : a.to.file); commit(); side(); return toast(`${n.name} now lives in ${a.to.file || 'the default file'}`); } } return draw(); }
  if (a.moved) { if (a.kind === 'move' || a.kind === 'size') { if (!a.many) only(a.id); commit(); side(false); } return; }
  if (a.kind === 'move' && a.shift) return toggle(a.id);
  select(a.edge || a.id || a.card?.id || a.box || null);
}
stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
stage.addEventListener('dblclick', e => { if (reorg) return; const t = document.elementFromPoint(e.clientX, e.clientY); if (!t || t.closest('#filter') || e.shiftKey && t.closest('.node,.tag') || tool !== 'select' || t.closest('[data-fold]') || performance.now() - foldT < 700) return; const n = t.closest('.node'); if (n?.dataset.id && nodeOf(g, n.dataset.id) && !t.closest('.port')) { if (vname === 'focus' && n.dataset.id !== focusId) { only(n.dataset.id); return setView('focus'); } return openFn(n.dataset.id); } });
let hovered = null;                        // the pointer over a wire shows it can be clicked
stage.addEventListener('pointermove', e => { if (e.buttons || ptr.size || tool !== 'select') return; const queued = hovered; hovered = e; if (!queued) requestAnimationFrame(() => { const h = hovered; hovered = null; stage.classList.toggle('onwire', !ptr.size && !h.target.closest('.node,#tools,#zoom,#key,#chat,#filter') && !!edgeAt(world(h))); }); });
stage.addEventListener('wheel', e => { if (e.target.closest('#chat,#filter') && !e.ctrlKey && !e.metaKey) return; e.preventDefault(); if (e.target.closest('#chat,#filter')) return; const r = stage.getBoundingClientRect(), wheel = Math.abs(e.deltaY) >= 100 && !e.deltaX; if (e.ctrlKey || e.metaKey || (e.deltaMode === 0 && wheel)) zoomAt(view.k * Math.exp(-e.deltaY * (Math.abs(e.deltaY) >= 100 ? .0015 : .01)), e.clientX - r.left, e.clientY - r.top); else { view.x -= e.deltaX; view.y -= e.deltaY; drawView(); } }, { passive: false });
addEventListener('keydown', e => { const m = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(); if (m && k === 'k') { e.preventDefault(); return openFind(); } if (k === 'escape' && act?.kind === 'rewire') { act = null; return rewireStop(); } if (k === 'escape' && act?.kind === 'marquee') { act = null; $('ghost').hidden = true; return setTool('select'); } if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !(m && /^(range|color)$/.test(document.activeElement.type)) || document.activeElement?.closest('#chat,#filter')) return; flushDraw(); if (m && k === 'z') { e.preventDefault(); return e.shiftKey ? step(redo, undo) : step(undo, redo); } if (m && k === 'y') { e.preventDefault(); return step(redo, undo); } if (document.querySelector('dialog[open]')) return; if (k === 'escape' && !$('filter').hidden) return shutFilter(true); if ((k === 'contextmenu' || k === 'f10' && e.shiftKey) && menuKey()) return e.preventDefault(); if (m && k === 'd' && (sel || chosen.size)) { e.preventDefault(); chosen.size ? duplicateChosen() : duplicate(sel); } else if (m) return; else if ((k === 'delete' || k === 'backspace') && chosen.size && vname !== 'compare') { e.preventDefault(); removeChosen(); } else if ((k === 'delete' || k === 'backspace') && sel && find(sel) && vname !== 'compare') { e.preventDefault(); if (tabGroup(sel)) dropGroup(sel); else if (CG.byId(g, sel) || !isItem(sel)) remove(sel); } else if (k === 'escape') { if (reorg) return reorgPick(null); setTool('select'); select(null, false); } });

// ---------- the right-click menu ----------
// Right-click (Ctrl+click on a Mac, a long press where the browser sends one), Shift+F10 or the menu key.
let menuBack = null, subT = 0;             // where focus goes back to; the wait before a submenu shuts
const menuRows = m => [...m.querySelectorAll(':scope > button')];
function closeMenu(back = true) { const m = $('menu'); clearTimeout(subT); if (m.hidden) return; const inside = m.contains(document.activeElement); m.hidden = true; if (back && inside) (menuBack?.isConnected ? menuBack : stage).focus({ preventScroll: true }); }
// What the menu is about: the selection key of what was clicked, with the card it is on. No key: the empty canvas.
function menuThing(key, card) {
  const x = key && find(key); if (!x || x.ghost) return { kind: 'canvas' };   // removed or only proposed: nothing to act on
  return { kind: tabGroup(key) ? 'tabGroup' : CG.byId(g, key) || !isItem(key) ? 'thing' : 'item', id: key, card, ids: chosen.size > 1 && chosen.has(key) ? [...chosen] : undefined };
}
function menuAt(e) {                       // the same precedence as a press: card, wire, box
  const n = e.target.closest('#nodes .node'); if (n) return n.classList.contains('ghost') ? menuThing() : menuThing(n.dataset.item || n.dataset.id, n.dataset.key);
  const wire = e.target.closest('.handle') ? sel : edgeAt(world(e)); if (wire) return menuThing(wire);
  const b = e.target.closest('#boxes .box'); if (!b || b.classList.contains('ghost')) return menuThing();
  const r = b.getBoundingClientRect(), edge = Math.min(e.clientX - r.left, r.right - e.clientX, e.clientY - r.top, r.bottom - e.clientY) < 8;
  return edge || e.target.closest('.tag,.rs') ? menuThing(b.dataset.item || b.dataset.box) : menuThing();   // inside a box is empty canvas, so Add puts things in it
}
function clearSpot(w, h) {                 // in Default, for something added from another view: below everything
  setView('default'); flushDraw(); const l = [...scene.boxes, ...g.boxes, ...(scene.all || scene.cards)];   // hidden ones count too
  return l.length ? freeSpot(Math.min(...l.map(i => i.x)), Math.max(...l.map(i => i.y + i.h)) + 60, w, h) : { x: 100, y: 100 };
}
const freeSpot = (x, y, w, h) => CG.freeSpot({ cards: scene.all || scene.cards }, x, y, w, h);   // never on a card the filter hides
function addFrom(t, kind, p) {             // one choice in the Add menu; p is the clicked point
  flushDraw(); const here = vname === 'default', keys = t.ids ? [...chosen] : t.id && find(t.id) ? [t.id] : [];
  if (kind === 'group') {
    if (scene.tab) { if (keys.some(k => isItem(k) || tabGroup(k))) return groupInTab(keys); setTool('group'); return toast('Drag around what to group'); }
    if (here && (t.ids ? chosen.size > 1 : nodeOf(g, t.id) || g.types.some(i => i.id === t.id))) { if (!t.ids) { only(null); chosen.add(t.id); } return groupChosen(); }
    if (here) return addBox(kind, { x: p.x - 20, y: p.y - 20, w: 340, h: 240 });
  }
  if (['record', 'enum', 'abstract', 'alias'].includes(kind)) {
    if (!here) return addType(kind);
    const c = cards.get(t.card); if (!c) return addType(kind, p.x, p.y);
    const q = freeSpot(c.x + c.w + 40, c.y, CG.TYPE_W, CG.typeH(CG.newType({ kind }))); return addType(kind, q.x + 100, q.y + 16);
  }
  if (kind === 'function') {
    const h = CG.sizeOf(g, CG.newNode({}, lang)).h, c = here && cards.get(t.card);
    if (here && !c) return addNode(p.x, p.y);
    const q = c ? freeSpot(c.x + c.w + 40, c.y, CG.NODE_W, h) : clearSpot(CG.NODE_W, h); addNode(q.x + CG.NODE_W / 2, q.y + 20);
  } else addBox(kind, { ...clearSpot(340, 240), w: 340, h: 240 });
  if (!here) center(sel);
}
function openSub(into) {
  const m = $('menu'), s = $('sub'), a = m.querySelector('[aria-haspopup]'); clearTimeout(subT); s.hidden = false; a.setAttribute('aria-expanded', 'true');
  const r = m.getBoundingClientRect(), y = a.getBoundingClientRect().top - 5, w = s.offsetWidth, right = r.right - 2, at = CG.keepInside(right + w > innerWidth - 8 ? r.left - w + 2 : right, y, w, s.offsetHeight, innerWidth, innerHeight);
  s.style.left = at.x + 'px'; s.style.top = at.y + 'px'; if (into) menuRows(s)[0].focus({ preventScroll: true });
}
function closeSub(to) {                    // `to` takes the focus if it was in the submenu
  const s = $('sub'), a = $('menu').querySelector('[aria-haspopup]'); clearTimeout(subT); if (!s || s.hidden) return; const had = s.contains(document.activeElement); s.hidden = true; a.setAttribute('aria-expanded', 'false'); if (had) (to || a).focus({ preventScroll: true });
}
function openMenu(t, x, y) {
  if (reorg) return; closeMenu(); const m = $('menu'), p = world({ clientX: x, clientY: y });
  const item = (textContent, run, more) => el('button', { role: 'menuitem', tabIndex: -1, textContent, onclick: () => { closeMenu(); run(); }, ...more });
  const there = run => () => { flushDraw(); if (t.ids ? chosen.size > 1 : find(t.id)) run(); };   // a live update may have replaced g meanwhile
  const items = {
    focus: () => item('Focus', there(() => { only(t.id); setView('focus'); })), outline: () => item('Open outline', there(() => openFn(t.id))),
    duplicate: () => item('Duplicate', there(() => t.ids ? duplicateChosen() : duplicate(t.id))),
    delete: () => item(!t.ids && !CG.byId(g, t.id) ? 'Delete connection' : 'Delete', there(() => t.ids ? removeChosen() : remove(t.id))),
    group: () => item('Group them', there(groupChosen)), ungroup: () => item('Delete group, keep contents', there(() => dropGroup(t.id))),
    fit: () => item('Fit', fit),
    add: () => el('button', { role: 'menuitem', tabIndex: -1, 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: e => openSub(!e.detail), onpointerenter: e => { if (e.pointerType === 'mouse') openSub(); } }, 'Add', el('span', { textContent: '›', 'aria-hidden': 'true' }))
  };
  const tools = toolsOf(lang).filter(([k]) => k !== 'select' && k !== 'area');
  const sub = el('div', { id: 'sub', role: 'menu', 'aria-label': 'Add', hidden: true, onpointerenter: () => clearTimeout(subT) }, tools.map(([k, n]) => [k === 'group' && el('div', { role: 'separator' }), item(n, () => addFrom(t, k, p))]));
  m.replaceChildren(...CG.menuFor(g, { ...t, readonly: vname === 'compare' }).map(k => items[k]()), sub);
  for (const b of menuRows(m)) if (!b.hasAttribute('aria-haspopup')) b.onpointerenter = e => { if (e.pointerType !== 'mouse') return; clearTimeout(subT); subT = setTimeout(() => closeSub(b), 250); };   // the wait lets the pointer cross to the submenu
  m.setAttribute('aria-label', t.ids ? `${t.ids.length} selected` : !t.id ? 'Canvas' : CG.byId(g, t.id)?.name || tabGroup(t.id)?.name || (t.kind === 'item' ? 'Item' : 'Connection'));
  menuBack = document.activeElement; m.hidden = false; const at = CG.keepInside(x, y, m.offsetWidth, m.offsetHeight, innerWidth, innerHeight); m.style.left = at.x + 'px'; m.style.top = at.y + 'px'; menuRows(m)[0].focus({ preventScroll: true });
}
stage.addEventListener('contextmenu', e => {
  if (e.target.closest('#tools,#zoom,#key,#chat,#filter,input,textarea,select')) return;   // there the browser's own menu shows
  e.preventDefault(); if (act?.moved || reorg) return; act = null; ptr.clear(); $('ghost').hidden = true;   // a long press had started as a drag
  flushDraw(); const t = menuAt(e);        // before selecting, which can redraw and replace the target
  if (t.id && !t.ids) select(t.id, !$('side').classList.contains('shut'));
  openMenu(t, e.clientX, e.clientY);
});
$('menu').addEventListener('contextmenu', e => e.preventDefault());
$('menu').addEventListener('keydown', e => {
  e.stopPropagation(); const s = $('sub'), inSub = s.contains(document.activeElement), l = menuRows(inSub ? s : $('menu')), i = l.indexOf(document.activeElement), to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: l.length - 1 }[e.key];
  if (to !== undefined) { e.preventDefault(); if (!inSub) closeSub(); l[(to + l.length) % l.length].focus(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); if (document.activeElement.hasAttribute('aria-haspopup')) openSub(true); }
  else if (e.key === 'ArrowLeft' || e.key === 'Escape' && !s.hidden) { e.preventDefault(); closeSub(); }
  else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(); }
});
document.addEventListener('pointerdown', e => { if (!$('menu').contains(e.target)) closeMenu(false); }, true);
stage.addEventListener('wheel', () => closeMenu(), { passive: true }); addEventListener('resize', () => closeMenu()); addEventListener('blur', () => closeMenu());
function menuKey() {                       // the keyboard's way in: for the selection, or the canvas
  flushDraw(); const key = chosen.size ? [...chosen][0] : sel && find(sel) ? sel : null;
  const d = key && mounted().find(d => (d.dataset.item || d.dataset.id || d.dataset.box) === key), w = key && scene.wires.find(w => w.id === key), s = stage.getBoundingClientRect(), r = d?.getBoundingClientRect();
  const x = r ? r.left + 20 : w ? s.left + view.x + (w.a.x + w.b.x) / 2 * view.k : s.left + s.width / 2, y = r ? r.top + 20 : w ? s.top + view.y + (w.a.y + w.b.y) / 2 * view.k : s.top + s.height / 2;
  openMenu(menuThing(key, d?.classList.contains('node') ? d.dataset.key : undefined), x, y); return true;
}

// ---------- inspector ----------
function foldSide(on, keep = true) {       // keep: false at startup, when there is no graph yet to fill the panel from
  sideFolded = on; document.querySelector('main').classList.toggle('folded', on); const b = $('sideBtn'), t = on ? 'Open the panel' : 'Collapse the panel'; b.setAttribute('aria-expanded', !on); b.title = t; b.setAttribute('aria-label', t);
  if (keep) { store.set('codegraph:side', on ? 'folded' : 'open'); if (!on) side(); }
}
$('sideBtn').onclick = () => foldSide(!sideFolded); foldSide(sideFolded, false);
function side(open) {                      // open: true, false, 'force' (also on a phone with nothing selected), or an array of panel content
  if (reorg) { $('side').classList.add('shut'); return; }
  const s = $('side'), top = s.dataset.for === String(sel) ? s.scrollTop : 0, x = sel && find(sel); s.dataset.for = sel; if (open === false && sel === null && planOpen && plan && !narrow()) open = true; if (open !== undefined) s.classList.toggle('shut', !open || (sel === null && narrow() && open !== 'force' && !Array.isArray(open)));
  if (!Array.isArray(open) && planShowing(x) && s.contains(planBox)) return planRender(); const body = Array.isArray(open) ? open : chosen.size ? manyForm([...chosen]) : x?.tabGroup ? tabGroupForm(x.tabGroup) : x?.item ? itemForm(x.item) : x?.ghost ? ghostForm(x) : planShowing(x) ? [planBox] : vname === 'compare' && !x ? comparePanel() : !x ? projectForm() : x.t && x.m ? callForm(x) : x.kind === 'function' ? nodeForm(x) : CG.isType(x) ? typeForm(x) : x.kind ? boxForm(x) : edgeForm(x); s.replaceChildren(el('button', { id: 'closeSide', textContent: 'Done', onclick: () => s.classList.add('shut') }), ...body.flat(9).filter(Boolean)); planRender(); chatSide(); manyBar(); s.scrollTop = top;
}
function manyForm(ids) {
  const one = ids.length === 1 && [...scene.cards, ...scene.boxes].find(c => c.item === ids[0]), real = ids.filter(i => CG.byId(g, i)), fns = g.nodes.some(n => real.includes(n.id)), other = new Map();
  for (const i of ids) if (!real.includes(i)) { const w = tabGroup(i) ? 'group' : scene.cards.find(c => c.item === i)?.kind === 'file' || scene.boxes.some(b => b.item === i) ? 'file' : 'folder'; other.set(w, (other.get(w) || 0) + 1); }
  const taggable = real.filter(i => { const x = CG.byId(g, i); return x.kind === 'function' || x.kind === 'class' || CG.isType(x); });
  return [el('h2', { textContent: one?.title || `${ids.length} selected` }), el('p', { class: 'sub', textContent: [CG.tally(g, real), ...[...other].map(([w, n]) => `${n} ${w}${n > 1 ? 's' : ''}`)].filter(Boolean).join(', ') }), el('div', { class: 'acts' }, btn(one ? 'Group it' : 'Group them', groupChosen, 'go'), fns && btn('Duplicate functions', duplicateChosen), real.length > 0 && btn('Delete', removeChosen, 'danger')), taggable.length > 0 && tagChosen(taggable), hiddenNote()];
}
const hiddenNote = () => CG.crowded(scene) && el('p', { class: 'sub', style: 'margin-top:12px', textContent: 'Connections show for what you select.' });
function itemForm(k) {                     // one file, folder or dependency
  const c = scene.cards.find(c => c.item === k); return c?.dep ? depPanel(c) : manyForm([k]);
}
const viewName = () => VIEWS.find(v => v[0] === vname)?.[1];
function tabGroupForm(G) {                 // b() reads the live group, because undo replaces the objects
  const id = G.id, b = () => tabGroup(id), n = G.items.length;
  return [el('h2', { textContent: 'Group' }), el('p', { class: 'sub', textContent: `Exists only in the ${viewName()} tab. It changes no file and nothing in Default.` }), field('Name', 'f-name', G.name, v => b().name = v.trim()), field('Description', 'f-desc', G.description, v => b().description = v, { area: 1 }), boxStyle(G, b, false), el('p', { class: 'sub', style: 'margin-top:12px', textContent: `${n} member${n === 1 ? '' : 's'}` }), el('div', { class: 'acts' }, btn('Delete group, keep contents', () => dropGroup(id), 'danger'))].flat();
}
function tabSection() {                    // in the project panel, for a tab that keeps its own arrangement
  if (!scene.tab) return null;
  return [el('h4', { textContent: 'This tab' }), el('p', { class: 'sub', textContent: `What you drag and group in ${viewName()} affects only this tab.` }), hiddenNote(), g.views?.[vname] && el('div', { class: 'acts' }, btn('Reset this tab', () => { CG.resetTab(g, vname); only(null); commit(); side(); }))];
}
// Inputs change the live object and redraw only the canvas, so typing never loses focus.
function field(label, id, value, set, o = {}) { const i = el(o.area ? 'textarea' : 'input', { id, value, spellcheck: !o.mono, autocapitalize: o.mono ? 'off' : 'sentences', autocomplete: 'off', class: o.mono ? 'mono' : '', placeholder: o.ph || '' }); if (o.list) i.setAttribute('list', o.list); i.oninput = () => { set(i.value); commit(id + sel); }; return el('label', { class: 'f' }, label, i); }
const tagsInUse = () => cleanTags([...g.nodes, ...g.types, ...g.boxes].flatMap(i => i.tags || [])).sort((a, b) => a.localeCompare(b));
function tagField(x, live) {               // live() reads the item again, because undo replaces the objects
  const f = field('Tags, separated by commas', 'f-tags', (x.tags || []).join(', '), v => setTags(live(), commas(v)), { list: 'taglist', ph: 'io, slow' }), i = f.querySelector('input');
  const offer = () => { const head = i.value.slice(0, i.value.lastIndexOf(',') + 1); $('taglist').replaceChildren(...tagsInUse().map(t => el('option', { value: head ? head + ' ' + t : t }))); };   // a suggestion adds to the list, not replaces it
  i.addEventListener('focus', offer); i.addEventListener('input', offer); return f;
}
function tagChosen(ids) {                  // one field for the whole selection, and one undo step
  const i = el('input', { id: 'f-addtag', autocomplete: 'off', autocapitalize: 'off', placeholder: 'io' }); i.setAttribute('list', 'taglist');
  const add = () => { const [t] = cleanTags([i.value]); if (!t) return i.focus(); for (const id of ids) { const x = CG.byId(g, id); if (x && (x.kind === 'function' || x.kind === 'class' || CG.isType(x))) setTags(x, [...x.tags || [], t]); } commit(); side(); toast(`Tagged ${t}`); };
  i.onfocus = () => $('taglist').replaceChildren(...tagsInUse().map(t => el('option', { value: t })));
  i.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  return [el('label', { class: 'f' }, 'Add a tag', i), el('div', { class: 'acts', style: 'margin-top:6px' }, btn('Add tag', add))];
}
function choose(label, id, value, opts, set) { const s = el('select', { id }, opts.map(([v, n]) => el('option', { value: v, textContent: n, selected: v === value }))); s.onchange = () => { set(s.value); commit(); side(); }; return el('label', { class: 'f' }, label, s); }
const btn = (textContent, onclick, cls = '') => el('button', { textContent, onclick, class: cls });
function rows(title, list, prefix, item, what, vars = () => [], dflt = false) {   // list() is read each time, because undo replaces the objects
  const wrap = el('div'), split = v => { const m = /^\s*(\*\*|\*|;)?\s*(.*?)\s*$/.exec(v); return { star: m[1] === '*' || m[1] === '**' ? m[1] : '', kw: m[1] === ';', name: m[2] }; };
  const build = () => wrap.replaceChildren(el('h4', { textContent: title }), ...list().map((p, i) => {
    const mk = (k, v, ph) => el('input', { value: v, placeholder: ph, id: `${prefix}${k}${i}`, 'aria-label': `${what} ${i + 1} ${ph}`, autocapitalize: 'off', autocomplete: 'off', spellcheck: false }), n = mk('n', (p.star || (p.kw ? '; ' : '')) + p.name, 'name'), t = mk('t', p.type, 'type'), d = dflt && mk('d', p.default, 'default'); t.setAttribute('list', 'typelist'); const chk = () => { let m = ''; try { CG.parseType(t.value); } catch (e) { m = t.value ? e.message : 'needs a type'; } t.classList.toggle('bad', !!m); t.title = m; };
    n.oninput = () => { 'star' in list()[i] ? Object.assign(list()[i], split(n.value)) : list()[i].name = n.value.trim(); commit(n.id + sel); }; t.oninput = () => { list()[i].type = t.value.trim(); chk(); commit(t.id + sel); }; if (d) d.oninput = () => { list()[i].default = d.value.trim(); commit(d.id + sel); }; chk(); return el('div', { class: 'row' + (dflt ? ' d3' : '') }, n, t, d, el('button', { textContent: '×', 'aria-label': `Remove ${what} ${p.name}`, onclick: () => { list().splice(i, 1); commit(); build(); } }));
  }), el('button', { class: 'add', textContent: `Add ${what}`, onclick: () => { list().push(item()); commit(); build(); wrap.querySelector(`#${CSS.escape(prefix)}n${list().length - 1}`).focus(); } })); build(); return wrap;
}
const where = x => [...CG.chain(g, x)].reverse().map(b => `${nodeLabel(b.kind, b.lang).toLowerCase()} ${b.name}`).join(' › ') || 'Not in any box', lines = v => v.split('\n').map(s => s.trim()).filter(Boolean), commas = v => v.split(/,(?![^\[{]*[\]}])/).map(s => s.trim()).filter(Boolean);
function nodeForm(x) {
  const id = x.id, n = () => nodeOf(g, id), l = langOf(g, x), c = classOf(g, x), multi = x.methods.length > 1, callers = g.nodes.filter(q => q.methods.some(m => m.calls.some(k => k.node === id)));
  const card = scene.cards.find(c => c.id === id && c.geo), shut = card ? !!card.geo.folded : folds().get(id) ?? x.methods.length >= CG.MANY;
  const meth = (m0, i) => { const m = () => n().methods.find(q => q.id === m0.id), k = 'm' + i, body = [
    multi && field('What this method does differently', k + 'desc', m0.description, v => m().description = v, { area: 1, ph: 'Leave empty to use the description above' }), rows('Inputs', () => m().inputs, k + 'in', () => CG.newPort('i'), 'input', undefined, true), i === 0 && el('p', { class: 'sub', textContent: 'Start a name with * or ** for variable arguments, or ; for keyword-only.' }), rows('Outputs', () => m().outputs, k + 'out', () => CG.newPort('o'), 'output'),
    field('Type parameters, separated by commas', k + 'par', m0.params.join(', '), v => m().params = commas(v), { mono: 1, ph: 'T<:Real' }), field('Errors it can raise, separated by commas', k + 'err', m0.errors.join(', '), v => m().errors = commas(v), { mono: 1, ph: 'ValueError, NoDipFound' }), field('Acceptance tests, one per line', k + 'tests', m0.tests.join('\n'), v => m().tests = lines(v), { area: 1 }), LANG(l).rules.methods === 'dispatch' && multi && field('File for this method, if different', k + 'file', m0.file, v => m().file = v.trim(), { mono: 1, list: 'filelist', ph: fileOf(g, x) }), choose('Build status', k + 'st', m0.status, Object.entries(ST).map(([v, [t]]) => [v, t]), v => m().status = v),
    el('div', { class: 'acts' }, btn(m0.outline.length ? 'Open outline' : 'Write outline', () => openFn(id, m0.id), i ? '' : 'go'), multi && btn('Delete method', () => { n().methods = n().methods.filter(q => q.id !== m0.id); commit(); side(); }, 'danger'))]; return multi ? el('div', { class: 'meth' }, el('h4', { textContent: `Method ${i + 1}: (${CG.sigText(g, x, m0)})` }), body.flat().filter(Boolean)) : body; };
  return [el('h2', { textContent: 'Function' }), el('p', { class: 'sub', textContent: where(x) }), LANG(l).nodes.function?.help && el('p', { class: 'sub', textContent: LANG(l).nodes.function.help }), field('Name', 'f-name', x.name, v => n().name = v.trim(), { mono: 1 }), field('What it does', 'f-desc', x.description, v => n().description = v, { area: 1, ph: 'Describe the behaviour the agent should implement' }), tagField(x, n), sample && el('div', { class: 'acts' }, btn('Describe with Claude', e => askDescribe(id, e.target))),
    el('div', { class: 'two' }, c ? el('label', { class: 'f' }, 'Language', el('input', { value: `${label(l)}, from its class`, disabled: true })) : choose('Language', 'f-lang', l, langOptions(), v => { const q = n(); q.lang = v; q.file = swapExt(q.file, v); q.methods.forEach(m => m.file = LANG(v).rules.methods === 'dispatch' ? swapExt(m.file, v) : ''); }), c && LANG(l).rules.classes === 'scope' ? el('label', { class: 'f' }, 'File', el('input', { value: fileOf(g, x), disabled: true, class: 'mono' })) : field('File', 'f-file', x.file, v => n().file = v.trim(), { mono: 1, list: 'filelist', ph: fileOf(g, x) })),
    field(`${LANG(l).words.decorators}, separated by commas`, 'f-dec', x.decorators.join(', '), v => n().decorators = commas(v).map(s => s.replace(/^@/, '')), { mono: 1, ph: LANG(l).words[c ? 'methodDecoratorExample' : 'decoratorExample'] }), x.methods.map(meth), LANG(l).rules.methods !== 'none' && el('div', { class: 'acts' }, btn('Add a method', () => { const q = n(), last = q.methods.at(-1), m = CG.newMethod({ inputs: last.inputs.map(p => ({ ...p, id: '' })), outputs: last.outputs.map(p => ({ ...p, id: '' })) }); const c = scene.cards.find(c => c.id === id && c.geo); if (vname !== 'compare' && c && !c.geo.folded && q.methods.length + 1 >= CG.MANY) keepFold([id], false); q.methods.push(m); commit(); side(); toast(LANG(l).words.methodAdded); })),
    callers.length ? [el('h4', { textContent: 'Called by' }), el('div', { class: 'links' }, callers.slice(0, 30).map(q => btn(methodLabel(g, q, q.methods[0]), () => go(q.id))))] : null, el('div', { class: 'acts' }, multi && vname !== 'compare' && btn(shut ? 'Show methods' : 'Collapse methods', () => setFold([id], !shut, card?.key)), vname !== 'focus' && btn('Focus on this', () => setView('focus')), btn('Duplicate', () => duplicate(id)), btn('Delete', () => remove(id), 'danger'))];
}
function go(id) { flushDraw(); only(id); if (vname === 'focus') return setView('focus'); if (!center(id)) { setView('default', true); center(id); } select(id); }
const GROUP_HELP = 'Organises nodes by idea. It doesn’t change which file they live in.';
// Class and module boxes are offered only where some language has them.
const boxKinds = () => ['class', 'module'].filter(k => CG.langIds().some(l => LANG(l).nodes[k]));
const boxLang = k => CG.langIds().find(l => LANG(l).nodes[k]?.tool) || CG.langIds().find(l => LANG(l).nodes[k]);
const boxHelp = x => x.kind === 'group' ? GROUP_HELP : [x.lang, ...CG.langIds()].filter(Boolean).map(l => LANG(l).nodes[x.kind]?.help).find(Boolean) || '';
const langOptions = () => CG.langIds().map(l => [l, label(l)]);
const swapExt = (f, l) => f.replace(new RegExp(`(${CG.langIds().map(i => '\\' + LANG(i).ext).join('|')})$`), LANG(l).ext);
const boxTitle = x => nodeLabel(x.kind, x.lang) + ' box';
// A group's colour, background opacity and layer. b() reads the live box, because undo replaces the objects.
function boxStyle(x, b, layer = true) {
  const id = x.id, names = ['', ...CG.BOX_COLORS], custom = x.color?.[0] === '#';
  const pick = v => { const q = b(); v ? q.color = v : delete q.color; commit(); side(); $('side').querySelector(`[data-color="${v}"]`)?.focus(); };
  const swatches = names.map(v => el('button', { 'data-color': v, style: `--sw:var(${v ? '--box-' + v : '--group'})`, title: cap(v || 'default'), 'aria-label': cap(v || 'default'), 'aria-pressed': String((x.color || '') === v), onclick: () => pick(v) }));
  const live = () => { const s = scene.boxes.find(s => s.id === id), d = [...onBoxes.values()].find(d => d.dataset.box === id); if (d) boxLook(d, { ...b(), mark: s?.mark }); };   // at once: commit waits for a pause
  const picker = el('input', { type: 'color', id: 'f-color', value: custom ? x.color : '#8a5a00', onclick: () => { lastTag = null; }, oninput: () => { b().color = picker.value; swatches.forEach(s => s.setAttribute('aria-pressed', 'false')); live(); commit('color' + id); } });   // no rebuild, which would close the picker
  const pct = el('output', { textContent: (x.opacity ?? 5) + '%' }), range = el('input', { type: 'range', id: 'f-alpha', min: 0, max: 100, value: x.opacity ?? 5, oninput: () => { b().opacity = +range.value; pct.textContent = range.value + '%'; live(); commit('alpha' + id); }, onchange: () => { lastTag = null; } });
  const move = (where, no) => () => { if (CG.moveBox(g, id, where)) commit(); else toast(no); };
  return [el('h4', { textContent: 'Colour' }), el('div', { class: 'swatches', role: 'group', 'aria-label': 'Colour' }, swatches, el('label', {}, picker, 'Custom')), el('label', { class: 'f' }, 'Background opacity', el('span', { class: 'alpha' }, range, pct)),
    layer && btnRow('Layer', [['To front', move('front', 'Already at the front')], ['Forward', move('forward', 'No overlapping box above it')], ['Backward', move('backward', 'No overlapping box below it')], ['To back', move('back', 'Already at the back')]])].filter(Boolean);
}
function boxForm(x) {
  const id = x.id, b = () => CG.byId(g, id), cls = x.kind === 'class'; return [el('h2', { textContent: boxTitle(x) }), el('p', { class: 'sub', textContent: boxHelp(x) }), field('Name', 'f-name', x.name, v => b().name = v.trim(), { mono: x.kind !== 'group' }), field('Description', 'f-desc', x.description, v => b().description = v, { area: 1 }), cls && tagField(x, b), choose('Kind', 'f-kind', x.kind, [...boxKinds(), 'group'].map(k => [k, nodeLabel(k, k === x.kind ? x.lang : boxLang(k))]), v => { const q = b(); q.kind = v; q.lang = v === 'group' ? '' : boxLang(v); if (v !== 'group') { q.name = q.name.replace(/\W+/g, '_'); delete q.color; delete q.opacity; } }),
    x.kind === 'group' && boxStyle(x, b),
    x.kind === 'group' && btnRow('Set language of everything inside', CG.langIds().map(l => [label(l), () => { inside(b()).forEach(i => { if (i.kind === 'function' && !classOf(g, i)) { i.lang = l; i.file = swapExt(i.file, l); } }); commit(); side(); }])),
    cls && [field('File', 'f-file', x.file, v => b().file = v.trim(), { mono: 1, list: 'filelist', ph: fileOf(g, x) }), (LANG(x.lang).nodes.abstract || x.super) && field('Inherits from', 'f-sup', x.super, v => b().super = v.trim(), { mono: 1 }), field('Type parameters', 'f-par', x.params.join(', '), v => b().params = commas(v), { mono: 1, ph: 'T' }), rows('Fields', () => b().fields, 'fl', () => CG.newField({}), 'field', undefined, true)], el('div', { class: 'acts' }, btn('Delete box, keep contents', () => remove(id), 'danger'))].flat();
}
const btnRow = (label, list) => [el('h4', { textContent: label }), el('div', { class: 'acts', style: 'margin-top:0' }, list.map(([t, f]) => btn(t, f)))];
const recordAs = () => CG.langIds().flatMap(l => LANG(l).nodes.record ? [`${LANG(l).nodes.record.as} in ${label(l)}`] : []).join(', ');
const TK = { record: `A record with named fields${recordAs() ? ': ' + recordAs() : ''}.`, abstract: 'A supertype with no fields. Ports of this type accept any of its subtypes.', enum: 'One of a fixed set of names.', alias: 'Another name for an existing type.' };
function typeForm(x) {
  const id = x.id, t = () => g.types.find(q => q.id === id), subs = g.types.filter(q => CG.tryType(q.super)?.n === x.name), used = g.nodes.filter(n => n.methods.some(m => [...m.inputs, ...m.outputs].some(p => { const q = CG.tryType(p.type); return q && CG.names(q).has(x.name); }))); return [el('h2', { textContent: 'Type' }), el('p', { class: 'sub', textContent: [TK[x.kind], x.lang && LANG(x.lang).nodes[x.kind]?.help].filter(Boolean).join(' ') }), field('Name', 'f-name', x.name, v => t().name = v.trim(), { mono: 1 }), field('Description', 'f-desc', x.description, v => t().description = v), tagField(x, t), choose('Kind', 'f-kind', x.kind, Object.keys(TK).map(k => [k, cap(k)]), v => t().kind = v),
    x.kind === 'alias' ? field('Stands for', 'f-tgt', x.target, v => t().target = v.trim(), { mono: 1, list: 'typelist' }) : x.kind === 'enum' ? field('Values, one per line', 'f-vals', x.values.join('\n'), v => t().values = lines(v), { area: 1, mono: 1 }) : [field('Subtype of', 'f-sup', x.super, v => t().super = v.trim(), { mono: 1, list: 'typelist', ph: 'an abstract type' }), field('Type parameters, separated by commas', 'f-par', x.params.join(', '), v => t().params = commas(v), { mono: 1, ph: 'T<:Real' })], x.kind === 'record' && [rows('Fields', () => t().fields, 'fl', () => CG.newField({}), 'field', undefined, true), choose('Can its fields change?', 'f-mut', x.mutable ? '1' : '', [['', 'No, it’s immutable'], ['1', 'Yes, it’s mutable']], v => t().mutable = !!v)],
    el('div', { class: 'two' }, choose('Available in', 'f-lang', x.lang, [['', CG.langIds().length > 2 ? 'All languages' : 'Both languages'], ...CG.langIds().map(l => [l, `${label(l)} only`])], v => t().lang = v), field('File', 'f-file', x.file, v => t().file = v.trim(), { mono: 1, list: 'filelist', ph: 'datatypes' })), subs.length ? [el('h4', { textContent: 'Subtypes' }), el('div', { class: 'links' }, subs.map(q => btn(q.name, () => go(q.id))))] : null, used.length ? [el('h4', { textContent: 'Used by' }), el('div', { class: 'links' }, used.slice(0, 30).map(q => btn(q.name, () => go(q.id))))] : null, el('div', { class: 'acts' }, btn('Delete', () => remove(id), 'danger'))].flat();
}
// Said under a data arrow between two languages. Types are listed in the languages' own order.
function crossing(a, b, type) {
  const gap = CG.arrowGap(g, a, b), from = `This crosses from ${label(a)} to ${label(b)}.`;
  if (gap) return `${from} ${label(gap[0])} can’t call ${label(gap[1])} yet: there is no bridge between them.`;
  const [x, y] = CG.langIds().filter(l => l === a || l === b), note = CG.bridges().find(q => q.between.includes(a) && q.between.includes(b))?.indexNote;
  return `${from} The generated bridge converts ${LANG(x).type(CG.T(type))} and ${LANG(y).type(CG.T(type))}.${CG.names(CG.T(type)).has('index') && note || ''}`;
}
function edgeForm(e) { const a = findPort(g, e.from), b = findPort(g, e.to), la = langOf(g, a.n), lb = langOf(g, b.n); return [el('h2', { textContent: 'Data arrow' }), el('p', { class: 'mono', textContent: `${a.n.name}.${a.p.name} → ${b.n.name}.${b.p.name}` }), el('p', { class: 'sub', textContent: `Carries ${canon(a.p.type)}` }), la !== lb && el('p', { textContent: crossing(la, lb, a.p.type) }), el('div', { class: 'acts' }, btn('Delete', () => remove(e.id), 'danger'))]; }
function callForm(c) { const un = c.m.calls.find(q => q.node === c.t.id).uncertain; return [el('h2', { textContent: 'Function call' }), el('p', { class: 'mono', textContent: `${methodLabel(g, c.n, c.m)} calls ${c.t.name}` }), un && el('p', { class: 'sub', textContent: 'Uncertain: the importer matched this by name, because the code doesn’t say which function it is.' }), el('div', { class: 'acts' }, btn('Open ' + c.n.name, () => openFn(c.n.id, c.m.id)), un && btn('Confirm it', () => { delete c.m.calls.find(q => q.node === c.t.id).uncertain; commit(); side(); }), btn('Delete', () => remove(sel), 'danger'))]; }
function typesNote() {
  // The languages in the project. One that only has the always-reserved ones hears about all of those.
  const always = l => LANG(l).rules.reservedEverywhere, used = CG.languages(g), told = used.every(always) ? CG.langIds().filter(always) : used;
  const has = told.filter(l => LANG(l).words.countsFrom);
  return ['Built-in types: float, int, index, str, bool, complex, Any, list[…], dict[…], tuple[…], array[type, dimensions].',
    has.length && `Use index for positions in an array: it counts from ${andList(has.map(l => `${LANG(l).words.countsFrom} in ${label(l)}`))}.`,
    ...told.map(l => LANG(l).words.typesNote)].filter(Boolean).join(' ');
}
function projectForm() { const n = CG.units(g), d = n.filter(u => u.m.status).length; return [el('h2', { textContent: 'Project' }), el('p', { class: 'sub', textContent: `${g.nodes.length} functions, ${d} of ${n.length} implemented` }), tabSection(), field('Name', 'f-name', g.name, v => g.name = v), field('What the application does', 'f-desc', g.description, v => g.description = v, { area: 1 }), CG.languages(g).length > 1 && choose('Main language, which runs the data arrows', 'f-ml', g.language, langOptions(), v => g.language = v), CG.languages(g).map(l => field(`Extra ${LANG(l).words.imports} lines`, 'f-imp' + l, g.imports[l] || '', v => g.imports[l] = v, { area: 1, mono: 1, ph: LANG(l).words.importExample })), field('Types from other packages, separated by commas', 'f-ext', g.externals.join(', '), v => g.externals = commas(v), { mono: 1, ph: 'Path, DataFrame' }), el('p', { class: 'sub', style: 'margin-top:14px', textContent: typesNote() }), foldForm(), el('div', { class: 'acts' }, btn('Add a type', () => addType('record')))].flat(); }
function foldForm() {
  const ids = g.nodes.filter(n => n.methods.length > 1).map(n => n.id); if (!ids.length) return null;
  const close = () => { if (!CG.closeGaps(g, folds())) return toast('No gaps to close'); commit(); toast('Moved cards up. Undo puts them back'); fit(); };
  return [el('h4', { textContent: 'Functions with several methods' }), el('p', { class: 'sub', textContent: `With ${CG.MANY} or more methods they start collapsed. Close gaps moves cards up into the freed space.` }), el('div', { class: 'acts', style: 'margin-top:0' }, btn('Collapse all', () => setFold(ids, true)), btn('Expand all', () => setFold(ids, false)), vname === 'default' && btn('Close gaps', close))];
}
function depPanel(c) { const w = scene.wires.filter(w => w.ends.includes(c.key)); return [el('h2', { textContent: c.title }), el('p', { class: 'sub', textContent: c.sub }), ...[['Depends on', w.filter(q => q.ends[0] === c.key), 1], ['Used by', w.filter(q => q.ends[1] === c.key), 0]].flatMap(([t, l, k]) => l.length ? [el('h4', { textContent: t }), ...l.map(q => el('p', { class: 'sub' }, el('b', { textContent: q.ends[k] }), el('br'), q.why.slice(0, 5).join('; ') + (q.why.length > 5 ? `; and ${q.why.length - 5} more` : '')))] : []), el('div', { class: 'links' }, [...c.file.fns].slice(0, 60).map(id => btn(nodeOf(g, id)?.name || '', () => { only(id); setView('focus'); })))]; }
function comparePanel() {
  const L = cmp?.list || [], notes = cmp && cmpWith === 'proposals' ? CG.compareNotes(cmp) : [], opt = [['proposals', `Proposals (${g.proposals.length})`], ...(g.baseline ? [['baseline', `Changes since ${g.baseline.name}`]] : []), ...(plan?.ix ? [['plan', 'This rebuild']] : [])], s = el('select', { id: 'f-cmp' }, opt.map(([v, n]) => el('option', { value: v, textContent: n, selected: v === cmpWith }))); s.onchange = () => { cmpWith = s.value; if (cmpWith === 'plan') planOpen = true; draw(); side(); };
  return [el('h2', { textContent: 'Compare' }), el('label', { class: 'f' }, 'Show', s), !g.baseline && el('p', { class: 'sub', style: 'margin-top:12px', textContent: 'To compare your own edits, save a baseline from the project menu first. Then change the graph and come back here.' }), ...['added', 'changed', 'removed'].flatMap(k => { const l = L.filter(d => d.mark === k); return l.length ? [el('h4', { textContent: `${cap(k)} (${l.length})` }), el('div', { class: 'links' }, l.slice(0, 80).map(d => btn(d.name + (d.what.length ? ': ' + d.what.join(', ') : ''), () => { hits = new Set([d.id]); center(d.id); drawItems(); })))] : []; }), ...notes.map(t => el('p', { class: 'sub', textContent: t })), !L.length && !notes.length && el('p', { textContent: 'No differences.' }), el('div', { class: 'acts' }, cmpWith === 'proposals' && g.proposals.length ? btn('Review proposals', openProps, 'go') : null, L.length ? btn('Copy as a refactoring plan', e => copy(e.target, CG.plan(cmp.base, cmp.to))) : null)];
}

// ---------- expanded function ----------
let fnSt = { n: null, m: null }, arm = null, dragging = null; const fnNode = () => nodeOf(g, fnSt.n), fnM = () => fnNode()?.methods.find(m => m.id === fnSt.m) || fnNode()?.methods[0];
function openFn(id, mid) { flushDraw(); const n = nodeOf(g, id); if (!n) return; fnSt = { n: id, m: mid || n.methods[0].id }; arm = null; drawFn(); if (!$('fn').open) $('fn').showModal(); }
$('fn').addEventListener('close', () => { arm = null; draw(); side(); });
const commitFn = tag => { commit(tag); };
function drawFn() {
  const n = fnNode(), m = fnM(); $('fnH').textContent = methodLabel(g, n, m); $('fnMeth').hidden = n.methods.length < 2; $('fnMeth').replaceChildren(...n.methods.map((q, i) => el('option', { value: q.id, textContent: `${i + 1}: (${cut(CG.sigText(g, n, q), 40)})`, selected: q === m }))); $('fnAsk').hidden = !sample; const placed = new Set(); CG.steps(m.outline, s => s.call && placed.add(s.call));
  const can = g.nodes.filter(q => q !== n && !m.calls.some(c => c.node === q.id)).sort((a, b) => a.name < b.name ? -1 : 1), addSel = el('select', { id: 'palAdd', 'aria-label': 'Add a function call' }, el('option', { value: '', textContent: 'Add a function…' }), can.map(q => el('option', { value: q.id, textContent: methodLabel(g, q, q.methods[0]) }))); addSel.onchange = () => { fnM().calls.push({ node: addSel.value }); commitFn(); drawFn(); };
  fill('pal', el('h3', { textContent: 'Function calls' }), el('p', { class: 'sub', textContent: m.calls.length ? 'Drag one into the outline, or tap it and then tap a gap.' : 'Functions this one may call. Add one here, or drag its diamond onto the calls row in the graph.' }), ...m.calls.map(c => { const t = nodeOf(g, c.node), b = el('button', { class: 'chip' + (arm?.call === t.id ? ' arm' : '') + (placed.has(t.id) ? '' : ' un'), 'data-call': t.id }, t.name, el('small', { textContent: `(${CG.sigText(g, t, t.methods[0])})${placed.has(t.id) ? '' : ', not placed yet'}` })); grab(b, () => ({ call: t.id, label: t.name }), () => { arm = arm?.call === t.id ? null : { call: t.id }; drawFn(); }); return b; }), addSel, m.calls.length ? el('details', {}, el('summary', { textContent: 'Remove a call', style: 'padding:10px 0;cursor:pointer' }), m.calls.map(c => btn(nodeOf(g, c.node).name, () => { CG.OPS.remove_call(g, { function: n.id, method: fnM().id, call: c.node }); commitFn(); drawFn(); }, 'danger'))) : null);
  const top = $('flowp').scrollTop, slot = (path, i) => el('div', { class: 'slot' + (arm ? ' show' : ''), 'data-path': path, 'data-i': i, onclick: () => { if (arm) { place(arm, path, i); arm = null; } } });
  const list = (l, path) => [slot(path, 0), ...l.flatMap((s, i) => [...stepEl(s, path, n, m), slot(path, i + 1)])];
  const stepEl = (s, path) => {
    const get = () => CG.findStep(fnM().outline, s.id).s, inp = (cls, v, ph, set, lst) => { const i = el('input', { class: cls, value: v, placeholder: ph, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-label': ph }); if (lst) i.setAttribute('list', lst); i.oninput = () => { set(get(), i.value); commitFn('st' + s.id + ph); }; return i; }, h = el('button', { class: 'h', textContent: '⠿', 'aria-label': 'Move step' }); grab(h, () => ({ move: s.id, label: cut(CG.stepText(g, n, s), 40) }), () => { arm = arm?.move === s.id ? null : { move: s.id }; drawFn(); }); let mid;
    if (s.kind === 'call' || s.kind === 'return' && s.call) { const t = nodeOf(g, s.call), vars = CG.scope(g, n, m, s.id), E = CG.withVars(env, m.params, t.methods[0].params), ps = inputsOf(g, t, t.methods[0]); mid = el('div', { class: 'ln' }, s.kind === 'return' ? 'return' : [inp('o', s.out, 'result names', (q, v) => q.out = v), '='], el('b', { textContent: t.name + '(' }), ps.map(p => { const dl = `dl-${s.id}-${p.id}`.replace(/[^\w-]/g, '_'), fitv = vars.filter(v => CG.fits(v.type, p.type, E)), i = inp('', s.args[p.name] || '', canon(p.type) + (p.default ? ' = ' + p.default : ''), (q, v) => { if (v.trim()) q.args[p.name] = v.trim(); else delete q.args[p.name]; chk(); }, dl), chk = () => { const v = vars.find(v => v.name === i.value.trim()), no = !i.value.trim() ? !p.default && !p.star : v && !CG.fits(v.type, p.type, E); i.classList.toggle('bad', !!no); i.title = v ? `${v.name} is ${canon(v.type)}` : ''; }; chk(); return el('label', {}, p.name + '=', i, el('datalist', { id: dl }, fitv.map(v => el('option', { value: v.name, textContent: canon(v.type) })))); }), ')'); }
    else if (s.kind === 'step') mid = el('div', { class: 'ln' }, inp('', s.text, 'What happens here', (q, v) => q.text = v), '→', inp('o', s.out, 'defines', (q, v) => q.out = v)); else mid = el('div', { class: 'ln' }, el('b', { textContent: s.kind }), inp('', s.text, { for: 'item in items', while: 'condition', if: 'condition', return: 'value' }[s.kind], (q, v) => q.text = v));
    const row = el('div', { class: 'st ' + (s.call ? 'call' : s.kind) + (arm?.move === s.id ? ' arm' : '') }, h, mid, el('button', { class: 'x', textContent: '×', 'aria-label': 'Delete step', onclick: () => { const r = CG.findStep(fnM().outline, s.id); r.list.splice(r.i, 1); commitFn(); drawFn(); } })); if (!['if', 'for', 'while'].includes(s.kind)) return [row]; return [row, el('div', { class: 'kids' }, list(s.body, s.id + '.body')), ...(s.kind === 'if' ? s.orelse.length || arm ? [el('div', { class: 'else', textContent: 'else' }), el('div', { class: 'kids' }, list(s.orelse, s.id + '.orelse'))] : [] : [])];
  };
  fill('flowp', el('p', { id: 'sig', textContent: `${n.name}(${inputsOf(g, n, m).map(p => `${p.star}${p.name}: ${canon(p.type)}`).join(', ')}) → ${m.outputs.map(p => `${p.name}: ${canon(p.type)}`).join(', ') || 'nothing'}` }), n.description && el('p', { class: 'sub', textContent: m.description || n.description }), ...list(m.outline, ''), el('div', { class: 'acts' }, [['step', 'Step'], ['if', 'If'], ['for', 'Loop'], ['while', 'While'], ['return', 'Return']].map(([k, t]) => btn(t, () => { const s = CG.newStep({ kind: k }); fnM().outline.push(s); commitFn(); drawFn(); const I = [...$('flowp').querySelectorAll('.st input')]; (k === 'step' ? I.at(-2) : I.at(-1))?.focus(); }))), el('p', { class: 'sub', style: 'margin-top:10px', textContent: arm ? 'Tap a gap to put it there.' : 'New steps go at the end. Drag a handle to move one, including into a loop or branch.' })); $('flowp').scrollTop = top;
}
$('fnMeth').onchange = e => { fnSt.m = e.target.value; arm = null; drawFn(); };
function place(what, path, i) {            // put a call, or move a step, at a gap
  const m = fnM(), n = fnNode(), at = p => { if (!p) return m.outline; const [id, k] = p.split('.'); return CG.findStep(m.outline, id)?.s[k]; }; let s; if (what.move) { const r = CG.findStep(m.outline, what.move), to = at(path); if (!r || !to || (path && CG.findStep([r.s], path.split('.')[0]))) return drawFn(); s = r.s; r.list.splice(r.i, 1); if (r.list === to && r.i < i) i--; to.splice(i, 0, s); } else { s = CG.newStep({ kind: 'call', call: what.call }); at(path).splice(i, 0, s); CG.autoArgs(g, n, m, s); } arm = null; commitFn(); drawFn();
}
function grab(node, what, tap) {           // drag with mouse or touch; a plain tap arms it instead
  node.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); node.setPointerCapture(e.pointerId); const w = what(), x0 = e.clientX, y0 = e.clientY; let gh = null, aim = null;
    const mv = q => { if (!gh && Math.hypot(q.clientX - x0, q.clientY - y0) < 6) return; if (!gh) { gh = el('div', { id: 'drag', textContent: w.label }); $('fn').append(gh); document.querySelectorAll('#flowp .slot').forEach(s => s.classList.add('show')); } gh.style.left = q.clientX + 10 + 'px'; gh.style.top = q.clientY + 6 + 'px'; const f = $('flowp').getBoundingClientRect(); if (q.clientY < f.top + 40) $('flowp').scrollTop -= 12; if (q.clientY > f.bottom - 40) $('flowp').scrollTop += 12; aim?.classList.remove('aim'); aim = null; if (q.clientX > f.left && q.clientX < f.right && q.clientY > f.top) { let best = 60; document.querySelectorAll('#flowp .slot').forEach(s => { const r = s.getBoundingClientRect(), d = Math.abs(q.clientY - (r.top + r.height / 2)) + (q.clientX < r.left - 8 ? 40 : 0) - r.left * .02; if (d < best) { best = d; aim = s; } }); aim?.classList.add('aim'); } };
    const end = q => { node.removeEventListener('pointermove', mv); node.removeEventListener('pointerup', end); node.removeEventListener('pointercancel', end); gh?.remove(); if (!gh) return q.type === 'pointerup' && tap(); if (aim && q.type === 'pointerup') place(w, aim.dataset.path, +aim.dataset.i); else drawFn(); }; node.addEventListener('pointermove', mv); node.addEventListener('pointerup', end); node.addEventListener('pointercancel', end); });
  node.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tap(); } });
}

// ---------- Claude: drafts arrive as proposals ----------
let sample = null; const SAY = { not_granted: 'Claude isn’t allowed in this artifact yet', rate_limited: 'Claude is busy or you’ve reached a limit. Try again later', invalid_json: 'Claude’s draft didn’t come out as valid steps. Try again', cancelled: 'Stopped' };
const brief = (n, m) => `Project: ${g.name}. ${g.description}\nLanguage: ${label(langOf(g, n))}\nFunction: ${methodLabel(g, n, m)}(${inputsOf(g, n, m).map(p => p.name + ': ' + canon(p.type)).join(', ')}) returns (${m.outputs.map(p => p.name + ': ' + canon(p.type)).join(', ')})\nDescription: ${m.description || n.description || '(none yet)'}\nErrors: ${m.errors.join(', ') || 'none'}\nAcceptance tests: ${m.tests.join('; ') || 'none'}\nData types: ${g.types.slice(0, 60).map(t => `${t.name} (${t.kind}) ${t.fields.map(f => f.name + ': ' + f.type).join(', ')}`).join(' | ')}`;
async function ask(b, run) { const t = b.textContent; b.disabled = true; b.textContent = 'Thinking…'; try { await run(); } catch (e) { toast(SAY[e?.code] || (e instanceof Error ? e.message : 'Claude couldn’t answer just now')); if (e?.code === 'not_granted') sample = null; } b.disabled = false; b.textContent = t; }
function propose(ops, summary) { CG.apply(CG.withProposals(g), ops); g.proposals.push({ id: CG.uid('p_'), by: 'Claude', summary, ops }); commit(); openProps(); }
const askDescribe = (id, b) => ask(b, async () => { const n = nodeOf(g, id), m = n.methods[0], nb = g.edges.filter(e => e.from.node === id || e.to.node === id).map(e => `${findPort(g, e.from).n.name} feeds ${findPort(g, e.to).n.name}`).join('; '); const { text } = await sample(`Write a description for one function in a software design. One to three plain sentences on what it does, precise enough for a programmer to implement. No code, no markdown, no preamble.\n\n${brief(n, m)}\nConnections: ${nb || 'none'}\nMay call: ${m.calls.map(c => nodeOf(g, c.node).name).join(', ') || 'none'}\nOutline:\n${CG.outlineLines(g, n, m).join('\n') || 'none'}`, { cache: false }); propose([{ op: 'set_description', function: id, description: text.trim() }], `Describe ${n.name}`); });
$('fnAsk').onclick = e => ask(e.target, async () => { const n = fnNode(), m = fnM(), can = g.nodes.filter(q => q !== n && langOf(g, q) === langOf(g, n)).slice(0, 80); if (!(m.description || n.description).trim()) throw new Error('Describe what the function does first, so Claude has something to outline'); const out = await sample.json(`Outline the internal steps of one function as JSON. Reply with only {"outline":[steps]}.\nA step is one of:\n{"text":"plain-words logic","out":"names it defines"}\n{"kind":"call","call":"<function id>","args":{"input name":"variable"},"out":"names"}\n{"kind":"for","text":"item in items","body":[steps]}\n{"kind":"while","text":"condition","body":[steps]}\n{"kind":"if","text":"condition","body":[steps],"orelse":[steps]}\n{"kind":"return","text":"value"}\nUse 3 to 12 steps. Only call functions from the list, by id, and only where they fit. Don't write code for the logic, describe it.\n\n${brief(n, m)}\n\nCurrent outline:\n${CG.outlineLines(g, n, m).join('\n') || 'none'}\n\nFunctions it may call:\n${can.map(q => `${q.id}: ${q.name}(${inputsOf(g, q).map(p => p.name + ': ' + canon(p.type)).join(', ')}) returns (${q.methods[0].outputs.map(p => p.name + ': ' + canon(p.type)).join(', ')}) - ${cut(q.description, 140)}`).join('\n') || 'none'}`, { cache: false }); if (!Array.isArray(out?.outline)) throw new Error('Claude’s draft didn’t come out as valid steps. Try again'); propose([{ op: 'set_outline', function: n.id, method: m.id, outline: out.outline }], `Outline ${n.name}`); });

// ---------- proposals ----------
function opValues(o, base) {               // the values an edit would write; for a change, only those that differ from now
  const adding = /^add_(function|method|type)$/.test(o.op); if (!adding && o.op !== 'update_function' && o.op !== 'update_type') return null;
  const type = /_type$/.test(o.op), list = v => Array.isArray(v) ? v : [];
  const target = h => type ? h.types.find(t => t.id === o.type || t.name === o.type) || h.boxes.find(b => b.kind === 'class' && (b.id === o.type || b.name === o.type)) : nodeOf(h, o.function) || h.nodes.find(n => n.name === o.function || classOf(h, n) && `${classOf(h, n).name}.${n.name}` === o.function);
  let now = null, h = g, meth = null; if (!adding) { now = target(h) || target(h = base()); if (now && !type) meth = now.methods.find(m => m.id === o.method || o.method && CG.sigText(h, now, m) === o.method) || now.methods[o.method ? o.method - 1 : 0]; }
  const port = q => { const p = CG.newPort('i', q); return `${p.star}${p.name}: ${p.type || 'no type'}${p.default ? ' = ' + p.default : ''}${p.kw ? ' (keyword-only)' : ''}`; }, field = f => `${f.name}: ${f.type || 'no type'}${f.default ? ' = ' + f.default : ''}`;
  const one = v => String(v ?? ''), each = f => v => list(v).map(f).join('\n'), commaed = v => list(v).join(', ');
  const out = [['kind', 'Kind', one], ['name', 'Name', one], ['class', 'Class', one], ['language', 'Language', one], ['file', 'File', one], ['super', 'Subtype of', one], ['target', 'Stands for', one], ['mutable', 'Mutable', v => v ? 'yes' : 'no'], ['async', 'Async', v => v ? 'yes' : 'no'], ['description', 'Description', one, 1], ['tags', 'Tags', commaed], ['params', 'Type parameters', commaed], ['decorators', 'Decorators', commaed], ['inputs', 'Inputs', each(port), 1], ['outputs', 'Outputs', each(port), 1], ['fields', 'Fields', each(field), 1], ['values', 'Values', commaed], ['errors', 'Errors', commaed], ['tests', 'Tests', each(one), 1]].flatMap(([k, label, text, block]) => {
    if (o[k] === undefined || o[k] === null) return []; const v = text(o[k]); if (adding ? !v : now && v === text(meth && ['inputs', 'outputs', 'errors', 'tests', 'params'].includes(k) ? meth[k] : now[k])) return [];
    return [el('div', { class: 'val' }, el('b', { textContent: label + ': ' }), el(block ? 'div' : 'span', { class: /puts|fields/.test(k) ? 'mono' : '', textContent: v || 'none' }))]; });
  return el('div', { class: 'vals' }, out.length || adding ? out : el('div', { class: 'sub', textContent: 'These values are the same as now.' }));
}
function propView(p, earlier) {             // what a proposal changes, and why it can't be applied if it can't
  let err = ''; try { CG.apply(g, p.ops); } catch (e) { err = `Can’t be applied now: ${e.message}`; try { CG.apply(earlier(), p.ops); err = 'This builds on a proposal above. Accept that one first.'; } catch { /* the first reason stands */ } }
  const steps = []; p.ops.forEach(o => { const l = []; const walk = (L, d) => (L || []).forEach(s => { if (typeof s === 'string') s = { text: s }; l.push('\u00a0\u00a0'.repeat(d) + (s.kind && s.kind !== 'step' ? s.kind + ' ' : '') + (s.call ? (s.out ? s.out + ' = ' : '') + (g.nodes.find(n => n.id === s.call)?.name || s.call) + '(' + Object.entries(s.args || {}).map(([k, v]) => k + '=' + v).join(', ') + ')' : s.text || '')); walk(s.body, d + 1); if (s.orelse?.length) { l.push('\u00a0\u00a0'.repeat(d) + 'else'); walk(s.orelse, d + 1); } }); walk(o.outline, 0); steps.push(el('li', {}, CG.describeOp(o).replace(/\bn_\w+\b/g, m => g.nodes.find(n => n.id === m)?.name || m), opValues(o, earlier), o.op === 'arrange' && CG.arrangeLines(earlier(), o).map(t => el('div', { class: 'sub', textContent: t })), l.map(t => el('div', { class: 'mono', textContent: t })))); });
  return { err, kids: [el('b', { textContent: p.summary || 'Change' }), p.by ? el('span', { class: 'sub', textContent: ' from ' + p.by }) : null, el('ul', {}, steps), err && el('p', { class: 'danger', textContent: err })] };
}
const propActs = (id, err) => el('div', { class: 'acts' }, el('button', { class: 'go', textContent: 'Accept', disabled: !!err, onclick: () => accept(id) }), btn('Reject', () => reject(id)));
function openProps() {
  let before = g; const list = g.proposals.map(p => { const { err, kids } = propView(p, () => before); try { before = CG.apply(before, p.ops); } catch { /* skipped */ }
    return el('div', { class: 'prop' }, kids, propActs(p.id, err)); });
  $('propList').replaceChildren(...(list.length ? list : [el('p', { textContent: 'No proposals waiting.' })])); $('propAll').hidden = g.proposals.length < 2; $('propCmp').hidden = !g.proposals.length; if (!$('props').open) $('props').showModal();
}
const reprops = () => { if ($('props').open) g.proposals.length ? openProps() : $('props').close(); };
function accept(id) { const p = g.proposals.find(q => q.id === id); try { const h = CG.apply(g, p.ops); h.proposals = g.proposals.filter(q => q.id !== id); g = h; commit(); } catch (e) { toast(e.message); return false; } if (sel && !find(sel)) sel = null; side(); if ($('fn').open) fnNode() ? drawFn() : $('fn').close(); reprops(); chatOutcome(id, 'accepted'); return true; }
function reject(id) { g.proposals = g.proposals.filter(q => q.id !== id); commit(); reprops(); chatOutcome(id, 'rejected'); }
$('propBtn').onclick = openProps; $('propAll').onclick = () => { for (const p of [...g.proposals]) if (!accept(p.id)) break; }; $('propCmp').onclick = () => { $('props').close(); if ($('fn').open) $('fn').close(); cmpWith = 'proposals'; setView('compare'); };

// ---------- find, problems and review ----------
function openFind() { $('findIn').value = ''; drawFind(); if (!$('find').open) $('find').showModal(); $('findIn').focus(); }
function drawFind() { const q = $('findIn').value.trim().toLowerCase(), all = [...g.nodes.map(n => ({ id: n.id, t: methodLabel(g, n, n.methods[0]), s: fileOf(g, n) })), ...g.types.map(t => ({ id: t.id, t: t.name, s: t.kind })), ...g.boxes.map(b => ({ id: b.id, t: b.name, s: b.kind }))], hit = all.filter(x => !q || [x.t, x.s, ...(CG.byId(g, x.id)?.tags || [])].join(' ').toLowerCase().includes(q.replace(/^#/, ''))).sort((a, b) => (b.t.toLowerCase().startsWith(q) - a.t.toLowerCase().startsWith(q)) || a.t.length - b.t.length); $('findList').replaceChildren(...hit.slice(0, 50).map(x => el('button', { onclick: () => { $('find').close(); go(x.id); } }, x.t + ' ', el('small', { textContent: x.s })))); }
$('findBtn').onclick = openFind; $('findIn').oninput = drawFind; $('findIn').onkeydown = e => { if (e.key !== 'Enter') return; e.preventDefault(); $('findList').querySelector('button')?.click(); };
$('probBtn').onclick = () => {
  checked(); const show = (t, l) => l.length ? [el('h3', { textContent: `${t} (${l.length})` }), el('div', { class: 'list' }, l.slice(0, 100).map(p => el('button', { textContent: p.msg + (p.fix ? `. Tap to define ${p.fix.define}.` : ''), onclick: () => { $('probs').close(); if (p.fix) return addType('record', null, null, p.fix.define); hits = new Set(p.ids || []); if (p.id && callOf(p.id) || g.edges.some(e => e.id === p.id)) { setView('default', true); uncover(p.id); return select(p.id); } if (p.ids && !p.id) return setView('deps'); p.id ? go(p.id) : select(null, 'force'); } })))] : [], E = probs.filter(p => p.level === 'error'), R = CG.review(g); const out = [...show('Problems', E), ...show('Unfinished', probs.filter(p => p.level === 'note')), ...show('Already in the imported code', probs.filter(p => p.level === 'known')), ...[...new Set(R.map(r => r.kind))].flatMap(k => show('Review: ' + k.toLowerCase(), R.filter(r => r.kind === k)))]; $('probList').replaceChildren(...(out.length ? out : [el('p', { textContent: 'Every arrow type-checks and nothing in the structure stands out.' })])); $('probs').showModal();
};

// ---------- code dialog ----------
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
$('del').addEventListener('close', () => { doomed = null; }); $('delGo').onclick = () => { const ids = doomed; $('del').close(); if (ids && CG.tally(g, ids)) destroy(ids); };
$('undo').onclick = () => step(undo, redo); $('redo').onclick = () => step(redo, undo); $('zin').onclick = () => zoomAt(view.k * 1.25, stage.clientWidth / 2, stage.clientHeight / 2); $('zout').onclick = () => zoomAt(view.k / 1.25, stage.clientWidth / 2, stage.clientHeight / 2); $('fit').onclick = fit;
let files = {}, cur = '', downloads = null; const noteCode = t => { $('codeNote').hidden = !t; $('codeNote').textContent = t; };
$('codeBtn').onclick = () => { checked(); files = CG.generate(g); if (!files[cur]) cur = 'AGENTS.md'; const E = probs.filter(p => p.level === 'error').length; noteCode(E ? `${E} problem${E > 1 ? 's' : ''} in the graph. Fix ${E > 1 ? 'them' : 'it'} before handing this to an agent, or the code may not run.` : g.packages?.imported && mode !== 'disk' ? 'This graph came from existing code. These are fresh skeletons: to change the real code, use the command-line tool’s sync, which keeps finished function bodies.' : ''); showFile(); $('code').showModal(); };
function showFile() { $('files').replaceChildren(...Object.keys(files).map(f => el('button', { textContent: f, title: f, 'aria-current': f === cur, onclick: () => { cur = f; showFile(); } }))); $('src').textContent = files[cur]; $('src').scrollTop = 0; }
async function copy(b, text) { const was = b.dataset.t ??= b.textContent; try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { b.textContent = 'Copy was blocked'; } setTimeout(() => b.textContent = was, 1600); }
$('copyFile').onclick = e => copy(e.target, files[cur]); $('copyAll').onclick = e => copy(e.target, `Create these files exactly as given, then follow AGENTS.md.\n\n` + Object.entries(files).map(([f, s]) => `===== ${f} =====\n${s}`).join('\n'));
async function saveFile(filename, data) { try { await downloads.save({ filename, data }); return true; } catch (e) { if (e?.code !== 'declined') toast('The file couldn’t be saved here. Use Copy instead.'); return false; } }
$('dl').onclick = () => saveFile(CG.snake(g.name) + '.zip', CG.zip(files, CG.snake(g.name)));
$('toolBtn').onclick = async () => { try { const F = {}, here = ['index.html', ...[...document.querySelectorAll('script[src]')].map(s => s.getAttribute('src')).filter(s => !/^(\w+:)?\/\//.test(s))], tool = ['cli.js', 'project.js', 'languages/index.js', 'languages/reader-tools.js', ...CG.langIds().flatMap(l => [`languages/${l}/reader.js`, `languages/${l}/${LANG(l).parser || 'parse' + LANG(l).ext}`]), 'README.md', 'package.json']; for (const f of here) F[f] = await (await fetch(f)).text(); for (const f of tool) { const r = await fetch('tool/' + f + '.txt'); if (!r.ok) throw 0; F[f] = await r.text(); } saveFile('codegraph.zip', CG.zip(F, 'codegraph')); } catch { toast('The tool couldn’t be packed here. Try again on a computer.'); } };

// ---------- saving ----------
// A graph of one folder of a project has a file of its own, and says which folder it covers.
const graphName = () => CG.graphFile(g.source);
const titleText = () => (g.name || 'Untitled') + (g.source ? ` · ${g.source}` : '');
// disk: served by the command-line tool, one graph.json. db: one document per project, split into parts when large. local: this browser only.
let db = null, mode = 'wait', projects = {}, timer = 0, busy = false, dirty = false, stopWatch = null, rev = ''; const LK = 'codegraph:v1', status = t => { $('status').textContent = t; $('status').title = t; }, LIMIT = 180000;
function save() { dirty = true; clearTimeout(timer); if (mode === 'wait') return; status('Saving…'); timer = setTimeout(flush, 700); }
const post = async (u, o) => { const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) }); return { ok: r.ok, status: r.status, body: await r.json() }; };
async function write(id, doc) {
  if (mode === 'local') { projects[id] = doc; if (!store.set(LK, JSON.stringify(projects))) throw 0; return; }
  if (mode === 'disk') { const r = await post('/graph', { rev, graph: doc.graph }); if (r.status === 409) { adoptDisk(r.body, true); return; } if (!r.ok) throw 0; rev = r.body.rev; return; }
  const text = JSON.stringify(doc.graph), old = projects[id]?.parts || 0, oldV = projects[id]?.updated; if (new Blob([text]).size < LIMIT) await db.doc('projects/' + id).set({ name: doc.name, updated: doc.updated, graph: doc.graph }); else { const P = []; for (let i = 0; i < text.length; i += 60000) P.push(text.slice(i, i + 60000)); for (let i = 0; i < P.length; i++) await db.doc(`projects/${id}/parts/${doc.updated}-${i}`).set({ s: P[i] }); await db.doc('projects/' + id).set({ name: doc.name, updated: doc.updated, parts: P.length }); doc.parts = P.length; } projects[id] = doc; for (let i = 0; i < old; i++) db.doc(`projects/${id}/parts/${oldV}-${i}`).delete().catch(() => {});
}
async function readDoc(id, d) { if (d.graph) return clone(d.graph); const P = await Promise.all(Array.from({ length: d.parts }, (_, i) => db.doc(`projects/${id}/parts/${d.updated}-${i}`).get())); if (P.some(p => !p.exists)) throw new Error('Part of this project is missing'); return JSON.parse(P.map(p => p.data().s).join('')); }
async function flush() {
  if (busy || !dirty || mode === 'wait') return; busy = true; dirty = false; if (!pid) { pid = mode === 'disk' ? 'disk' : CG.uid('p') + CG.uid(''); watch(); } const id = pid, doc = { name: g.name || 'Untitled', updated: Date.now(), graph: CG.pack(g) }; store.set(LK + ':last', id);
  try { await write(id, doc); if (!dirty) status(mode === 'db' ? 'Saved' : mode === 'disk' ? `Saved to ${graphName()}` : 'On this device only'); } catch { dirty = true; status('Not saved, retrying'); timer = setTimeout(flush, 5000); } busy = false; if (dirty && pid === id) { clearTimeout(timer); timer = setTimeout(flush, 700); }
}
function take(n, msg) { const j = JSON.stringify(n); if (j === lastJson) return; undo.push(lastJson); redo = []; g = n; lastJson = j; lastTag = null; if (sel && !find(sel)) sel = null; draw(); if (!$('side').contains(document.activeElement)) side(); if ($('fn').open && !$('fn').contains(document.activeElement)) fnNode() ? drawFn() : $('fn').close(); if ($('props').open) openProps(); toast(msg); }
function adoptDisk(b, clash) { const old = JSON.parse(lastJson), n = CG.normalize(b.graph); rev = b.rev; if (clash) { const bare = x => JSON.stringify({ ...CG.pack(x), proposals: 0 }); if (bare(n) === bare(JSON.parse(undo[0] || lastJson)) || n.proposals.length > old.proposals.length && !n.proposals.every(p => old.proposals.some(q => q.id === p.id))) { const seen = new Set(old.proposals.map(p => p.id)); n.proposals.forEach(p => { if (!seen.has(p.id)) g.proposals.push(p); }); lastJson = JSON.stringify(g); dirty = true; draw(); return toast('A new proposal arrived'); } } take(n, clash ? `${graphName()} changed on disk, so that version was loaded. Undo brings yours back` : n.proposals.length > old.proposals.length ? 'A new proposal arrived' : `Updated from ${graphName()}`); }
function open(id, graph) { pid = id; g = graph; planLoad(true); lang = g.language; lastJson = JSON.stringify(g); undo = []; redo = []; only(null); lastTag = null; wire = null; hits = new Set(); toggled = new Set(); focusId = null; shutFilter(); filterOpen.clear(); $('filterIn').value = ''; if (id) store.set(LK + ':last', id); setTool('select', true); setView('default'); runChecks(); side(!narrow()); watch(); }
function watch() {                         // pick up edits made on another device or by Claude
  stopWatch?.(); stopWatch = null; if (mode !== 'db' || !pid) return; const id = pid; try { stopWatch = db.doc('projects/' + id).onSnapshot(async s => { if (!s.exists || s.metadata?.hasPendingWrites || s.metadata?.fromCache || id !== pid || dirty || busy || act) return; const d = s.data(); if (d.updated <= (projects[id]?.updated || 0)) return; try { const n = CG.normalize(await readDoc(id, d)); if (id !== pid || dirty || busy) return; projects[id] = { ...clone(d) }; take(n, 'Updated from another device'); } catch { /* the next snapshot has it whole */ } }, () => {}); } catch { /* live updates are optional */ }
}
async function settle() { clearTimeout(timer); if (dirty) await flush(); return !dirty; } const unsaved = () => toast('Your last change isn’t saved yet');
$('projBtn').onclick = () => {
  const ids = mode === 'disk' ? [] : Object.keys(projects).sort((a, b) => projects[b].updated - projects[a].updated); $('projList').replaceChildren(...ids.map(id => el('button', { textContent: projects[id].name + (id === pid ? ' (open)' : ''), onclick: async () => { if (id !== pid) { if (!await settle()) return unsaved(); try { open(id, CG.normalize(await readDoc(id, projects[id]))); } catch (e) { return toast(e.message || 'That project couldn’t be opened'); } } else { planOpen = false; sel = null; if (sideFolded && !narrow()) foldSide(false); select(null, 'force'); } $('proj').close(); } })), mode === 'disk' ? el('p', { class: 'sub', textContent: g.source ? `Editing ${graphName()}, the graph of ${g.source}/ only.` : 'Editing graph.json in the folder the command-line tool was started in.' }) : el('button', { textContent: `Example: ${CG.example().name}`, onclick: async () => { if (!await settle()) return unsaved(); open(null, CG.example()); $('proj').close(); } }));
  $('projH').textContent = mode === 'disk' ? 'Project' : 'Projects'; $('delProj').hidden = !pid || mode === 'disk'; for (const b of [...newButtons, $('dupProj'), $('imJson')]) b.hidden = mode === 'disk'; convertButtons(); $('delProj').textContent = 'Delete this project'; $('delProj').dataset.sure = ''; $('exJson').hidden = !downloads; $('baseBtn').textContent = g.baseline ? 'Replace the baseline' : 'Save a baseline to compare with'; $('proj').showModal();
};
async function start(graph, note) { if (!await settle()) return unsaved(); open(null, graph); save(); $('proj').close(); side('force'); if (note) toast(note); }
const newButtons = CG.langIds().map(l => el('button', { textContent: `New ${label(l)} project`, 'data-new': l, onclick: () => start(CG.blank('', l)) }));
$('dupProj').before(...newButtons);
$('dupProj').onclick = () => start({ ...clone(g), uuid: CG.uuid(), name: g.name + ' copy' });
async function convertTo(l) { const { graph, notes } = CG.convert(g, l); await start(CG.normalize(graph)); if (notes.length) { $('probList').replaceChildren(el('h3', { textContent: 'Check after converting' }), el('ul', {}, notes.map(t => el('li', { textContent: t })))); $('probs').showModal(); } }
function convertButtons() {                // one for each language the project isn't already in
  document.querySelectorAll('[data-convert]').forEach(b => b.remove());
  if (mode !== 'disk') $('dupProj').after(...CG.langIds().filter(l => l !== g.language).map(l => el('button', { textContent: `Convert a copy to ${label(l)}`, 'data-convert': l, onclick: () => convertTo(l) })));
}
$('baseBtn').onclick = () => { const c = clone(g); c.baseline = null; c.proposals = []; delete c.views; g.baseline = { name: new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' baseline', at: Date.now(), graph: c }; cmpWith = 'baseline'; commit(); $('proj').close(); toast('Baseline saved. Change the graph, then open the Compare view'); };
$('exJson').onclick = () => saveFile(CG.snake(g.name) + '.json', JSON.stringify(CG.pack(g), null, 1)); $('imJson').onclick = () => $('fileIn').click();
$('fileIn').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { await start(CG.normalize(JSON.parse(await f.text()))); } catch (x) { $('proj').close(); toast(x instanceof SyntaxError ? 'That file isn’t valid JSON' : x.message); } };
$('delProj').onclick = async e => { if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = `Really delete “${g.name}”?`; return; } const id = pid, d = projects[id]; clearTimeout(timer); dirty = false; stopWatch?.(); stopWatch = null; try { if (mode === 'db') { await db.doc('projects/' + id).delete(); for (let i = 0; i < (d?.parts || 0); i++) db.doc(`projects/${id}/parts/${d.updated}-${i}`).delete().catch(() => {}); } delete projects[id]; if (mode === 'local') store.set(LK, JSON.stringify(projects)); } catch { return toast('Couldn’t delete it. Try again.'); } $('proj').close(); open(null, CG.example()); status('Example'); };
async function ready(m, found) { if (mode !== 'wait') return; mode = m; projects = found; planOn = m === 'local'; planLoad(); const last = store.get(LK + ':last'), id = projects[last] ? last : Object.keys(projects).sort((a, b) => projects[b].updated - projects[a].updated)[0]; if (dirty) { status('Saving…'); return flush(); } try { if (id) open(id, CG.normalize(await readDoc(id, projects[id]))); status(m === 'db' ? id ? 'Saved' : 'Example' : 'On this device only'); } catch { status('That project couldn’t be opened'); } }
const local = () => { let p = {}; try { p = JSON.parse(store.get(LK)) || {}; } catch { /* nothing stored */ } ready('local', p); };
async function disk() { const r = await fetch('/graph'); if (!r.ok || !/json/.test(r.headers.get('content-type') || '')) return false; const b = await r.json(); if (!b.rev) return false; mode = 'disk'; rev = b.rev; open('disk', CG.normalize(b.graph)); status(`Saved to ${graphName()}`); for (const i of ['syncBtn', 'chkBtn']) $(i).hidden = false; $('codeBtn').textContent = 'Code'; const es = new EventSource('/events'); chatListen(es); planListen(es); es.onmessage = async e => { if (e.data === rev || dirty || busy || act) return; const c = await (await fetch('/graph')).json(); if (c.rev !== rev && !dirty && !busy) adoptDisk(c); }; return true; }
const run = (b, u, show) => async () => { b.disabled = true; try { if (!await settle()) throw new Error('Your last change isn’t saved yet'); const r = await post(u, {}); if (!r.ok) throw new Error(r.body.error); noteCode(show(r.body)); } catch (e) { noteCode(e.message); } b.disabled = false; };
$('syncBtn').onclick = run($('syncBtn'), '/sync', r => r.log.length ? r.log.join('\n') : 'The code already matches the graph.'); $('chkBtn').onclick = run($('chkBtn'), '/check', r => `${r.done} of ${r.total} implemented. ${r.errors.length ? 'Differences from the graph:\n' + r.errors.join('\n') : 'The code matches the graph.'}`);
async function boot() {
  setTool('select', true); draw(); runChecks(); side(!narrow()); home(); if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) { try { if (await disk()) return; } catch { /* a plain local server */ } } if (!window.claude?.use) return local(); setTimeout(local, 12000);
  claude.use('downloads').then(d => { downloads = d; $('dl').hidden = $('toolBtn').hidden = !d; }).catch(() => {}); claude.use('sample').then(s => { sample = s; if (s && sel) side(); }).catch(() => {});
  try { const d = await claude.use('db'); if (!d) return local(); const s = await d.collection('projects').get(); if (s.metadata?.fromCache && !s.docs.length) return local(); const found = {}; s.docs.forEach(x => { const v = clone(x.data()); if (v.graph || v.parts) found[x.id] = v; }); db = d; ready('db', found); } catch { local(); }
}
// ---------- agent chat ----------
// The editor process owns the chat (chat.js). The page shows one node's messages and only exists with that server.
let chat = null, chatOpen = false, chatNode = null, chatSel = null, chatReads = {}, chatKnown = null, chatEvents = 0, chatTimer = 0, chatSending = false; const drafts = new Map(), chatIn = $('chatIn'), chatList = $('chatMsgs');
const chatItem = id => { if (id === CG.ARRANGE_CHAT) return chat ? { id, name: 'Default view' } : null; if (id === ':rebuild') return plan || chat?.messages.some(m => m.node === id) ? { id, name: 'Rebuild' } : null; const x = id && CG.byId(g, id); return x && (x.kind === 'function' || x.kind === 'class' || CG.isType(x)) ? x : null; };
const chatKey = () => 'codegraph:chatread:' + (g.uuid || g.name), isUnread = m => m.from === 'agent' && m.at > (chatReads[m.node] || 0);
const unread = () => chat ? chat.messages.filter(m => isUnread(m) && chatItem(m.node)) : [];
const chatSeeing = id => chatOpen && chatNode === id && !document.hidden && !document.querySelector('dialog[open]');
const agentLine = a => a.state === 'listening' ? `${a.name || 'An agent'} is attached` : a.state === 'working' ? `${a.name || 'An agent'} is working on it…` : 'No agent attached';
function chatListen(es) { es.addEventListener('chat', e => { chatEvents++; chatTake(JSON.parse(e.data)); }); es.addEventListener('open', chatFetch); chatFetch(); }
async function chatFetch() {               // on start and after a reconnect: the event stream sends nothing until something changes
  const seen = chatEvents; try { const r = await fetch('/chat'); if (r.status === 404) return chatOff(); if (!r.ok) return; const c = await r.json(); if (seen === chatEvents) chatTake(c); } catch { /* the next reconnect asks again */ }
}
function chatOff() { chat = null; chatClose(); $('chatBtn').hidden = true; drawTools(); chatSide(); }
function chatTake(c) {
  const first = !chat; if (first) { try { chatReads = JSON.parse(store.get(chatKey())) || {}; } catch { chatReads = {}; } }
  const news = chatKnown ? c.messages.filter(m => m.from === 'agent' && !chatKnown.has(m.id)) : []; chat = c; chatKnown = new Set(c.messages.map(m => m.id)); chatRender(); planRender();
  const m = news.findLast(m => !(chatOpen && chatNode === m.node)); if (m) { toast(`${m.agent || 'The agent'} answered about ${chatItem(m.node)?.name || m.name}`); toast.keep = Date.now() + 3600; }
  if (first) { chatSel = sel; drawTools(); chatSide(); }
}
function chatBar() {                       // the top-bar button: attached or not, and how many answers are unread
  $('chatBtn').hidden = !chat; if (!chat) return; const n = unread().length, t = `Agent Chat. ${agentLine(chat.agent)}${n ? `. ${n} unread` : ''}`;
  $('chatDot').className = chat.agent.state; $('chatCount').hidden = !n; $('chatCount').textContent = n; $('chatBtn').title = t; $('chatBtn').setAttribute('aria-label', t);
}
function chatMessage(m) {
  if (m.from === 'person') return el('div', { class: 'msg me', 'data-id': m.id }, el('span', { class: 'sr', textContent: 'You: ' }), el('div', { class: 'text', textContent: m.text }), m.state !== 'answered' && el('small', { textContent: m.state === 'waiting' ? 'Waiting' : 'Delivered' }));
  // Buttons whenever the proposal is waiting, also after an undo brought it back.
  const i = m.proposal ? g.proposals.findIndex(p => p.id === m.proposal) : -1; let prop = null;
  if (i >= 0 && m.node !== CG.ARRANGE_CHAT) { const { err, kids } = propView(g.proposals[i], () => g.proposals.slice(0, i).reduce((h, p) => { try { return CG.apply(h, p.ops); } catch { return h; } }, g)); prop = el('div', { class: 'prop' }, kids, propActs(m.proposal, err)); }
  else if (m.proposal || m.outcome) prop = el('small', { class: 'outcome ' + m.outcome, textContent: { accepted: 'Accepted', rejected: 'Rejected', applied: 'Applied' }[m.outcome] || 'No longer waiting' });
  if (m.node === CG.ARRANGE_CHAT && m.proposal) prop = roundNote(m);
  return el('div', { class: 'msg them', 'data-id': m.id }, el('small', { textContent: m.agent || 'Agent' }), el('div', { class: 'text', textContent: m.text }), prop);
}
function chatRender(toEnd) {
  clearTimeout(chatTimer); chatTimer = 0; if (!chat || !chatOpen) return chatBar();
  const x = chatItem(chatNode), mine = chatNode ? chat.messages.filter(m => m.node === chatNode) : [], a = chat.agent, atEnd = toEnd || chatList.scrollHeight - chatList.scrollTop - chatList.clientHeight < 12;
  $('chatName').textContent = x ? x.name || 'unnamed' : mine.at(-1)?.name || ''; $('chatName').title = $('chatName').textContent;
  $('chatStatus').textContent = agentLine(a); $('chatStatus').dataset.state = a.state; $('chatHow').hidden = a.state !== 'none';
  const how = `${chatNode} ${!mine.length}`; if ($('chatHow').dataset.for !== how) { $('chatHow').dataset.for = how; $('chatHow').open = !mine.length; }   // folded away once there is a conversation
  const note = !chatNode ? 'Select a function, type or class box to chat about it.' : !x ? 'This node is no longer in the graph.' : !mine.length ? chatNode === CG.ARRANGE_CHAT ? 'Say how you want the view organized, for example: “Group by what the code does, in the order it runs.”' : 'Say what you want for this node.' : '';
  $('chatNote').hidden = !note; $('chatNote').textContent = note; $('chatForm').hidden = !x; $('chatClear').hidden = !mine.length; chatIn.placeholder = chatNode === CG.ARRANGE_CHAT ? 'Say how you want it organized' : 'Describe what you want'; reorgBar();
  // Only what differs is replaced, so focus stays and a screen reader hears just what is new.
  const had = new Map([...chatList.children].map(d => [d.dataset.id, d])); let at = chatList.firstChild;
  for (const m of mine) { let d = chatMessage(m); const old = had.get(m.id); had.delete(m.id); if (old?.querySelector('details')?.open) d.querySelector('details')?.setAttribute('open', ''); if (old && old.outerHTML === d.outerHTML) d = old; else if (old) { if (old === at) at = d; old.replaceWith(d); } if (d === at) at = at.nextSibling; else chatList.insertBefore(d, at); }
  had.forEach(d => d.remove()); if (atEnd) chatList.scrollTop = chatList.scrollHeight;
  if (chatSeeing(chatNode)) { const t = Math.max(0, ...mine.filter(m => m.from === 'agent').map(m => m.at)); if (t > (chatReads[chatNode] || 0)) { chatReads[chatNode] = t; store.set(chatKey(), JSON.stringify(chatReads)); } }
  chatBar();
}
function chatDraw() { if (!chat) return; chatBar(); if (chatOpen && !chatTimer) chatTimer = setTimeout(chatRender, 120); }   // after draw(): names and proposals may have changed
function chatShow(id) {                    // switch the panel to a node; each keeps its own draft
  if (id !== chatNode) { chatNode = id; chatIn.value = drafts.get(id) || ''; chatList.replaceChildren(); $('chatClear').textContent = 'Clear'; delete $('chatClear').dataset.sure; }
  chatRender(true);
}
function chatStart(id, type = true) {
  if (!chat) return;
  if (id === CG.ARRANGE_CHAT && !reorg) return reorgStart(type);
  if (reorg && id && id !== CG.ARRANGE_CHAT) setView('default');   // another chat: the preview is left
  if (reorg) id = CG.ARRANGE_CHAT;
  chatOpen = true; $('chat').hidden = false; stage.classList.add('chatting'); if (narrow()) $('side').classList.add('shut'); chatShow(id);
  if (type && matchMedia('(pointer:fine)').matches) (chatItem(id) ? chatIn : $('chatClose')).focus({ preventScroll: true });
}
function chatHide() { chatOpen = false; $('chat').hidden = true; stage.classList.remove('chatting'); chatBar(); }
function chatClose() { chatHide(); if (reorg) setView('default'); }
function chatSide() {                      // after side(): follow the selection, and offer the chat in the form
  $('side').querySelector('.chatrow')?.remove(); if (!chat || reorg) return; const x = chatItem(sel), h = $('side').querySelector('h2');
  if (x && h && (/^(Function|Type)$/.test(h.textContent) || x.kind === 'class' && h.textContent === boxTitle(x))) (h.nextElementSibling?.matches('.sub') ? h.nextElementSibling : h).after(el('div', { class: 'acts chatrow' }, btn('Agent Chat', () => chatStart(x.id))));
  if (sel !== chatSel) { chatSel = sel; if (chatOpen && x) { chatShow(x.id); if (narrow()) $('side').classList.add('shut'); } }
}
async function chatSend() {
  const id = chatNode, text = chatIn.value, on = reorg && id === CG.ARRANGE_CHAT ? CG.aboutLine([draft.graph, g], [...about]) : ''; if (!text.trim() || chatSending) return; chatSending = true; $('chatSend').disabled = true;
  try {                                    // the server has to know the node, so save first, waiting out a save already under way
    for (let i = 0; busy && i < 100; i++) await new Promise(r => setTimeout(r, 50));
    if (!await settle() || busy) throw new Error('your last change isn’t saved yet');
    const r = await post('/chat/send', { node: id, text: on ? `${text}\n\n${on}` : text }); if (!r.ok) throw new Error(r.body.error); if (on) reorgPick(null);
    if (drafts.get(id) === text) drafts.delete(id); if (chatNode === id && chatIn.value === text) chatIn.value = ''; chatList.scrollTop = chatList.scrollHeight;
  } catch (e) { toast(`Not sent: ${e instanceof TypeError ? 'the editor can’t be reached' : e.message}`); }
  chatSending = false; $('chatSend').disabled = false;
}
async function chatPost(url, o) { try { const r = await post(url, o); if (!r.ok) throw new Error(r.body.error); } catch { toast('The chat couldn’t be updated'); } }
function chatOutcome(proposal, outcome) { if (chat?.messages.some(m => m.proposal === proposal)) chatPost('/chat/outcome', { proposal, outcome }); }
$('chatBtn').onclick = () => { const id = chatItem(sel)?.id || unread().at(-1)?.node || null; chatStart(id); };
$('chatClose').onclick = () => { chatClose(); stage.focus({ preventScroll: true }); };
$('chatClear').onclick = e => { const b = e.target; if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Really clear?'; return; } delete b.dataset.sure; b.textContent = 'Clear'; chatPost('/chat/clear', { node: chatNode }); chatIn.focus(); };
$('chatClear').onblur = e => { delete e.target.dataset.sure; e.target.textContent = 'Clear'; };
$('chatCopy').onclick = e => copy(e.target, $('chatSay').textContent);
let chatEnd = true, chatBox = ''; const chatDims = () => `${chatList.clientWidth} ${chatList.clientHeight}`;   // a resize keeps the newest in view
chatList.onscroll = () => { const end = chatList.scrollHeight - chatList.scrollTop - chatList.clientHeight < 12; if (end || chatDims() === chatBox) chatEnd = end; };   // a resize can't unstick it
new ResizeObserver(() => { chatBox = chatDims(); if (chatEnd) chatList.scrollTop = chatList.scrollHeight; }).observe(chatList);
chatIn.oninput = () => drafts.set(chatNode, chatIn.value);
chatIn.onkeydown = e => { if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return; e.preventDefault(); chatSend(); };
$('chatForm').onsubmit = e => { e.preventDefault(); chatSend(); };
$('chat').addEventListener('keydown', e => { if (e.key !== 'Escape' || e.isComposing) return; e.preventDefault(); e.stopPropagation(); $('chatClose').click(); });
document.addEventListener('visibilitychange', () => { if (chatOpen) chatRender(); });
document.addEventListener('close', () => { if (chatOpen) chatRender(); }, true);   // a dialog was in the way

// ---------- agent reorganization ----------
// The canvas shows the draft arrangement, read-only; the chat beside it refines it round by round.
function reorgStart(type = true) {
  if (!chat) return; if ($('fn').open) $('fn').close(); cmpWith = 'proposals'; planOpen = false; only(null); rounds = 0; drafted = null;
  setView('compare', true, true); chatStart(CG.ARRANGE_CHAT, type); fit();
}
function roundNote(m) {                    // one answer that changed the draft: its number, where it stands and what it did
  const waiting = g.proposals.some(p => p.id === m.proposal), lines = waiting ? CG.roundLines(g, m.proposal) : [];
  const stands = waiting ? 'In the draft' : { accepted: 'Accepted', rejected: 'Rejected', applied: 'Applied' }[m.outcome] || 'No longer waiting';
  return el('div', { class: 'round' }, el('small', { class: 'outcome ' + (waiting ? '' : m.outcome), textContent: `Round ${CG.roundOf(chat.messages, m)}: ${stands}` }),
    lines.length ? el('details', {}, el('summary', { textContent: 'What changed' }), el('ul', {}, lines.map(t => el('li', { textContent: t })))) : null);
}
function reorgPick(id, add) {              // what the next message is about
  if (!id) about.clear(); else if (add) about.delete(id) || about.add(id); else about = new Set([id]);
  for (const d of [...onBoxes.values(), ...onCards.values()]) d.classList.toggle('sel', isSel(d.dataset.id || d.dataset.box));
  drawWires(); reorgBar();
}
function reorgBar() {                      // the toolbar button, the bar over the messages and the “About” chip
  $('stage').classList.toggle('reorg', reorg);
  const b = $('reorgBtn'), waiting = g.proposals.filter(CG.isArrangement).length, s = n => n === 1 ? '' : 's';
  if (b) { b.replaceChildren('Agent Reorganization', ...(waiting ? [el('span', { class: 'count', textContent: waiting, 'aria-hidden': 'true' })] : [])); b.setAttribute('aria-pressed', String(reorg)); b.setAttribute('aria-label', waiting ? `Agent Reorganization, ${waiting} round${s(waiting)} waiting` : 'Agent Reorganization'); }
  const on = reorg && !!draft, n = on ? draft.proposals.length : 0, broken = on ? draft.errors.length : 0;
  $('reorg').hidden = !on; const named = on && about.size ? CG.aboutLine([draft.graph, g], [...about]) : ''; $('reorgAbout').hidden = !named; $('reorgAbout').firstElementChild.textContent = named.replace(/ \(id [^)]*\)/g, '');
  if (!on) return;
  const sum = (n ? `${n} round${s(n)} waiting: ${CG.draftSummary(g, draft)}.` : 'No draft yet. This is the view as it is.') + (broken ? ` ${broken} round${s(broken)} can’t be applied now.` : '');
  if ($('reorgSum').textContent !== sum) $('reorgSum').textContent = sum;   // said aloud only when it changes
  $('reorgBeforeBtn').setAttribute('aria-pressed', String(reorgBefore)); $('reorgDraftBtn').setAttribute('aria-pressed', String(!reorgBefore));
  for (const id of ['reorgBeforeBtn', 'reorgDraftBtn', 'reorgAccept']) $(id).disabled = !n;
  for (const id of ['reorgUndo', 'reorgDiscard']) $(id).disabled = !n && !broken;
}
function reorgFocus() { if ($('chat').contains(document.activeElement) && !document.activeElement.disabled) return; (matchMedia('(pointer:fine)').matches ? chatIn : $('chatClose')).focus({ preventScroll: true }); }
function reorgAccept() {                   // every round at once, as one step of Undo
  const { graph, ids } = CG.acceptDraft(g); if (!ids.length) return; g = graph; reorgBefore = false; commit(); reprops(); ids.forEach(id => chatOutcome(id, 'accepted')); toast('Layout accepted. Undo takes it back'); reorgFocus();
}
function reorgUndo() { const last = g.proposals.filter(CG.isArrangement).at(-1); if (!last) return; reject(last.id); reorgFocus(); }
function reorgDiscard() {
  const ids = g.proposals.filter(CG.isArrangement).map(p => p.id); if (!ids.length) return;
  g.proposals = g.proposals.filter(p => !ids.includes(p.id)); commit(); reprops(); ids.forEach(id => chatOutcome(id, 'rejected')); toast('Draft discarded. Undo brings it back'); reorgFocus();
}
$('reorgAccept').onclick = reorgAccept; $('reorgUndo').onclick = reorgUndo; $('reorgDiscard').onclick = reorgDiscard;
$('reorgBeforeBtn').onclick = () => { reorgBefore = true; draw(); }; $('reorgDraftBtn').onclick = () => { reorgBefore = false; draw(); };
$('reorgAbout').lastElementChild.onclick = () => { reorgPick(null); chatIn.focus(); };

// Zoomed out so far that titles can’t be read, the draft is drawn as a map: filled boxes, names at a fixed size
// on their own layer, and lines between the top-level groups only.
const OVERVIEW = 11 / 15;                  // below this a box’s 15px title is under 11px on screen
const overviewing = () => reorg && view.k < OVERVIEW;
let mapOf = null, mapped = null;           // what the map needs from the scene, worked out once per scene
const measure = document.createElement('canvas').getContext('2d'), widths = new Map();
function textWidth(s, size) {
  const key = size + s; let w = widths.get(key);
  if (w === undefined) { measure.font = `700 ${size}px Geist,system-ui,sans-serif`; widths.set(key, w = measure.measureText(s).width); }
  return w;
}
function mapData() {
  if (mapOf === scene) return mapped; mapOf = scene;
  const to = cmp.to, boxes = CG.overviewBoxes(to, scene.boxes.filter(b => b.id));
  const colour = new Map(to.boxes.filter(b => b.color).map(b => [b.id, b.color[0] === '#' ? b.color : `var(--box-${b.color})`]));
  return mapped = { boxes, at: new Map(boxes.map(b => [b.id, b])), colour, links: CG.layoutOf(to).links };
}
function overviewBox(d, id) {              // how a box is filled on the map: its depth and the group’s own colour
  const m = mapData(), b = m.at.get(id); if (!b) return;
  d.dataset.depth = Math.min(3, b.depth); if (m.colour.has(id)) d.style.setProperty('--own', m.colour.get(id));
}
function overview() {
  const on = overviewing(), layer = $('over');
  $('stage').classList.toggle('overview', on); layer.hidden = !on; if (!on) return;
  const m = mapData(), clear = clearArea(), area = { x0: 4, y0: $('tools').offsetHeight + 14, x1: clear.width - 4, y1: clear.height - 4 };
  $('boxes').style.setProperty('--px', 1 / view.k + 'px');
  const labels = CG.chooseLabels(m.boxes, view, area, textWidth), mid = b => ({ x: (b.x + b.w / 2) * view.k + view.x, y: (b.y + b.h / 2) * view.k + view.y });
  const picked = new Set([...about].map(id => m.at.get(id)?.top).filter(Boolean));
  const lines = CG.groupLines(m.links, picked).map(l => ({ ...l, p: m.at.has(l.a) && mid(m.at.get(l.a)), q: m.at.has(l.b) && mid(m.at.get(l.b)) })).filter(l => l.p && l.q);
  $('overLines').replaceChildren(...lines.sort((a, b) => a.hot - b.hot).map(l => S('line', { x1: l.p.x, y1: l.p.y, x2: l.q.x, y2: l.q.y, class: l.hot ? 'hot' : picked.size ? 'dim' : '' }, { strokeWidth: l.width + 'px' })));
  const taken = [...labels], counts = lines.filter(l => l.hot).reverse().flatMap(l => {
    const text = String(l.count), at = CG.spotOnLine(l.p, l.q, textWidth(text, 12) + 12, 18, taken);
    return at ? [el('div', { class: 'num', style: `left:${at.x}px;top:${at.y}px;width:${at.w}px`, textContent: text })] : [];
  });
  $('overNames').replaceChildren(...counts, ...labels.map(l => {
    const d = el('div', { class: `lbl${l.depth ? '' : ' top'}${isSel(l.id) ? ' sel' : ''}`, style: `left:${l.x}px;top:${l.y}px;width:${l.w}px;height:${l.h}px;font-size:${l.size}px;line-height:${l.h - 3}px`, title: l.full, textContent: l.text, 'data-box': l.id });
    if (m.colour.has(l.id)) d.style.setProperty('--own', m.colour.get(l.id));
    return d;
  }));
}
// A new round, or Before and Draft, fits again unless the person has moved the view since the last Fit.
function refit() {
  const now = reorg && draft ? `${reorgBefore} ${draft.proposals.map(p => p.id)}` : null, was = drafted; drafted = now;
  if (was !== null && now !== null && was !== now && fitted === viewAt()) fit();
}

// ---------- rebuild ----------
// The person plans a rebuild: the graph as it was is kept, every connection that changed is drawn faded next to the
// new one, and an agent is asked to change the code for those edits only. changes.js says what differs.
let plan = null, planOn = false, planOpen = false, planNote = '', planBusy = false, picked = false, shown = g, handleKey = '';
const NO_GHOSTS = ['compare', 'type', 'deps'], planKey = () => 'codegraph:rebuild:' + g.uuid, readKey = () => 'codegraph:rebuildread:' + g.uuid;

// ----- state -----
function planTake(r, quiet) {              // r: the rebuild as the server or the browser stores it, or null
  const was = plan, same = r && was?.id === r.id;
  if (!r) plan = null;
  else {
    const baseText = r.base ? JSON.stringify(r.base) : '', sentText = r.sent?.target ? JSON.stringify(r.sent.target) : '';
    const base = baseText && (was?.baseText === baseText ? was.base : CG.normalize(r.base));
    plan = {
      id: r.id, state: r.state, sent: r.sent, last: r.last, baseText, base, sentText,
      ix: base ? (was?.base === base ? was.ix : CG.changeBase(base)) : null,
      since: sentText ? (was?.sentText === sentText ? was.since : CG.changeBase(CG.normalize(r.sent.target))) : null, ch: null, after: 0
    };
    if (!same) { planNote = ''; planDisarm(); if (!narrow()) planOpen = true; }
    if (same && was.state === 'sent' && r.state !== 'sent' && r.last) toast('The rebuild is done');
  }
  if (!plan) { planOpen = false; if (cmpWith === 'plan') cmpWith = 'proposals'; }
  if (quiet) return;
  if (!was && !plan) return planBar();
  draw();
  if (!$('side').contains(document.activeElement) || $('side').contains(planBox)) side();
}
function planSync() {                      // before every scene: what differs from the graph the rebuild started from
  if (!plan) return;
  plan.ch = plan.ix ? CG.changes(plan.ix, g) : null;
  plan.after = plan.since ? CG.changes(plan.since, g).count : 0;
}
function mkScene(loose) {                  // the one place that adds what was removed to a view; `loose` is what is being dragged in a tab
  const ch = NO_GHOSTS.includes(vname) ? null : plan?.ch;
  let h = ch ? CG.withGhosts(g, ch) : g;
  shown = vname === 'compare' && cmp ? cmp.union : h;
  // Data flow and Focus pick their cards by the arrows, so they are shown the old ones too.
  if ((vname === 'flow' || vname === 'focus') && ch?.ghosts.arrows.length) h = { ...h, edges: [...g.edges, ...ch.ghosts.arrows.map(a => ({ ...a.e, id: a.id }))] };
  const near = vname === 'focus' ? ch?.ghosts.calls.map(c => [c.to, c.from]) : undefined;   // old calls: their ends need cards
  const s = CG.scene(h, vname, { loose, near, focus: focusId, toggled, folds: vname === 'compare' ? null : folds(), union: cmp?.union, marks: cmp?.marks });
  const filtered = () => vname === 'default' ? CG.filterScene(h, s, filterOf()) : s;   // last, so what a rebuild added is filtered too
  if (!ch) return filtered();
  // A removed function still lists its calls, and those arrows were added: only the faded wires below are wanted.
  const gone = new Set(ch.ghosts.nodes.map(n => n.id));
  s.wires = s.wires.filter(w => !String(w.id).startsWith('old:') && !(w.kind === 'call' && gone.has(w.arrow ? w.ends[0] : w.ends[1])));
  CG.markScene(s, ch); s.wires.unshift(...CG.ghostWires(s, vname, ch, plan.base));
  return filtered();
}
function planDrawn() {                     // after draw(): the button, the panel and a selection that may be gone
  planBar();
  if (sel && plan && !find(sel)) { sel = null; side(); } else planRender();
}

// ----- ghosts: what the rebuild removed or replaced -----
function ghostAt(id) {
  const items = plan?.ch?.items; if (!items) return null;
  const item = items.find(i => i.oldId === id) || items.find(i => i.id === id && i.mark === 'removed');
  return item ? { ghost: true, id, item } : null;
}
const bare = id => String(id).replace(/^old:/, '');
function removedEnd(item) {                // a connection that went because its function did: that function's item
  if (!item.minor || !item.oldId) return null;
  const id = bare(item.oldId), m = /^call:([^:]+):[^:]+:(.+)$/.exec(id), e = !m && plan.base.edges.find(x => x.id === id);
  const ends = m ? [m[1], m[2]] : e ? [e.from.node, e.to.node] : [];
  return plan.ch.items.find(i => i.mark === 'removed' && i.kind === 'function' && ends.includes(i.id)) || null;
}
function putBack(item) {
  if (!plan?.ix) return;
  if (!CG.putBack(g, plan.ix, removedEnd(item) || item)) return toast('That can’t be put back on its own. Put back what it connects to first');
  lastTag = null; commit();
  if (sel && !find(sel)) sel = null;
  side();
}
function ghostForm(x) {
  const i = x.item, whole = removedEnd(i), call = i.kind === 'call', link = call || i.kind === 'arrow';
  const n = i.kind === 'function' && nodeOf(plan.base, i.id), t = i.kind === 'type' && plan.base.types.find(q => q.id === i.id);
  const title = !link ? `Removed ${i.kind === 'class' ? 'class box' : i.kind === 'module' ? 'module box' : i.kind}` : i.mark === 'moved' ? `Old ${call ? 'call' : 'data arrow'}` : `Removed ${call ? 'call' : 'data arrow'}`;
  return [
    el('h2', { textContent: title }),
    el('p', { class: 'mono', textContent: i.name }),
    n && n.methods.map(m => el('p', { class: 'sub mono', textContent: `(${CG.sigText(plan.base, n, m)}) in ${fileOf(plan.base, n, m)}` })),
    (n || t)?.description && el('p', { class: 'sub', textContent: (n || t).description }),
    i.mark === 'moved' && el('p', { class: 'sub', textContent: `Reconnected. It was ${i.was} before; the new connection is drawn in green.` }),
    whole && el('p', { class: 'sub', textContent: `It went with ${whole.name}, which was removed.` }),
    !whole && el('p', { class: 'sub', textContent: 'Part of this rebuild. It can’t be moved or wired until it’s put back.' }),
    el('div', { class: 'acts' }, btn(whole ? `Put back ${whole.name}` : 'Put it back', () => putBack(i), 'go'))
  ];
}

// ----- planning actions -----
async function planSettle() {              // the server reads graph.json, so it has to be saved first
  for (let i = 0; busy && i < 100; i++) await new Promise(r => setTimeout(r, 50));
  return await settle() && !busy;
}
async function planPost(url, body = {}) {
  if (planBusy) return false;
  planBusy = true; planRender(); let ok = false;
  try {
    if (!await planSettle()) throw new Error('Your last change isn’t saved yet');
    const r = await post(url, body);
    if (!r.ok) throw new Error(r.body.error);
    ok = true; planBusy = false; planTake(r.body.rebuild);
  } catch (e) { toast(e instanceof TypeError ? 'The editor can’t be reached' : e.message); planFetch(); }
  planBusy = false; planRender(); return ok;
}
async function planFetch() {
  try { const r = await fetch('/rebuild'); if (r.status === 404) { planOn = false; planTake(null); return planBar(); } if (!r.ok) return; const b = await r.json(); planOn = true; planTake(b.rebuild); planBar(); } catch { /* the next event asks again */ }
}
function planListen(es) { es.addEventListener('rebuild', planFetch); es.addEventListener('open', planFetch); planFetch(); }
function planLoad(quiet) {                 // without the editor process a rebuild lives in this browser
  if (mode === 'disk' || !planOn) return;
  let r = null; try { r = JSON.parse(store.get(planKey())); if (r && !r.base) r = null; } catch { /* unreadable: no rebuild */ }
  plan = null; planOpen = false;
  planTake(r, quiet);
}
async function planStart() {
  if (mode === 'disk') return planPost('/rebuild/start');
  const { proposals, baseline, ...base } = CG.pack(g), r = { id: 'r_' + CG.uid(''), state: 'planning', started: Date.now(), base };
  if (!store.set(planKey(), JSON.stringify(r))) return toast('This browser has no room to keep the rebuild');
  if (!pid) save();                        // the example is kept from here on, so the rebuild survives a reload
  planTake(r); return true;
}
async function planEnd() {
  if (mode === 'disk') return planPost('/rebuild/end');
  try { localStorage.removeItem(planKey()); } catch { /* storage is blocked, so nothing was kept */ }
  planTake(null);
}
function planDiscard() {                   // one undo step back to the graph the rebuild started from, then stop
  if (!planBin.dataset.sure) { planBin.dataset.sure = 1; planBin.textContent = 'Really discard?'; return; }
  planDisarm();
  const h = CG.normalize(clone(plan.base)), status = new Map(g.nodes.flatMap(n => n.methods.map(m => [n.id + '/' + m.id, m.status])));
  for (const n of h.nodes) for (const m of n.methods) m.status = status.get(n.id + '/' + m.id) ?? m.status;
  const tags = new Map([...g.nodes, ...g.types, ...g.boxes].map(i => [i.id, i.tags])); for (const i of [...h.nodes, ...h.types, ...h.boxes]) if (tags.has(i.id)) setTags(i, tags.get(i.id));   // tags aren't part of the plan either
  Object.assign(h, { uuid: g.uuid, proposals: g.proposals, baseline: g.baseline }); if (g.views) h.views = g.views; else delete h.views;   // arranging a tab is not part of the plan
  g = h; lastTag = null; only(null); commit(); planEnd(); toast('Changes discarded. Undo brings them back');
}
function planText() { return CG.changeText(plan.base, g, { id: plan.id, note: planNote }); }

// ----- the button and the panel -----
function planBar() {
  const b = $('planBtn'); b.hidden = !planOn; if (!planOn) return;
  const state = plan?.state, unread = state === 'done' && store.get(readKey()) !== plan.id;
  b.textContent = state === 'planning' ? `Rebuild · ${plan.ch?.count ?? 0}` : state === 'sent' ? 'Rebuilding…' : state === 'done' ? 'Rebuilt' : 'Plan rebuild';
  b.dataset.state = state || ''; b.classList.toggle('unread', unread);
  b.title = state === 'planning' ? `Planning a rebuild, ${plan.ch?.count ?? 0} changes` : state === 'sent' ? 'An agent has the rebuild' : state === 'done' ? 'The rebuild is done' : 'Edit the graph, then have an agent change the code for those edits only';
}
async function planClick() {
  if (!plan && !await planStart()) return;
  if (reorg) setView('default');
  if (narrow() && chatOpen) chatClose();
  planOpen = true; hits = new Set(); setTool('select'); if (sideFolded && !narrow()) foldSide(false); select(null, 'force');
}
function planPick(item) {                  // centre a change and ring it; the panel stays
  const ids = [item.id, item.oldId].filter(Boolean);
  if (NO_GHOSTS.includes(vname) && vname !== 'compare') setView('default', true);
  only(null);
  if (!ids.some(id => center(id))) { setView('default', true); ids.some(id => center(id)); }
  hits = new Set(ids); picked = true; drawItems(); drawWires(); side();
}
const planAgent = () => {                  // what the agent is doing with a sent rebuild
  const m = chat?.messages.find(m => m.id === plan.sent.message), a = chat?.agent, who = a?.name || 'An agent';
  if (m?.state === 'answered') return ['answered', 'The agent answered. Open the chat to read it.'];
  if (a?.state === 'working' || m?.state === 'taken') return ['working', `${who} is working on it…`];
  if (!a || a.state === 'none') return ['none', 'No agent attached'];
  return ['listening', 'Waiting for the agent'];
};
const GROUPS = [['added', 'New'], ['changed', 'Changed'], ['moved', 'Reconnected'], ['removed', 'Removed']];
const changeRows = () => {
  const items = plan.ch?.items.filter(i => !i.minor) || [];
  if (!items.length) return el('p', { class: 'none', textContent: 'No changes yet.' });
  return GROUPS.map(([mark, title]) => {
    const list = items.filter(i => i.mark === mark); if (!list.length) return null;
    return [el('h4', { textContent: `${title} (${list.length})` }), el('ul', { class: 'changes ' + mark }, list.slice(0, 200).map(i => el('li', {},
      el('button', { class: 'pick', 'data-k': i.key, onclick: () => planPick(i) }, el('span', { textContent: i.name }), i.was ? el('small', { textContent: `was ${i.was}` }) : i.what?.length ? el('small', { textContent: i.what.join(', ') }) : i.kind === 'function' ? null : el('small', { textContent: i.kind === 'arrow' ? 'data arrow' : i.kind })),
      plan.state === 'planning' && el('button', { class: 'back', textContent: 'Undo', title: 'Undo this change', 'aria-label': 'Undo this change', 'data-k': 'back ' + i.key, onclick: () => putBack(i) }))))];
  });
};
const act2 = (text, onclick, cls, key, disabled) => el('button', { textContent: text, onclick, class: cls, 'data-k': key, disabled: !!disabled });
function planBody() {
  if (plan.state === 'done') {
    const l = plan.last || {}, list = (title, x) => x?.length ? [el('h4', { textContent: title }), el('ul', { class: 'plain' }, x.map(t => el('li', { textContent: typeof t === 'string' ? t : t.name || JSON.stringify(t) })))] : null;
    return [el('p', { class: 'sub', textContent: `Done${l.agent ? ` by ${l.agent}` : ''}${l.at ? ` at ${clockTime(l.at)}` : ''}.` }),
      el('p', { class: 'summary', textContent: l.summary || 'The code has been changed.' }),
      list('Changed outside the plan', l.outside), list('Not done as planned', l.left),
      (l.outside?.length || l.left?.length) && l.reason ? [el('h4', { textContent: 'Why' }), el('p', { class: 'summary', textContent: l.reason })] : null,
      el('div', { class: 'acts' }, act2('Close', planEnd, 'go', 'close', planBusy))];
  }
  if (plan.state === 'sent') {
    const [state, line] = planAgent(), n = plan.sent.count;
    return [el('p', { class: 'sub', textContent: `Sent at ${clockTime(plan.sent.at)}: ${n} change${n === 1 ? '' : 's'}.` }),
      el('p', { class: 'agent', textContent: line, 'data-state': state }),
      state === 'none' && [el('p', { class: 'sub', textContent: 'Say this to an agent session you have open in this project:' }), el('div', { class: 'say' }, el('q', { textContent: 'Do the Code Graph rebuild' }), act2('Copy', e => copy(e.target, 'Do the Code Graph rebuild'), 'add', 'say'))],
      plan.after > 0 && el('p', { class: 'later', textContent: `${plan.after} change${plan.after === 1 ? '' : 's'} since you submitted ${plan.after === 1 ? 'isn’t' : 'aren’t'} part of it.` }),
      el('div', { class: 'acts' }, chat && act2('Open chat', () => chatStart(':rebuild'), 'add', 'chat'), act2('Take it back', () => planPost('/rebuild/withdraw'), 'add', 'withdraw', planBusy)),
      changeRows()];
  }
  const l = plan.last;
  return [el('p', { class: 'sub', textContent: 'Edit the graph as usual. Old connections stay faded until the code is rebuilt.' }),
    l && el('p', { class: 'sub', textContent: `Last rebuild: ${l.summary || 'done'}` }),
    changeRows()];
}
function planFoot() {                      // under the note: what can be done with the plan
  if (plan.state !== 'planning') return [];
  const none = !plan.ch?.count, disk = mode === 'disk';
  return [el('div', { class: 'acts' }, disk && act2('Submit to agent', () => planPost('/rebuild/submit', { note: planNote.trim() }), 'go', 'submit', none || planBusy),
      act2('Copy for an agent', e => copy(e.target, planText()), disk ? 'add' : 'go', 'copy', none)),
    el('div', { class: 'acts' }, vname === 'compare' ? act2('Back to the graph', () => setView('default'), 'add', 'only') : act2('Show only the changes', () => { cmpWith = 'plan'; setView('compare'); }, 'add', 'only', none),
      act2('Stop planning, keep edits', planEnd, 'add', 'stop', planBusy))];
}
const clockTime = at => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
// The panel keeps one note field for as long as it is shown, so redrawing the lists never takes focus from it.
const planIn = el('textarea', { id: 'planNote', rows: 3, maxLength: 4000, placeholder: 'Optional' }), planTop = el('div'), planLow = el('div'), planLabel = el('label', { class: 'f' }, 'Anything the agent should know', planIn);
// Discard asks twice, so it is one button that stays put rather than part of what is redrawn.
const planBin = el('button', { textContent: 'Discard changes', class: 'add danger', onclick: planDiscard }), planBinRow = el('div', { class: 'acts' }, planBin);
function planDisarm() { delete planBin.dataset.sure; planBin.textContent = 'Discard changes'; }
planBin.onblur = planDisarm;
const planBox = el('div', { id: 'plan' }, el('h2', { textContent: 'Rebuild' }), planTop, planLabel, planLow, planBinRow);
planIn.oninput = () => { planNote = planIn.value; };
const planShowing = x => !x && planOpen && !!plan && (vname !== 'compare' || cmpWith === 'plan');
function planRender() {
  if (!plan || !planBox.isConnected) return;
  const had = planBox.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  planTop.replaceChildren(...[planBody()].flat(9).filter(Boolean));
  planLow.replaceChildren(...[planFoot()].flat(9).filter(Boolean));
  planLabel.hidden = planBinRow.hidden = plan.state !== 'planning'; planBin.disabled = planBusy; if (planIn.value !== planNote) planIn.value = planNote;
  if (had) planBox.querySelector(`[data-k="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
  if (plan.state === 'done' && !$('side').classList.contains('shut') && (narrow() || !sideFolded)) { store.set(readKey(), plan.id); $('planBtn').classList.remove('unread'); }
}
$('planBtn').onclick = planClick;

// ----- reconnecting a selected wire by the handle at either end -----
const handles = ['a', 'b'].map(end => el('div', { class: 'handle', 'data-end': end, hidden: true })); $('handles').append(...handles);
const curveAt = ([a, b, c, d], t) => { const u = 1 - t, A = u * u * u, B = 3 * u * u * t, C = 3 * u * t * t, D = t * t * t; return { x: A * a.x + B * b.x + C * c.x + D * d.x, y: A * a.y + B * b.y + C * c.y + D * d.y }; };
const selectedWire = () => sel && vname !== 'compare' && scene.wires.find(w => w.id === sel && !w.ghost) || null;
function placeHandles() {                  // a little way along the curve from each end, clear of the ports
  const w = !(act?.kind === 'rewire' && act.moved) && selectedWire(), key = w ? [w.id, w.a.x, w.a.y, w.b.x, w.b.y, view.k].join() : '';
  if (key === handleKey) return; handleKey = key;
  if (!w) return handles.forEach(h => { h.hidden = true; });
  const pts = CG.curvePts(w.a, w.b), far = 24 / view.k;
  const spot = first => { const end = first ? w.a : w.b; let t = 0, p = end; while (t < .4 && Math.hypot(p.x - end.x, p.y - end.y) < far) { t += .02; p = curveAt(pts, first ? t : 1 - t); } return p; };
  let p = spot(true), q = spot(false);
  const gap = Math.hypot(q.x - p.x, q.y - p.y);
  if (gap < far) {                         // a short wire: the two would cover each other, so they are spread about its middle
    const mid = curveAt(pts, .5), ux = gap > 1e-6 ? (q.x - p.x) / gap : 1, uy = gap > 1e-6 ? (q.y - p.y) / gap : 0;
    p = { x: mid.x - ux * far / 2, y: mid.y - uy * far / 2 }; q = { x: mid.x + ux * far / 2, y: mid.y + uy * far / 2 };
  }
  handles.forEach((h, i) => {
    const at = i ? q : p;
    h.hidden = false; h.style.left = at.x + 'px'; h.style.top = at.y + 'px'; h.style.transform = `translate(-50%,-50%) scale(${1 / view.k})`;
    h.title = w.kind === 'call' ? (i ? 'Drag to change which function calls it' : 'Drag to change which function is called') : (i ? 'Drag to change where the data goes' : 'Drag to change where the data comes from');
  });
}
function rewireGrab(a) {                   // the first move: a loose wire from the end that stays
  const w = scene.wires.find(w => w.id === a.id); if (!w) return;
  if (w.kind === 'call') {
    const [, caller, method, callee] = a.id.split(':');
    wire = a.end === 'a' ? { ref: { node: caller, calls: method, fn: false, out: false }, p: w.b, out: false, fn: true } : { ref: { node: callee, fn: true, out: true }, p: w.a, out: true, fn: true };
  } else {
    const e = g.edges.find(x => x.id === a.id); if (!e) return;
    wire = a.end === 'a' ? { ref: { ...e.to, fn: false, out: false }, p: w.b, out: false, fn: false } : { ref: { ...e.from, fn: false, out: true }, p: w.a, out: true, fn: false };
    wire.g = { ...g, edges: g.edges.filter(x => x !== e) };     // ports are judged as if the old arrow were gone
  }
  a.wire = wire; markPorts(); drawWires();
}
function rewireMove(a, e, p) {
  if (!wire) return;
  wire.at = p; repaint();
  document.querySelectorAll('.aim').forEach(d => d.classList.remove('aim'));
  const o = portAt(e), card = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('#nodes .node');
  if (a.id.startsWith('call:')) { if (card && !card.classList.contains('ghost') && nodeOf(g, card.dataset.id)) card.classList.add('aim'); } else if (o && !o.classList.contains('no')) o.classList.add('aim');
}
function rewireStop() { wire = null; markPorts(); document.querySelectorAll('.node.aim').forEach(d => d.classList.remove('aim')); drawWires(); }
function rewireDrop(a, e) {
  const w = a.wire, at = document.elementFromPoint(e.clientX, e.clientY);
  rewireStop();
  if (!w || !at || !stage.contains(at) || at.closest('#tools,#zoom,#key,#chat,#filter,#toast')) return;   // let go off the canvas: nothing changes
  const card = at.closest('#nodes .node'), port = at.closest('.port');
  if (card?.classList.contains('ghost')) return toast('That was removed. Put it back first');
  if (a.id.startsWith('call:')) return card ? rewireCall(a, card, e) : unwire(a.id);
  if (!card && !port) return unwire(a.id);
  const old = g.edges.find(x => x.id === a.id); if (!old) return;
  if (!port) { const c = cards.get(card.dataset.key); return c?.geo?.folded ? shutHint(c) : toast(`Drop it on ${a.end === 'a' ? 'an output' : 'an input'}`); }
  const r = refOf(port), end = a.end === 'a' ? old.from : old.to;
  if (r.node === end.node && r.port === end.port) return;
  const from = a.end === 'a' ? r : old.from, to = a.end === 'a' ? old.to : r;
  const no = r.out !== (a.end === 'a') || r.fn || r.calls ? `Drop it on ${a.end === 'a' ? 'an output' : 'an input'}` : CG.canConnect(w.g, from, to, env);
  if (no) return toast(no);
  const made = { id: CG.uid('e_'), from: { node: from.node, port: from.port }, to: { node: to.node, port: to.port } };
  g.edges = g.edges.filter(x => x !== old && !(x.to.node === made.to.node && x.to.port === made.to.port)); g.edges.push(made);
  rewired(made.id);
}
function rewireCall(a, card, e) {
  const [, caller, method, callee] = a.id.split(':'), n = nodeOf(g, card.dataset.id);
  if (!n) return toast('A call goes between two functions');
  if (a.end === 'a') {                     // another function is called
    if (n.id === callee) return;
    if (n.id === caller) return toast('That would make it call itself');
    const no = CG.recall(g, caller, method, callee, n.id);
    return no ? toast(no) : rewired(`call:${caller}:${method}:${n.id}`);
  }
  if (n.id === callee) return toast('That would make it call itself');
  const rows = [...card.querySelectorAll('.port.calls')], off = d => { const r = d.getBoundingClientRect(); return Math.abs(e.clientY - (r.top + r.height / 2)); };
  const row = rows.sort((x, y) => off(x) - off(y))[0], m = n.methods.find(m => m.id === row?.dataset.calls) || (n.id === caller && n.methods.find(m => m.id === method)) || n.methods[0];
  if (n.id === caller && m.id === method) return;
  if (m.calls.some(c => c.node === callee)) return toast('That call is already listed');
  CG.OPS.remove_call(g, { function: caller, method, call: callee });
  m.calls.push({ node: callee });
  rewired(`call:${n.id}:${m.id}:${callee}`);
}
function unwire(id) {
  if (id.startsWith('call:')) { const [, caller, method, callee] = id.split(':'); CG.OPS.remove_call(g, { function: caller, method, call: callee }); }
  else g.edges = g.edges.filter(x => x.id !== id);
  only(null); lastTag = null; commit(); side(); toast('Disconnected. Undo puts it back');
}
function rewired(id) { only(id); lastTag = null; commit(); side(); }

addEventListener('pagehide', () => { if (dirty) flush(); });
boot();
}
