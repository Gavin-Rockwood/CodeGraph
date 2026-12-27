# To do

## Give each language its own folder under `languages/`

**Status:** planned, not started. Start after the two changes now in progress (chat with an agent on a node plus the typing-lag fix, and collapsing functions with many methods) are finished, because they edit the same files. This plan was written against the code on 27 December 2026 and names functions rather than line numbers. Search for the names again before starting.

**Goal:** everything that is specific to a language lives in `languages/<name>/`, so that adding a language means adding one folder and listing it once, without editing the shared code.

### Where language code lives today

| File | What is specific to Python or Julia |
|---|---|
| `parse_py.py`, `parse_jl.jl` | The parsers. Both already return the same shape of data, which is the best starting point we have. |
| `core.js` | File extensions (`EXT`), keywords, exceptions, valid names (`okIdent`), Julia type names, `includeOrder`, and rules inside `validate`. `languages`, `other`, `convert`, `newBox`, `blank` and `normalize` assume there are exactly two languages. |
| `gen.js` | Type spelling, headers, functions, type definitions and whole-project output for both (`python`, `julia`), plus the two bridges (`pyBridge`, `jlBridge`). |
| `project.js` | Choosing and running the parser (`parseTexts`), finding the source folder (`locate`), Julia modules (`julModules`), working out what a call refers to (`resolver`), and many "is it Julia?" checks in `importProject`, `match`, `differs` and `sync`. |
| `app.js`, `views.js`, `index.html` | Names, colours, tags, the toolbar for each language (`TOOLS`), form labels, and the New Python and New Julia buttons. |
| `mcp.js`, `cli.js`, `store.js`, `connect.js` | Lists of allowed languages, file path rules (`fileTag`), help text, and `CODEGRAPH_PYTHON` / `CODEGRAPH_JULIA`. |

### Target layout

```
languages/
  index.js            the list of languages, for Node
  README.md           how to add a language
  python/
    language.js       names, rules and code generation; runs in the browser and in Node
    reader.js         finds, parses and resolves source files; Node only
    parse.py          today's parse_py.py
  julia/
    language.js
    reader.js
    parse.jl          today's parse_jl.jl
  bridges/
    python-julia.js   calls between the two, in both directions
```

### Decisions

- **Two files per language.** The editor loads plain scripts with no build step, so anything the page needs can't use `fs` or start a process. That is the line between `language.js` and `reader.js`.
- **Languages register themselves.** `core.js` gets `CG.addLanguage(def)` and `CG.lang(id)`. Shared code asks the language for what it needs instead of testing for `'julia'`.
- **The load order is core, then languages, then bridges, then gen, views and app.** `gen.js` and `views.js` copy names out of `CG` when they load, so languages must be registered first.
- **The neutral type names (`float`, `list[T]`, `index`) stay in `core.js`.** Each language only says how it spells them.
- **Bridges belong to a pair of languages.** With no bridge for a pair, a call or arrow between them is reported as a problem, not written as broken code.
- **Existing `graph.json` files keep working.** Keep the `imports.python`, `imports.julia`, `packages.python`, `packages.julia` and `packages.pydir` fields as they are. A new language adds its own key. Text saved under a language that isn't installed is kept, not dropped.
- **Moving comes before improving.** Generated code must stay identical, byte for byte, until step 6.

### What a language provides

`language.js`:

| Field | Meaning |
|---|---|
| `id`, `label`, `tag`, `ext`, `color` | `'python'`, `'Python'`, `'py'`, `'.py'`, and light and dark colours |
| `keywords`, `exceptions`, `isName(s)` | Used by `validate` |
| `features` | `modules`, `overloads`, `classMethodsInClassFile`, `includeOrder`: replaces most "is it Julia?" checks |
| `tools`, `labels` | Toolbar buttons, and wording such as "Decorators" or "Macros" |
| `type(t)`, `header(g, n, m)`, `fn(g, n, m)`, `typeDef(g, t, methods)` | Spelling one piece of code |
| `project(g, F)`, `outPath(g, n, m, F)`, `generatedOnly(g, F)` | Writing the whole project |
| `validate(g, add, note)` | Rules only this language has |

`reader.js`:

| Function | Meaning |
|---|---|
| `command` | The environment variable and default program, such as `CODEGRAPH_PYTHON` and `python3` |
| `locate(root, g)` | Where the source is, or `null` |
| `parse(list)` | `[[name, text]]` to parsed files, in the shape both parsers return today |
| `resolver(files, info)` | Turns a called name into a node, or marks it uncertain |

### Steps

Each step ends with `npm test` passing and its own commit. Run the tests with Julia installed, because the Julia round trip is skipped without it.

- [ ] **1. Pin today's behaviour.** Add `test/golden.test.js` with fixed graphs for Python only, Julia only, and both together with calls in each direction. Save everything `CG.generate` returns and compare it exactly. Do the same for `importProject` on a small Python package and a small Julia package. The current tests don't cover a mixed project, so this has to come first.
- [ ] **2. Add the registry and move the simple facts.** Create `languages/index.js` and both `language.js` files with labels, extensions, keywords, exceptions, name rules and features. Replace the fixed two-language lists in `core.js`, `mcp.js` and `cli.js`. Three places list the app's files by hand and must learn about the new ones: the page routes in `server.js`, `files` in `package.json`, and the download button (`toolBtn`) in `app.js`. Test that every script in `index.html` is served, and that `npm pack --dry-run` includes `languages/`.
- [ ] **3. Move code generation.** Move the Python and Julia parts of `gen.js` into their `language.js`, and both bridges into `languages/bridges/python-julia.js`. Wiring, outlines, `AGENTS.md` and `zip` stay in `gen.js`. The golden files must not change. Make `validate` report a call or arrow between two languages that have no bridge.
- [ ] **4. Move reading.** Move the parsers and the language parts of `project.js` into each `reader.js`. `project.js` keeps the shared import, match, check and sync. `connect.js` takes its environment variables from `command`. Test that a missing `python3` or `julia` still gives today's message.
- [ ] **5. Move the editor's language parts.** Build the language menu, colours, toolbar, form labels and New project buttons from the registry. "Convert a copy" currently flips between two languages, so it needs a target to choose once there are three. Check Python, Julia and mixed projects in the browser.
- [ ] **6. Prove it with a third language.** Register a tiny made-up language from a test folder, with no edits to shared files. Test that it appears in the language lists, creates a blank project, writes a file, reads it back, and reports a call to Python as unsupported. Then search the shared files for `python` and `julia`; what remains should be old-format support and examples only.
- [ ] **7. Write it down.** Add `languages/README.md` with the two tables above and a checklist for a new language. Update the README and `docs/`.

### Watch for

- A saved graph that uses a language this copy doesn't have. `normalize` turns an unknown language into the default today, which would silently relabel functions. It should stop with a clear message.
- A folder with several languages in it. Import picks the main language by counting functions, comparing only two.
- Two languages that share a folder such as `src/`. Julia always uses `src/` today, and Python can too.
- Installs made with `npm link`, and copies unpacked from the download button. Both must find `languages/`.

**Done when:** a new language needs only its own folder and one line in each load list (`languages/index.js` and `index.html`), the golden files are unchanged, and all tests pass.
