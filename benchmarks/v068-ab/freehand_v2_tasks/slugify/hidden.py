import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _hidden_harness import eq, raises, run  # noqa: E402

CASES = [
    ("visible_basic", lambda m: eq(m.slugify("Hello, World!"), "hello-world")),
    ("visible_runs", lambda m: eq(m.slugify("a---b___c"), "a-b-c")),
    ("visible_truncate", lambda m: eq(m.slugify("alpha beta gamma", max_len=11), "alpha-beta")),
    ("accents", lambda m: eq(m.slugify("Café Déjà Vu"), "cafe-deja-vu")),
    ("umlauts", lambda m: eq(m.slugify("Über Straße"), "uber-strae")),
    ("ligature", lambda m: eq(m.slugify("ﬁle name"), "file-name")),
    ("strip_edges", lambda m: eq(m.slugify("  --x--  "), "x")),
    ("truncate_on_dash", lambda m: eq(m.slugify("abc def", max_len=4), "abc")),
    ("exact_length", lambda m: eq(m.slugify("abc", max_len=3), "abc")),
    ("digits_kept", lambda m: eq(m.slugify("Release 2026.12"), "release-2026-12")),
    ("all_non_ascii_empty", lambda m: raises(ValueError, m.slugify, "日本語")),
    ("punct_only_empty", lambda m: raises(ValueError, m.slugify, "!!!")),
    ("max_len_zero", lambda m: raises(ValueError, m.slugify, "abc", max_len=0)),
    ("max_len_bool", lambda m: raises(ValueError, m.slugify, "abc", max_len=True)),
    ("max_len_float", lambda m: raises(ValueError, m.slugify, "abc", max_len=2.5)),
    ("text_none", lambda m: raises(TypeError, m.slugify, None)),
]

run("slugify", "slugify", "test_slugify.py", CASES)
