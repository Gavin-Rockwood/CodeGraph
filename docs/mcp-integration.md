# MCP / AI Integration

CodeGraph includes an [MCP](https://modelcontextprotocol.io) (Model Context Protocol) server. An AI agent can read the graph, propose or apply design changes, and implement functions in dependency order.

---

## Proposals vs. apply

**Proposals mode** (default): The agent's edits arrive as proposals in the browser editor. You review them and accept or reject each one. This is the safe default for collaborative work.

**Apply mode** (`--apply`): Edits are written directly to `graph.json`. Use this when you want the agent to work without review — for example, in an automated pipeline.

The editor's HTTP endpoint (`/mcp`) always uses proposals mode.

---

## Setup

### One-time registration

```bash
codegraph connect claude     # Claude Code
codegraph connect codex      # Codex
codegraph connect gemini     # Gemini CLI
codegraph connect cursor     # Cursor
codegraph connect opencode
codegraph connect lmstudio
codegraph connect claude-desktop
```

This registers the server globally with the client. It works across all your projects from that point on.

### Preview before running

```bash
codegraph connect claude --print
```

Prints what it would run or write without executing it.

### Pin to a specific folder

```bash
codegraph connect claude --root /path/to/project
```

The server will always work on that folder regardless of where the agent is started. Useful for desktop AI apps (Claude Desktop, LM Studio) which aren't launched from inside a project.

### Direct-apply mode

```bash
codegraph connect claude --apply
```

### Manual / stdio

```bash
codegraph mcp [folder]          # proposals mode
codegraph mcp [folder] --apply  # direct-apply mode
```

This starts the MCP server on stdin/stdout. Use it in any MCP client config file.

### Via the browser editor

When you run `codegraph`, it also starts MCP at `http://localhost:4177/mcp`. Clients that connect to a URL can use this address instead of `codegraph connect`. Use the port it prints. Only programs on the same machine can reach it, and it always uses proposals mode.

---

## MCP tools

### Reading

| Tool | Description |
|---|---|
| `get_overview` | Lists all files, functions with signatures, types, and data-flow wiring. Start here. |
| `get_function` | Full detail for one function: description, all methods, outline, calls, callers, arrows, file. |
| `get_problems` | Problems in the graph and structural review findings. |
| `check_code` | Compares code on disk against the graph (same as `codegraph check`). |
| `next_function` | The next function to implement, in topological dependency order. |

### Designing

| Tool | Description |
|---|---|
| `start_project` | Create `graph.json` from existing code or as blank. |
| `add_function` | Add a new function node. |
| `update_function` | Change a function's name, inputs, outputs, errors, tests, or type parameters. |
| `add_method` | Add another overload to a function. |
| `set_description` | Write what a function or type does. |
| `set_outline` | Lay out a function's internal steps and the functions it calls. Calls are type-checked. |
| `add_type` | Add a data type (record, abstract, enum, or alias). |
| `connect` | Connect an output port to an input port with a data arrow (`"functionA.output"` → `"functionB.input"`). |
| `disconnect` | Remove the data arrow into an input. |
| `add_call` | Allow a function to call another. |
| `remove_call` | Remove a call relationship. |
| `set_file` | Assign a function, method, or type to a file. |
| `remove` | Remove a function or type. |
| `propose_changes` | Several changes as one atomic proposal (all accepted or all rejected together). It can also change a type (`update_type`). |
| `open_project` | Switch to a different project folder. |

---

## Agent Chat

A chat on each function, type and class box in the editor, answered by an agent session you already have running. The editor must be open for the folder, on the default ports (4177 to 4197, or from `CODEGRAPH_PORT`).

Tell the agent: "Attach to the Code Graph chat and answer until I say stop".

| Tool | Description |
|---|---|
| `wait_for_chat` | Waits for your next message (`wait_seconds`, default 45, at most 50) and returns it with the node's current detail. |
| `reply_in_chat` | Answers a message (`message_id`, `text`). With `ops`, as in `propose_changes`, it also changes the node. |

There are two ways of waiting:

- Calling `wait_for_chat` in a loop works in every client. It uses some tokens while idle, so after 30 minutes without a message from you the agent is told to stop.
- Running `codegraph listen` as a background command suits clients that are woken when it finishes, such as Claude Code. It costs nothing while idle, and the agent runs it again after each reply.

Edits are proposals that you accept or reject. With `--apply` they are written directly. The history is kept in `.codegraph/chat.json` (the last 500 messages); the folder ignores itself in git.

---

## Which folder the server uses

The first of these that applies:

1. The folder given to `codegraph mcp <folder>` or `connect --root <folder>`. The server stays on it.
2. `CODEGRAPH_ROOT` environment variable.
3. `CLAUDE_PROJECT_DIR`, which Claude Code sets automatically.
4. The nearest folder at or above the working directory that contains a `graph.json`.
5. The working directory.

If there's no graph in the resolved folder, the agent can create one with `start_project` or switch to another with `open_project`.

---

## Recommended workflow

```
1. codegraph connect claude       # one-time setup

2. cd my-project
   codegraph                      # open the editor

3. Ask Claude to design the project:
   "Add functions for X, Y, Z with these signatures..."

4. Review and accept proposals in the editor.

5. Click Code > Write code to disk  (or: codegraph sync)

6. Ask Claude to implement:
   "Call next_function, write the body, call check_code, repeat."
```

The generated `AGENTS.md` file (in your project after sync) contains the full build order, the allowed call graph per function, and rules for the agent to follow.

---

## Tips

- Use `propose_changes` to group related edits into one atomic proposal so you can accept or reject them together.
- `set_outline` type-checks calls against the graph, so it catches wiring errors before code is written.
- `check_code` is fast; call it after each function to catch drift early.
- To see proposals on the canvas, press **Show on the canvas** in the Proposed changes window, or choose the Compare view.
- For desktop AI apps (Claude Desktop, LM Studio), use `--root` to pin the server to your project. Desktop apps aren't launched from inside a project directory, so automatic folder detection won't find `graph.json`.
