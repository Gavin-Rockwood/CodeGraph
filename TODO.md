# To do

## After the move to `languages/`

Python and Julia now live in their own folders, and [languages/README.md](languages/README.md) says how to add another. These were found along the way. They were there before the move, and are not fixed.

- [ ] **Unfinished Julia files aren't reported.** `languages/julia/parse.jl` gives no error for a file that stops too early, such as a `function` with no `end`. `check` misses it, and so does the test that stops `sync` writing a file that doesn't parse.
- [ ] **A type called `constructor` stops `validate`** with "n.includes is not a function".
- [ ] **The Python side of the bridge can be invalid** when an input without a default follows one with a default that the bridge can't copy. `sync` then refuses to write it.
- [ ] **A parser that never finishes hangs `import` and `sync`.** It was seen now and then with Python under Node 26.10 on macOS. Add a time limit and a clear message.
