# Getting started

CodeGraph is a node-graph editor for designing Python and Julia codebases. The core idea is **design first**: model your codebase as a graph, generate code skeletons from it, fill in the function bodies, and keep the design and code in sync as the project grows.

## Install

```bash
npm install -g codegraph
```

Requires Node >= 20. Python 3 or Julia are only needed if your project uses those languages. If they're not on your PATH, set `CODEGRAPH_PYTHON` or `CODEGRAPH_JULIA`.

You can also clone the repo and run `npm install && npm link` to use a local copy.

## Open a project

```bash
cd my-project
codegraph
```

This opens the editor at `http://localhost:4177`. If `graph.json` doesn't exist yet, CodeGraph creates one automatically — from your existing Python or Julia source files if there are any, or empty otherwise.

![The CodeGraph editor canvas, showing function nodes connected by data-flow arrows](/canvas.png)

## The editor

The editor is a browser-based canvas. Drag to pan, scroll to zoom.

**Nodes** are functions. Each node shows:
- Input ports on the left (parameters)
- Output ports on the right (return values)
- The function name and language tag
- An "Open" button to edit the outline

**Edges** are data-flow arrows drawn between an output port and an input port. They carry a type and are checked for compatibility.

**Call arrows** (dashed lines) show which functions call which.

**Boxes** surround classes, modules, groups, and file regions.

![An inspector panel showing a function's inputs, outputs, description, and outline](/inspector.png)

### Adding a function

Click an empty spot on the canvas and choose **Add function** from the toolbar, or press `N`. Fill in the name and description in the inspector panel that opens on the right. Add input and output ports with their types.

### Drawing a data-flow arrow

Hover a node's output port until it highlights, then drag to an input port on another node. The arrow is drawn if the types are compatible.

### Writing an outline

Open a function node with the **Open** button. The outline editor lets you describe the function's logic as structured steps — `call`, `if`, `for`, `while`, `return` — without writing real code. This becomes the `# Outline:` comment block in the generated stub.

![The outline editor showing structured steps for a function](/outline.png)

## Generate code

Once your design is ready:

```bash
codegraph sync
```

This writes code skeletons to disk, preserving any function bodies you've already implemented. Run it again any time you change the graph. See [CLI reference](./cli-reference) for a full description of what it generates.

## Keep code and graph in sync

```bash
codegraph check    # fails if code has drifted; use in CI
codegraph review   # suggests structural simplifications
```

## Connect an AI agent

```bash
codegraph connect claude    # Claude Code (one-time setup)
```

After that, an agent can read the graph, propose design changes, and implement functions for you. See [MCP integration](./mcp-integration) for details.
