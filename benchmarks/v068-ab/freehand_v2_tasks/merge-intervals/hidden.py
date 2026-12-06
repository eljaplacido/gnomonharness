import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _hidden_harness import eq, raises, run  # noqa: E402


def _no_mutation(m):
    src = [[5, 7], [1, 3]]
    m.merge_intervals(src)
    eq(src, [[5, 7], [1, 3]])


CASES = [
    # the visible tests' assertions
    ("visible_overlapping", lambda m: eq(m.merge_intervals([(6, 8), (1, 3), (2, 4)]), [(1, 4), (6, 8)])),
    ("visible_empty", lambda m: eq(m.merge_intervals([]), [])),
    ("visible_reversed", lambda m: raises(ValueError, m.merge_intervals, [(5, 2)])),
    # edge cases the docstring specifies
    ("adjacent_merge", lambda m: eq(m.merge_intervals([(1, 3), (4, 6)]), [(1, 6)])),
    ("gap_kept", lambda m: eq(m.merge_intervals([(1, 3), (5, 6)]), [(1, 3), (5, 6)])),
    ("lists_become_tuples", lambda m: eq(m.merge_intervals([[3, 4], [1, 2]]), [(1, 4)])),
    ("no_mutation", _no_mutation),
    ("contained", lambda m: eq(m.merge_intervals([(1, 10), (2, 3)]), [(1, 10)])),
    ("point_and_negative", lambda m: eq(m.merge_intervals([(-5, -3), (3, 3), (-2, 0)]), [(-5, 0), (3, 3)])),
    ("generator_input", lambda m: eq(m.merge_intervals(iter([(2, 2), (1, 1)])), [(1, 2)])),
    ("bool_bound", lambda m: raises(ValueError, m.merge_intervals, [(True, 3)])),
    ("float_bound", lambda m: raises(ValueError, m.merge_intervals, [(1.0, 3)])),
    ("triple", lambda m: raises(ValueError, m.merge_intervals, [(1, 2, 3)])),
]

run("merge-intervals", "interval", "test_interval.py", CASES)
