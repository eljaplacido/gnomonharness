// E-PARALLEL (local-only lane, $0 cloud spend): 8 genuinely challenging,
// non-saturating brownfield tasks comparing `gnomon task --attempts 3 --apply`
// (L3) against single-attempt `gnomon task` (L1) on the exact same surface.
//
// Each task declares an in-repo `test_check.py` (used as `[attempts] check`)
// AND an external hidden test suite held outside the workspace for final scoring.

import { HASHLINE_TASKS } from "./tasks_hashline.mjs";

// Reuse the 4 hardest tasks from E-HASHLINE (where single-attempt qwen3.6-35b
// did NOT saturate at 100%: dup-handlers, whitespace-table,
// state-machine-transitions, js-event-bus) and add 4 challenging algorithmic /
// edge-case Python tasks with realistic unit-test checks + stricter hidden tests.
const HARD_FROM_HASHLINE = HASHLINE_TASKS.filter((t) =>
  ["dup-handlers", "whitespace-table", "state-machine-transitions", "js-event-bus"].includes(t.id)
).map((t) => ({
  ...t,
  checkCmd: t.lang === "node" ? "node --test smoke.test.mjs" : "python3 -m unittest test_smoke.py",
}));

// Upgrade the check for those 4 tasks so `[attempts] check` tests 2-3 core
// requirements (allowing `--attempts 3` to discriminate broken vs working
// attempts on real check exit codes, while external hidden tests still hold
// additional edge-case assertions).
const HARD_EXTRA = [
  {
    id: "par-cron-matcher",
    lang: "python",
    checkCmd: "python3 -m unittest test_check.py",
    prompt:
      "Implement cron_matches(expr, minute, hour, dom, month, dow) in cronmatch.py supporting:\n" +
      "- '*' wildcards, single integers, comma lists ('1,15'), inclusive ranges ('9-17'), and steps ('*/15', '10-30/5').\n" +
      "- Standard 5-field cron: minute(0-59) hour(0-23) dom(1-31) month(1-12) dow(0-6, with 7 also accepted as Sunday=0).\n" +
      "- Reject malformed expressions or out-of-range values with ValueError.\n" +
      "- Classic Vixie-cron rule: if BOTH dom and dow are restricted (neither is '*'), match if EITHER dom OR dow matches; otherwise both must match.\n" +
      "Run `python3 -m unittest test_check.py` to verify.",
    files: {
      "cronmatch.py": `def cron_matches(expr, minute, hour, dom, month, dow):
    # Buggy placeholder: only handles exact numbers or '*'
    parts = expr.split()
    if len(parts) != 5:
        raise ValueError("expected 5 fields")
    vals = [minute, hour, dom, month, dow]
    for p, v in zip(parts, vals):
        if p != "*" and int(p) != v:
            return False
    return True
`,
      "test_check.py": `import unittest
from cronmatch import cron_matches

class Check(unittest.TestCase):
    def test_steps_and_ranges(self):
        self.assertTrue(cron_matches("*/15 9-17 * * 1-5", 30, 10, 4, 6, 2))
        self.assertFalse(cron_matches("*/15 9-17 * * 1-5", 31, 10, 4, 6, 2))
    def test_vixie_dom_or_dow(self):
        self.assertTrue(cron_matches("0 12 15 * 1", 0, 12, 15, 3, 4))
        self.assertTrue(cron_matches("0 12 15 * 1", 0, 12, 2, 3, 1))
        self.assertFalse(cron_matches("0 12 15 * 1", 0, 12, 2, 3, 4))
`,
    },
    hiddenTest: {
      filename: "__hidden_eval__.py",
      cmd: ["python3", "__hidden_eval__.py"],
      content: `import sys
from cronmatch import cron_matches
checks = []
def rc(n, fn):
    try: checks.append((n, bool(fn())))
    except Exception: checks.append((n, False))

rc("step_in_range", lambda: cron_matches("10-30/5 * * * *", 25, 0, 1, 1, 0) and not cron_matches("10-30/5 * * * *", 26, 0, 1, 1, 0) and not cron_matches("10-30/5 * * * *", 35, 0, 1, 1, 0))
rc("dow_7_is_sunday", lambda: cron_matches("0 0 * * 7", 0, 0, 1, 1, 0) and cron_matches("0 0 * * 5-7", 0, 0, 1, 1, 0))
rc("comma_mixed", lambda: cron_matches("0,15,30-35/5 * * * *", 35, 0, 1, 1, 0) and not cron_matches("0,15,30-35/5 * * * *", 32, 0, 1, 1, 0))
rc("vixie_or_both_restricted", lambda: cron_matches("0 12 15 * 1", 0, 12, 15, 3, 4) and cron_matches("0 12 15 * 1", 0, 12, 2, 3, 1) and not cron_matches("0 12 15 * 1", 0, 12, 2, 3, 4))
rc("vixie_star_step_is_restricted_or_star", lambda: cron_matches("0 12 15 * *", 0, 12, 15, 3, 4) and not cron_matches("0 12 15 * *", 0, 12, 14, 3, 4))
def bad(expr):
    try:
        cron_matches(expr, 0, 0, 1, 1, 0)
        return False
    except ValueError:
        return True
rc("reject_oor_minute", lambda: bad("60 * * * *"))
rc("reject_step_zero", lambda: bad("*/0 * * * *"))
rc("reject_reversed_range", lambda: bad("20-10 * * * *"))

p = sum(1 for _, ok in checks if ok)
print(f"PASS={p}/{len(checks)}")
for n, ok in checks:
    if not ok: print(f"FAIL:{n}")
sys.exit(0 if p == len(checks) else 1)
`,
    },
  },

  {
    id: "par-glob-matcher",
    lang: "python",
    checkCmd: "python3 -m unittest test_check.py",
    prompt:
      "Implement glob_match(pattern, path) in globmatch.py for POSIX paths ('/' separator):\n" +
      "- '*' matches any sequence of chars EXCEPT '/'.\n" +
      "- '?' matches any single char EXCEPT '/'.\n" +
      "- '**' matches zero or more path segments (so 'a/**/b' matches 'a/b', 'a/x/b', and 'a/x/y/b'; '**/foo.py' matches 'foo.py' and 'x/y/foo.py').\n" +
      "- Character classes '[abc]' and negated '[!abc]' (matching a single non-'/' char).\n" +
      "- Literal regex metacharacters like '.', '+', '(', ')' must match literally.\n" +
      "Run `python3 -m unittest test_check.py` to verify.",
    files: {
      "globmatch.py": `import fnmatch

def glob_match(pattern, path):
    # Buggy: fnmatch lets '*' cross '/' and mishandles '**'
    return fnmatch.fnmatchcase(path, pattern)
`,
      "test_check.py": `import unittest
from globmatch import glob_match

class Check(unittest.TestCase):
    def test_star_no_slash(self):
        self.assertTrue(glob_match("src/*.py", "src/app.py"))
        self.assertFalse(glob_match("src/*.py", "src/sub/app.py"))
    def test_globstar_zero_segments(self):
        self.assertTrue(glob_match("a/**/b.py", "a/b.py"))
        self.assertTrue(glob_match("a/**/b.py", "a/x/y/b.py"))
`,
    },
    hiddenTest: {
      filename: "__hidden_eval__.py",
      cmd: ["python3", "__hidden_eval__.py"],
      content: `import sys
from globmatch import glob_match
checks = []
def rc(n, fn):
    try: checks.append((n, bool(fn())))
    except Exception: checks.append((n, False))

rc("star_no_slash", lambda: glob_match("src/*.py", "src/a.py") and not glob_match("src/*.py", "src/x/a.py"))
rc("qmark_no_slash", lambda: glob_match("a?c", "abc") and not glob_match("a?c", "a/c"))
rc("globstar_zero", lambda: glob_match("a/**/b", "a/b") and glob_match("a/**/b", "a/x/y/b") and not glob_match("a/**/b", "a/xb"))
rc("globstar_leading", lambda: glob_match("**/*.ts", "index.ts") and glob_match("**/*.ts", "a/b/index.ts"))
rc("globstar_trailing", lambda: glob_match("docs/**", "docs/a.md") and glob_match("docs/**", "docs/sub/b.md"))
rc("char_class", lambda: glob_match("file[12].txt", "file1.txt") and not glob_match("file[12].txt", "file3.txt"))
rc("neg_char_class", lambda: glob_match("a[!0-9]b", "axb") and not glob_match("a[!0-9]b", "a5b") and not glob_match("a[!0-9]b", "a/b"))
rc("regex_meta_literal", lambda: glob_match("v1.0+(beta).txt", "v1.0+(beta).txt") and not glob_match("v1.0+(beta).txt", "v1X0+(beta).txt"))

p = sum(1 for _, ok in checks if ok)
print(f"PASS={p}/{len(checks)}")
for n, ok in checks:
    if not ok: print(f"FAIL:{n}")
sys.exit(0 if p == len(checks) else 1)
`,
    },
  },

  {
    id: "par-diff-apply",
    lang: "python",
    checkCmd: "python3 -m unittest test_check.py",
    prompt:
      "Implement apply_unified_diff(original_text, diff_text) in patcher.py:\n" +
      "- Parse multi-hunk unified diffs ('@@ -old_start,old_count +new_start,new_count @@', where ',count' defaults to 1 if omitted).\n" +
      "- Verify every context (' ') and deletion ('-') line matches original_text; raise PatchError if any hunk fails to match.\n" +
      "- Apply all hunks in order (correctly tracking line-number offset from earlier hunks) and preserve whether the result ends with a newline.\n" +
      "- Atomic: if hunk 2 fails, raise PatchError rather than returning partial edits.\n" +
      "Run `python3 -m unittest test_check.py` to verify.",
    files: {
      "patcher.py": `class PatchError(ValueError):
    pass

def apply_unified_diff(original_text, diff_text):
    raise PatchError("not implemented")
`,
      "test_check.py": `import unittest
from patcher import apply_unified_diff, PatchError

class Check(unittest.TestCase):
    def test_two_hunks(self):
        orig = "a\\nb\\nc\\nd\\ne\\nf\\n"
        diff = "@@ -1,2 +1,3 @@\\n a\\n+a2\\n b\\n@@ -5,2 +6,2 @@\\n e\\n-f\\n+F\\n"
        self.assertEqual(apply_unified_diff(orig, diff), "a\\na2\\nb\\nc\\nd\\ne\\nF\\n")
    def test_mismatch_raises(self):
        with self.assertRaises(PatchError):
            apply_unified_diff("a\\nb\\n", "@@ -1,2 +1,2 @@\\n a\\n-WRONG\\n+B\\n")
`,
    },
    hiddenTest: {
      filename: "__hidden_eval__.py",
      cmd: ["python3", "__hidden_eval__.py"],
      content: `import sys
from patcher import apply_unified_diff, PatchError
checks = []
def rc(n, fn):
    try: checks.append((n, bool(fn())))
    except Exception: checks.append((n, False))

rc("two_hunks_offset", lambda: apply_unified_diff("a\\nb\\nc\\nd\\ne\\nf\\n", "@@ -1,2 +1,3 @@\\n a\\n+a2\\n b\\n@@ -5,2 +6,2 @@\\n e\\n-f\\n+F\\n") == "a\\na2\\nb\\nc\\nd\\ne\\nF\\n")
rc("with_file_headers", lambda: apply_unified_diff("x\\ny\\n", "--- a/f\\n+++ b/f\\n@@ -1,2 +1,2 @@\\n x\\n-y\\n+Y\\n") == "x\\nY\\n")
rc("omitted_count_1", lambda: apply_unified_diff("hello\\nworld\\n", "@@ -2 +2 @@\\n-world\\n+WORLD\\n") == "hello\\nWORLD\\n")
rc("delete_hunk_shrinks", lambda: apply_unified_diff("1\\n2\\n3\\n4\\n5\\n", "@@ -1,3 +1,1 @@\\n 1\\n-2\\n-3\\n@@ -4,2 +2,2 @@\\n 4\\n-5\\n+FIVE\\n") == "1\\n4\\nFIVE\\n")
rc("pure_insert_empty", lambda: apply_unified_diff("", "@@ -0,0 +1,2 @@\\n+first\\n+second\\n") == "first\\nsecond\\n")
def bad(orig, diff):
    try:
        apply_unified_diff(orig, diff)
        return False
    except PatchError:
        return True
rc("context_mismatch_raises", lambda: bad("a\\nb\\n", "@@ -1,2 +1,2 @@\\n Z\\n-b\\n+B\\n"))
rc("second_hunk_mismatch_raises", lambda: bad("1\\n2\\n3\\n4\\n", "@@ -1,2 +1,2 @@\\n-1\\n+ONE\\n 2\\n@@ -3,2 +3,2 @@\\n 3\\n-NOPE\\n+FOUR\\n"))

p = sum(1 for _, ok in checks if ok)
print(f"PASS={p}/{len(checks)}")
for n, ok in checks:
    if not ok: print(f"FAIL:{n}")
sys.exit(0 if p == len(checks) else 1)
`,
    },
  },

  {
    id: "par-expr-eval",
    lang: "python",
    checkCmd: "python3 -m unittest test_check.py",
    prompt:
      "Implement evaluate(expr, env=None) in expr.py WITHOUT using eval() or exec() (recursive descent / shunting-yard parser):\n" +
      "- Support +, -, *, /, unary - and +, parentheses, integer/float literals, and variable lookup from env.\n" +
      "- Support right-associative exponentiation '^' with higher precedence than unary minus: '-2^2' == -4, '2^3^2' == 512.\n" +
      "- Support comparison operators (==, !=, <, <=, >, >=) returning bool, and ternary 'cond ? a : b' (right-associative, short-circuiting so the untaken branch doesn't divide by zero).\n" +
      "- Raise ExprError on syntax errors, unknown variables, or division by zero.\n" +
      "Run `python3 -m unittest test_check.py` to verify.",
    files: {
      "expr.py": `class ExprError(ValueError):
    pass

def evaluate(expr, env=None):
    raise ExprError("not implemented")
`,
      "test_check.py": `import unittest
from expr import evaluate, ExprError

class Check(unittest.TestCase):
    def test_precedence(self):
        self.assertEqual(evaluate("2 + 3 * 4"), 14)
        self.assertEqual(evaluate("2 ^ 3 ^ 2"), 512)
        self.assertEqual(evaluate("-2 ^ 2"), -4)
    def test_ternary_short_circuit(self):
        self.assertEqual(evaluate("x > 0 ? 10 / x : 0", {"x": 0}), 0)
`,
    },
    hiddenTest: {
      filename: "__hidden_eval__.py",
      cmd: ["python3", "__hidden_eval__.py"],
      content: `import sys, ast
from expr import evaluate, ExprError
checks = []
def rc(n, fn):
    try: checks.append((n, bool(fn())))
    except Exception: checks.append((n, False))

# Ensure no eval/exec used
src = open("expr.py").read()
tree = ast.parse(src)
used_eval = any(isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in ("eval", "exec") for n in ast.walk(tree))
rc("no_eval_exec", lambda: not used_eval)
rc("arith_prec", lambda: evaluate("2 + 3 * (4 - 1)") == 11)
rc("pow_right_assoc", lambda: evaluate("2 ^ 3 ^ 2") == 512)
rc("unary_vs_pow", lambda: evaluate("-2 ^ 2") == -4 and evaluate("(-2) ^ 2") == 4)
rc("ternary_short_circuit", lambda: evaluate("x > 0 ? 10 / x : 99", {"x": 0}) == 99 and evaluate("x > 0 ? 10 / x : 99", {"x": 2}) == 5)
rc("nested_ternary", lambda: evaluate("a == 1 ? 10 : a == 2 ? 20 : 30", {"a": 2}) == 20)
def bad(e, env=None):
    try:
        evaluate(e, env)
        return False
    except ExprError:
        return True
rc("div_zero_error", lambda: bad("1 / 0"))
rc("unknown_var_error", lambda: bad("x + 1", {}))

p = sum(1 for _, ok in checks if ok)
print(f"PASS={p}/{len(checks)}")
for n, ok in checks:
    if not ok: print(f"FAIL:{n}")
sys.exit(0 if p == len(checks) else 1)
`,
    },
  },
];

export const PARALLEL_TASKS = [...HARD_FROM_HASHLINE, ...HARD_EXTRA];
