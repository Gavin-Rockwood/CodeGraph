# codegraph

Design a codebase as a graph, and keep the graph and the code in step. Works with Python, Julia, or both together.

## Set up

You need Node 20 or later. Python files need `python3` (3.9 or later) and Julia files need `julia` (1.6 or later), only to read the code. Nothing in your project is run or imported.

    cd codegraph
    npm install
    npm link          # adds the `codegraph` command; or run `node cli.js` directly

If Python or Julia isn't on your path, set `CODEGRAPH_PYTHON` or `CODEGRAPH_JULIA`.

## Start

    cd my-project
    codegraph

That opens the editor in your browser. If there's no `graph.json` yet, it makes one first: from your Python or Julia code if there is any, empty if not.

    codegraph ~/code/other-project    # a folder somewhere else
    codegraph --blank                 # start empty even though there is code
    codegraph --lang julia            # language of an empty graph
    codegraph --no-open               # print the address, don't open a browser

It uses port 4177, or the next free one. If the editor is already running for that folder, it opens that one.

Importing only writes `graph.json`. Commit your code before the first `sync`.

## Commands

| Command | What it does |
|---|---|
| `open` | The same as plain `codegraph` |
| `init` | Starts an empty `graph.json` |
| `import` | Builds `graph.json` from Python or Julia code |
| `serve` | Runs the editor without opening a browser. Starts an empty graph if there is none |
| `sync` | Writes code from the graph. Finished function bodies are kept. `--dry-run` shows the changes first |
| `check` | Lists differences between the code and the graph. Exits with 1 if there are any, so it works in CI |
| `review` | Lists circular files, functions nothing calls, pass-through functions and similar |
| `problems` | Lists problems in the graph itself |
| `mcp` | Lets a model read the graph and propose changes |
| `connect` | Sets up `mcp` in a client |

## Connect a model

Register it once and it works in every codebase:

    codegraph connect claude            # Claude Code
    codegraph connect codex             # Codex
    codegraph connect gemini            # Gemini CLI
    codegraph connect opencode
    codegraph connect cursor
    codegraph connect lmstudio
    codegraph connect claude-desktop

Add `--print` to see what it would run or write without doing it. When it edits a config file, it keeps your other settings and saves the old file next to it as `.bak-codegraph`. A file with comments is left alone, and you get a snippet to paste.

For any other client, `codegraph connect` on its own prints a snippet. Anything that speaks MCP over stdio can run `node /path/to/codegraph/cli.js mcp`.

**Over HTTP.** While the editor is running it also serves MCP for its folder, at the address it prints, such as `http://localhost:4177/mcp`. Only programs on this computer can reach it.

The model's changes appear in the editor as proposals to accept or reject. `--apply` (on `connect` or `mcp`) lets it change the graph directly; HTTP always proposes.

Things to ask it:

- "Start a Code Graph project for this codebase."
- "Fill in the missing descriptions in the graph, one file at a time."
- "Outline `fit_resonances` from its description."
- "Implement the next function in the graph, then run codegraph check."

## Which folder the model works on

The first of these that applies:

1. The folder given to `codegraph mcp <folder>` (or `connect --root <folder>`). The server then stays on it.
2. `CODEGRAPH_ROOT`
3. `CLAUDE_PROJECT_DIR`, which Claude Code sets
4. The nearest folder at or above the current one that has a `graph.json`
5. The current folder

If there's no graph there, the model can make one (`start_project`) or switch to another (`open_project`). Desktop apps such as Claude Desktop and LM Studio aren't started inside a codebase, so tell the model the folder's path, or use `--root`.

## How code and nodes stay matched

Generated functions carry a `# node` comment. It lets `sync` follow a function through a rename or a move, so leave it in place. Imported functions have no comment and are matched by name, file and types.

## Limits

- Calls the parser can't settle by reading the code are marked uncertain.
- `sync` never deletes code. A function removed from the graph is reported by `check`.
- Moving an existing type to another file, and changing one-line Python functions, are left to you.
- After a move, check the file's imports.
- In mixed projects, class methods can't be called from the other language.
- A model can't run `sync`. Run it yourself, or use Code > Write code to disk in the editor, before asking it to implement new functions.
- No project is made in your home folder or at the root of a disk.
- `codegraph` in a subfolder of a project starts a new project for that subfolder.
- On Windows, if a client's command is a `.cmd` script, `connect` prints the command for you to run.

## Tests

    npm test
