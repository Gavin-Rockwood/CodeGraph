# codegraph

Design a codebase as a graph, generate code skeletons from it, and keep the two in sync. Works with Python, Julia, or both together.

Functions are nodes with typed input and output ports. Data-flow arrows connect them. You fill in the bodies; the tool handles signatures, imports, docstrings, and wiring. AI agents can read and edit the graph over MCP.

**[Try the demo](https://gavin-rockwood.github.io/CodeGraph/demo/)** in your browser, or read the [documentation](https://gavin-rockwood.github.io/CodeGraph/).

![The editor with a sample project: function cards joined by data arrows](docs/public/canvas.png)

## Set up

You need Node 20 or later. Python files need `python3` (3.9+) and Julia files need `julia` (1.6+), only to read the code. Nothing in your project is run or imported.

```
git clone https://github.com/Gavin-Rockwood/CodeGraph.git
cd CodeGraph
npm install
npm link     # adds the `codegraph` command; or run `node cli.js` directly
```

It isn't on npm: the `codegraph` package there is an unrelated project.

If Python or Julia isn't on your path, set `CODEGRAPH_PYTHON` or `CODEGRAPH_JULIA`.

## Start

```
cd my-project
codegraph
```

That opens the editor in your browser at `http://localhost:4177`. If there's no `graph.json` yet, it makes one first: from your Python or Julia code if there is any, empty if not.

```
codegraph ~/code/other-project    # a folder somewhere else
codegraph --blank                 # start empty even though there is code
codegraph --lang julia            # language of an empty graph
codegraph --no-open               # print the address, don't open a browser
```

It uses port 4177, or the next free one. If the editor is already running for that graph, it opens that one.

### Graph one folder

```
cd MyPackage.jl
codegraph src              # only the code in src, saved as codegraph_src.json
codegraph src/models       # codegraph_src_models.json
codegraph                  # the whole project, in graph.json
```

The graph is saved in the project folder, and both kinds can sit side by side, each with its own chat and rebuild. Every command that takes a folder works the same way, such as `codegraph check src`. `sync` on such a graph writes only inside that folder, apart from the notes for agents (`AGENTS.md` or `CODEGRAPH.md`).

A folder with its own `Project.toml`, `pyproject.toml`, `setup.py`, `setup.cfg` or `.git` is a separate project, and gets its own `graph.json`. So does any folder you pass to `init` or `--blank`. See [which graph a folder stands for](docs/cli-reference.md#which-graph-a-folder-stands-for).

Commit your code before the first `sync`.

## The graph

The editor is a canvas. The main building blocks:

- **Nodes** — functions, each with typed input and output ports
- **Edges** — data-flow arrows between ports (type-checked)
- **Call arrows** — dashed lines showing which functions call which
- **Boxes** — classes, Julia modules, or groups
- **Types** — records, enums, aliases, and abstract types (can span both languages)
- **Outline** — structured pseudo-code steps inside a function node

Views: default, files, calls, types, dependencies, compare, and data flow. Right-click anywhere for a menu that suits what you clicked, with **Add** for new functions, types, boxes and groups; on a function it also offers **Focus**. Files, calls, types, dependencies and data flow can each be arranged and grouped on their own.

Colour by language, file, build status, or review findings.

See [graph concepts](docs/graph-concepts.md) for a full reference.

## Commands

| Command | What it does |
|---|---|
| `open` | The same as plain `codegraph` |
| `init` | Starts an empty `graph.json`, in the folder itself |
| `import` | Builds `graph.json`, or the graph of one folder, from Python or Julia code |
| `serve` | Runs the editor without opening a browser |
| `sync` | Writes code from the graph. Finished function bodies are kept. `--dry-run` shows what would change |
| `check` | Lists differences between the code and the graph. Exits with 1 if there are any, so it works in CI |
| `review` | Lists circular files, functions nothing calls, pass-through functions, and similar |
| `problems` | Lists problems in the graph itself |
| `mcp` | Lets a model read the graph and propose changes |
| `listen` | Waits for a message in the editor's chat, prints it and exits |
| `connect` | Registers the agent server in a client tool |

See [CLI reference](docs/cli-reference.md) for full option details.

## Code generation

`codegraph sync` writes code from the graph, preserving function bodies that have already been implemented.

**Python:** `pyproject.toml`, typed function stubs with docstrings, `@dataclass`/`Enum`/`TypeAlias` definitions, pytest test scaffolding, and `wiring.py` for data-flow functions (do not edit).

**Julia:** `Project.toml`, module with `include()` tree, `struct`/abstract type/enum definitions, function stubs with docstrings, and `wiring.jl` (do not edit).

**Mixed projects** also get `julia_bridge.py` and `python_bridge.jl` with full type conversion between the two runtimes.

Generated projects include `AGENTS.md` — instructions for the coding agent that fills in function bodies, including the build order and allowed call graph.

## Connect a model

Register it once and it works in every codebase:

```
codegraph connect claude            # Claude Code
codegraph connect codex             # Codex
codegraph connect gemini            # Gemini CLI
codegraph connect opencode
codegraph connect cursor
codegraph connect lmstudio
codegraph connect claude-desktop
```

Add `--print` to see what it would run or write without doing it. When it edits a config file, it keeps your other settings and saves a `.bak-codegraph` backup.

For any other client, `codegraph connect` on its own prints a snippet. Anything that speaks MCP over stdio can run `node /path/to/codegraph/cli.js mcp`.

**Over HTTP.** While the editor is running, MCP is also served at the address it prints (e.g. `http://localhost:4177/mcp`). Only programs on this machine can reach it.

The model's changes appear in the editor as proposals to accept or reject. `--apply` (on `connect` or `mcp`) lets it write changes directly; HTTP always proposes.

Things to ask it:

- "Start a Code Graph project for this codebase."
- "Fill in the missing descriptions in the graph, one file at a time."
- "Outline `fit_resonances` from its description."
- "Implement the next function in the graph, then run codegraph check."

See [MCP integration](docs/mcp-integration.md) for setup details and a full tool reference.

## Agent Chat

In the editor (the one `codegraph` serves on your computer) you can open a small chat on a function, type or class box and say what you want. Select the box and press **Agent Chat** in the panel on the right, or press the **Agent Chat** button in the top bar (just **Chat** in a narrow window). The top-bar button has a dot that is lit while an agent is attached, and a count of answers you haven’t read. Enter sends and Shift+Enter starts a new line. An agent session you already have running receives it, answers, and proposes changes to that node's description, inputs, outputs, errors, tests, outline or file. You accept or reject them as usual (unless the agent server was started with `--apply`).

With the editor open, tell the agent:

> Attach to the Code Graph chat and answer until I say stop

It waits for messages in one of two ways:

- **`wait_for_chat`** (any MCP client): the agent calls it again and again. This uses some tokens while idle, and it is told to stop after 30 minutes without a message from you.
- **`codegraph listen`** (clients that are woken when a background command finishes, such as Claude Code): the command waits, prints the message and exits. It costs nothing while idle.

The history is kept in `.codegraph/chat.json` in the project folder. The folder ignores itself in git.

## Planning a rebuild

A rebuild is for reshaping code that already exists: you change the graph, and an agent changes the code for those edits only.

1. Press **Plan rebuild** in the top bar.
2. Edit the graph as usual. Old connections stay faded beside the new ones, and the panel lists each change.
3. Press **Submit to agent**. An attached agent gets the job in the chat. Otherwise, tell an agent you have open in the project:

> Do the Code Graph rebuild

When the agent says it is done, the tool checks the code: planned functions must exist, and changes outside the plan need a stated reason. The check has [limits](docs/mcp-integration.md#limits-of-the-check), so review the changes as you would any other.

See [planning a rebuild](docs/guide.md#plan-a-rebuild).

A connected agent can also arrange the Default view for you: say how to group a project, accept the proposal, then plan a refactor from it. See [organize the view, then refactor](docs/mcp-integration.md#organize-the-view-then-refactor). In the editor, **Agent Reorganization** does this by chat with a live preview, round by round. Restart running editors and agent sessions after updating.

## Which folder the model works on

The first of these that applies:

1. The folder given to `codegraph mcp <folder>` (or `connect --root <folder>`). The server then stays on it.
2. `CODEGRAPH_ROOT`
3. `CLAUDE_PROJECT_DIR`, which Claude Code sets automatically
4. The nearest folder at or above the current one that has a `graph.json` or a `codegraph_*.json`
5. The current folder

In a folder with several graphs, the model works on the one you opened last in the editor. If you name a folder that has a graph of its own above it, such as `<project>/src`, it uses that graph.

If there's no graph there, the model can make one (`start_project`) or switch to another (`open_project`). Desktop apps such as Claude Desktop and LM Studio aren't started inside a codebase, so tell the model the folder's path, or use `--root`.

## How code and nodes stay matched

Generated functions carry a `# node` comment. It lets `sync` follow a function through a rename or a move — leave it in place. Imported functions have no comment and are matched by name, file, and types.

## Adding a language

Each language is its own folder in [`languages/`](languages/), with its rules, code generation, toolbar and parser. [`languages/README.md`](languages/README.md) explains how to write one, for people and for coding agents:

> Read languages/README.md and add Rust to Code Graph

`node languages/check.js languages/<name>` checks that a new language follows the common structure and that its code survives a round trip.

## Limits

- Calls the parser can't settle by reading the code are marked uncertain.
- `sync` never deletes code. A function removed from the graph is reported by `check`.
- Moving an existing type to another file, and changing one-line Python functions, are left to you.
- After a move, check the file's imports.
- In mixed projects, class methods can't be called from the other language.
- A model can't run `sync`, apart from the narrow [`write_rebuild_skeletons`](docs/mcp-integration.md#rebuilds) during a rebuild. Run it yourself, or use Code > Write code to disk in the editor, before asking it to implement new functions.
- No project is made in your home folder or at the root of a disk.
- `cd src && codegraph` starts a separate project in `src`. To graph `src` as part of the project, run `codegraph src` from the project folder.
- On Windows, if a client's command is a `.cmd` script, `connect` prints the command for you to run.

## Tests

```
npm test
```

## Docs

The site and demo are built by `npm run docs:build` and published by GitHub Actions on a push to `main`.

- [Getting started](docs/guide.md)
- [CLI reference](docs/cli-reference.md)
- [Graph concepts](docs/graph-concepts.md)
- [MCP / AI integration](docs/mcp-integration.md)
