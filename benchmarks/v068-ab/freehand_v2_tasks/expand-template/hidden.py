import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _hidden_harness import eq, raises, run  # noqa: E402

CASES = [
    ("visible_expand", lambda m: eq(m.expand_template("hi ${NAME}!", {"NAME": "gnomon"}), "hi gnomon!")),
    ("visible_default", lambda m: eq(m.expand_template("${HOST:-localhost}:${PORT:-8080}", {"PORT": "9000"}), "localhost:9000")),
    ("visible_missing", lambda m: raises(ValueError, m.expand_template, "${MISSING}", {})),
    ("empty_value_uses_default", lambda m: eq(m.expand_template("${X:-d}", {"X": ""}), "d")),
    ("empty_value_no_default", lambda m: eq(m.expand_template("[${X}]", {"X": ""}), "[]")),
    ("empty_default", lambda m: eq(m.expand_template("[${X:-}]", {}), "[]")),
    ("escaped_placeholder", lambda m: eq(m.expand_template("literal $${KEEP}", {"KEEP": "no"}), "literal ${KEEP}")),
    ("double_dollar", lambda m: eq(m.expand_template("$$", {}), "$")),
    ("escape_then_expand", lambda m: eq(m.expand_template("$$${A}", {"A": "v"}), "$v")),
    ("lone_dollar", lambda m: eq(m.expand_template("cost: $5 and $", {}), "cost: $5 and $")),
    ("no_reexpansion", lambda m: eq(m.expand_template("${A}", {"A": "${B}", "B": "x"}), "${B}")),
    ("adjacent", lambda m: eq(m.expand_template("${A}${B}", {"A": "1", "B": "2"}), "12")),
    ("bad_name_digit", lambda m: raises(ValueError, m.expand_template, "${1A}", {"1A": "x"})),
    ("bad_name_empty", lambda m: raises(ValueError, m.expand_template, "${}", {})),
    ("unclosed", lambda m: raises(ValueError, m.expand_template, "${UNCLOSED", {"UNCLOSED": "x"})),
]

run("expand-template", "envsubst", "test_envsubst.py", CASES)
