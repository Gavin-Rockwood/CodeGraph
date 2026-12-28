# To do

## After the move to `languages/`

Python and Julia now live in their own folders, and [languages/README.md](languages/README.md) says how to add another. These were found along the way. They were there before the move, and are not fixed.

- [ ] **Unfinished Julia files aren't reported.** `languages/julia/parse.jl` gives no error for a file that stops too early, such as a `function` with no `end`. `check` misses it, and so does the test that stops `sync` writing a file that doesn't parse.
- [ ] **A type called `constructor` stops `validate`** with "n.includes is not a function".
- [ ] **The Python side of the bridge can be invalid** when an input without a default follows one with a default that the bridge can't copy. `sync` then refuses to write it.
- [ ] **A parser that never finishes hangs `import` and `sync`.** It was seen now and then with Python under Node 26.10 on macOS. Add a time limit and a clear message.
- [ ] **Python wiring misses an import** when a data arrow reaches a class method: `wiring.py` calls `store_mod.from_path(...)` but never imports `store_mod`.
- [ ] **`check` fails on new Julia code with a long return type**, because `parse.jl` shortens types to 160 characters.
- [ ] **The bridge into Python looks for every type in `datatypes`**, even one that is in another file. In the other direction, `**` inputs are left out.
- [ ] **Data arrows ignore a class's type parameters**, so `validate` can say that one "no longer fits" when it does.
- [ ] **Imported Julia descriptions start with the signature line**, such as `height(c, t)`.
- [ ] **A dataclass field with no default can follow one that has a default**, which Python refuses, and `validate` says nothing.
- [ ] **Adding a method can make its class box grow over functions below it**, which then become methods too.
- [ ] **Agents adding several methods get them in a random order** in the code, because ties are broken by a random id.
