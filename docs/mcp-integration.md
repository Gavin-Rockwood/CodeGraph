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
| `get_overview` | Lists all files, functions with signatures, types, and data-flow wiring, with their tags. Start here. A large graph is summarised by file or folder with counts and function names; `file` (a file or folder) gives the signatures. |
| `get_function` | Full detail for one function: description, all methods, outline, calls, callers, arrows, file. |
| `get_layout` | How the Default view is arranged: modules, groups and classes with their contents, what is in no group, how the groups connect, and a guide to arranging it. A large graph is summarised; `inside` (a group or module) or `file` (a file or folder) lists members with ids. |
| `get_problems` | Problems in the graph and structural review findings. |
| `check_code` | Compares code on disk against the graph (same as `codegraph check`). |
| `next_function` | The next function to implement, in topological dependency order. |

### Designing

| Tool | Description |
|---|---|
| `start_project` | Create `graph.json` from existing code or as blank. From code, a `path` to a folder inside a project makes a graph of just that folder. |
| `add_function` | Add a new function node. |
| `update_function` | Change a function's name, inputs, outputs, errors, tests, or type parameters. |
| `add_method` | Add another overload to a function. |
| `set_description` | Write what a function or type does. |
| `set_outline` | Lay out a function's internal steps and the functions it calls. Calls are type-checked. |
| `set_tags` | Replace the tags of a function, type or class. Tags never reach the code. |
| `add_type` | Add a data type (record, abstract, enum, or alias). |
| `connect` | Connect an output port to an input port with a data arrow (`"functionA.output"` → `"functionB.input"`). |
| `disconnect` | Remove the data arrow into an input. |
| `add_call` | Allow a function to call another. |
| `remove_call` | Remove a call relationship. |
| `set_file` | Assign a function, method, or type to a file. |
| `remove` | Remove a function or type. |
| `arrange` | Group things in the Default view. The agent says what belongs together, by name or by whole files and folders (`files`), and CodeGraph computes the positions. Code never changes. |
| `propose_changes` | Several changes as one atomic proposal (all accepted or all rejected together). It can also change a type (`update_type`). |
| `open_project` | Switch to a different project folder. |

---

## Organize the view, then refactor

Open a project you already have, have an agent group it the way you think about it, and plan a refactor from that picture.

After updating CodeGraph, restart running editors (`codegraph`) and agent sessions, so both have the new tools.

1. In the project folder, run `codegraph`. If there is no graph yet, ask the agent to create one from the code.
2. Say how you want it grouped:

   > Arrange the Code Graph view: one group for loading data, one for fitting, one for plotting. Put shared helpers in their own group.

   > Group this project by stage of the pipeline. Tell me what principle you used.

3. The agent reads `get_layout` and sends one `arrange` proposal. In the editor, press **proposals**, then **Show on the canvas** to look at it. **Accept** it, or reject it and say what to change. Further requests, such as "move the parsers into Loading", work the same way. New groups, and others that have to be placed, sit in the order the agent lists them, left to right then down. On a graph of more than 60 functions, a proposal that also edits the design is drawn with only what changed, so send the arrangement on its own.
4. When the picture is right, talk about the refactor:

   > Compare the groups with the files. Where do they disagree? I want each group to live in its own file.

5. Press **Plan rebuild** before accepting any design edit, so that the edits are counted as part of the rebuild.
6. Ask for the plan:

   > Propose the design edits for this refactor, in small proposals. Keep behaviour the same.

7. Accept and adjust the proposals, then press **Submit to agent**. See [Rebuilds](#rebuilds).

### Refine it by chat

The editor has an **Agent Reorganization** button for doing this round by round; see [the guide](guide.md#agent-reorganization). Your agent gets each message about the Default view through `wait_for_chat` (or `codegraph listen`), with the draft as it stands, and answers with `reply_in_chat`. There only `arrange` ops are accepted, and they are always proposed, also with `--apply`.

### Large projects

With hundreds or thousands of functions, `get_layout` answers with a summary: the groups with counts, what is in no group by file or folder, and the strongest connections. Grouping then starts from files and folders:

> Group this project by folder first, with a group per subject inside each. Then move the helpers that are used everywhere into a group of their own.

A `files` entry takes every function, type and class in those files or folders that is in no group and isn't named elsewhere in the same request. The longest path wins, and a method goes with its class. To regroup something that is already in a group, name it in `members` or dissolve the group with `remove_groups`. Module rules still apply.

### What arranging can and can't do

- It changes only the Default view: positions, group boxes and their names, descriptions and colours. A function stays in its file, class and module, so nothing can be moved into or out of a class or module box. A class is moved as a whole.
- Groups you made stay as they are unless you ask. Things that aren't mentioned keep their place, unless the agent is told to lay out the whole view.
- Arranging is not a rebuild change. Existing functions aren't rewritten. Group names do appear in `AGENTS.md` and as section comments in files generated afresh, and positions can change the order of independent calls in generated wiring.
- The planning tools can't move a function into or out of a class. Make that change in the editor.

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

Edits are proposals that you accept or reject. With `--apply` they are written directly. The history is kept in `.codegraph/chat.json`, or `.codegraph/codegraph_src/chat.json` for a graph of `src` (the last 500 messages); the folder ignores itself in git.

---

## Rebuilds

A rebuild is a set of graph edits that you [submit from the editor](./guide#plan-a-rebuild) for an agent to apply to the code. The agent edits the code with its own tools.

| Tool | Arguments | Description |
|---|---|---|
| `get_rebuild` | none | The submitted rebuild: your note, the changes to make and the rules for making them. Otherwise it says there is none, that you are still planning, or what the last one did. |
| `write_rebuild_skeletons` | none | Optional. Runs `sync` for the planned graph, writing the new signatures and placeholder functions. |
| `finish_rebuild` | `rebuild_id`, `summary`, `reason` (optional) | Checks the code, records the result and answers in the chat. |

`write_rebuild_skeletons` writes files, with or without `--apply`. It refuses if the code already differed from the graph before the rebuild, or if something was renamed and `sync` would add it a second time. The agent then makes the changes by hand. It doesn't delete code.

### How an agent gets the job

- **Attached to the chat:** submitting sends a message, and `wait_for_chat` or `codegraph listen` returns it with the changes. A very long list is cut, and the agent calls `get_rebuild` for the rest.
- **Not attached:** say "Do the Code Graph rebuild". The agent calls `get_rebuild`, edits the code, then calls `finish_rebuild`. The editor doesn't need to be open.

### What finish_rebuild checks

The code is compared with a copy taken when you submitted, and with the planned graph.

These are always refused, with or without a `reason`:

- a changed file that can't be parsed
- an added or changed function that is missing or still a placeholder

It also refuses a rebuild that you have taken back.

These are refused unless the call gives a `reason`:

- **Not done as planned:** a planned function whose signature, file or calls differ from the graph, a new call that isn't made, a new type that isn't in the code, or something removed or renamed that is still there
- **Changed outside the plan:** a function or type heading added, removed or changed that the plan doesn't cover, or other text changed in a file the plan doesn't touch

Callers of functions that were removed, renamed or given new inputs or outputs may change. So may functions at either end of a changed data arrow, and functions that use a changed or removed type. A file the plan doesn't touch may also gain lines that load a new planned file by its file name, such as a Julia `include`.

The agent is told to put such things back, or, if they were necessary or weren't its change, to call again with `reason`. The reason is shown to you with the list.

### Limits of the check

- Data arrows can't be checked in code.
- A changed function counts as done if it exists and isn't a placeholder, whatever its body does. Only the generator's own placeholder, under a `# node` comment, is recognised as one.
- A changed type or class isn't checked for its new fields.
- In files the plan touches, imports, constants and other text outside functions may change freely.
- Tests, docs, examples and other files the code reader skips aren't checked at all.

### Files

The rebuild is kept in `.codegraph/rebuild.json` in the project folder, and the copy of the code taken at submission in `.codegraph/rebuild-source.json`. A graph of `src` keeps them in `.codegraph/codegraph_src/`. The folder ignores itself in git.

---

## Which folder the server uses

The first of these that applies:

1. The folder given to `codegraph mcp <folder>` or `connect --root <folder>`. The server stays on it.
2. `CODEGRAPH_ROOT` environment variable.
3. `CLAUDE_PROJECT_DIR`, which Claude Code sets automatically.
4. The nearest folder at or above the working directory that contains a `graph.json` or a `codegraph_*.json`.
5. The working directory.

### Which graph

A project can have a graph of the whole of it (`graph.json`) and graphs of single folders (`codegraph_src.json`, made by `codegraph src`).

- A folder named by 1, 2, 3 or `open_project` that has a graph of its own in a project above it means that graph.
- With several graphs in the folder, the server uses the one opened last in the editor, otherwise `graph.json`. It looks again on every tool call, so it follows you when you open another.
- After `open_project` or `start_project` the choice stays. `open_project` on a project folder opens its `graph.json`.
- The server inside an editor (`/mcp`) always uses that editor's graph.

`get_overview` says when a graph covers only one folder, and how to open the others. `codegraph listen` picks its graph the same way.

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
