# CLI Reference

CodeGraph is invoked through the `codegraph` command. All commands accept an optional `folder` argument; it defaults to the current working directory.

```
codegraph [folder]
codegraph <command> [folder] [options]
```

---

## `open` (default)

```
codegraph [open] [folder] [options]
```

Opens the browser-based graph editor. Running `codegraph` with no command is equivalent to `codegraph open`.

If `graph.json` does not exist in the target folder:
- If the folder contains Python or Julia source files, they are imported automatically.
- Otherwise (or with `--blank`), an empty graph is created.

A browser tab is opened automatically. Press Ctrl-C to stop the server.

An MCP server is also started at `http://localhost:4177/mcp` for agent integration.

| Option | Description |
|---|---|
| `--blank` | Force an empty graph. Errors if `graph.json` already exists. |
| `--lang python\|julia` | Language for a new blank project. |
| `--port n` | Port number (default: `4177`; tries up to `4177+20`). |
| `--no-open` | Start the server without opening a browser tab. |
| `--name` | Project name. |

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
| `--force` | Overwrite an existing `graph.json`. |
| `--name` | Project name. |

---

## `serve`

```
codegraph serve [folder] [options]
```

Starts the graph editor server without opening a browser. Useful for remote or headless environments, or when you want to open the browser manually.

| Option | Description |
|---|---|
| `--port n` | Port number (default: `4177`). |

---

## `sync`

```
codegraph sync [folder] [options]
```

Writes code from the graph to disk. Existing function bodies are preserved — only stub functions (those raising `NotImplementedError` in Python or `error("not implemented")` in Julia) are written.

Always regenerated on every sync:
- `AGENTS.md`
- `wiring.py` / `wiring.jl`
- `julia_bridge.py` / `python_bridge.jl`
- `src/<Module>.jl` (Julia root module file)

| Option | Description |
|---|---|
| `--dry-run` | Print what would change without writing any files. |

---

## `check`

```
codegraph check [folder]
```

Compares source code on disk against the graph. Reports:

- Functions whose signatures have drifted from the graph
- Functions that are still unimplemented stubs

Exits with code `1` if any differences are found. Intended for use in CI pipelines.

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

Lists problems inside the graph itself, such as type mismatches on data arrows or references to undefined types. Issues are categorised as errors, notes, or already-known.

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
