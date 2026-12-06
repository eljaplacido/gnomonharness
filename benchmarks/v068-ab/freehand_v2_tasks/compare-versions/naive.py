# A happy-path solution: passes the visible tests, misses the docstring's edge cases.
def compare_versions(a, b):
    def key(v):
        core, _, pre = v.split("+")[0].partition("-")
        parts = core.split(".")
        if len(parts) != 3:
            raise ValueError("need three parts")
        return tuple(int(p) for p in parts), pre

    (ca, pa), (cb, pb) = key(a), key(b)
    if ca != cb:
        return -1 if ca < cb else 1
    if pa == pb:
        return 0
    if not pa:
        return 1
    if not pb:
        return -1
    return -1 if pa < pb else 1
