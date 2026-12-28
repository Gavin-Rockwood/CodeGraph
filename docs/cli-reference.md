# CLI Reference

CodeGraph is invoked through the `codegraph` command. All commands accept an optional `folder` argument; it defaults to the current working directory.

```
codegraph [folder]
codegraph <command> [folder] [options]
```

---

## Which graph a folder stands for

`codegraph src`, run in a project folder, makes a graph of only the code in `src`. It is saved in the project folder as `codegraph_src.json` (`src/models` gives `codegraph_src_models.json`). Plain `codegraph` still graphs the whole project in `graph.json`.

A `[folder]` argument is read this way, by every command except `init` and `connect`:

1. No folder, or the current one: the whole project.
2. A folder that already has a graph of its own in a project above it: that graph. This also works with an absolute path, from anywhere.
3. A folder that is a project of its own: its `graph.json`. That is one with `Project.toml`, `pyproject.toml`, `setup.py`, `setup.cfg` or `.git`, or one with a `graph.json` when the current folder has none of those.
4. A folder inside the current one: a graph of just that folder. The current folder has to look like a project (one of the files above, or a graph), unless the folder is `src` or inside it. Never in your home folder or at the root of a disk.
5. Anything else: its `graph.json`.

`init` and `open --blank` always make a project in the folder itself.

If the folder already had a `graph.json` when rule 4 applies, it is left alone, and `cd src && codegraph` still opens it. Two folders that give one file name, such as `src/models` and `src_models`, can't both have a graph.

A graph of one folder reads and writes only that folder. The exception is `AGENTS.md` or `CODEGRAPH.md`, which `sync` writes in the project folder. A Julia folder with no main file of its own gets none: `sync` tells you which `include` to add.

---

## `open` (default)

```
codegraph [open] [folder] [options]
```

Opens the browser-based graph editor. Running `codegraph` with no command is equivalent to `codegraph open`.

If the graph does not exist yet:
- If the folder contains Python or Julia source files, they are imported automatically.
- Otherwise (or with `--blank`), an empty `graph.json` is created. A graph of one folder is never empty: with no code to read, you get an error and nothing is created.

A browser tab is opened automatically. Press Ctrl-C to stop the server.

An MCP server is also started at `http://localhost:4177/mcp` for agent integration.

| Option | Description |
|---|---|
| `--blank` | Force an empty graph. Errors if `graph.json` already exists. |
| `--lang python\|julia` | Language for a new blank project. Ignored when the graph is made from code. |
| `--port n` | Use exactly this port. Without it, the first free one from `4177` to `4197`. |
| `--no-open` | Start the server without opening a browser tab. |
| `--name` | Name for a new project. Defaults to the folder's name. |

If the editor is already running for that graph, `codegraph` opens that one. CodeGraph won't create a project in your home folder or at the root of a disk.

---

## `init`

```
codegraph init [folder] [options]
```

Creates a `graph.json` with an empty graph. Does not start a server or open a browser.

| Option | Description |
|---|---|
| `--lang python\|julia` | Language for the project. |
| `--name` | Project name. |

---

## `import`

```
codegraph import [folder] [options]
```

Reads Python or Julia source files in the folder and builds `graph.json` from them. Imports functions, classes, types, call relationships, and file layout.

| Option | Description |
|---|---|
| `--force` | Overwrite an existing graph of the same folder. |
| `--name` | Project name. |

---

## `serve`

```
codegraph serve [folder] [options]
```

Starts the editor without opening a browser. If there's no `graph.json`, it starts an empty one, even if the folder has code; run `codegraph import` first to build it from the code. A graph of one folder, as in `serve src`, is imported from the code instead. The editor only answers requests from the same computer.

| Option | Description |
|---|---|
| `--port n` | As for `open`. |
| `--lang python\|julia` | Language, if it starts an empty graph. |
| `--name` | Project name, if it starts an empty graph. |

---

## `sync`

```
codegraph sync [folder] [options]
```

Writes code from the graph to disk. It refuses if the graph has errors (see [`problems`](#problems)). Commit your code before the first sync.

- **Functions that aren't written yet** get a stub with the signature, docstring and outline.
- **Functions you have written** keep their body. If the design changed, the signature and docstring are updated.
- **Functions whose file changed** in the graph are moved. Check their imports afterwards.
- **Functions removed from the graph** stay in the code, and `check` reports them.

These files belong to the generator, so don't edit them. A project only gets the ones it needs:
- `wiring.py` / `wiring.jl`
- `julia_bridge.py` / `python_bridge.jl`
- `errors.py` / `errors.jl`
- `src/<Module>.jl` (Julia root module file; left alone if the graph was imported from existing code)
- `AGENTS.md` (written to `CODEGRAPH.md` instead if you have an `AGENTS.md` of your own)

It can't change the signature of a one-line Python function, or move an existing type to another file. It tells you when one needs doing by hand.

| Option | Description |
|---|---|
| `--dry-run` | Print what would change without writing any files. |

---

## `check`

```
codegraph check [folder]
```

Compares source code on disk against the graph. Reports:

- Functions that are missing, in another file, or have a different signature
- Functions in the code that aren't in the graph
- Calls that a function's node doesn't list
- Generated files that were edited or are out of date

It also counts how many functions are implemented and records that in `graph.json`. Exits with code `1` if there are differences, so it works in CI. Unfinished functions don't count as differences.

---

## `review`

```
codegraph review [folder]
```

Lists structural issues worth simplifying — for example, circular file dependencies, functions nothing calls, very long parameter lists, or pass-through functions. Does not modify anything.

---

## `problems`

```
codegraph problems [folder]
```

Lists problems inside the graph itself, such as type mismatches on data arrows or references to undefined types. They are listed as problems, unfinished parts, or things that were already in the imported code.

---

## `mcp`

```
codegraph mcp [folder] [options]
```

Starts an MCP (Model Context Protocol) server on stdin/stdout for AI agent integration.

By default, agent edits arrive as *proposals* that must be accepted in the browser editor. With `--apply`, edits are written directly without requiring manual review.

| Option | Description |
|---|---|
| `--apply` | Write agent edits directly instead of queuing them as proposals. |

---

## `listen`

```
codegraph listen [folder] [options]
```

Waits for a message in the chat of the editor running for this folder, prints it (with the node it is about) and exits with code `0`. It exits with `1` if no editor is open, or if the editor closes while it waits. The folder and graph are chosen as for `mcp`.

| Option | Description |
|---|---|
| `--timeout seconds` | Give up after this long and say there is no message. Without it, wait indefinitely. |

---

## Agent Chat

A chat on a function, type or class box in the editor, answered by an agent session you already have running. Tell the agent: "Attach to the Code Graph chat and answer until I say stop".

It waits either by calling the `wait_for_chat` MCP tool in a loop, which works in every client but uses some tokens while idle, or by running `codegraph listen` in the background, which costs nothing while idle and needs a client that is woken when the command finishes. Its edits are proposals unless the server has `--apply`. The history is kept in `.codegraph/chat.json`, or in `.codegraph/codegraph_src/chat.json` for a graph of `src`.

---

## Rebuilds

A rebuild is planned and submitted in the editor (**Plan rebuild**), and there is no command for it. An agent running `codegraph listen` is given the job when you press **Submit to agent**. Without one, tell an agent session "Do the Code Graph rebuild". It uses the [rebuild tools](./mcp-integration#rebuilds), which don't need the editor to be open. The state is kept in `.codegraph/rebuild.json` and `.codegraph/rebuild-source.json`, or under `.codegraph/codegraph_src/` for a graph of `src`.

---

## `connect`

```
codegraph connect [client] [options]
```

Registers the MCP server with a supported AI client tool. Supported clients: `claude`, `codex`, `gemini`, `cursor`, `opencode`, `lmstudio`, `claude-desktop`. Without a client name, prints a generic MCP config snippet.

Add `--print` to preview what would be run or written without executing it. When it edits a config file, it saves a `.bak-codegraph` backup of the original.

| Option | Description |
|---|---|
| `--apply` | Register the server in direct-apply mode. |
| `--root path` | Pin the MCP server to a specific project folder. |
| `--name` | Name to register the server under (default: `codegraph`). |
| `--print` | Print the command or config that would be used without executing it. |

---

## Environment variables

| Variable | Purpose |
|---|---|
| `CODEGRAPH_PORT` | Default base port. Overrides the built-in default of `4177`. |
| `CODEGRAPH_ROOT` | Default project folder for the MCP server. |
| `CODEGRAPH_PYTHON` | Path to the Python interpreter. |
| `CODEGRAPH_JULIA` | Path to the Julia binary. |
| `CLAUDE_PROJECT_DIR` | Fallback project folder. Set automatically by Claude Code. |
