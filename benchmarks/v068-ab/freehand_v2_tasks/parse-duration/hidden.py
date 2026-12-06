import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _hidden_harness import eq, raises, run  # noqa: E402

CASES = [
    ("visible_compound", lambda m: eq(m.parse_duration("1h30m15s"), 5415)),
    ("visible_spaced", lambda m: eq(m.parse_duration("2d 4h"), 187200)),
    ("visible_unknown_unit", lambda m: raises(ValueError, m.parse_duration, "5x")),
    ("zero", lambda m: eq(m.parse_duration("0d0h0m0s"), 0)),
    ("outer_whitespace", lambda m: eq(m.parse_duration("  2d  "), 172800)),
    ("leading_zeros", lambda m: eq(m.parse_duration("007s"), 7)),
    ("empty", lambda m: raises(ValueError, m.parse_duration, "")),
    ("blank", lambda m: raises(ValueError, m.parse_duration, "   ")),
    ("bare_number", lambda m: raises(ValueError, m.parse_duration, "5")),
    ("bare_unit", lambda m: raises(ValueError, m.parse_duration, "h")),
    ("duplicate_unit", lambda m: raises(ValueError, m.parse_duration, "1h2h")),
    ("wrong_order", lambda m: raises(ValueError, m.parse_duration, "30m1h")),
    ("decimal", lambda m: raises(ValueError, m.parse_duration, "1.5h")),
    ("negative", lambda m: raises(ValueError, m.parse_duration, "-5s")),
    ("uppercase_unit", lambda m: raises(ValueError, m.parse_duration, "1H")),
    ("space_inside_token", lambda m: raises(ValueError, m.parse_duration, "1 h")),
    ("unicode_digits", lambda m: raises(ValueError, m.parse_duration, "１h")),
    ("trailing_junk", lambda m: raises(ValueError, m.parse_duration, "1h!")),
    ("int_type", lambda m: raises(TypeError, m.parse_duration, 123)),
    ("bytes_type", lambda m: raises(TypeError, m.parse_duration, b"1h")),
]

run("parse-duration", "duration", "test_duration.py", CASES)
