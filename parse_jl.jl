# Read Julia files and print their functions, types, includes and calls as JSON. Nothing is executed or loaded.
# Input on stdin: for each file, a line with the path, a line with the number of bytes, then the text.
esc(s) = (io = IOBuffer(); print(io, '"'); for c in String(s); c == '"' ? print(io, "\\\"") : c == '\\' ? print(io, "\\\\") : c == '\n' ? print(io, "\\n") : c < ' ' ? print(io, "\\u", string(UInt32(c), base=16, pad=4)) : print(io, isvalid(c) ? c : '?'); end; print(io, '"'); String(take!(io)))
js(x::AbstractString) = esc(x); js(x::Symbol) = esc(string(x)); js(x::Bool) = x ? "true" : "false"; js(x::Integer) = string(x); js(::Nothing) = "null"
js(x::AbstractVector) = "[" * join(map(js, x), ",") * "]"; js(x::AbstractDict) = "{" * join([esc(string(k)) * ":" * js(v) for (k, v) in x], ",") * "}"
D(p...) = Dict{String,Any}(p...)
clean(e) = e isa Expr ? (e.head === :block && length(filter(a -> !(a isa LineNumberNode), e.args)) == 1 ? clean(only(filter(a -> !(a isa LineNumberNode), e.args))) : Expr(e.head, map(clean, filter(a -> !(a isa LineNumberNode), e.args))...)) : e
src(e::Union{String,Char}) = repr(e)
src(e) = (s = replace(string(clean(e)), r"\s+" => " "); length(s) > 160 ? first(s, 157) * "…" : s)

function arg(a, kw, i)
    d = D("name" => "", "type" => "", "default" => "", "kw" => kw, "star" => "")
    if a isa Expr && a.head in (:kw, :(=)); d["default"] = src(a.args[2]); a = a.args[1]; end
    if a isa Expr && a.head === :...; d["star"] = kw ? "**" : "*"; a = a.args[1]; end
    if a isa Expr && a.head === :macrocall; a = a.args[end]; end
    if a isa Expr && a.head === :(::)
        d["type"] = src(a.args[end]); d["name"] = length(a.args) == 2 && a.args[1] isa Symbol ? string(a.args[1]) : "_$i"
    elseif a isa Symbol; d["name"] = string(a)
    else d["name"] = "_$i"; end
    d
end
function signature(sig)     # name, args, params, return type; nothing if this isn't a named function
    ps = String[]; ret = ""
    while sig isa Expr && (sig.head === :where || sig.head === :(::))
        if sig.head === :where; append!(ps, map(src, sig.args[2:end])); sig = sig.args[1]
        else; ret = src(sig.args[2]); sig = sig.args[1]; end
    end
    sig isa Expr && sig.head === :call || return nothing
    f = sig.args[1]; f isa Expr && f.head === :curly && return nothing; f isa Expr && f.head === :(::) && return nothing
    args = Any[]; kws = Any[]; for a in sig.args[2:end]; a isa Expr && a.head === :parameters ? append!(kws, a.args) : push!(args, a); end
    ins = Any[arg(a, false, i) for (i, a) in enumerate(args)]; append!(ins, Any[arg(a, true, i) for (i, a) in enumerate(kws)])
    (name = replace(src(f), r"^\((.*)\)$" => s"\1"), inputs = ins, params = [replace(p, " " => "") for p in ps], ret = ret)
end
const OPS = Set([:+, :-, :*, :/, :^, :(==), :<, :>, :<=, :>=, :!, :(:), :!=, :(===), :%, :&, :|, :∈, :in, :(=>)])
function calls!(out, e, loc)
    e isa Symbol && !(e in loc) && push!(out, D("name" => string(e), "recv" => "", "ref" => true))
    e isa Expr || return
    if e.head === :call || (e.head === :. && length(e.args) == 2 && e.args[2] isa Expr && e.args[2].head === :tuple)
        f = e.args[1]
        if f isa Symbol && !(f in OPS) && !(f in loc); push!(out, D("name" => string(f), "recv" => ""))
        elseif f isa Expr && f.head === :. && f.args[end] isa QuoteNode; push!(out, D("name" => string(f.args[end].value), "recv" => src(f.args[1]))); end
    end
    e.head === :quote && return
    foreach(a -> calls!(out, a, loc), e.args)
end
assigned!(loc, e) = e isa Expr && (e.head in (:(=), :for) && !isempty(e.args) && (t = e.args[1]; t isa Expr && t.head === :(=) && (t = t.args[1]); t isa Symbol ? push!(loc, t) : t isa Expr && t.head === :tuple && foreach(x -> x isa Symbol && push!(loc, x), t.args)); foreach(a -> assigned!(loc, a), e.args))
function callinfo(e)
    e isa Expr && e.head === :call || return nothing
    f = e.args[1]; nm, rc = f isa Symbol ? (string(f), "") : f isa Expr && f.head === :. && f.args[end] isa QuoteNode ? (string(f.args[end].value), src(f.args[1])) : return nothing
    a = String[]; kw = D(); for x in e.args[2:end]; if x isa Expr && x.head === :parameters; for k in x.args; k isa Expr && k.head === :kw ? (kw[string(k.args[1])] = src(k.args[2])) : k isa Symbol && (kw[string(k)] = string(k)); end; elseif x isa Expr && x.head === :kw; kw[string(x.args[1])] = src(x.args[2]); else push!(a, src(x)); end; end
    D("name" => nm, "recv" => rc, "args" => a, "kwargs" => kw)
end
stm(b) = b isa Expr && b.head === :block ? filter(a -> !(a isa LineNumberNode), b.args) : b === nothing ? Any[] : Any[b]
function outline(b)
    r = Any[]; S = stm(b)
    for s in S
        length(r) >= 60 && (push!(r, D("kind" => "step", "text" => "… $(length(S) - 60) more statements")); break)
        if s isa Expr && s.head === :for; it = s.args[1]; push!(r, D("kind" => "for", "text" => it isa Expr && it.head === :(=) ? src(it.args[1]) * " in " * src(it.args[2]) : src(it), "body" => outline(s.args[2])))
        elseif s isa Expr && s.head === :while; push!(r, D("kind" => "while", "text" => src(s.args[1]), "body" => outline(s.args[2])))
        elseif s isa Expr && s.head in (:if, :elseif); c = s.args[1]; c = c isa Expr && c.head === :block ? stm(c)[end] : c; push!(r, D("kind" => "if", "text" => src(c), "body" => outline(s.args[2]), "orelse" => length(s.args) > 2 ? outline(s.args[3]) : Any[]))
        elseif s isa Expr && s.head === :try; append!(r, outline(s.args[1])); length(s.args) > 2 && s.args[3] !== false && push!(r, D("kind" => "if", "text" => "error", "body" => outline(s.args[3])))
        elseif s isa Expr && s.head === :return; d = D("kind" => "return", "text" => (s.args[1] === nothing ? "" : src(s.args[1]))); c = callinfo(s.args[1]); c === nothing || (d["callInfo"] = c); push!(r, d)
        elseif s isa Expr && s.head === :let || s isa Expr && s.head === :block; append!(r, outline(s.args[end]))
        else
            d = D("kind" => "step", "text" => src(s)); v = s isa Expr && s.head === :(=) ? s.args[2] : s; c = callinfo(v); t = s isa Expr && s.head === :(=) ? s.args[1] : nothing
            if c !== nothing && (t === nothing || t isa Symbol || (t isa Expr && t.head === :tuple && all(x -> x isa Symbol, t.args))); d["callInfo"] = c; d["out"] = t === nothing ? "" : join(t isa Symbol ? [string(t)] : string.(t.args), ", "); end
            push!(r, d)
        end
    end
    r
end
skipws(t, p, stop) = begin   # first character of code after whitespace and comments
    while p < stop
        c = t[p]
        if isspace(c) || c == ';'; p = nextind(t, p)
        elseif startswith(SubString(t, p), "#="); d = 1; p = nextind(t, p, 2); while d > 0 && p < stop; r = SubString(t, p); if startswith(r, "=#"); d -= 1; p = nextind(t, p, 2); elseif startswith(r, "#="); d += 1; p = nextind(t, p, 2); else p = nextind(t, p); end; end
        elseif c == '#'; n = findnext('\n', t, p); p = n === nothing ? stop : nextind(t, n)
        else break; end
    end; p end
function mark(t, p)          # "# node id" on the comment line just above
    ls = findprev('\n', t, max(1, prevind(t, p))); s = ls === nothing ? 1 : nextind(t, ls); s <= 1 && return (p, "")
    q = s
    while q > 1
        e = prevind(t, q); b = findprev('\n', t, prevind(t, e) < 1 ? 1 : prevind(t, e)); b = b === nothing || b >= e ? 1 : nextind(t, b); l = strip(t[b:e]); startswith(l, "#") || return (p, "")
        m = match(r"^# node ([\w/-]+)$", l); m === nothing || return (b, String(m[1])); q = b
    end; (p, "") end
function docend(t, p)        # offset after a leading docstring, or p
    r = SubString(t, p); startswith(r, "raw\"") && (p = nextind(t, p, 3); r = SubString(t, p)); startswith(r, "@doc") && (n = findnext('"', t, p); n === nothing && return p; p = n; r = SubString(t, p)); startswith(r, "\"") || return p
    q = startswith(r, "\"\"\"") ? "\"\"\"" : "\""; i = nextind(t, p, length(q))
    while i <= ncodeunits(t); t[i] == '\\' ? (i = nextind(t, i, 2); continue) : nothing; startswith(SubString(t, i), q) && return nextind(t, i, length(q)); i = nextind(t, i); end; p end
function walk(o, t, p, stop, mod)
    while (p = skipws(t, p, stop)) < stop
        local e, n
        try; e, n = Meta.parse(SubString(t, 1, prevind(t, stop)), p; greedy=true, raise=true, filename="x"); catch err; push!(o["errors"], "line $(count(==('\n'), SubString(t, 1, p)) + 1): $(first(split(sprint(showerror, err), '\n')))"); n = findnext('\n', t, p); n === nothing && return; p = nextind(t, n); continue; end
        n <= p && return
        z = min(n, stop); while z > p && isspace(t[prevind(t, z)]); z = prevind(t, z); end
        item(o, t, e, p, z, mod); p = n
    end end
function item(o, t, e, p, z, mod)
    doc = ""; decs = String[]; x = e; d0 = p
    if x isa Expr && x.head === :macrocall && occursin("@doc", string(x.args[1])); doc = x.args[3] isa String ? x.args[3] : src(x.args[3]); x = x.args[end]; d0 = skipws(t, docend(t, p), z); end
    inner = x; while inner isa Expr && inner.head === :macrocall && inner.args[end] isa Expr && inner.args[end].head in (:function, :(=), :struct, :macrocall); push!(decs, replace(string(inner.args[1]), r"^@|^.*\.@(?=\w)" => m -> replace(m, "@" => ""))); inner = inner.args[end]; end
    chars(i) = length(SubString(t, 1, prevind(t, i))); line = count(==('\n'), SubString(t, 1, d0)) + 1; s0, id = mark(t, p)
    base() = D("node" => id, "line" => line, "doc" => doc, "module" => mod, "decorators" => decs, "start" => chars(s0), "end" => chars(z))
    x = inner; x isa Expr || return
    if x.head === :module
        nm = string(x.args[2]); m = match(r"^(bare)?module\s+\S+", SubString(t, d0)); a = nextind(t, d0, length(m.match)); b = findprev("end", t, prevind(t, z)); path = mod === nothing ? "" : (isempty(mod) ? nm : mod * "." * nm); mod === nothing ? (o["root"] = nm) : push!(o["modules"], path); walk(o, t, a, first(b), path)
    elseif x.head in (:function, :(=))
        sg = signature(x.args[1]); sg === nothing && return
        short = x.head === :(=); q = short ? d0 : (r = findnext(r"\bfunction\b", t, d0); r === nothing && return; nextind(t, last(r)))
        for _ in decs; short && (m = match(r"^@[\w.]+\s*", SubString(t, q)); m === nothing || (q = nextind(t, q, length(m.match)))); end
        h = try; short ? (Meta.parse(SubString(t, 1, prevind(t, z)), q; greedy=true); r = findnext(r"=(?!=)", t, q); dep = 0; i = q; while i < z; c = t[i]; c in "([{" ? (dep += 1) : c in ")]}" ? (dep -= 1) : c == '=' && dep == 0 && t[prevind(t, i)] ∉ "<>=!" && break; i = nextind(t, i); end; i) : Meta.parse(SubString(t, 1, prevind(t, z)), q; greedy=true)[2]; catch; z; end
        while h > q && isspace(t[prevind(t, h)]); h = prevind(t, h); end
        body = length(x.args) > 1 ? x.args[2] : nothing; loc = Set{Symbol}(Symbol(a["name"]) for a in sg.inputs); foreach(p -> push!(loc, Symbol(match(r"^[^<:]*", p).match)), sg.params); assigned!(loc, clean(body)); cs = Any[]; calls!(cs, clean(body), loc); S = stm(body)
        stub = any(s -> s isa Expr && s.head === :call && s.args[1] === :error && length(s.args) > 1 && (s.args[2] isa String) && startswith(s.args[2], "not implemented: "), S)
        hs = S; hasret = !isempty(hs) && !(hs[end] === nothing || (hs[end] isa Expr && hs[end].head in (:for, :while)) || hs[end] == Expr(:return, nothing))
        push!(o["functions"], merge(base(), D("name" => sg.name, "cls" => "", "inputs" => sg.inputs, "params" => sg.params, "returns" => sg.ret, "hasReturn" => hasret, "async" => false, "stub" => stub, "calls" => cs, "outline" => stub ? Any[] : outline(body), "headEnd" => chars(h), "inline" => short, "indent" => 0)))
    elseif x.head === :struct || x.head === :abstract
        h = x.head === :struct ? x.args[2] : x.args[1]; sup = ""; h isa Expr && h.head === :<: && (sup = src(h.args[2]); h = h.args[1]); ps = String[]; h isa Expr && h.head === :curly && (ps = [replace(src(q), " " => "") for q in h.args[2:end]]; h = h.args[1])
        fs = Any[]; if x.head === :struct; for f in stm(x.args[3]); df = ""; f isa Expr && f.head === :(=) && f.args[1] isa Union{Symbol,Expr} && !(f.args[1] isa Expr && f.args[1].head in (:call, :where)) && (df = src(f.args[2]); f = f.args[1]); f isa Expr && f.head === :const && (f = f.args[1]); f isa Symbol ? push!(fs, D("name" => string(f), "type" => "Any", "default" => df)) : f isa Expr && f.head === :(::) && push!(fs, D("name" => src(f.args[1]), "type" => src(f.args[2]), "default" => df)); end; end
        push!(o["types"], merge(base(), D("name" => string(h), "kind" => x.head === :struct ? "record" : "abstract", "super" => sup, "params" => ps, "fields" => fs, "values" => String[], "mutable" => x.head === :struct && x.args[1], "headEnd" => chars(z), "methods" => 0)))
    elseif x.head === :macrocall && string(x.args[1]) == "@enum"
        a = filter(q -> !(q isa LineNumberNode), x.args[2:end]); nm = a[1] isa Expr ? string(a[1].args[1]) : string(a[1]); vs = Any[]; for q in a[2:end]; q isa Expr && q.head === :block ? append!(vs, stm(q)) : push!(vs, q); end
        push!(o["types"], merge(base(), D("name" => nm, "kind" => "enum", "super" => "", "params" => String[], "fields" => Any[], "values" => [string(q isa Expr ? q.args[1] : q) for q in vs], "mutable" => false, "headEnd" => chars(z), "methods" => 0)))
    elseif x.head === :const && x.args[1] isa Expr && x.args[1].head === :(=)
        l, r = x.args[1].args; ps = String[]; l isa Expr && l.head === :curly && (ps = map(src, l.args[2:end]); l = l.args[1])
        l isa Symbol && (r isa Expr && r.head === :curly || r isa Symbol) && push!(o["types"], merge(base(), D("name" => string(l), "kind" => "alias", "target" => src(r), "bare" => r isa Symbol, "super" => "", "params" => ps, "fields" => Any[], "values" => String[], "mutable" => false, "headEnd" => chars(z), "methods" => 0)))
    elseif x.head === :call && x.args[1] === :include && x.args[end] isa String; push!(o["includes"], D("path" => x.args[end], "module" => mod === nothing ? "" : mod, "end" => chars(z)))
    elseif x.head === :export; append!(o["all"], string.(x.args))
    elseif x.head in (:using, :import); push!(o["imports"], D("bound" => "", "text" => src(x), "module" => mod === nothing ? "" : mod))
    elseif x.head in (:block, :if, :toplevel); foreach(s -> s isa Expr && item(o, t, s, p, z, mod), x.head === :if ? stm(x.args[2]) : stm(x)); end
end
res = Any[]
while !eof(stdin)
    path = readline(stdin); isempty(path) && break; n = parse(Int, readline(stdin)); t = String(read(stdin, n)); read(stdin, 1)
    o = D("file" => path, "functions" => Any[], "types" => Any[], "imports" => Any[], "includes" => Any[], "modules" => String[], "all" => String[], "errors" => String[], "root" => "", "length" => length(t))
    t2 = t * "\n"; walk(o, t2, 1, ncodeunits(t2) + 1, occursin(r"^\s*(\"\"\"[\s\S]*?\"\"\"\s*)?(#.*\n|\s)*module\s"m, first(t, 4000)) || occursin(r"^module\s"m, t) ? nothing : ""); push!(res, o)
end
print(js(res))
