import re

_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*\Z")


def expand_template(template, env):
    out = []
    i = 0
    n = len(template)
    while i < n:
        c = template[i]
        if c != "$":
            out.append(c)
            i += 1
            continue
        nxt = template[i + 1] if i + 1 < n else ""
        if nxt == "$":
            out.append("$")
            i += 2
        elif nxt == "{":
            close = template.find("}", i + 2)
            if close < 0:
                raise ValueError("unclosed ${")
            body = template[i + 2:close]
            name, sep, default = body.partition(":-")
            if not _NAME.match(name):
                raise ValueError(f"invalid name {name!r}")
            if sep:
                value = env.get(name)
                out.append(value if value else default)
            else:
                if name not in env:
                    raise ValueError(f"unknown variable {name!r}")
                out.append(env[name])
            i = close + 1
        else:
            out.append("$")
            i += 1
    return "".join(out)
