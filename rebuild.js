// A rebuild: the person edits the graph, submits it, and an agent changes the code for those edits only.
// Its state is kept beside the chat, so the editor and an agent's own process can both work on it.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { CG, openStore, stateDir } = require('./store.js');
const { snapshot, verify } = require('./verify.js');
require('./changes.js');

const STATES = ['planning', 'sent', 'done'];
const TAKEN_BACK = 'The person took this rebuild back';

const uid = () => 'r_' + crypto.randomBytes(5).toString('hex');
// Proposals and the baseline are not part of the design being rebuilt.
const stored = g => CG.pack({ ...g, proposals: [], baseline: null });
const full = packed => CG.normalize(packed);

function openRebuild(root, source = '') {
  const dir = stateDir(root, source);
  const file = path.join(dir, 'rebuild.json'), sources = path.join(dir, 'rebuild-source.json');

  function read() {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    try {
      const s = JSON.parse(text);
      if (!s || typeof s.id !== 'string' || !STATES.includes(s.state)) throw new Error('not a rebuild');
      if (s.state !== 'done') full(s.base);
      if (s.state === 'sent') full(s.sent.target);
      return s;
    } catch {
      fs.renameSync(file, file + '.broken');
      return null;
    }
  }

  function write(target, value) {
    fs.mkdirSync(dir, { recursive: true });
    const ignore = path.join(dir, '.gitignore');
    if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
    const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(value, null, 1) + '\n');
      fs.renameSync(tmp, target);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  const save = s => { write(file, s); return s; };

  function start(graph) {
    const s = read();
    if (s && s.state !== 'done') throw new Error(s.state === 'sent' ? 'A rebuild is with the agent. Take it back or wait for it to finish' : 'A rebuild is already being planned');
    return save({ id: uid(), state: 'planning', started: Date.now(), base: stored(graph) });
  }

  function submit(note, graph) {
    const s = read();
    if (s?.state !== 'planning') throw new Error(s?.state === 'sent' ? 'This rebuild was already submitted' : 'There’s no rebuild being planned');
    const base = full(s.base), packed = stored(graph), target = full(packed);
    const { count } = CG.changes(CG.changeBase(base), target);
    if (!count) throw new Error('There are no changes to submit');
    const errors = g => CG.validate(g).filter(p => p.level === 'error').map(p => p.msg);
    const before = new Set(errors(base)), added = errors(target).filter(m => !before.has(m));
    if (added.length) throw new Error(`Fix these problems first:\n${added.slice(0, 5).map(m => '- ' + m).join('\n')}${added.length > 5 ? `\n… and ${added.length - 5} more` : ''}`);
    write(sources, snapshot(root, target));
    // A new id each time, so an agent finishing a rebuild that was taken back is refused.
    return save({ id: uid(), state: 'sent', started: s.started, base: s.base, ...(s.last ? { last: s.last } : {}), sent: { at: Date.now(), note: String(note || ''), count, target: packed } });
  }

  function attach(message) {
    const s = read();
    if (s?.state !== 'sent') return s;
    s.sent.message = message;
    return save(s);
  }

  function withdraw() {
    const s = read();
    if (s?.state !== 'sent') throw new Error('There’s no submitted rebuild to take back');
    delete s.sent;
    s.state = 'planning';
    save(s);
    fs.rmSync(sources, { force: true });
    return s;
  }

  function end() {
    if (!read()) throw new Error('There’s no rebuild');
    fs.rmSync(file, { force: true });
    fs.rmSync(sources, { force: true });
    return null;
  }

  // The rebuild, if it is still the one with the agent.
  function sentAs(id) {
    const s = read();
    if (s?.state !== 'sent' || s.id !== id) throw new Error(TAKEN_BACK);
    return s;
  }

  function finish({ id, summary, reason, agent = '' } = {}) {
    let s = sentAs(id);
    if (!String(summary || '').trim()) throw new Error('summary must say what was done');
    const base = full(s.base), target = full(s.sent.target);
    let snap;
    try { snap = JSON.parse(fs.readFileSync(sources, 'utf8')); }
    catch { throw new Error('The copy of the code taken at submission is gone, so this can’t be checked. Ask the person to take the rebuild back and submit it again'); }

    const { left, outside } = verify(root, snap, base, target);
    const why = String(reason || '').trim();
    if ((left.length || outside.length) && !why) {
      const part = (title, lines) => (lines.length ? `${title}\n${lines.map(x => '- ' + x).join('\n')}\n` : '');
      throw new Error(`${part('Not done as planned:', left)}${part('Changed outside the plan:', outside)}Put them back, or if they were necessary or not yours, call again with \`reason\`.`);
    }

    s = sentAs(id);   // checking takes a while
    const store = openStore(root, source);
    try { store.checkAndRecord(); } catch { /* the graph may be half edited; the statuses can wait */ }
    let further = 0;
    try { further = CG.changes(CG.changeBase(target), store.load()).count; } catch { /* unreadable: nothing to carry on with */ }
    const last = { at: Date.now(), summary: String(summary).trim(), agent, outside, left, ...(why ? { reason: why } : {}) };
    const next = save({ id: s.id, state: further ? 'planning' : 'done', started: s.started, ...(further ? { base: s.sent.target } : {}), last });
    fs.rmSync(sources, { force: true });
    return { state: next.state, outside, left, reason: why, message: s.sent.message };
  }

  // Changes whenever the file does, for the editor to watch.
  function stamp() {
    try { const s = fs.statSync(file); return `${s.mtimeMs}:${s.size}:${s.ino}`; } catch { return ''; }
  }

  return { read, start, submit, attach, withdraw, end, finish, stamp };
}

module.exports = { openRebuild };
