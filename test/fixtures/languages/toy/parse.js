// Read Toy files and print their functions, types, imports and calls as JSON. Nothing is executed.
// Input on stdin: [[name, text], ...]. All offsets count code points from the start of the file.

const TOKEN = /(?<comment>\/\/[^\n]*)|(?<string>"(?:\\.|[^"\\\n])*")|(?<raw>`[^`\n]*`)|(?<word>[\p{L}_][\p{L}\p{N}_.]*)|(?<number>\d[\w.]*)|(?<punct>->|<:|\*\*|\S)/gu;
const NOT_CALLS = new Set(['if', 'for', 'while', 'return', 'todo', 'fn']);

function tokenize(text) {
  const tokens = [];
  let at = 0, offset = 0, line = 1;                        // `at` is in UTF-16 units, `offset` in code points
  for (const match of text.matchAll(TOKEN)) {
    const between = text.slice(at, match.index);
    offset += [...between].length;
    line += between.split('\n').length - 1;
    const kind = Object.keys(match.groups).find(k => match.groups[k] !== undefined);
    const length = [...match[0]].length;
    tokens.push({ kind, value: match[0], start: offset, end: offset + length, line });
    offset += length;
    at = match.index + match[0].length;
  }
  return tokens;
}

function parse(file, text) {
  const chars = Array.from(text), all = tokenize(text), tokens = all.filter(t => t.kind !== 'comment');
  const out = { file, functions: [], types: [], imports: [] };
  let i = 0;

  const slice = (a, b) => chars.slice(a, b).join('');
  const afterLine = end => chars[end] === '\n' ? end + 1 : end;
  const fail = (what, token = tokens[i] || tokens.at(-1)) => { throw new Error(`line ${token?.line ?? 1}: ${what}`); };
  const next = () => tokens[i] ? tokens[i++] : fail('the file ends too soon');
  const eat = value => tokens[i]?.value === value && !!++i;
  const expect = value => eat(value) ? tokens[i - 1] : fail(`expected "${value}"`);
  const word = () => tokens[i]?.kind === 'word' ? tokens[i++].value : fail('expected a name');

  // The source text up to the first of `stops` that isn't inside brackets.
  function until(stops) {
    const first = i;
    for (let depth = 0; ; i++) {
      const value = tokens[i]?.value ?? fail(`expected "${stops.join('" or "')}"`);
      if (!depth && stops.includes(value)) break;
      if ('([{'.includes(value)) depth++;
      if (')]}'.includes(value)) depth--;
    }
    return i === first ? fail('something is missing') : slice(tokens[first].start, tokens[i - 1].end);
  }
  // Toy's words for two types, put back to the graph's.
  const type = stops => until(stops).replace(/`[^`]*`|\b(string|nil)\b/g, (all, w) => w ? { string: 'str', nil: 'None' }[w] : all);
  const list = (close, item) => { const items = []; while (!eat(close)) { items.push(item()); if (!eat(',')) { expect(close); break; } } return items; };
  const typeParams = () => eat('[') ? list(']', () => until([',', ']'])) : [];

  // The comments just above a token, with no blank line between: the node marker and the doc comment.
  function above(token) {
    let node = '', start = token.start, line = token.line;
    const doc = [];
    for (let k = all.indexOf(token) - 1; k >= 0 && all[k].kind === 'comment' && all[k].line === line - 1; k--) {
      const comment = all[k].value, marker = /^\/\/ node ([\w/-]+)\s*$/.exec(comment);
      line = all[k].line;
      if (comment.startsWith('///')) { doc.unshift(comment.slice(3).replace(/^ /, '')); start = all[k].start; }
      if (marker) { node = marker[1]; start = all[k].start; break; }
    }
    return { node, start, doc: doc.join('\n') };
  }

  function input() {
    const kw = eat('key'), star = eat('**') ? '**' : eat('*') ? '*' : '', name = word();
    expect(':');
    return { name, star, kw, type: type([',', '=', ')']), default: eat('=') ? until([',', ')']) : '' };
  }

  // What a body calls: every name followed by "(".
  function calls(body) {
    return body.flatMap((token, k) => {
      if (token.kind !== 'word' || body[k + 1]?.value !== '(' || NOT_CALLS.has(token.value)) return [];
      const parts = token.value.split('.'), name = parts.pop();
      return [{ name, recv: parts.join('.') }];
    });
  }

  function func(first, attributes) {
    const keyword = next(), name = word(), params = typeParams();
    expect('(');
    const inputs = list(')', input);
    const returns = eat('->') ? type(['{']) : '';
    const open = expect('{'), from = i;
    for (let depth = 1; depth; ) {
      const value = next().value;
      if (value === '{') depth++;
      if (value === '}') depth--;
    }
    const body = tokens.slice(from, i - 1), { node, start, doc } = above(first);
    // only the placeholder: todo("...")
    const stub = body.length === 4 && body[0].value === 'todo' && body[2].kind === 'string';
    out.functions.push({
      name, node, doc, params, inputs, returns, stub, decorators: attributes,
      hasReturn: body.some(t => t.value === 'return'), calls: calls(body),
      line: keyword.line, start, headEnd: afterLine(open.end), end: afterLine(tokens[i - 1].end)
    });
  }

  function typeDefinition(first) {
    const keyword = next(), name = word(), params = keyword.value === 'record' ? typeParams() : [];
    let fields = [], values = [];
    expect('{');
    if (keyword.value === 'enum') values = list('}', word);
    else fields = list('}', () => {
      const field = word();
      expect(':');
      return { name: field, type: type([',', '=', '}']), default: eat('=') ? until([',', '}']) : '' };
    });
    const { node, start, doc } = above(first), end = afterLine(tokens[i - 1].end);
    out.types.push({ name, node, doc, kind: keyword.value, params, fields, values, line: keyword.line, start, headEnd: end, end });
  }

  function use() {
    const keyword = next(), module = word(), semicolon = expect(';');
    out.imports.push({ module, bound: module.split('.').at(-1), end: afterLine(semicolon.end), text: slice(keyword.start, semicolon.end) });
  }

  while (tokens[i]) {
    const first = tokens[i], attributes = [];
    while (eat('@')) attributes.push(word());
    const value = tokens[i]?.value;
    if (value === 'fn') func(first, attributes);
    else if (value === 'record' || value === 'enum') typeDefinition(first);
    else if (value === 'use') use();
    else fail('expected fn, record, enum or use');
  }
  return out;
}

function parseSafely([file, text]) {
  try { return parse(file, text); } catch (e) { return { file, error: e.message }; }
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => process.stdout.write(JSON.stringify(JSON.parse(input || '[]').map(parseSafely))));
