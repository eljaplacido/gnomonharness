# A happy-path solution: passes the visible tests, misses the docstring's edge cases.
def merge_intervals(intervals):
    out = []
    for s, e in sorted(intervals):
        if s > e:
            raise ValueError("start > end")
        if out and s <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], e))
        else:
            out.append((s, e))
    return out
