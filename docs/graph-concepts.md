# Graph Concepts

CodeGraph models a codebase as a directed graph stored in `graph.json`. The graph is the single source of truth for the project's structure — code is generated from it. This document explains every concept in the graph model.

Do not edit `graph.json` by hand. Use the visual editor or the MCP tools.

---

## Nodes (functions)

A **node** is the fundamental unit of the graph. Each node represents one function (or a group of overloaded methods). Keeping functions as first-class graph citizens lets CodeGraph reason about types, call relationships, and data flow across the whole codebase.

| Field | Description |
|---|---|
| `name` | The function name as it will appear in generated code. |
| `description` | Plain-text explanation of what it does. Becomes the docstring. |
| `lang` | `"python"` or `"julia"`. Inherits from the project default if omitted. |
| `file` | Path relative to the package source folder. |
| `tags` | Your own labels, for finding and filtering. Types and class boxes have them too. They describe the graph and never reach the code. |
| `methods` | One or more method definitions (see below). |

### Methods (overloads)

Most functions have one method. When a function accepts different input types in different variants, it has multiple methods. The generator emits `@overload` stubs in Python or separate method signatures in Julia.

| Field | Description |
|---|---|
| `inputs` | Ordered list of parameters. |
| `outputs` | Ordered list of return values. |
| `errors` | Exception types this method may raise. |
| `tests` | Plain-text acceptance criteria. Become pytest/`@test_skip` scaffolding. |
| `params` | Generic type parameters (TypeVars) scoped to this method. |
| `calls` | The other nodes this method may call. |
| `outline` | Structured pseudo-code steps (see [Outlines](#outlines)). |
| `status` | `""` (not started), `"implemented"`, or `"tested"`. |

In the editor, a card with more than one method can be collapsed from the arrow in its header; with four or more it starts collapsed. Collapsing is only a view: it is kept in your browser, not in the graph.
Box membership of such a function is decided by its collapsed size, so showing or hiding methods never moves it between boxes.
**Close gaps** (project panel, default view) moves cards up into the space collapsing freed. Undo puts them back.

### Parameters

Each entry in `inputs`:

| Field | Description |
|---|---|
| `name` | Parameter name. |
| `type` | Type expression (see [Type syntax](#type-syntax)). |
| `default` | Default value as a source-language literal, if any. |
| `kw` | `true` for a keyword-only argument. |
| `star` | `"*"` for `*args`, `"**"` for `**kwargs`. |

### Outputs

Each entry in `outputs` has a `name` and a `type`. Multiple outputs produce a `tuple` return type in Python and a `Tuple` in Julia.

### Status

| Value | Meaning |
|---|---|
| `""` | Not implemented. Generator emits a stub (`raise NotImplementedError`). |
| `"implemented"` | A real body has been written. `sync` will not overwrite it. |
| `"tested"` | Implementation is complete and tests pass. |

---

## Outlines

An **outline** is a structured pseudo-code description of a method's logic. Its purposes:

1. The generator emits it as `# Outline:` comments in the stub, giving the implementer a precise blueprint.
2. `call` steps in the outline are type-checked against the target node's signature, catching mismatches before code is written.

An outline is a list of step objects. Each step may have a `body` (child steps) and `orelse` (else branch).

### Step kinds

| Kind | Key fields | Description |
|---|---|---|
| `step` | `text` | A plain statement. |
| `call` | `call`, `args`, `out` | A call to another node. `call` is the target name; `args` maps parameter names to values; `out` names the result variable. |
| `if` | `text`, `body`, `orelse` | A conditional. |
| `for` | `text`, `body` | A loop (`"x in items"`). |
| `while` | `text`, `body` | A while loop. |
| `return` | `text` or `call` | A return statement. |

---

## Types

**Types** are defined once in the graph and referenced by name throughout nodes and edges. This lets CodeGraph generate consistent type definitions in both languages and produce a conversion bridge between the two runtimes when needed.

### Type kinds

| Kind | Python | Julia |
|---|---|---|
| `record` | `@dataclass` class | `struct` or `mutable struct` |
| `abstract` | `ABC` subclass | `abstract type` |
| `enum` | `Enum` subclass | `@enum` |
| `alias` | `TypeAlias` | `const` alias |

Records support: named typed fields, `default` values, `mutable` flag, generic parameters, and a supertype.

### Type syntax

| Notation | Meaning |
|---|---|
| `int`, `float`, `str`, `bool`, `complex`, `bytes`, `Any` | Primitives. |
| `list[T]` | List (Python `list`, Julia `Vector`). |
| `dict[K, V]` | Key-value mapping. |
| `set[T]` | Unordered set. |
| `tuple[A, B]` | Fixed-length tuple. |
| `array` | Numeric array (NumPy `ndarray` / Julia `Array`). |
| `index` | Integer index. 0-based in Python, 1-based in Julia; bridge adjusts automatically. |
| `A \| B` | Union type. |
| `T \| None` | Nullable value. |
| `T` | Generic type variable. |
| `Container[T]` | Parameterized generic. |
| `!RawType` | Passed through unchanged — use for types CodeGraph doesn't natively understand. |

---

## Boxes

**Boxes** are containers that hold nodes and types on the canvas.

| Kind | Generation effect | Description |
|---|---|---|
| `class` | Yes | Python. Nodes inside become methods. Has fields (like a record) and optional generic params. |
| `module` | Yes | A Julia submodule. Can be nested to produce a module hierarchy. |
| `group` | Comments only | Emits a section comment in the output file around the group's contents. |

A group box can have its own colour (a preset or a custom one) and background opacity, set in its form. Under **Layer**, **To front**, **Forward**, **Backward** and **To back** change which box is drawn on top; **Forward** and **Backward** step past the nearest box that overlaps it. Until you set a layer, smaller boxes are drawn above larger ones. These are saved with the graph, and a compare or rebuild doesn't count them as changes.

Modules can be nested.

The Files view is a tree drawn from each function's file. Its folders and files aren't stored in the graph. Where you move them, and the groups you make there, are stored in `views`.

---

## Edges (data arrows)

A **data arrow** connects one function's output port to another function's input port, representing a value flowing between them. The type on the arrow must be compatible with both endpoints; incompatible types are flagged as errors.

When data arrows form a chain of function calls, `codegraph sync` generates a wiring module (`wiring.py` or `wiring.jl`) with a function that invokes them in topological order and passes values through. This file is always regenerated; do not edit it.

---

## Call arrows

A **call relationship** (`n.calls`) means function A may call function B somewhere in its body. This is the *call graph* (control flow), distinct from data arrows which form the *data-flow graph*.

Call arrows are rendered as dashed lines in the editor.

They serve two purposes:
1. Outline `call` steps are type-checked against the target's signature.
2. `codegraph sync` generates `AGENTS.md` listing, for each function, which others it is permitted to call — a useful guardrail for AI coding agents.

---

## Multi-language projects

A single project can mix Python and Julia. Each node has its own `language`. When a data arrow connects nodes in different languages, `codegraph sync` generates bridge code:

| File | Description |
|---|---|
| `julia_bridge.py` | Python-side bridge. Uses `juliacall` to call into Julia. |
| `python_bridge.jl` | Julia-side bridge. Uses `PythonCall` to call into Python. |

The bridge handles type conversion automatically, including the `index` offset adjustment.

Types used by both languages are defined twice (once per language) with auto-generated conversion functions.

Each language is a separate module in the repository's `languages/` folder. To add one, follow [languages/README.md](https://github.com/Gavin-Rockwood/CodeGraph/blob/main/languages/README.md). Two languages can call each other only if there is a bridge between them. Without one, the call or arrow is reported as an error.

---

## graph.json layout

| Field | Description |
|---|---|
| `name` | Project name. |
| `description` | Short project description. |
| `language` | Default language, and the one whose wiring file runs the data arrows. |
| `uuid` | Stable project identifier. |
| `nodes` | Array of node objects. |
| `types` | Array of type objects. |
| `boxes` | Array of box objects. |
| `edges` | Array of data arrow objects. |
| `imports` | Extra import lines included verbatim at the top of generated files. |
| `externals` | Known external type and exception names (for type-checking and docstrings, without a full definition). |
| `proposals` | Changes waiting to be accepted or rejected. |
| `baseline` | A saved copy of the graph for the Compare view, if you made one. |
| `views` | How you arranged the other views: for `file`, `call`, `type`, `deps` and `flow`, the places (`pos`) and `groups` of that view. In `file`, a place is an offset from where the tree puts the item. Absent until you arrange one. Code generation ignores it. |
| `packages` | Overrides for the generated Python package name and/or Julia module name. |
