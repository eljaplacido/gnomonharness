def merge_intervals(intervals):
    pairs = []
    for item in intervals:
        if not isinstance(item, (tuple, list)) or len(item) != 2:
            raise ValueError(f"not a pair: {item!r}")
        s, e = item
        for b in (s, e):
            if isinstance(b, bool) or not isinstance(b, int):
                raise ValueError(f"bound is not an int: {b!r}")
        if s > e:
            raise ValueError(f"start > end: {item!r}")
        pairs.append((s, e))
    pairs.sort()
    out = []
    for s, e in pairs:
        if out and s <= out[-1][1] + 1:
            out[-1] = (out[-1][0], max(out[-1][1], e))
        else:
            out.append((s, e))
    return out
