import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _hidden_harness import eq, raises, run  # noqa: E402


def _roundtrip(m):
    for n in range(1, 4000):
        eq(m.from_roman(m.to_roman(n)), n)


CASES = [
    ("visible_to_1994", lambda m: eq(m.to_roman(1994), "MCMXCIV")),
    ("visible_to_4", lambda m: eq(m.to_roman(4), "IV")),
    ("visible_from_1994", lambda m: eq(m.from_roman("MCMXCIV"), 1994)),
    ("visible_zero", lambda m: raises(ValueError, m.to_roman, 0)),
    ("max", lambda m: eq(m.to_roman(3999), "MMMCMXCIX")),
    ("roundtrip_all", _roundtrip),
    ("to_4000", lambda m: raises(ValueError, m.to_roman, 4000)),
    ("to_negative", lambda m: raises(ValueError, m.to_roman, -1)),
    ("to_bool", lambda m: raises(ValueError, m.to_roman, True)),
    ("to_float", lambda m: raises(ValueError, m.to_roman, 5.0)),
    ("from_IIII", lambda m: raises(ValueError, m.from_roman, "IIII")),
    ("from_VV", lambda m: raises(ValueError, m.from_roman, "VV")),
    ("from_IC", lambda m: raises(ValueError, m.from_roman, "IC")),
    ("from_XM", lambda m: raises(ValueError, m.from_roman, "XM")),
    ("from_IIX", lambda m: raises(ValueError, m.from_roman, "IIX")),
    ("from_MMMM", lambda m: raises(ValueError, m.from_roman, "MMMM")),
    ("from_lower", lambda m: raises(ValueError, m.from_roman, "iv")),
    ("from_empty", lambda m: raises(ValueError, m.from_roman, "")),
    ("from_none", lambda m: raises(ValueError, m.from_roman, None)),
]

run("roman", "roman", "test_roman.py", CASES)
