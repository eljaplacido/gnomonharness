import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _hidden_harness import eq, raises, run  # noqa: E402

CHAIN = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta",
         "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"]


def _chain(m):
    for i in range(len(CHAIN) - 1):
        eq(m.compare_versions(CHAIN[i], CHAIN[i + 1]), -1)
        eq(m.compare_versions(CHAIN[i + 1], CHAIN[i]), 1)


CASES = [
    ("visible_patch_numeric", lambda m: eq(m.compare_versions("1.2.3", "1.2.10"), -1)),
    ("visible_major", lambda m: eq(m.compare_versions("2.0.0", "1.9.9"), 1)),
    ("visible_equal", lambda m: eq(m.compare_versions("1.0.0", "1.0.0"), 0)),
    ("visible_two_parts", lambda m: raises(ValueError, m.compare_versions, "1.0", "1.0.0")),
    ("prerelease_lower", lambda m: eq(m.compare_versions("1.0.0-rc.1", "1.0.0"), -1)),
    ("spec_chain", _chain),
    ("numeric_ids_numeric", lambda m: eq(m.compare_versions("1.0.0-beta.11", "1.0.0-beta.2"), 1)),
    ("numeric_below_alpha", lambda m: eq(m.compare_versions("1.0.0-1", "1.0.0-a"), -1)),
    ("build_ignored", lambda m: eq(m.compare_versions("1.0.0+build.1", "1.0.0+build.2"), 0)),
    ("build_after_pre", lambda m: eq(m.compare_versions("1.0.0-rc.1+x", "1.0.0-rc.1"), 0)),
    ("hyphen_ident", lambda m: eq(m.compare_versions("1.0.0-x-y", "1.0.0-x-z"), -1)),
    ("leading_zero_core", lambda m: raises(ValueError, m.compare_versions, "01.0.0", "1.0.0")),
    ("leading_zero_pre", lambda m: raises(ValueError, m.compare_versions, "1.0.0-01", "1.0.0")),
    ("empty_pre", lambda m: raises(ValueError, m.compare_versions, "1.0.0-", "1.0.0")),
    ("empty_ident", lambda m: raises(ValueError, m.compare_versions, "1.0.0-alpha..1", "1.0.0")),
    ("empty_build", lambda m: raises(ValueError, m.compare_versions, "1.0.0+", "1.0.0")),
    ("bad_chars", lambda m: raises(ValueError, m.compare_versions, "1.0.0-al_pha", "1.0.0")),
    ("v_prefix", lambda m: raises(ValueError, m.compare_versions, "v1.0.0", "1.0.0")),
    ("not_str", lambda m: raises(TypeError, m.compare_versions, 1, "1.0.0")),
]

run("compare-versions", "semver", "test_semver.py", CASES)
