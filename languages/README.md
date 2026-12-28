# Adding a language

Everything Code Graph knows about a language is in one folder here. To add a language you write that folder and list it in two places. If you find yourself editing any other file, stop: either the definition already has a field for what you need, or the shared code has a gap that should be fixed for every language.

These instructions are for people and for coding agents. Follow the steps in order.

## The steps

1. **Read an example.** [test/fixtures/languages/toy/](../test/fixtures/languages/toy/) is the smallest complete language, and the best one to copy. Its parser is written by hand only because Toy isn't a real language, so don't copy that part. `python/` and `julia/` show what a full one can do.
2. **Copy it** to `languages/<id>/`:

   ```
   languages/<id>/
     language.js     names, rules and code generation. Runs in the browser and in Node
     reader.js       finds and reads source files. Node only
     parse.<ext>     the parser, written in the language itself when it can parse itself
   ```
3. **Make the design choices** in the next section, before writing code.
4. **Write `language.js`**, then `reader.js` and the parser.
5. **List it.** Add one line to [index.js](index.js), and one `<script>` tag to `index.html` next to the other languages, before `views.js`.
6. **Run the check** until every line passes. You can run it on a folder that isn't listed yet:

   ```bash
   node languages/check.js languages/<id>
   ```
7. **Run `npm test`.** The files in `test/golden/expected/` must not change: a new language never alters what the others generate.
8. **Look at it.** Start the editor in an empty folder with `codegraph --lang <id>`, place one node of each kind, and open its form.
9. **Build what it generates.** `check.js` can't run your compiler, so do this yourself. Generate a project that has an empty type, a default value, a union, a method and a data arrow. Run your language's compiler, formatter and tests on it: they should report nothing. Then change a description, run `codegraph sync` twice, and build again. The second `sync` should change nothing.

## Design choices

Decide these first. The rest follows from them.

| Question | Field | Options |
|---|---|---|
| Can one function name have several signatures? | `rules.methods` | `dispatch`: each has its own body, chosen by argument types (Julia). `overloads`: they share one body (Python). `none`: one signature per function |
| Where do a class's methods go? | `rules.classes` | `scope`: they belong to the class and are written in its file, and the instance is not an input. This fits Python, and languages with receivers, such as Go. `argument`: they are ordinary functions whose first input is the instance, named `self` (Julia). With no `class` node, use `argument` |
| Which node kinds does it have? | `nodes` | See below. Leave out what the language doesn't have, and don't imitate it |
| What can't the language say? | `type`, `header` | It may have no default values, keyword inputs or unions, but the graph can still hold them. Write the closest code that compiles and keep the graph's words in a comment beside it, such as `retries int /* = 3 */`. The parser reads the comment back, so nothing is lost on import |
| Where does the source go? | `folder(g)` | The folder its own tools expect, such as `src` |

## Tools and nodes

A **node** is something in the graph. A **tool** is a toolbar button that places one. Both come from the same list, `nodes`, so a tool can never place something the language can't write.

```js
nodes: {
  function: { label: 'Function', as: 'a function', tool: true },
  record:   { label: 'Struct', as: 'a struct', tool: true },
  enum:     { label: 'Enum', as: 'an enum', tool: false }
}
```

| Field | Rule |
|---|---|
| key | One of the seven kinds below. Languages can't invent kinds, because every view, agent command and saved graph shares them |
| `label` | What users of the language call it. Sentence case, one or two words, no full stop |
| `as` | How it is written in code, starting with "a" or "an". The editor builds sentences from it: "a dataclass in Python, a struct in Julia" |
| `tool` | `true` for kinds people place often. The toolbar shows them in the order listed |
| `help` | Optional. One plain sentence, for behaviour people wouldn't guess |

The editor adds **Select** at the start and **Group** at the end, so don't list them.

| Kind | Means | Must be written with |
|---|---|---|
| `function` | A function with typed inputs and outputs. Required | Marker, signature, doc comment, outline, placeholder |
| `record` | Named, typed fields. Required | Marker, doc comment, fields with defaults |
| `class` | A box whose functions belong to it | Marker, doc comment, fields, then its methods |
| `abstract` | A supertype with no fields | Marker, doc comment, supertype |
| `enum` | A fixed set of names | Marker, doc comment, values in order |
| `alias` | Another name for a type | Marker, target |
| `module` | A box that is a namespace, separate from files | Only for languages where files and namespaces differ |

List `function` first, then types, then `module`.

## `language.js`

It is a plain script with no build step. It can't use `require`, `fs` or `process`, and it must start and end like this:

```js
// Everything specific to Rust. The registry checks this definition; see core.js.
(CG => {
  const { T, parseParam, inputsOf } = CG;
  const { mark, line, wrap, outlineLines } = CG.gen;
  // ...
  CG.addLanguage({ id: 'rust', /* ... */ });
})(typeof module !== 'undefined' ? require('../../gen.js') : CG);
```

`addLanguage` refuses missing, misspelled and wrongly typed fields, and says which. Give the fields in this order. In the functions, `g` is the graph, `n` a function node, `m` one of its methods, `t` a type and `F` the files being generated, from path to text.

| Field | What it is |
|---|---|
| `id`, `label`, `tag`, `ext` | `'rust'`, `'Rust'`, `'rs'`, `'.rs'`. `id` is also the folder name, and is saved in graphs, so it can't change later |
| `comment` | What starts a line comment: `'#'` or `'//'` |
| `parser` | Optional. The parser's file name, when it isn't `parse` plus `ext` |
| `color` | `{ light, dark }`, as six-digit hex. Pick a hue no other language uses, readable on both card colours |
| `nodes` | See above |
| `words` | Wording for the editor: `decorators` (the plural, such as "Macros"), `decoratorExample`, `methodDecoratorExample`, `imports`, `importExample`, `methodAdded`, `file`. Fill in every one, even if the language has no decorators or overloads. Optional: `countsFrom`, `typesNote`, `fileNote` |
| `names` | `keywords`, `exceptions` (built-in ones, so they aren't generated) and `valid(s)` |
| `rules` | `methods` and `classes`, from the design choices. Optional: `exportList`, `functionMayShareTypeName`, `untypedKwargs`. Don't set `reservedEverywhere`: it keeps older Python and Julia projects unchanged |
| `unbound(n)` | Optional. True when a function in a class gets no instance, like a static method |
| `folder(g)`, `title(g)` | The source folder, and its heading in the file view: `src/  (Rust)` |
| `type(t)` | Spells a neutral type |
| `header(g, n, m, ind)` | Signature and doc comment. `sync` replaces exactly this part, so it must not depend on the body |
| `fn(g, n, m, ind)` | A whole placeholder function: marker, header, outline, placeholder |
| `typeDef(g, t, methods)` | A whole type, starting with its marker |
| `call(g, n, t, args)`, `blockEnd` | How a call, and the end of an `if` or `for` line, look in an outline |
| `project(g, F)` | Adds every file of the project to `F` |
| `typePath(g, t, F)`, `outPath(g, n, m, F)` | Where `project` put a type or a function |
| `generatedOnly(g, F)` | Files people must never edit, such as the wiring |
| `scaffold(path)` | True for files that are written once and then belong to the person: manifests and tests |
| `checks(g)` | Commands to test the project, for `AGENTS.md` |
| `gap` | Blank lines between top-level items |
| `emptyBody` | One statement that counts as a written body, such as `return 0`. The check uses it |
| `wiringNames(g)` | Optional. Names your wiring code uses for itself, such as `err`, so no variable takes them |
| `check` | Optional. What `validate` should refuse because your language can't write it. See below |
| `converted(g, item)` | Optional. Notes after converting to this language |
| `internals` | Optional. Anything else your reader or a bridge needs. Nothing outside may use it |

### Types

Graphs use one neutral spelling. `type(t)` turns it into yours, and the parser turns yours back.

`float` `int` `index` `str` `bool` `None` `complex` `bytes` `Any` `Callable` `list[T]` `set[T]` `dict[K, V]` `tuple[A, B]` `array[T, 2]` `A | B`

- An `index` is an integer that counts from wherever the language does.
- `array` is numeric and has dimensions. `list` is the ordinary growing list.
- A type in backticks is the person's own text. Write it as it is.
- If you have no equivalent, use the closest type that compiles. Never drop a type silently.
- Don't add your spellings to `core.js`. The parser translates them, so other languages aren't affected.

### Generated code

Keep to these, so that a project reads the same way in every language:

1. **It parses, always.** An empty project, a missing description and an odd name still give a valid file.
2. **Every function and type starts with its marker**, `mark(...)`, on the line above. `sync` uses it to follow renames and moves.
3. **Placeholders fail loudly** when they run. Write one line that holds the node's id: `raise NotImplementedError("n_ab12: fit_one")`. The parser reports a function that still has it as a `stub`.
4. **Outlines are comments** above the placeholder, from `outlineLines`.
5. **Doc comments use the language's own convention**, in this order: description, inputs, outputs, errors, acceptance tests. The reader's `doc(text)` must find the description, errors and tests again.
6. **Files that aren't edited say so** in the first lines, with the `GEN` text.
7. **Acceptance tests become skipped tests** in the language's usual test tool.
8. **The same graph gives the same bytes.** Sort anything that has no order, and use no dates or random names.
9. **Escape what people wrote.** Descriptions can hold quotes, backslashes and the end of your doc comment.

### Shared helpers

`CG.gen` has the parts every language needs. Use these before writing your own.

| Helper | What it gives you |
|---|---|
| `mark(lang, item, m)` | The marker comment, in your comment syntax |
| `GEN` | The sentence that says a file is generated |
| `line(s)`, `wrap(s, indent)` | Text on one line; text with each line indented |
| `order(inputs)` | Inputs in the order a signature needs: plain, `*`, keyword, `**` |
| `orderedNodes(g, lang)` | Your functions, with the ones that are called first |
| `outlineLines(g, n, m)` | The outline as text lines, without comment signs. It uses your `call` and `blockEnd` |
| `flows(g)` | The data arrows, worked out as calls. See below |
| `bridged(g, lang)` | The languages this project calls from yours. Empty without a bridge |

Data arrows become a wiring file when yours is the project's main language. `flows(g)` returns one entry for each connected set of arrows, and you write each one as a function:

```js
{ name,                      // the function's name, such as run_fit
  params: [{ name, type }],  // its inputs
  calls: [{ u: { n, m },     // the function to call, in the order to call them
            args: [{ p, v, skip }],
            outs: [] }],     // the variables that receive its outputs
  returns: [{ name, type }], // its outputs
  vars: [] }                 // type parameters its signature needs
```

In `args`, `p` is the input and `v` is the variable to pass. `p.self` marks the instance a method is called on. `skip` means no arrow arrives and the input has a default or is a `*` or `**` input, so leave it out. If your language has no defaults, pass `p.default` for those.

### Refusing what can't be written

If the graph can hold something your language can't compile, say so in `check` instead of generating broken code. Each function is optional:

```js
check: {
  type(g, t, { add }) {},      // each type
  function(g, n, { add }) {},  // each function node
  project(g, { add }) {}       // once
}
```

`add(id, message)` reports an error on that item. Name the problem and what to do: "Go only allows a * input as the last one. Move it to the end".

## `reader.js`

Three members are required. The rest have defaults that suit simple languages, so add one only when the check or a real project needs it.

```js
module.exports = {
  command: { env: 'CODEGRAPH_RUST', program: 'rust-parser' },
  locate,   // (root, g, project) -> { dir, name } or null
  parse     // (list, run) -> one parsed file for each [name, text]
};
```

`project` is only given when `root` is one folder of a project, graphed on its own (`codegraph src`). It is the project folder, so a reader can look at its manifest. A reader may ignore it.

The top of [reader-tools.js](reader-tools.js) lists every field a parser returns, and what each optional member receives. Rules for the parser:

- **Read, never run.** Parse the text. Don't import, build or execute the project.
- **Use a real parser**, not patterns, and nothing that has to be installed beyond the language itself if you can avoid it.
- **Handle many files in one run**, because starting a program is the slow part.
- **Report a file that doesn't parse** in its `error`, and carry on with the others.
- **Count offsets in code points**, not bytes or UTF-16 units. The check tests this with an emoji.
- **Return neutral types.** Put what can't be expressed in backticks. Only an output's type is read back, not its name.
- **Include trailing comments.** `headEnd` and `end` go to the end of their line, so a comment after the code isn't left behind when `sync` replaces it.
- **Say `uncertain`** when a call might mean something else. A wrong link is worse than none.

### What the project remembers

`packages(where)` returns what your reader has to find again, such as the package's name and folder. It is saved in `g.packages`, which all languages share. Return only strings, name the first field after your `id`, and start any other with it: `{ go: 'shapes', godir: 'internal/shapes' }`. Empty strings aren't saved, so treat a missing field as `''`. The same goes for `g.imports.<id>`, the import lines people add in the project's settings: read it as `g.imports.<id> || ''`.

### Doc comments

`docSections(text)` in `reader-tools.js` finds the sections Python and Julia use: `Args:`, `Returns:`, `Raises:` and `Acceptance:`, or the same as `#` headings. If your convention has other headings, write your own `doc(text)` and split on exactly the headings your `header` writes.

### What `sync` needs

`sync` changes people's real files, so test it on code that Code Graph didn't write.

| Member | Give it when |
|---|---|
| `srcDir(g)` | An imported project's code isn't in `folder(g)` |
| `indent` | Methods aren't indented by four spaces. Use `''` if they are written outside the class |
| `link(files, where)` | Something only shows once all files are read, such as which types have methods |
| `addImports` | A file must import what a new signature names |
| `joinHead(head, rest)` | A new header can't simply go on top of the old body |
| `keepDoc` | The old header holds something to keep. `sync` calls it only for functions without a marker, which is how imported code starts |

`header` never sees the old code. If a signature holds a name the body uses but the graph doesn't store, such as a receiver, put the old name back in `keepDoc`. Don't add a marker there: the next `sync` would skip `keepDoc` and lose the name.

## Calling another language

A pair of languages can call each other only through a bridge in `bridges/<a>-<b>.js`. Without one, Code Graph reports each such call or arrow as an error, so a new language doesn't need a bridge. Add one later as its own change, and copy the shape of [python-julia.js](bridges/python-julia.js). Load it after both languages, in `index.js` and `index.html`.

## Style

- Shared code never names a language. If it needs to know something, that is a field in the definition, and every language says its own answer.
- Two languages never import from each other. Only a bridge knows two.
- Comments are short, and say why.
- Messages people see are plain sentences, and say what to do.
- Add no npm packages.

## Before you say it's done

- [ ] `node languages/check.js` and `npm test` pass, with the language's own tools installed
- [ ] You built, formatted and tested a generated project, and a second `sync` changed nothing
- [ ] `git diff --stat` shows only your folder, `languages/index.js`, `index.html`, tests and docs
- [ ] `test/golden/expected/` is unchanged
- [ ] You imported a copy of a real project, ran `codegraph check`, changed a signature with `codegraph sync`, and it still builds
- [ ] The main README lists the language, the version it needs and its `CODEGRAPH_` variable
- [ ] The main README says what isn't supported yet
