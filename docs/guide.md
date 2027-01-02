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

## Open one folder of a project

To work on part of a project, name the folder from the project folder:

```bash
cd MyPackage.jl
codegraph src
```

The graph holds only the code in `src`, and is saved as `codegraph_src.json` beside where `graph.json` would be. The title shows the folder, as in **MyPackage · src**. Commands take the folder too, such as `codegraph check src` and `codegraph sync src`. See [which graph a folder stands for](./cli-reference#which-graph-a-folder-stands-for).

## Find your way around

| To | Do this |
|---|---|
| Pan | Drag an empty spot, or scroll with a trackpad |
| Zoom | Use a mouse wheel, pinch, or hold Ctrl or Cmd and scroll. **Fit** shows everything |
| See or edit something | Click it. Its form opens on the right |
| Give the graph more room | Press the strip with the arrow beside the panel on the right to collapse it, and again to open it. It stays as you left it |
| Open a function's outline | Double-click its card, or click **Outline** or **Open** on it |
| Find a function, type or file | **Find**, or Ctrl/Cmd+K |
| Show only some things | In the Default view, press **Filter** and tick what to keep, or press **Only** beside one. **Show all** brings everything back |
| Undo and redo | Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z |
| Select several things | Shift+drag from an empty spot or inside a box, or use **Select area** and drag. Shift+click a card or a box title adds or removes it |
| Open the menu | Right-click (Ctrl+click on a Mac, or press and hold where the browser allows). Shift+F10 or the menu key opens it for the selection, or for the canvas when nothing is selected |
| Focus on one function | Right-click its card and choose **Focus**. The panel also has **Focus on this** |
| Duplicate or delete the selection | Ctrl/Cmd+D, or Delete |

With several things selected in the Default view, drag any one of them to move them all, or use **Group them** or **Delete** in the panel on the right (on a narrow screen, press the **selected** button in the toolbar to open it). Deleting functions asks you first.

A **function card** has its inputs on the left and its outputs on the right. **Data arrows** join an output to an input and are checked for matching types. **Call arrows** are dashed and show which functions may call which. **Boxes** hold classes, Julia modules and groups. Dragging a box by its title moves everything in it, types included; a card belongs to the smallest box around its centre.

A function with several methods can be collapsed with the arrow in its header. With four or more it starts collapsed. **Close gaps**, in the project panel, moves cards up into the space that frees.

### Views

The editor opens on **Default**. The **View** menu redraws the same graph in different ways:

| View | Shows |
|---|---|
| Default | Your own layout and boxes. This is the one where you add things |
| Files | A tree of folders and files, left to right, with functions and types inside their files. Click a folder to close or open it. Drag a function to another file to move it |
| Calls | Which functions call which |
| Types | How the types relate |
| Dependencies | Which files depend on which |
| Compare | What proposals, or your edits since a saved baseline, would change |
| Data flow | Only the data arrows, in order |

**Filter** hides cards in Default, and only there. It has sections for tags, kind, build status, decorators and files. A card shows when each section has something of its own still ticked: with two tags it stays while either is, and a function written to several files stays while any of them is. A method also has its class’s tags. A box shows while something in it does. Going to something hidden, with **Find** for example, brings back what was hiding it. The choice is remembered in this browser; it doesn’t change `graph.json` or the generated code.

**Tags** are your own labels for functions, types and classes. Type them, separated by commas, in the form on the right, or select several things and use **Add tag**. **Find** matches them. They are stored in the graph and never reach the code.

**Focus** shows one function and what surrounds it. It isn’t in the menu: right-click a function card to open it. **Back to …** in the toolbar returns to the view you came from, where you left it.

**Colour by** tints the cards by language, file, build status or review findings.

### The right-click menu

The menu suits what you clicked: a function, a type or box, a connection, a group, several selected things or the empty canvas. The inside of a box counts as empty canvas; use its title or edge for the box itself. Every menu has **Add**, for a new function, type, box or group. In Compare the menu can't delete, duplicate or group.

### Arrange a view

Files, Calls, Types, Dependencies and Data flow can each be arranged. What you do in one changes only that one. Default, your files and your code stay as they are. In Files, once there are more than 60 connections, they show only for what you select, so the tree stays clear.

- Drag a card, a folder or a file’s title. In Files, a folder takes everything in it along.
- To group things, select them and press **Group them**, or use **Group** and draw around them. Right-click > **Add** > **Group** does the same. The group exists only in that view. Select it to name and colour it.
- Drag a group by its title. Drag a card into a group to add it, or outside it to take it out. A group fits itself around its members.
- **Delete group, keep contents** removes only the group.
- **Reset this tab**, in the project panel, goes back to the automatic layout. Undo brings yours back.

![The Files view of the same project, with functions grouped by the file they live in](/files.png)

## Design something

### Add a function

Press **Function** in the toolbar and click the canvas, or right-click an empty spot and choose **Add**. Added from another view, it opens in **Default**. Clicking with **Select** never creates anything. The form on the right opens with the name ready to type. Describe what the function does, then add its inputs and outputs with their types.

![The form for a function, with its name, description, file, inputs and outputs](/inspector.png)

The toolbar also adds data types, enums, and boxes for classes, modules and groups. The menu at its left end sets the language of new nodes. Select a group box to give it a colour and background opacity, or to move it in front of or behind other boxes. While a group box is selected, only the connections between things inside it are shown.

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

## Let an agent organize the view

An agent can group a project for you: tell it how you want it grouped, and accept the proposal. From there you can plan a refactor with it. See [Organize the view, then refactor](./mcp-integration#organize-the-view-then-refactor).

### Agent Reorganization

In the editor that `codegraph` serves on your computer, **Agent Reorganization** (beside **Filter** in the Default view) lets you do this by chat, round by round. Attach an agent as for [Agent Chat](#work-with-an-ai-agent), then say how you want the view organized.

- The canvas shows a preview of the whole layout, with new groups marked. You can pan and zoom; nothing can be edited there, and nothing is saved to the view yet.
- Zoomed out, the preview is a map: filled boxes with each group’s name and number of functions at a readable size, and lines between the top-level groups only, thicker where more connects them. Select a group to see its lines and their counts. Zoom in for the names of nested groups, then the cards and wires.
- Each answer is one more round on top of the last. **Before** and **Draft** switch between the view as saved and the preview.
- Click a group or card (Shift+click for several) to say what the next message is about, as in “split this one”.
- **Accept layout** takes every round as one step, so one **Undo** takes it back. **Undo last round** rejects the newest and **Discard draft** all of them.
- Closing the chat or choosing another view returns to Default. The draft keeps waiting, and the button shows how many rounds there are.

Proposals that only arrange the view are part of the draft wherever they came from. Design edits that are waiting are left out of it.

## Plan a rebuild

Use a rebuild to reshape a project that already has code. You edit the graph, and an agent changes the code for those edits only. Here a connection means a data arrow or a call.

### Plan

Press **Plan rebuild** in the top bar. The graph as it is now is kept, and the **Rebuild** panel opens on the right. The button then counts your changes, such as **Rebuild · 5**.

Edit the graph as usual. While you plan:

- Old connections stay faded, and new ones are drawn in green.
- Removed functions, types and class or module boxes stay on the canvas, faded. Click one and press **Put it back**.
- To reconnect a data arrow or a call, select it and drag the round handle at either end onto another port, or for a call, onto another function. Dropping it on an empty spot disconnects it. The handles work without a rebuild too.

The panel lists the changes under New, Changed, Reconnected and Removed. Press a row to find it on the canvas, or **Undo** beside it to take back that one change. **Show only the changes** opens the Compare view for this rebuild. Write anything else the agent needs under **Anything the agent should know**.

To get the panel back after selecting something, click an empty spot, or press the **Rebuild** button.

There are two ways to stop without submitting:

- **Stop planning, keep edits** ends the rebuild and leaves the graph as you edited it.
- **Discard changes**, pressed twice, puts the graph back as it was when you started. Undo brings the edits back, but not the plan.

### Submit

Press **Submit to agent**. It is refused if your edits added errors to the graph.

An agent attached to the [chat](./mcp-integration#agent-chat) gets the job. If none is attached, the panel says so: tell an agent session you have open in the project to "Do the Code Graph rebuild". **Open chat** shows its questions and answer.

You can go on editing while the agent works, but those edits aren't part of this rebuild. **Take it back** returns it to planning. The agent can then no longer finish it, though code it has already changed stays changed.

### Afterwards

The agent reports that it is done, and the tool [checks the code](./mcp-integration#what-finish-rebuild-checks). The button then says **Rebuilt**, and the panel shows the agent's summary, anything changed outside the plan or not done as planned, and why. Press **Close**. If you edited the graph after submitting, those edits stay as a new plan instead.

The check doesn't prove the code is right, and [it has limits](./mcp-integration#limits-of-the-check). Review the changes before you commit them.

In the [demo](./demo/index.html){target="_self"} you can plan a rebuild and press **Copy for an agent**, which copies the changes as text, but there is nothing to submit to. The plan is kept in your browser.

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
