// Arranging the Default view: the caller says which things belong together, and the positions are worked
// out here. Membership in that view is geometry, so nothing may move in a way the code would see.
(CG => {
  const { NODE_W, TYPE_W, anchorOf, shownH, typeH, reparent, clone, layers, BOX_COLORS, newBox, uid, packRows } = CG;
  const list = v => Array.isArray(v) ? v : [];
  const PAD = 30, HEADING = 50, GAP = 30, TOP_GAP = 80, SHAPE = 1.6;

  // ---------- finding things ----------
  const isType = i => CG.isType(i);
  const isFunction = i => i.kind === 'function';
  const isGroup = i => i.kind === 'group';
  const holdsGroups = i => i.kind === 'group' || i.kind === 'module';
  const kindName = i => isType(i) ? 'type' : i.kind;

  // the boxes around a container, itself first
  function upward(ix, id, parentOf = b => b.parent) {
    const out = [], seen = new Set();
    while (id && !seen.has(id)) {
      seen.add(id);
      const box = ix.boxes.get(id);
      if (!box) break;
      out.push(box);
      id = parentOf(box);
    }
    return out;
  }

  // the smallest box holding a rectangle's centre: what reparent does for cards, for types too
  function smallestAt(boxes, r) {
    const x = r.x + r.w / 2, y = r.y + r.h / 2;
    let best = null;
    for (const b of boxes) {
      if (x < b.x || x > b.x + b.w || y < b.y || y > b.y + b.h) continue;
      if (!best || b.w * b.h < best.w * best.h) best = b;
    }
    return best ? best.id : null;
  }

  function index(g) {
    const ix = { byId: new Map(), names: new Map(), boxes: new Map(g.boxes.map(b => [b.id, b])), sizes: new Map(), homes: new Map() };
    for (const t of g.types) ix.homes.set(t.id, smallestAt(g.boxes, { x: t.x, y: t.y, w: TYPE_W, h: typeH(t) }));
    for (const item of [...g.nodes, ...g.boxes, ...g.types]) {
      ix.byId.set(item.id, item);
      addName(ix, item.name, item);
      if (!isFunction(item)) continue;
      const cls = upward(ix, item.parent).find(b => b.kind === 'class');
      if (cls) addName(ix, cls.name + '.' + item.name, item);
    }
    return ix;
  }

  function addName(ix, name, item) {
    if (!name) return;
    if (!ix.names.has(name)) ix.names.set(name, []);
    ix.names.get(name).push(item);
  }

  const homeOf = (ix, item) => (isType(item) ? ix.homes.get(item.id) : item.parent) || null;

  function matches(ix, ref) {
    const s = String(ref ?? '');
    return ix.byId.has(s) ? [ix.byId.get(s)] : ix.names.get(s) || [];
  }

  // only so many are written out
  const some = (items, n) => (items.length > n ? [...items.slice(0, n), `and ${items.length - n} more`] : items).join(', ');

  function resolve(ix, ref, fits = () => true, what = 'Nothing') {
    const all = matches(ix, ref), found = all.filter(fits);
    if (found.length === 1) return found[0];
    if (found.length) throw new Error(`“${ref}” matches ${found.length} things; use an id: ${some(found.map(i => `${kindName(i)} ${i.id}`), 10)}`);
    throw new Error(all.length ? `“${ref}” is a ${kindName(all[0])}, not a ${what}` : `${what === 'Nothing' ? 'Nothing' : 'No ' + what} called “${ref}”`);
  }

  // ---------- reading the request ----------
  const isColor = c => BOX_COLORS.includes(c) || /^#[0-9a-f]{6}$/i.test(c);

  // Which groups the entries are about. New ones are made here, so that other entries can name them.
  function readEntries(g, ix, op) {
    const entries = [], seen = new Set(), newNames = new Set();
    for (const q of list(op.groups)) {
      if (!q || typeof q !== 'object') throw new Error('Each of the groups needs a name');
      for (const k of ['members', 'files']) if (q[k] !== undefined && q[k] !== null && !Array.isArray(q[k])) throw new Error(`${k} must be a list`);
      if (q.color && !isColor(q.color)) throw new Error(`“${q.color}” isn’t a colour. Use ${CG.orList(BOX_COLORS)}, or #rrggbb`);
      let box = q.id ? ix.boxes.get(q.id) : null;
      if (q.id && (!box || !isGroup(box))) throw new Error(`There’s no group with the id “${q.id}”`);
      if (!q.id) {
        if (!q.name) throw new Error('Each of the groups needs a name');
        const named = (ix.names.get(q.name) || []).filter(isGroup);
        if (newNames.has(q.name)) throw new Error(`The group “${q.name}” is listed twice`);
        if (named.length > 1) throw new Error(`There are ${named.length} groups called “${q.name}”; give the id: ${some(named.map(b => b.id), 10)}`);
        box = named[0];
      }
      const isNew = !box;
      if (isNew) {
        const free = typeof q.new_id === 'string' && /^[\w-]{1,60}$/.test(q.new_id) && !ix.byId.has(q.new_id);
        box = newBox({ kind: 'group', id: free ? q.new_id : uid('b_'), name: q.name, description: q.description, color: q.color });
        newNames.add(q.name);
        ix.byId.set(box.id, box);
        ix.boxes.set(box.id, box);
        addName(ix, box.name, box);
      }
      if (seen.has(box.id)) throw new Error(`The group “${box.name}” is listed twice`);
      seen.add(box.id);
      entries.push({ q, box, isNew, members: [], counts: new Map() });
    }
    return entries;
  }

  // What each mentioned thing is to go into.
  function readMoves(ix, op, entries, removed) {
    const into = new Map();
    const alive = item => {
      if (removed.has(item.id)) throw new Error(`The group “${item.name}” is to be removed, so it can’t be used`);
      return item;
    };
    for (const e of entries) {
      alive(e.box);
      for (const ref of list(e.q.members)) {
        const item = alive(resolve(ix, ref));
        if (item === e.box) throw new Error(`“${item.name}” can’t be inside itself`);
        const other = into.get(item.id);
        if (other && other !== e.box.id) throw new Error(`“${item.name}” is listed in both “${ix.boxes.get(other).name}” and “${e.box.name}”`);
        into.set(item.id, e.box.id);
        e.members.push(item);
      }
    }
    for (const e of entries) {
      if (!e.q.inside) continue;
      const target = alive(resolve(ix, e.q.inside, holdsGroups, 'group or module'));
      const other = into.get(e.box.id);
      if (other && other !== target.id) throw new Error(`“${e.box.name}” is told to be both in “${ix.boxes.get(other).name}” and in “${target.name}”`);
      into.set(e.box.id, target.id);
    }
    const out = new Set();
    for (const ref of list(op.ungroup)) {
      const item = alive(resolve(ix, ref));
      if (into.has(item.id)) throw new Error(`“${item.name}” is both put in a group and taken out of one`);
      out.add(item.id);
    }
    return { into, out };
  }

  // ---------- files ----------
  const tidyPath = p => String(p ?? '').replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
  const underPath = (file, path) => file === path || file.startsWith(path + '/');

  // the file a thing is listed under
  function fileIn(g, item) {
    if (isFunction(item)) return CG.fileOf(g, item, item.methods[0]);
    if (isType(item)) return CG.typeFile(g, item, item.lang || CG.langOfFile(item.file) || g.language);
    return CG.fileOf(g, item);
  }
  // what goes by its file: functions, types and classes that aren't part of a class
  const filed = (g, ix) => [...g.nodes, ...g.types, ...g.boxes.filter(b => b.kind === 'class')]
    .filter(i => !upward(ix, homeOf(ix, i)).some(b => b.kind === 'class'));

  // `files` takes what is in no group and isn't named otherwise. The longest path that matches a thing wins.
  function readFiles(g, ix, entries, { into, out }, settled) {
    const paths = new Map();
    for (const e of entries) {
      for (const raw of list(e.q.files)) {
        const path = tidyPath(raw), other = paths.get(path);
        if (other && other !== e) throw new Error(`“${raw}” is in the files of both “${other.box.name}” and “${e.box.name}”`);
        paths.set(path, e);
        e.counts.set(path, 0);
      }
    }
    if (!paths.size) return;
    const found = new Map([...paths.keys()].map(p => [p, { all: 0, loose: 0 }]));
    const picked = [];
    for (const item of filed(g, ix)) {
      const file = fileIn(g, item), parts = file.split('/');
      const hits = parts.map((_, k) => parts.slice(0, k + 1).join('/')).filter(p => paths.has(p));   // shortest first
      if (!hits.length) continue;
      const above = upward(ix, settled(item), settled);
      const loose = !above.some(isGroup);
      for (const p of hits) { found.get(p).all++; if (loose) found.get(p).loose++; }
      // what sits in a box that is being moved goes along with it
      if (loose && !into.has(item.id) && !out.has(item.id) && !above.some(b => into.has(b.id))) picked.push({ item, file, path: hits.at(-1) });
    }
    for (const [path, n] of found) {
      if (!n.all) throw new Error(`No function, type or class is in “${path}”`);
      if (!n.loose) throw new Error(`Everything in “${path}” is already in a group. Use members to move things, or remove_groups`);
    }
    picked.sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
    for (const { item, path } of picked) {
      const e = paths.get(path);
      into.set(item.id, e.box.id);
      e.members.push(item);
      e.counts.set(path, e.counts.get(path) + 1);
    }
  }

  // Where everything ends up: dest is the box each thing is to be in, moved the things that change box.
  function plan(g, ix, op) {
    const removed = new Set(list(op.remove_groups).map(ref => resolve(ix, ref, isGroup, 'group').id));
    const existing = [...g.boxes, ...g.nodes, ...g.types];
    const entries = readEntries(g, ix, op);
    const { into, out } = readMoves(ix, op, entries, removed);
    const made = new Map(entries.filter(e => e.isNew).map(e => [e.box.id, e]));

    const surviving = id => {
      while (id && removed.has(id)) id = ix.boxes.get(id).parent;
      return id || null;
    };
    const settled = item => surviving(homeOf(ix, item));
    readFiles(g, ix, entries, { into, out }, settled);
    const outOfGroups = id => {
      while (id && isGroup(ix.boxes.get(id))) id = surviving(ix.boxes.get(id).parent);
      return id;
    };

    // a new group with no `inside` stays in the module its members share, so none of them leaves it
    const holding = childMap([...into.keys()], id => into.get(id));
    const moduleAround = (id, seen) => made.has(id) ? defaultHome(made.get(id), seen)
      : upward(ix, homeOf(ix, ix.byId.get(id))).find(b => b.kind === 'module')?.id || null;
    const defaultHome = (e, seen = new Set()) => {
      const held = holding.get(e.box.id);
      if (!held || seen.has(e.box.id)) return null;
      seen.add(e.box.id);
      const modules = new Set(held.map(id => moduleAround(id, seen)));
      return modules.size === 1 ? [...modules][0] : null;
    };

    const dest = new Map();
    for (const item of existing) {
      if (removed.has(item.id)) continue;
      dest.set(item.id, into.has(item.id) ? into.get(item.id) : out.has(item.id) ? outOfGroups(settled(item)) : settled(item));
    }
    for (const [id, e] of made) dest.set(id, into.get(id) || defaultHome(e));

    checkCycles(ix, dest);
    const moved = new Set(made.keys());
    for (const item of existing) {
      if (removed.has(item.id) || dest.get(item.id) === settled(item)) continue;
      moved.add(item.id);
    }
    checkInvariants(ix, dest, moved, made);

    // mention order, so that the caller's order shows in the layout
    const order = new Map();
    const note = id => order.has(id) || order.set(id, order.size);
    for (const e of entries) { note(e.box.id); e.members.forEach(m => note(m.id)); }
    out.forEach(note);
    const turn = new Map(entries.map((e, i) => [e.box.id, i]));
    return { entries, removed, made, dest, moved, settled, order, turn, moveRest: !!op.move_rest };
  }

  function checkCycles(ix, dest) {
    for (const id of dest.keys()) {
      if (!ix.boxes.has(id)) continue;
      const seen = new Set([id]);
      for (let p = dest.get(id); p; p = dest.get(p)) {
        if (p === id) throw new Error(`“${ix.boxes.get(id).name}” would end up inside itself`);
        if (seen.has(p)) break;
        seen.add(p);
      }
    }
  }

  const modulesIn = boxes => boxes.filter(b => b.kind === 'module').map(b => b.id).join();
  const callIt = (ix, item) => {
    const cls = isFunction(item) && upward(ix, item.parent).find(b => b.kind === 'class');
    return cls ? cls.name + '.' + item.name : item.name;
  };

  function checkInvariants(ix, dest, moved, made) {
    for (const id of moved) {
      const item = ix.byId.get(id), above = upward(ix, dest.get(id), b => dest.get(b.id));
      const cls = above.find(b => b.kind === 'class');
      if (!made.has(id)) {
        const own = upward(ix, homeOf(ix, item)), from = own.find(b => b.kind === 'class');
        if (from) throw new Error(isFunction(item)
          ? `“${callIt(ix, item)}” is a method of the class ${from.name}; move the class ${from.name} instead`
          : `“${item.name}” sits inside the class ${from.name}; move the class instead`);
        if (modulesIn(own) !== modulesIn(above)) {
          const was = own.find(b => b.kind === 'module'), now = above.find(b => b.kind === 'module');
          throw new Error(was ? `That would take “${item.name}” out of the module ${was.name}. Arranging can’t change modules`
            : `That would put “${item.name}” into the module ${now.name}. Arranging can’t change modules`);
        }
      }
      if (cls) throw new Error(`“${item.name}” can’t go inside the class ${cls.name}: arranging can’t change what a class holds`);
    }
  }

  // ---------- rectangles ----------
  function sizeFor(g, ix, item) {
    if (ix.boxes.has(item.id)) return { w: item.w, h: item.h };
    if (!ix.sizes.has(item.id)) {
      ix.sizes.set(item.id, isFunction(item) ? { w: NODE_W, h: Math.max(shownH(g, item), anchorOf(g, item).h) } : { w: TYPE_W, h: typeH(item) });
    }
    return ix.sizes.get(item.id);
  }
  const rect = (g, ix, item) => ({ x: item.x, y: item.y, ...sizeFor(g, ix, item) });
  function union(rects) {
    let x = Infinity, y = Infinity, r = -Infinity, b = -Infinity;
    for (const q of rects) { x = Math.min(x, q.x); y = Math.min(y, q.y); r = Math.max(r, q.x + q.w); b = Math.max(b, q.y + q.h); }
    return { x, y, w: r - x, h: b - y };
  }
  const shared = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const centreIn = (box, r) => { const x = r.x + r.w / 2, y = r.y + r.h / 2; return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h; };

  function childMap(items, parent) {
    const kids = new Map();
    for (const item of items) {
      const p = parent(item);
      if (!kids.has(p)) kids.set(p, []);
      kids.get(p).push(item);
    }
    return kids;
  }
  // a thing with all that is in it, as it is now
  const footprint = (g, ix, kids, item) => union([rect(g, ix, item), ...(kids.get(item.id) || []).map(k => footprint(g, ix, kids, k))]);
  function translate(kids, item, dx, dy) {
    item.x += dx; item.y += dy;
    for (const k of kids.get(item.id) || []) translate(kids, k, dx, dy);
  }

  // ---------- laying out one cluster ----------
  const lopsided = s => Math.abs(Math.log(s.w / s.h / SHAPE));   // how far from a roughly landscape block

  // Rows of about the same width. A few large blocks pack unevenly, so several widths are tried.
  function rows(blocks, gap) {
    const widest = Math.max(...blocks.map(b => b.w));
    const even = Math.sqrt(blocks.reduce((a, b) => a + (b.w + gap) * (b.h + gap), 0) * SHAPE);
    let best = null;
    for (const stretch of [1, 0.8, 1.2, 1.45, 1.75, 2.1]) {
      const items = blocks.map(b => ({ id: b.id, w: b.w, h: b.h }));
      const size = packRows(items, Math.round(Math.max(widest, even * stretch)), gap);
      if (!best || lopsided(size) < lopsided(best)) best = { pos: new Map(items.map(i => [i.id, { x: i.x, y: i.y }])), ...size };
    }
    return best;
  }

  // connected blocks left to right, the way their wires run
  function flow(blocks, edges, gap) {
    const by = new Map(blocks.map(b => [b.id, b]));
    const pos = layers(blocks.map(b => b.id), edges, id => by.get(id), Math.max(90, gap), Math.max(22, gap));
    const size = union(blocks.map(b => ({ ...pos.get(b.id), w: b.w, h: b.h })));
    const aspect = size.w / size.h;
    if (blocks.length < 4 || (aspect <= 4 && aspect >= 0.25)) return { pos, w: size.w, h: size.h };
    const inOrder = [...blocks].sort((a, b) => pos.get(a.id).x - pos.get(b.id).x || pos.get(a.id).y - pos.get(b.id).y);
    const packed = rows(inOrder, gap);
    return lopsided(packed) < lopsided(size) ? packed : { pos, w: size.w, h: size.h };
  }

  // -> the place of each block, from the cluster's top-left corner
  function cluster(blocks, edges, gap) {
    // Listed groups keep the order given, as wires between whole groups often run both ways. Other boxes follow them.
    const boxes = blocks.some(b => b.turn !== undefined) ? blocks.filter(b => b.box).sort((a, b) => (a.turn ?? Number.MAX_SAFE_INTEGER) - (b.turn ?? Number.MAX_SAFE_INTEGER)) : [];
    blocks = blocks.filter(b => !boxes.includes(b));
    const here = new Set(blocks.map(b => b.id));
    const among = edges.filter(([a, b]) => here.has(a) && here.has(b));
    const linked = new Set(among.flat());
    const sections = [
      [boxes, l => rows(l, gap)],
      [blocks.filter(b => !b.type && linked.has(b.id)), l => flow(l, among, gap)],
      [blocks.filter(b => !b.type && !linked.has(b.id)), l => rows(l, gap)],
      [blocks.filter(b => b.type), l => rows(l, gap)]
    ];
    const out = new Map();
    let y = 0;
    for (const [some, how] of sections) {
      if (!some.length) continue;
      const laid = how(some);
      for (const [id, p] of laid.pos) out.set(id, { x: p.x, y: p.y + y });
      y += laid.h + gap;
    }
    return out;
  }

  // Wires lifted to the blocks of the container where their two ends part.
  function liftedEdges(g, dest) {
    const paths = new Map(), out = new Map();
    const path = id => {
      if (!paths.has(id)) {
        const p = [];
        for (let q = id; q; q = dest.get(q)) p.unshift(q);
        paths.set(id, p);
      }
      return paths.get(id);
    };
    for (const [a, b] of wirePairs(g)) {
      if (!dest.has(a) || !dest.has(b)) continue;
      const x = path(a), y = path(b);
      let k = 0;
      while (k < x.length && k < y.length && x[k] === y[k]) k++;
      if (k >= x.length || k >= y.length) continue;
      const at = k ? x[k - 1] : null;
      if (!out.has(at)) out.set(at, []);
      out.get(at).push([x[k], y[k]]);
    }
    return out;
  }

  // as the wires are drawn: data from producer to consumer, a call from the callee to its caller
  function wirePairs(g) {
    const pairs = g.edges.map(e => [e.from.node, e.to.node]);
    for (const n of g.nodes) for (const m of n.methods) for (const c of m.calls) pairs.push([c.node, n.id]);
    return pairs;
  }

  // ---------- placing ----------
  function place(g, ix, p) {
    const items = [...g.boxes, ...g.nodes, ...g.types];
    const original = childMap(items, i => homeOf(ix, i));
    const before = new Map(items.map(i => [i.id, footprint(g, ix, original, i)]));
    const corner = items.length ? union([...before.values()]) : { x: 0, y: 0 };

    g.boxes = g.boxes.filter(b => !p.removed.has(b.id));
    for (const e of p.entries) if (e.isNew) g.boxes.push(e.box);
    const all = [...g.boxes, ...g.nodes, ...g.types];
    const kids = childMap(all, i => p.dest.get(i.id));
    const edges = liftedEdges(g, p.dest);
    const depth = id => { let d = 0; for (let q = p.dest.get(id); q; q = p.dest.get(q)) d++; return d; };
    const dirty = new Set();   // containers that received something or changed size

    const work = { g, ix, p, kids, before, edges, dirty, corner };
    for (const box of [...g.boxes].map(b => [depth(b.id), b]).sort((a, b) => b[0] - a[0]).map(x => x[1])) placeIn(work, box);
    placeIn(work, null);
    stack(g, p);
  }

  // Lays out what has come into one container, and lets it grow round what changed.
  function placeIn({ g, ix, p, kids, before, edges, dirty, corner }, box) {
    const inside = kids.get(box ? box.id : null) || [];
    const isNew = !!box && p.made.has(box.id);
    const incoming = inside.filter(i => p.moved.has(i.id));
    const touched = isNew || incoming.length > 0;
    const everything = p.moveRest && (!box || touched);
    // what stuck out of a removed group, or shrank, may no longer have its centre in this box
    const adrift = i => !!box && !isNew && !centreIn(box, { x: i.x, y: i.y, ...(isFunction(i) ? anchorOf(g, i) : sizeFor(g, ix, i)) });
    if (!touched && !everything && !inside.some(i => dirty.has(i.id) || adrift(i))) return;

    const now = i => footprint(g, ix, kids, i);
    let stays = [], toPlace = [];
    for (const i of inside) (everything || p.moved.has(i.id) || adrift(i) ? toPlace : stays).push(i);
    // a box that grew, or was filled, over something else moves to free room
    for (const s of stays.filter(i => dirty.has(i.id))) {
      const mine = now(s), received = p.made.has(s.id) || (kids.get(s.id) || []).some(k => p.moved.has(k.id));
      const clash = stays.some(o => {
        if (o === s) return false;
        const over = shared(mine, now(o));
        return over > shared(before.get(s.id), before.get(o.id)) || (over > 0 && received && ix.boxes.has(o.id));
      });
      if (!clash) continue;
      stays = stays.filter(o => o !== s);
      toPlace.push(s);
    }

    const rank = i => p.order.has(i.id) ? p.order.get(i.id) : Infinity;
    toPlace.sort((a, b) => (rank(a) === rank(b) ? a.y - b.y || a.x - b.x : rank(a) - rank(b)));
    const gap = box ? GAP : TOP_GAP;
    const prints = new Map(toPlace.map(i => [i.id, now(i)]));
    const spots = toPlace.length ? cluster(toPlace.map(i => ({ id: i.id, type: isType(i), box: ix.boxes.has(i.id), turn: p.turn.get(i.id), w: prints.get(i.id).w, h: prints.get(i.id).h })), edges.get(box ? box.id : null) || [], gap) : new Map();

    const held = stays.map(now), bound = held.length ? union(held) : null;
    const at = box
      ? { x: box.x + PAD, y: bound ? Math.max(box.y + HEADING, bound.y + bound.h + GAP) : box.y + HEADING }
      : bound ? { x: bound.x, y: bound.y + bound.h + TOP_GAP } : { x: corner.x, y: corner.y };
    for (const i of toPlace) {
      const spot = spots.get(i.id), from = prints.get(i.id);
      translate(kids, i, Math.round(at.x + spot.x - from.x), Math.round(at.y + spot.y - from.y));
    }

    if (!box) return;
    const need = [...toPlace, ...stays.filter(i => dirty.has(i.id))].map(now);
    const was = { w: box.w, h: box.h };
    if (need.length) {
      const r = union(need), fit = isNew || everything;
      const w = Math.ceil(r.x + r.w + PAD - box.x), h = Math.ceil(r.y + r.h + PAD - box.y);
      box.w = fit ? Math.max(120, w) : Math.max(box.w, w);
      box.h = fit ? Math.max(80, h) : Math.max(box.h, h);
    }
    if (touched || box.w !== was.w || box.h !== was.h) dirty.add(box.id);
  }

  // a box put into another is never drawn behind it
  function stack(g, p) {
    const boxes = new Map(g.boxes.map(b => [b.id, b])), done = new Set(), raised = new Set();
    const visit = b => {
      if (done.has(b.id)) return;
      done.add(b.id);
      const parent = boxes.get(p.dest.get(b.id));
      if (parent) visit(parent);
      if (!p.moved.has(b.id) && !(parent && raised.has(parent.id))) return;
      raised.add(b.id);
      const z = parent ? Math.max(b.z || 0, parent.z || 0) : b.z || 0;
      if (z) b.z = z; else delete b.z;
    };
    g.boxes.forEach(visit);
  }

  // ---------- checking the result ----------
  const without = (item, keys) => JSON.stringify(item, (k, v) => keys.includes(k) ? undefined : v);
  const PLACE = ['x', 'y', 'w', 'h', 'z', 'parent'], ASKED = [...PLACE, 'name', 'description', 'color'];

  function verify(g, was, p) {
    const fail = why => { throw new Error(`Couldn’t arrange this without changing more than the picture: ${why}. Boxes that overlap in the drawing can cause this`); };
    const ix = index(g), old = index(was);
    const asked = new Set(p.entries.map(e => e.box.id));
    const expected = old.byId.size - p.removed.size + p.made.size;
    if (ix.byId.size !== expected) fail('something was added or lost');
    if (JSON.stringify(g.edges) !== JSON.stringify(was.edges)) fail('the data arrows changed');
    for (const [id, item] of ix.byId) {
      const home = homeOf(ix, item);
      if (home !== p.dest.get(id)) fail(`“${item.name}” would end up in ${ix.boxes.get(home)?.name || 'no box'} instead of ${ix.boxes.get(p.dest.get(id))?.name || 'no box'}`);
      const before = old.byId.get(id);
      if (!before) continue;
      const own = upward(ix, home), had = upward(old, homeOf(old, before));
      const code = boxes => boxes.filter(b => b.kind !== 'group').map(b => b.id).join();
      if (code(own) !== code(had)) fail(`“${item.name}” would change class or module`);
      const keys = asked.has(id) ? ASKED : PLACE;
      if (without(item, keys) !== without(before, keys)) fail(`“${item.name}” itself would change`);
    }
  }

  function arrange(g, op) {
    for (const k of ['groups', 'remove_groups', 'ungroup']) if (op[k] !== undefined && !Array.isArray(op[k])) throw new Error(`${k} must be a list`);
    if (!list(op.groups).length && !list(op.remove_groups).length && !list(op.ungroup).length && !op.move_rest) throw new Error('Nothing to arrange: give groups, remove_groups or ungroup');
    reparent(g);
    const was = clone({ nodes: g.nodes, boxes: g.boxes, types: g.types, edges: g.edges });
    const ix = index(g);
    const p = plan(g, ix, op);
    for (const e of p.entries) {
      if (e.isNew) continue;
      if (e.q.name) e.box.name = String(e.q.name);
      if (e.q.description !== undefined) e.box.description = String(e.q.description);
      if (e.q.color) e.box.color = BOX_COLORS.includes(e.q.color) ? e.q.color : e.q.color.toLowerCase();
    }
    place(g, ix, p);
    reparent(g);
    verify(g, was, p);
  }

  // ---------- in words ----------
  // What an arrange asks for, with ids turned into names, for the person reviewing it. It never throws.
  function arrangeLines(g, op) {
    const ix = index(g), entries = list(op.groups).filter(q => q && typeof q === 'object');
    const planned = new Map(entries.filter(q => q.new_id).map(q => [q.new_id, q.name]));
    const find = (ref, fits = () => true) => matches(ix, ref).find(fits);
    const label = (ref, fits) => {
      const i = find(ref, fits);
      if (!i) return planned.get(ref) || String(ref);
      return isFunction(i) ? callIt(ix, i) : i.kind === 'class' || i.kind === 'module' ? `${i.kind} ${i.name}` : i.kind === 'group' ? `group ${i.name}` : i.name;
    };
    const boxName = ref => find(ref, holdsGroups)?.name || planned.get(ref) || String(ref);
    // how many each path takes, where the request can be worked out
    let counts = [];
    try { counts = plan(g, index(g), op).entries.map(e => e.counts); } catch { /* shown without numbers */ }
    const out = entries.map((q, k) => {
      const old = q.id ? ix.boxes.get(q.id) : find(q.name, isGroup);
      const notes = [];
      if (!old) notes.push('new');
      else if (q.name && q.name !== old.name) notes.push(`renamed from ${old.name}`);
      if (q.inside) notes.push(`in ${boxName(q.inside)}`);
      if (q.color) notes.push(q.color);
      if (old && q.description !== undefined && q.description !== old.description) notes.push('new description');
      const members = list(q.members);
      const what = members.length ? [some(members.slice(0, 30).map(r => label(r)).concat(members.slice(30)), 30)] : [];
      for (const raw of list(q.files)) {
        const path = tidyPath(raw), n = counts[k]?.get(path);
        what.push(`everything loose in ${CG.langOfFile(path) ? path : path + '/'}${n === undefined ? '' : ` (${n})`}`);
      }
      return `${q.name || old?.name || q.id}${notes.length ? ` (${notes.join(', ')})` : ''}${what.length ? ': ' + what.join('; ') : ''}`;
    });
    for (const ref of list(op.remove_groups)) out.push(`Remove the group ${boxName(ref)}`);
    if (list(op.ungroup).length) out.push(`Out of their groups: ${some(list(op.ungroup).map(r => label(r)), 30)}`);
    if (op.move_rest) out.push('Lay out the rest of the view too');
    return out;
  }

  // How the view is arranged, as data: what is in each box, and how the top-level groups connect.
  function layoutOf(g) {
    const ix = index(g);
    const kids = childMap([...g.boxes, ...g.nodes, ...g.types], i => homeOf(ix, i));
    const topGroup = item => upward(ix, homeOf(ix, item)).filter(isGroup).at(-1) || (isGroup(item) ? item : null);
    const links = new Map();
    let inside = 0, between = 0;
    for (const [a, b] of wirePairs(g)) {
      const x = ix.byId.get(a), y = ix.byId.get(b);
      if (!x || !y || a === b) continue;
      const from = topGroup(x), to = topGroup(y);
      if (!from || !to) continue;
      if (from === to) { inside++; continue; }
      between++;
      const key = from.id + ' ' + to.id;
      if (!links.has(key)) links.set(key, { from, to, count: 0 });
      links.get(key).count++;
    }
    const groups = g.boxes.filter(isGroup);
    // for summaries by file: what is in no group, and the wires among it
    const loose = filed(g, ix).filter(i => !upward(ix, homeOf(ix, i)).some(isGroup));
    const isLoose = new Set(loose.map(i => i.id));
    const holder = id => {
      const i = ix.byId.get(id);
      const it = i && (upward(ix, homeOf(ix, i)).find(b => b.kind === 'class') || i);
      return it && isLoose.has(it.id) ? it : null;
    };
    const looseLinks = wirePairs(g).map(([a, b]) => [holder(a), holder(b)]).filter(([a, b]) => a && b && a !== b);
    return {
      kids, groups, loose, looseLinks,
      groupOf: item => upward(ix, homeOf(ix, item)).find(isGroup) || null,
      ungrouped: g.nodes.filter(n => !upward(ix, n.parent).some(isGroup)).map(n => callIt(ix, n)),
      empty: groups.filter(b => !kids.has(b.id)),
      links: [...links.values()].sort((a, b) => b.count - a.count),
      inside, between
    };
  }

  const findBox = (g, ref) => resolve(index(g), ref, holdsGroups, 'group or module');

  // ---------- the draft of an agent reorganization ----------
  // The draft is every waiting proposal that only arranges, applied in order, whoever made it. Design edits are left out.
  const ARRANGE_CHAT = ':arrange';
  const isArrangement = p => list(p.ops).length > 0 && p.ops.every(o => o?.op === 'arrange');
  function arrangeDraft(g) {
    let graph = g;
    const proposals = [], errors = [];
    for (const p of g.proposals.filter(isArrangement)) {
      try { graph = CG.apply(graph, p.ops); proposals.push(p); }
      catch (e) { errors.push({ id: p.id, message: e.message }); }
    }
    return { proposals, graph, errors };
  }
  // The graph with the whole draft accepted. Other proposals go on waiting.
  function acceptDraft(g) {
    const { proposals, graph } = arrangeDraft(g), ids = proposals.map(p => p.id);
    return { ids, graph: { ...graph, proposals: g.proposals.filter(p => !ids.includes(p.id)) } };
  }
  function draftSummary(g, draft) {
    const groups = draft.graph.boxes.filter(isGroup).length;
    const [moved] = CG.compareNotes({ base: g, to: draft.graph, union: g, marks: new Map() });
    return `${groups} group${groups === 1 ? '' : 's'}, ${moved ? moved.slice(0, -1) : 'nothing changes place'}`;
  }
  // what a chat message is about, as the agent reads it; the graphs are searched in turn
  function aboutLine(graphs, ids) {
    const found = ids.map(id => graphs.map(g => CG.byId(g, id)).find(Boolean)).filter(Boolean);
    return found.length ? 'About: ' + found.map(i => `${kindName(i)} “${i.name}” (id ${i.id})`).join('; ') : '';
  }
  // rounds are numbered by the agent's answers that changed something
  const roundOf = (messages, m) => messages.filter(x => x.node === ARRANGE_CHAT && x.from === 'agent' && x.proposal).findIndex(x => x.id === m.id) + 1;
  // what one waiting round does, on top of the rounds before it
  function roundLines(g, id) {
    let graph = g;
    for (const p of g.proposals.filter(isArrangement)) {
      if (p.id === id) return p.ops.flatMap(o => arrangeLines(graph, o));
      try { graph = CG.apply(graph, p.ops); } catch { /* it takes no part in the draft */ }
    }
    return [];
  }

  CG.OPS.arrange = arrange;
  Object.assign(CG, { ARRANGE_CHAT, isArrangement, arrangeDraft, acceptDraft, draftSummary, aboutLine, roundOf, roundLines });
  // The zoomed-out reorganization drawing: names that can be read, and only the lines between top-level groups.
  // For each drawn box: how deeply it is nested, its top-level box and how many functions it holds.
  function overviewBoxes(g, drawn) {
    const by = new Map(g.boxes.map(b => [b.id, b]));
    const chain = id => { const out = []; for (let b = by.get(id); b && !out.includes(b); b = by.get(b.parent)) out.push(b); return out; };
    const count = new Map();
    for (const n of g.nodes) for (const b of chain(n.parent)) count.set(b.id, (count.get(b.id) || 0) + 1);
    return drawn.map(b => {
      const up = chain(b.id);
      return { id: b.id, name: b.title || 'unnamed', x: b.x, y: b.y, w: b.w, h: b.h, depth: Math.max(0, up.length - 1), top: up.at(-1)?.id || b.id, count: count.get(b.id) || 0 };
    });
  }
  const meets = (a, b, gap) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
  // Which names to write, in screen pixels. `area` is the part of the screen nothing covers, `width` measures text.
  // Top-level names go first and may stick out of their box; a nested one is written only where it fits inside.
  function chooseLabels(items, view, area, width) {
    const out = [], pad = 14, least = 64;
    const free = r => !out.some(o => meets(r, o, 2));
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
    for (const b of [...items].sort((a, c) => a.depth - c.depth || c.w * c.h - a.w * a.h)) {
      const x = b.x * view.k + view.x, y = b.y * view.k + view.y, x1 = x + b.w * view.k, y1 = y + b.h * view.k;
      // the part of the box on screen, so a large one keeps its name while panning
      const l = Math.max(x, area.x0), t = Math.max(y, area.y0), r = Math.min(x1, area.x1), m = Math.min(y1, area.y1);
      if (r <= l || m <= t) continue;
      const size = b.depth ? 13 : 16, h = size + 8, full = `${b.name} · ${b.count}`;
      const need = s => Math.ceil(width(s, size)) + pad;
      let tries;
      if (b.depth) {
        const w = Math.min(need(full), r - l - 4);
        if (m - t < h || w < Math.min(need(full), least)) continue;
        tries = [[full, w, l + 2, t + 2], [full, w, (l + r - w) / 2, (t + m - h) / 2]];
      } else {
        // whole with its count, then the name alone, then cut short
        const forms = [[full, need(full)], [b.name, need(b.name)], [b.name, Math.min(need(b.name), Math.max(least, r - l))]];
        tries = forms.flatMap(([s, w]) => {
          const mid = (l + r - w) / 2, rows = [t + 2, (t + m - h) / 2, m - h - 2, t - h - 3, m + 3];
          for (let i = 1; i <= 3; i++) rows.push(t + 2 + i * (h + 3), t - h - 3 - i * (h + 3));
          return rows.flatMap(row => [[s, w, l + 2, row], [s, w, mid, row], [s, w, r - w - 2, row]]);
        });
      }
      for (const [text, w, px, py] of tries) {
        const at = { x: clamp(px, area.x0, area.x1 - w), y: clamp(py, area.y0, area.y1 - h), w, h };
        if (!free(at)) continue;
        out.push({ ...at, id: b.id, depth: b.depth, size, text, full });
        break;
      }
    }
    return out;
  }
  // The busiest lines between top-level groups, either direction counted together. Those of a picked group come
  // first and are marked. `links` is layoutOf(g).links.
  function groupLines(links, picked, most = 24) {
    const by = new Map();
    for (const { from, to, count } of links) {
      const [a, b] = from.id < to.id ? [from.id, to.id] : [to.id, from.id], key = a + ' ' + b;
      if (!by.has(key)) by.set(key, { a, b, count: 0 });
      by.get(key).count += count;
    }
    const all = [...by.values()].sort((p, q) => q.count - p.count), top = all[0]?.count || 1;
    const hot = l => picked.has(l.a) || picked.has(l.b);
    return [...all.filter(hot), ...all.filter(l => !hot(l))].slice(0, most).map(l => ({ ...l, hot: hot(l), width: 1 + 5 * Math.sqrt(l.count / top) }));
  }
  // where on a line its count can be written without covering a name; the spot is then taken
  function spotOnLine(p, q, w, h, taken) {
    for (const t of [.5, .38, .62, .26, .74]) {
      const at = { x: p.x + (q.x - p.x) * t - w / 2, y: p.y + (q.y - p.y) * t - h / 2, w, h };
      if (!taken.some(o => meets(at, o, 1))) { taken.push(at); return at; }
    }
    return null;
  }

  Object.assign(CG, { overviewBoxes, chooseLabels, groupLines, spotOnLine });
  Object.assign(CG, { arrangeLines, layoutOf, findBox, fileIn, tidyPath, underPath });
})(typeof module !== 'undefined' ? require('./views.js') : CG);
if (typeof module !== 'undefined') module.exports = require('./core.js');
