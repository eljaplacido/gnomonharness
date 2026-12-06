import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _hidden_harness import eq, raises, run  # noqa: E402

CASES = [
    ("visible_plain", lambda m: eq(m.parse_csv_line("a,b,c"), ["a", "b", "c"])),
    ("visible_quoted_comma", lambda m: eq(m.parse_csv_line('"a,b",c'), ["a,b", "c"])),
    ("visible_doubled_quote", lambda m: eq(m.parse_csv_line('x,"he said ""hi""",y'), ["x", 'he said "hi"', "y"])),
    ("empty_line", lambda m: eq(m.parse_csv_line(""), [""])),
    ("trailing_comma", lambda m: eq(m.parse_csv_line("a,"), ["a", ""])),
    ("only_comma", lambda m: eq(m.parse_csv_line(","), ["", ""])),
    ("empty_quoted", lambda m: eq(m.parse_csv_line('""'), [""])),
    ("two_empty_quoted", lambda m: eq(m.parse_csv_line('"",""'), ["", ""])),
    ("whitespace_kept", lambda m: eq(m.parse_csv_line(" a , b "), [" a ", " b "])),
    ("quoted_everything", lambda m: eq(m.parse_csv_line('"a,""b"",c"'), ['a,"b",c'])),
    ("text_after_close", lambda m: raises(ValueError, m.parse_csv_line, '"a"b')),
    ("space_after_close", lambda m: raises(ValueError, m.parse_csv_line, '"a" ,b')),
    ("quote_in_unquoted", lambda m: raises(ValueError, m.parse_csv_line, 'a"b')),
    ("unterminated", lambda m: raises(ValueError, m.parse_csv_line, '"abc')),
    ("not_str", lambda m: raises(TypeError, m.parse_csv_line, None)),
]

run("parse-csv-line", "csvline", "test_csvline.py", CASES)
