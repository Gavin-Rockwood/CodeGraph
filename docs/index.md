---
layout: home

hero:
  name: CodeGraph
  text: Design your codebase as a graph
  tagline: Draw functions as nodes, connect them with typed data-flow arrows, generate code skeletons, and keep the design and the code in sync. AI agents can read and edit the graph over MCP.
  actions:
    - theme: brand
      text: Get started
      link: /guide
    - theme: alt
      text: CLI reference
      link: /cli-reference
    - theme: alt
      text: GitHub
      link: https://github.com/Gavin-Rockwood/CodeGraph

features:
  - icon: 🗺️
    title: Design first
    details: Model your codebase as a node graph before writing any code. Functions are nodes with typed input and output ports. Data-flow arrows connect them. The graph is the source of truth.

  - icon: ⚙️
    title: Code generation
    details: codegraph sync writes typed function stubs, dataclasses, docstrings, test scaffolding, and data-flow wiring from the graph — preserving any bodies you've already written.

  - icon: 🔗
    title: Python and Julia
    details: Works with Python, Julia, or both together. Mixed projects get auto-generated bridge code with full type conversion between the two runtimes.

  - icon: 🤖
    title: AI agent integration
    details: A built-in MCP server lets AI agents read the graph, propose or apply design changes, and implement functions in dependency order. Connects to Claude Code, Codex, Gemini, Cursor, and more.

  - icon: 🔄
    title: Keep code and graph in sync
    details: codegraph check compares the code on disk against the graph and exits non-zero on drift, so it works in CI. codegraph review flags structural problems worth simplifying.

  - icon: 🏠
    title: Fully self-hosted
    details: Runs locally — no cloud, no accounts. The editor is a browser app served from your machine. Only programs on the same computer can reach it.
---
