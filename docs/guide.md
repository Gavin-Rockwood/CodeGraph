# Getting started

CodeGraph is a node-graph editor for designing Python and Julia codebases. You model the codebase as a graph, generate code skeletons from it, fill in the function bodies, and keep the design and the code in step as the project grows. It also works the other way round: point it at existing code and it builds the graph for you.

<a href="./demo/index.html" target="_self">Try the demo</a> to look around before installing anything. It is the same editor with a sample project, running entirely in your browser.

## Install

CodeGraph isn't on npm, so install it from GitHub. You need Node 20 or later.

```bash
git clone https://github.com/Gavin-Rockwood/CodeGraph.git
cd CodeGraph
npm install
npm link
```

`npm link` adds the `codegraph` command. Without it, run `node /path/to/CodeGraph/cli.js` instead. If you move the folder later, run `npm link` again in its new place.

::: warning
Don't run `npm install -g codegraph`. The package with that name on npm is an unrelated project.
:::

Python files need `python3` (3.9 or later) and Julia files need `julia` (1.6 or later), only to read the code. Nothing in your project is run or imported. If they aren't on your PATH, set `CODEGRAPH_PYTHON` or `CODEGRAPH_JULIA`.

## Open a project

```bash
cd my-project
codegraph
```

This opens the editor in your browser at `http://localhost:4177`, or the next free port. If there's no `graph.json` yet, CodeGraph makes one: from your Python or Julia code if there is any, empty if not. Changes you make are saved to `graph.json` as you go.

![The editor with the sample weather station project: function cards joined by data arrows, with a class box and a group box](/canvas.png)

## Find your way around

| To | Do this |
|---|---|
| Pan | Drag an empty spot, or scroll with a trackpad |
| Zoom | Use a mouse wheel, pinch, or hold Ctrl or Cmd and scroll. **Fit** shows everything |
| See or edit something | Click it. Its form opens on the right |
| Open a function's outline | Double-click its card, or click **Outline** or **Open** on it |
| Find a function, type or file | **Find**, or Ctrl/Cmd+K |
| Undo and redo | Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z |
| Duplicate or delete the selection | Ctrl/Cmd+D, or Delete |

A **function card** has its inputs on the left and its outputs on the right. **Data arrows** join an output to an input and are checked for matching types. **Call arrows** are dashed and show which functions may call which. **Boxes** hold classes, Julia modules and groups.

A function with several methods can be collapsed with the arrow in its header. With four or more it starts collapsed. **Close gaps**, in the project panel, moves cards up into the space that frees.

### Views

The **View** menu redraws the same graph in different ways:

| View | Shows |
|---|---|
| Default | Your own layout. This is the one where you add and arrange things |
| Files | Functions and types inside their files. Drag a function to another file to move it |
| Focus | One function and what surrounds it |
| Calls | Which functions call which |
| Types | How the types relate |
| Dependencies | Which files depend on which |
| Compare | What proposals, or your edits since a saved baseline, would change |
| Data flow | Only the data arrows, in order |

**Colour by** tints the cards by language, file, build status or review findings.

![The Files view of the same project, with functions grouped by the file they live in](/files.png)

## Design something

### Add a function

Press **Function** in the toolbar and click the canvas, or double-click an empty spot. The form on the right opens with the name ready to type. Describe what the function does, then add its inputs and outputs with their types.

![The form for a function, with its name, description, file, inputs and outputs](/inspector.png)

The toolbar also adds data types, enums, and boxes for classes, modules and groups. The menu at its left end sets the language of new nodes.

### Draw an arrow

Drag from an output to an input on another card, or click one and then the other. Ports that don't fit are dimmed while you draw. To let a function call another, drag the diamond at the top right of the function to be called onto the **calls** row of the one that calls it.

### Write an outline

Double-click a function to lay out its steps: plain steps, calls, `if`, loops and `return`. Calls are checked against the function they call. The outline becomes `# Outline` comments in the generated code, for whoever writes the body.

![The outline of a function, with its allowed calls on the left and its steps on the right](/outline.png)

### Check your work

The button beside **Code** says **No problems**, or counts them: arrows between types that don't match, for example. Press it for the list, along with review findings such as files that depend on each other.

## Generate code

Press **Code** to see what the graph generates, then **Write code to disk**. Or, in a terminal:

```bash
codegraph sync --dry-run   # list what would change
codegraph sync
```

Commit your code before the first sync. Bodies you have written are kept: where the design changed, only the signature and docstring are rewritten. See [`sync`](./cli-reference#sync) for the details.

The screenshot is from the demo, which offers a zip instead of writing to disk.

![The Code window, listing the generated files beside the contents of one](/code.png)

## Keep code and graph in step

```bash
codegraph check    # lists differences, and fails if there are any
codegraph review   # suggests simplifications
```

`check` exits with 1 when the code has drifted from the graph, so it works in CI.

## Work with an AI agent

```bash
codegraph connect claude    # once; also codex, gemini, cursor and others
```

The agent can then read the graph, propose design changes, and implement functions. Its changes arrive as proposals, which you accept or reject.

![The Proposed changes window with two proposals waiting](/proposals.png)

You can also talk to an agent about one function, type or class box: select it, press **Agent Chat** and say what you want. An agent session has to be attached first. Tell one you have open in the project:

> Attach to the Code Graph chat and answer until I say stop

See [MCP / AI integration](./mcp-integration) for setup, the tools, and how the chat works.
