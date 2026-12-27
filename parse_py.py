"""Read Python files and print their functions, classes, imports and calls as JSON. Nothing is executed."""
import ast, json, re, sys

LINES = []

def seg(src, n):                      # like ast.get_source_segment, without re-splitting the file every time
    if getattr(n, "end_lineno", None) is None:
        return ""
    a, b = n.lineno - 1, n.end_lineno - 1
    p = LINES[a][n.col_offset:n.end_col_offset] if a == b else b"\n".join([LINES[a][n.col_offset:], *LINES[a + 1:b], LINES[b][:n.end_col_offset]])
    return re.sub(r"\s+", " ", p.decode()).strip()

def parse(path, text):
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError) as e:
        return {"file": path, "error": f"line {getattr(e, 'lineno', '?')}: {getattr(e, 'msg', e)}"}
    lines = text.split("\n")
    LINES[:] = [l.encode() for l in lines]
    off = [0]
    for l in lines:
        off.append(off[-1] + len(l) + 1)
    end_of = lambda line: min(off[line], len(text))          # offset just after `line` (1-based)
    out = {"file": path, "functions": [], "types": [], "imports": [], "names": [], "all": [], "firstDef": None}

    def ann(n):
        if n is None:
            return ""
        if isinstance(n, ast.Constant) and isinstance(n.value, str):
            return n.value
        return seg(text, n)

    def region(node, indent_ok=True):
        first = min([node.lineno] + [d.lineno for d in getattr(node, "decorator_list", [])])
        mark, i = "", first - 1
        while i >= 1 and lines[i - 1].strip().startswith("#"):
            m = re.match(r"\s*# node ([\w/-]+)\s*$", lines[i - 1])
            if m:
                mark = m.group(1); first = i; break
            i -= 1
        return first, mark

    def doc(node):
        b = node.body
        has = b and isinstance(b[0], ast.Expr) and isinstance(b[0].value, ast.Constant) and isinstance(b[0].value.value, str)
        return (ast.get_docstring(node) or "", b[0] if has else None)

    def callinfo(c):
        f = c.func
        if isinstance(f, ast.Name):
            d = {"name": f.id, "recv": ""}
        elif isinstance(f, ast.Attribute):
            d = {"name": f.attr, "recv": seg(text, f.value)}
        else:
            return None
        d["args"] = [seg(text, a) for a in c.args]
        d["kwargs"] = {k.arg: seg(text, k.value) for k in c.keywords if k.arg}
        return d

    def outline(body, depth=0):
        res = []
        for s in body:
            if len(res) >= 60:
                res.append({"kind": "step", "text": f"… {len(body) - 60} more statements"}); break
            if isinstance(s, (ast.For, ast.AsyncFor)):
                res.append({"kind": "for", "text": f"{seg(text, s.target)} in {seg(text, s.iter)}", "body": outline(s.body, depth + 1)})
            elif isinstance(s, ast.While):
                res.append({"kind": "while", "text": seg(text, s.test), "body": outline(s.body, depth + 1)})
            elif isinstance(s, ast.If):
                res.append({"kind": "if", "text": seg(text, s.test), "body": outline(s.body, depth + 1), "orelse": outline(s.orelse, depth + 1)})
            elif isinstance(s, (ast.With, ast.AsyncWith)):
                res.append({"kind": "step", "text": "with " + ", ".join(seg(text, i) for i in s.items)}); res += outline(s.body, depth + 1)
            elif isinstance(s, ast.Try):
                res += outline(s.body, depth + 1)
                for h in s.handlers:
                    res.append({"kind": "if", "text": "error " + (seg(text, h.type) if h.type else ""), "body": outline(h.body, depth + 1)})
                res += outline(s.finalbody, depth + 1)
            elif isinstance(s, ast.Return):
                d = {"kind": "return", "text": seg(text, s.value) if s.value else ""}
                if isinstance(s.value, ast.Call): d["callInfo"] = callinfo(s.value)
                res.append(d)
            elif isinstance(s, (ast.Assign, ast.AnnAssign, ast.Expr)) and isinstance(s.value, (ast.Call, ast.Await)):
                v = s.value.value if isinstance(s.value, ast.Await) else s.value
                t = s.targets[0] if isinstance(s, ast.Assign) else getattr(s, "target", None)
                simple = t is None or isinstance(t, ast.Name) or (isinstance(t, ast.Tuple) and all(isinstance(e, ast.Name) for e in t.elts))
                d = {"kind": "step", "text": seg(text, s)}
                if isinstance(v, ast.Call) and simple:
                    d["callInfo"] = callinfo(v); d["out"] = seg(text, t).strip("()") if t is not None else ""
                res.append(d)
            elif isinstance(s, (ast.Import, ast.ImportFrom, ast.Pass, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                continue
            else:
                t = seg(text, s); res.append({"kind": "step", "text": t if len(t) < 160 else t[:157] + "…"})
        return res

    def func(node, cls):
        first, mark = region(node); a = node.args; ins = []
        pos = a.posonlyargs + a.args; dflt = [None] * (len(pos) - len(a.defaults)) + list(a.defaults)
        decs = [seg(text, d) for d in node.decorator_list]
        for i, (p, d) in enumerate(zip(pos, dflt)):
            if cls and i == 0 and "staticmethod" not in decs:
                continue
            ins.append({"name": p.arg, "type": ann(p.annotation), "default": seg(text, d) if d is not None else ""})
        if a.vararg: ins.append({"name": a.vararg.arg, "type": ann(a.vararg.annotation), "star": "*"})
        for p, d in zip(a.kwonlyargs, a.kw_defaults):
            ins.append({"name": p.arg, "type": ann(p.annotation), "default": seg(text, d) if d is not None else "", "kw": True})
        if a.kwarg: ins.append({"name": a.kwarg.arg, "type": ann(a.kwarg.annotation), "star": "**"})
        d, dn = doc(node); body = node.body[1:] if dn else node.body
        real = [s for s in body if not isinstance(s, (ast.Import, ast.ImportFrom))]
        nie = lambda s: isinstance(s, ast.Raise) and s.exc is not None and "NotImplementedError" in seg(text, s.exc)
        stub = not real or (len(real) == 1 and (nie(real[0]) or isinstance(real[0], ast.Pass) or (isinstance(real[0], ast.Expr) and isinstance(real[0].value, ast.Constant) and real[0].value.value is Ellipsis)))
        calls, rets = [], False
        local = {p["name"] for p in ins} | {n.id for n in ast.walk(node) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}
        for n in ast.walk(node):
            if isinstance(n, ast.Call):
                c = callinfo(n)
                if c and not (c["recv"] == "" and c["name"] in local): calls.append({"name": c["name"], "recv": c["recv"]})
            elif isinstance(n, ast.Return) and n.value is not None: rets = True
            elif isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load) and n.id not in local: calls.append({"name": n.id, "recv": "", "ref": True})
            elif isinstance(n, (ast.Yield, ast.YieldFrom)): rets = True
        keep = len(out["imports"])
        for n in ast.walk(node):
            if isinstance(n, (ast.Import, ast.ImportFrom)): imp(n, False, True)
        inner = out["imports"][keep:]; del out["imports"][keep:]
        head = dn.end_lineno if dn else (node.body[0].lineno - 1)
        inline = node.body[0].lineno == node.lineno or (not dn and node.body[0].lineno <= max([node.lineno] + [getattr(x, "end_lineno", 0) or 0 for x in pos + a.kwonlyargs] + ([node.returns.end_lineno] if node.returns else [])))
        out["functions"].append({"name": node.name, "cls": cls or "", "node": mark, "line": node.lineno, "inputs": ins, "returns": ann(node.returns), "hasReturn": rets, "doc": d, "decorators": decs,
            "async": isinstance(node, ast.AsyncFunctionDef), "stub": stub, "calls": calls, "outline": outline(body) if not stub else [], "start": off[first - 1], "headEnd": end_of(head), "end": end_of(node.end_lineno), "inline": inline, "imports": inner, "indent": node.col_offset})

    def visit(body, cls=None):
        for s in body:
            if isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef)):
                if out["firstDef"] is None: out["firstDef"] = off[region(s)[0] - 1]
                func(s, cls)
            elif isinstance(s, ast.ClassDef) and cls is None:
                first, mark = region(s)
                if out["firstDef"] is None: out["firstDef"] = off[first - 1]
                fields, last, lastv = [], None, None; d, dn = doc(s); bases = [seg(text, b) for b in s.bases]; vals = []
                for x in s.body:
                    if isinstance(x, ast.AnnAssign) and isinstance(x.target, ast.Name):
                        fields.append({"name": x.target.id, "type": ann(x.annotation), "default": seg(text, x.value) if x.value else ""}); last = x
                    elif isinstance(x, ast.Assign) and all(isinstance(t, ast.Name) for t in x.targets): vals += [t.id for t in x.targets]; lastv = x
                head = (last or (lastv if not any(isinstance(q, ast.FunctionDef) for q in s.body) else None) or dn or None)
                out["types"].append({"name": s.name, "node": mark, "line": s.lineno, "bases": bases, "fields": fields, "values": vals, "doc": d, "decorators": [seg(text, q) for q in s.decorator_list], "methods": sum(isinstance(x, (ast.FunctionDef, ast.AsyncFunctionDef)) for x in s.body),
                    "start": off[first - 1], "headEnd": end_of(head.end_lineno if head else s.body[0].lineno - 1), "end": end_of(s.end_lineno)})
                visit(s.body, s.name)
            elif isinstance(s, (ast.If, ast.Try)) and cls is None:
                tc = isinstance(s, ast.If) and "TYPE_CHECKING" in seg(text, s.test)
                for x in s.body: imp(x, tc, True)
                if not tc: visit([x for x in s.body if not isinstance(x, (ast.Import, ast.ImportFrom))], cls)
            elif isinstance(s, ast.AnnAssign) and cls is None and "TypeAlias" in ann(s.annotation) and s.value is not None:
                first, mark = region(s)
                out["types"].append({"name": seg(text, s.target), "alias": ann(s.value), "node": mark, "line": s.lineno, "bases": [], "fields": [], "values": [], "doc": "", "decorators": [], "methods": 0, "start": off[first - 1], "headEnd": end_of(s.end_lineno), "end": end_of(s.end_lineno)})
            elif cls is None:
                imp(s, False)
                if isinstance(s, ast.Assign):
                    for t in s.targets:
                        if isinstance(t, ast.Name):
                            out["names"].append(t.id)
                            if t.id == "__all__" and isinstance(s.value, (ast.List, ast.Tuple)): out["all"] = [e.value for e in s.value.elts if isinstance(e, ast.Constant)]

    def imp(s, tc, nested=False):
        if isinstance(s, ast.Import):
            for a in s.names: out["imports"].append({"bound": a.asname or a.name.split(".")[0], "module": a.name if a.asname else a.name.split(".")[0], "full": a.name, "name": "", "level": 0, "typeOnly": tc, "nested": nested, "end": end_of(s.end_lineno), "text": "import " + a.name + (f" as {a.asname}" if a.asname else "")})
        elif isinstance(s, ast.ImportFrom):
            for a in s.names: out["imports"].append({"bound": a.asname or a.name, "module": s.module or "", "name": a.name, "level": s.level, "typeOnly": tc, "nested": nested, "end": end_of(s.end_lineno), "text": f"from {'.' * s.level}{s.module or ''} import {a.name}" + (f" as {a.asname}" if a.asname else "")})
    visit(tree.body); out["length"] = len(text)
    return out

print(json.dumps([parse(p, t) for p, t in json.load(sys.stdin)]))
