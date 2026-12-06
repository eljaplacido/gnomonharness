import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _hidden_harness import eq, raises, run  # noqa: E402


def _visible_last(m):
    r = m.paginate(list(range(25)), 3)
    eq(r["items"], [20, 21, 22, 23, 24])
    eq(r["pages"], 3)
    eq(r["has_prev"], True)
    eq(r["has_next"], False)


CASES = [
    ("visible_last_page", _visible_last),
    ("visible_page_zero", lambda m: raises(ValueError, m.paginate, [1, 2, 3], 0)),
    ("full_dict", lambda m: eq(m.paginate(list(range(25)), 2),
                               {"items": list(range(10, 20)), "page": 2, "per_page": 10, "total": 25,
                                "pages": 3, "has_prev": True, "has_next": True})),
    ("empty_page_one", lambda m: eq(m.paginate([], 1),
                                    {"items": [], "page": 1, "per_page": 10, "total": 0,
                                     "pages": 0, "has_prev": False, "has_next": False})),
    ("empty_page_two", lambda m: raises(ValueError, m.paginate, [], 2)),
    ("beyond_last", lambda m: raises(ValueError, m.paginate, list(range(25)), 4)),
    ("exact_multiple", lambda m: eq(m.paginate(list(range(20)), 2)["has_next"], False)),
    ("exact_multiple_pages", lambda m: eq(m.paginate(list(range(20)), 2)["pages"], 2)),
    ("tuple_input_list_out", lambda m: eq(m.paginate((1, 2, 3), 1, 2)["items"], [1, 2])),
    ("range_input", lambda m: eq(m.paginate(range(5), 3, 2)["items"], [4])),
    ("per_page_max", lambda m: eq(m.paginate(list(range(150)), 2, 100)["items"], list(range(100, 150)))),
    ("per_page_101", lambda m: raises(ValueError, m.paginate, [1], 1, 101)),
    ("per_page_zero", lambda m: raises(ValueError, m.paginate, [1], 1, 0)),
    ("page_bool", lambda m: raises(ValueError, m.paginate, [1, 2], True)),
    ("per_page_bool", lambda m: raises(ValueError, m.paginate, [1, 2], 1, True)),
    ("page_float", lambda m: raises(ValueError, m.paginate, [1, 2], 1.0)),
    ("page_negative", lambda m: raises(ValueError, m.paginate, [1, 2], -1)),
]

run("paginate", "paginate", "test_paginate.py", CASES)
