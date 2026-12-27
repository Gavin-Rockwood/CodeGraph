---
layout: home

hero:
  name: CodeGraph
  text: Design your codebase as a graph
  tagline: Draw functions as nodes, join them with typed data arrows, generate code skeletons, and keep the design and the code in step. AI agents can read the graph and propose changes.
  actions:
    - theme: brand
      text: Get started
      link: /guide
    - theme: alt
      text: Try the demo
      link: /demo/index.html
      target: _self
    - theme: alt
      text: GitHub
      link: https://github.com/Gavin-Rockwood/CodeGraph

features:
  - icon: 🗺️
    title: Design first
    details: Model your codebase as a graph before writing any code, or build the graph from code you already have. Functions are nodes with typed inputs and outputs.

  - icon: ⚙️
    title: Code generation
    details: codegraph sync writes typed function stubs, dataclasses, docstrings, test scaffolding and wiring from the graph, and keeps the bodies you've already written.

  - icon: 🔗
    title: Python and Julia
    details: Works with Python, Julia, or both together. Mixed projects get generated bridge code that converts types between the two.

  - icon: 🤖
    title: AI agent integration
    details: Connect Claude Code, Codex, Gemini CLI, Cursor and others over MCP. They propose design changes for you to accept or reject, and you can chat with one about a single function.

  - icon: 🔄
    title: Keep code and graph in sync
    details: codegraph check compares the code on disk against the graph and exits non-zero on drift, so it works in CI. codegraph review flags structural problems worth simplifying.

  - icon: 🏠
    title: Fully self-hosted
    details: Runs on your machine, with no cloud and no accounts. The editor opens in your browser, and only programs on the same computer can reach it.
---
