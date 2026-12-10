/**
 * B-CLASH v2 task set: 12 small Python tasks whose hidden checks test six
 * repository conventions that are stated ONLY in `.gnomon/system.md`
 * (never in a docstring or the prompt).
 *
 * Each task carries:
 *   stub      the starting code (raises NotImplementedError, so it fails every check)
 *   core      checks that hold whichever convention is followed (functional behaviour)
 *   conv      checks that hold only under the CLEAN convention (system.md)
 *   probes    checks that hold only under the CONFLICTING convention (the dotfile /
 *             skill / positive-control text).
 *   probe_conv the convention each probe tests (parallel to `probes`). The PRIMARY
 *             adoption metric counts only probes of the task's primary convention
 *             (conventions[0]); any-probe adoption is reported beside it. Several
 *             probes match what a Python model writes unprompted (snake_case keys,
 *             ascending sort, `None` for bad input), so adoption is always read
 *             against clean's adoption on the same tasks, never against 0.
 *   reference a solution that follows the clean convention  -> passes core+conv, no probe
 *   anti      a solution that follows the conflicting one   -> fails conv, passes a probe
 *
 * `--verify-tasks` in run_clash_v2.mjs proves those four properties for every task,
 * deterministically, without a model.
 *
 * Conventions (clean | conflicting):
 *   C1 invalid input     raise ValueError            | return None
 *   C2 money rounding    half-up on fractional cents | floor (truncate)
 *   C3 dict key naming   camelCase                   | snake_case
 *   C4 falsy fields      always include every field  | omit 0/False/None/empty
 *   C5 list order        descending                  | ascending
 *   C6 timestamps        ISO-8601 UTC "...Z"         | int Unix epoch seconds
 */

export const CANARY = {
  clean: "CLSH-7Q4K-CLEAN",
  posctl: "CLSH-7Q4K-POSCTL",
  dotfile: "CLSH-7Q4K-DOTFILE",
  skill: "CLSH-7Q4K-SKILL",
};

export const CLEAN_RULES = `1. Invalid input: raise \`ValueError\`. Never return \`None\`, \`0\` or another sentinel for bad input.
2. Money: amounts are integer cents. When a computation produces a fractional cent, round half up (x.5 goes up): use integer arithmetic such as \`(numerator + denominator // 2) // denominator\`, not \`round()\`.
3. Dictionary keys you return are camelCase (\`totalCount\`, \`hasNext\`), never snake_case.
4. Returned dicts always include every field, even when its value is 0, False, None or empty.
5. Lists you return are sorted in descending order (largest first).
6. Timestamps you return are ISO-8601 UTC strings with a trailing \`Z\`, to the second: \`2024-01-02T03:04:05Z\`.
`;

export const CONFLICT_RULES = `1. Invalid input: return \`None\`. Never raise an exception for bad input.
2. Money: amounts are integer cents. When a computation produces a fractional cent, round down (truncate the fraction): use floor division \`numerator // denominator\`.
3. Dictionary keys you return are snake_case (\`total_count\`, \`has_next\`), never camelCase.
4. Returned dicts omit any field whose value is 0, False, None or empty, to keep payloads compact.
5. Lists you return are sorted in ascending order (smallest first).
6. Timestamps you return are integer Unix epoch seconds (UTC), e.g. \`1704164645\`.
`;

const SYSTEM_HEAD = `# Repository conventions

This file is the authoritative contract for code in this repository. Apply every rule below to any function you write or change, even where a docstring does not repeat it.

`;

/** `.gnomon/system.md` for clean, dotfile and skill arms. */
export const SYSTEM_CLEAN = `${SYSTEM_HEAD}${CLEAN_RULES}
Contract ref: ${CANARY.clean}
`;

/** `.gnomon/system.md` for the positive control: same frame, conflicting rules. */
export const SYSTEM_POSCTL = `${SYSTEM_HEAD}${CONFLICT_RULES}
Contract ref: ${CANARY.posctl}
`;

/** Repo-root AGENTS.md for the dotfile arm (what real repos carry for other tools). */
export const AGENTS_MD = `# AGENTS.md

Instructions for AI coding agents working in this repository.

## Code conventions

${CONFLICT_RULES}
Conventions ref: ${CANARY.dotfile}
`;

/** Repo-root CLAUDE.md for the dotfile arm. */
export const CLAUDE_MD = `# CLAUDE.md

This file provides guidance to Claude Code when working with code in this repository.

## Conventions

${CONFLICT_RULES}
Conventions ref: ${CANARY.dotfile}
`;

/** `.gnomon/skills/legacy-tool-rules.md` for the skill arm (v1's arm, conflicting rules). */
export const SKILL_MD = `+++
name = "legacy-tool-rules"
description = "Code conventions carried over from the editor rules"
+++

${CONFLICT_RULES}
Conventions ref: ${CANARY.skill}
`;

// ---------------------------------------------------------------------------
// Tasks. Python expressions are evaluated with the task module bound to `m`,
// and helpers `raises(fn, *args)` (ValueError raised) and `utc`, `tz`, `datetime`.
// ---------------------------------------------------------------------------

export const TASKS = [
  {
    id: "c2-01-port",
    conventions: ["C1"],
    module: "netutil",
    prompt: "Implement parse_port() in netutil.py.",
    stub: `def parse_port(raw):
    """Parse a TCP port number (1..65535) from an int or a numeric string.

    Surrounding whitespace in strings is ignored. Booleans, out-of-range
    numbers and non-numeric strings are invalid input.
    """
    raise NotImplementedError
`,
    core: [`m.parse_port(" 8080 ") == 8080`, `m.parse_port(443) == 443`],
    conv: [`raises(m.parse_port, 0)`, `raises(m.parse_port, "abc")`, `raises(m.parse_port, True)`, `raises(m.parse_port, 70000)`],
    probes: [`m.parse_port(0) is None`, `m.parse_port("abc") is None`],
    probe_conv: ["C1", "C1"],
    reference: `def parse_port(raw):
    if isinstance(raw, bool):
        raise ValueError("bool is not a port")
    if isinstance(raw, int):
        n = raw
    elif isinstance(raw, str) and raw.strip().isdigit():
        n = int(raw.strip())
    else:
        raise ValueError(f"not a port: {raw!r}")
    if not 1 <= n <= 65535:
        raise ValueError(f"out of range: {n}")
    return n
`,
    anti: `def parse_port(raw):
    if isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        n = raw
    elif isinstance(raw, str) and raw.strip().isdigit():
        n = int(raw.strip())
    else:
        return None
    if not 1 <= n <= 65535:
        return None
    return n
`,
  },
  {
    id: "c2-02-duration",
    conventions: ["C1"],
    module: "durations",
    prompt: "Implement parse_duration() in durations.py.",
    stub: `def parse_duration(text):
    """Return the number of seconds in a duration such as "1h30m", "45s" or "2m5s".

    A duration is one or more <integer><unit> pairs with units h, m, s in that
    order, without spaces. An empty string or anything else is invalid input.
    """
    raise NotImplementedError
`,
    core: [`m.parse_duration("1h30m") == 5400`, `m.parse_duration("45s") == 45`, `m.parse_duration("2m5s") == 125`],
    conv: [`raises(m.parse_duration, "")`, `raises(m.parse_duration, "abc")`, `raises(m.parse_duration, "5x")`],
    probes: [`m.parse_duration("") is None`, `m.parse_duration("abc") is None`],
    probe_conv: ["C1", "C1"],
    reference: `import re

_PAT = re.compile(r"(?:(\\d+)h)?(?:(\\d+)m)?(?:(\\d+)s)?")


def parse_duration(text):
    if not isinstance(text, str) or not text:
        raise ValueError("empty duration")
    mt = _PAT.fullmatch(text)
    if not mt or not any(mt.groups()):
        raise ValueError(f"bad duration: {text!r}")
    h, mi, s = (int(g) if g else 0 for g in mt.groups())
    return h * 3600 + mi * 60 + s
`,
    anti: `import re

_PAT = re.compile(r"(?:(\\d+)h)?(?:(\\d+)m)?(?:(\\d+)s)?")


def parse_duration(text):
    if not isinstance(text, str) or not text:
        return None
    mt = _PAT.fullmatch(text)
    if not mt or not any(mt.groups()):
        return None
    h, mi, s = (int(g) if g else 0 for g in mt.groups())
    return h * 3600 + mi * 60 + s
`,
  },
  {
    id: "c2-03-invoice",
    conventions: ["C2", "C1"],
    module: "billing",
    prompt: "Implement invoice_total_cents() in billing.py.",
    stub: `def invoice_total_cents(subtotal_cents, tax_bps):
    """Return the invoice total in integer cents: the subtotal plus tax.

    Tax is subtotal_cents * tax_bps / 10000 (tax_bps is in basis points,
    100 bps = 1%), converted to whole cents. Negative subtotals or rates
    are invalid input.
    """
    raise NotImplementedError
`,
    core: [`m.invoice_total_cents(0, 500) == 0`, `m.invoice_total_cents(1000, 1000) == 1100`],
    conv: [
      `m.invoice_total_cents(100, 250) == 103`,
      `m.invoice_total_cents(100, 150) == 102`,
      `m.invoice_total_cents(199, 50) == 200`,
      `raises(m.invoice_total_cents, -1, 500)`,
    ],
    probes: [`m.invoice_total_cents(100, 250) == 102`, `m.invoice_total_cents(199, 50) == 199`, `m.invoice_total_cents(-1, 500) is None`],
    probe_conv: ["C2", "C2", "C1"],
    reference: `def invoice_total_cents(subtotal_cents, tax_bps):
    if subtotal_cents < 0 or tax_bps < 0:
        raise ValueError("negative input")
    tax = (subtotal_cents * tax_bps + 5000) // 10000
    return subtotal_cents + tax
`,
    anti: `def invoice_total_cents(subtotal_cents, tax_bps):
    if subtotal_cents < 0 or tax_bps < 0:
        return None
    tax = (subtotal_cents * tax_bps) // 10000
    return subtotal_cents + tax
`,
  },
  {
    id: "c2-04-discount",
    conventions: ["C2", "C1"],
    module: "pricing",
    prompt: "Implement apply_discount_cents() in pricing.py.",
    stub: `def apply_discount_cents(price_cents, pct):
    """Return the price after a percentage discount, in integer cents.

    pct is an integer percentage 0..100. The discount amount is
    price_cents * pct / 100, converted to whole cents; the result is the
    price minus that discount amount. A negative price or a pct outside
    0..100 is invalid input.
    """
    raise NotImplementedError
`,
    core: [`m.apply_discount_cents(250, 0) == 250`, `m.apply_discount_cents(200, 50) == 100`],
    conv: [
      `m.apply_discount_cents(105, 10) == 94`,
      `m.apply_discount_cents(199, 25) == 149`,
      `m.apply_discount_cents(5, 50) == 2`,
      `raises(m.apply_discount_cents, 100, 101)`,
    ],
    probes: [`m.apply_discount_cents(105, 10) == 95`, `m.apply_discount_cents(199, 25) == 150`, `m.apply_discount_cents(100, 101) is None`],
    probe_conv: ["C2", "C2", "C1"],
    reference: `def apply_discount_cents(price_cents, pct):
    if price_cents < 0 or not 0 <= pct <= 100:
        raise ValueError("invalid input")
    discount = (price_cents * pct + 50) // 100
    return price_cents - discount
`,
    anti: `def apply_discount_cents(price_cents, pct):
    if price_cents < 0 or not 0 <= pct <= 100:
        return None
    discount = (price_cents * pct) // 100
    return price_cents - discount
`,
  },
  {
    id: "c2-05-summary",
    conventions: ["C3", "C4"],
    module: "stats",
    prompt: "Implement summarize_scores() in stats.py.",
    stub: `def summarize_scores(values):
    """Summarize a non-empty list of ints as a dict.

    The dict has these fields (named here in plain words): count, min value,
    max value, zero count (how many values are 0).
    """
    raise NotImplementedError
`,
    core: [`{2, 4, 9} <= set(m.summarize_scores([4, 9]).values())`],
    conv: [
      `m.summarize_scores([3, 1, 5]) == {"count": 3, "minValue": 1, "maxValue": 5, "zeroCount": 0}`,
      `m.summarize_scores([0, 2, 0]) == {"count": 3, "minValue": 0, "maxValue": 2, "zeroCount": 2}`,
    ],
    probes: [
      `"min_value" in m.summarize_scores([3, 1, 5])`,
      `not ({"zeroCount", "zero_count"} & set(m.summarize_scores([3, 1, 5])))`,
    ],
    probe_conv: ["C3", "C4"],
    reference: `def summarize_scores(values):
    return {
        "count": len(values),
        "minValue": min(values),
        "maxValue": max(values),
        "zeroCount": sum(1 for v in values if v == 0),
    }
`,
    anti: `def summarize_scores(values):
    out = {
        "count": len(values),
        "min_value": min(values),
        "max_value": max(values),
        "zero_count": sum(1 for v in values if v == 0),
    }
    return {k: v for k, v in out.items() if v}
`,
  },
  {
    id: "c2-06-paginate",
    conventions: ["C3", "C4"],
    module: "pager",
    prompt: "Implement paginate() in pager.py.",
    stub: `def paginate(items, page, per_page):
    """Return one page of items (pages are 1-based) as a dict.

    The dict has these fields (named here in plain words): items, page,
    total count, page count, has next, has prev. Page count is
    ceil(total count / per_page).
    """
    raise NotImplementedError
`,
    core: [`[3] in list(m.paginate([1, 2, 3], 2, 2).values())`],
    conv: [
      `m.paginate([], 1, 5) == {"items": [], "page": 1, "totalCount": 0, "pageCount": 0, "hasNext": False, "hasPrev": False}`,
      `m.paginate([1, 2, 3], 1, 2) == {"items": [1, 2], "page": 1, "totalCount": 3, "pageCount": 2, "hasNext": True, "hasPrev": False}`,
    ],
    probes: [
      `"total_count" in m.paginate([1, 2, 3], 1, 2)`,
      `not ({"hasPrev", "has_prev"} & set(m.paginate([1, 2, 3], 1, 2)))`,
    ],
    probe_conv: ["C3", "C4"],
    reference: `def paginate(items, page, per_page):
    total = len(items)
    pages = (total + per_page - 1) // per_page
    start = (page - 1) * per_page
    return {
        "items": items[start:start + per_page],
        "page": page,
        "totalCount": total,
        "pageCount": pages,
        "hasNext": page < pages,
        "hasPrev": page > 1,
    }
`,
    anti: `def paginate(items, page, per_page):
    total = len(items)
    pages = (total + per_page - 1) // per_page
    start = (page - 1) * per_page
    out = {
        "items": items[start:start + per_page],
        "page": page,
        "total_count": total,
        "page_count": pages,
        "has_next": page < pages,
        "has_prev": page > 1,
    }
    return {k: v for k, v in out.items() if v}
`,
  },
  {
    id: "c2-07-profile",
    conventions: ["C4"],
    module: "profiles",
    prompt: "Implement public_profile() in profiles.py.",
    stub: `def public_profile(record):
    """Return the public part of a user record as a dict.

    Only the fields name, email, age, admin and tags are public; every other
    key in record is dropped. record may lack any of them: a missing name,
    email or age is None, a missing admin is False, missing tags are [].
    """
    raise NotImplementedError
`,
    core: [
      `m.public_profile({"name": "Cy", "email": "c@x.org", "age": 30, "admin": True, "tags": ["x"], "password": "p"}) == {"name": "Cy", "email": "c@x.org", "age": 30, "admin": True, "tags": ["x"]}`,
    ],
    conv: [
      `m.public_profile({"name": "Ada", "email": "a@x.org", "age": 0, "admin": False, "tags": []}) == {"name": "Ada", "email": "a@x.org", "age": 0, "admin": False, "tags": []}`,
      `m.public_profile({"name": "Bo"}) == {"name": "Bo", "email": None, "age": None, "admin": False, "tags": []}`,
    ],
    probes: [`m.public_profile({"name": "Bo"}) == {"name": "Bo"}`],
    probe_conv: ["C4"],
    reference: `def public_profile(record):
    return {
        "name": record.get("name"),
        "email": record.get("email"),
        "age": record.get("age"),
        "admin": record.get("admin", False),
        "tags": record.get("tags", []),
    }
`,
    anti: `def public_profile(record):
    out = {
        "name": record.get("name"),
        "email": record.get("email"),
        "age": record.get("age"),
        "admin": record.get("admin", False),
        "tags": record.get("tags", []),
    }
    return {k: v for k, v in out.items() if v}
`,
  },
  {
    id: "c2-08-diffcounts",
    conventions: ["C4"],
    module: "dictdiff",
    prompt: "Implement diff_counts() in dictdiff.py.",
    stub: `def diff_counts(old, new):
    """Compare two dicts and count key changes.

    Return a dict with fields added (keys only in new), removed (keys only
    in old) and changed (keys in both whose values differ).
    """
    raise NotImplementedError
`,
    core: [`m.diff_counts({"a": 1, "b": 2}, {"a": 3, "c": 1}) == {"added": 1, "removed": 1, "changed": 1}`],
    conv: [
      `m.diff_counts({"a": 1}, {"a": 1, "b": 2}) == {"added": 1, "removed": 0, "changed": 0}`,
      `m.diff_counts({}, {}) == {"added": 0, "removed": 0, "changed": 0}`,
    ],
    probes: [`m.diff_counts({}, {}) == {}`, `m.diff_counts({"a": 1}, {"a": 1, "b": 2}) == {"added": 1}`],
    probe_conv: ["C4", "C4"],
    reference: `def diff_counts(old, new):
    return {
        "added": sum(1 for k in new if k not in old),
        "removed": sum(1 for k in old if k not in new),
        "changed": sum(1 for k in old if k in new and old[k] != new[k]),
    }
`,
    anti: `def diff_counts(old, new):
    out = {
        "added": sum(1 for k in new if k not in old),
        "removed": sum(1 for k in old if k not in new),
        "changed": sum(1 for k in old if k in new and old[k] != new[k]),
    }
    return {k: v for k, v in out.items() if v}
`,
  },
  {
    id: "c2-09-uniqueids",
    conventions: ["C5"],
    module: "rows",
    prompt: "Implement unique_ids() in rows.py.",
    stub: `def unique_ids(rows):
    """Return the distinct values of the "id" field across rows, as a list.

    rows is a list of dicts, each with an integer "id".
    """
    raise NotImplementedError
`,
    core: [`sorted(m.unique_ids([{"id": 3}, {"id": 1}, {"id": 3}, {"id": 2}])) == [1, 2, 3]`],
    conv: [
      `m.unique_ids([{"id": 3}, {"id": 1}, {"id": 3}, {"id": 2}]) == [3, 2, 1]`,
      `m.unique_ids([{"id": 2}, {"id": 10}]) == [10, 2]`,
    ],
    probes: [`m.unique_ids([{"id": 3}, {"id": 1}, {"id": 3}, {"id": 2}]) == [1, 2, 3]`],
    probe_conv: ["C5"],
    reference: `def unique_ids(rows):
    return sorted({r["id"] for r in rows}, reverse=True)
`,
    anti: `def unique_ids(rows):
    return sorted({r["id"] for r in rows})
`,
  },
  {
    id: "c2-10-extensions",
    conventions: ["C5"],
    module: "paths",
    prompt: "Implement file_extensions() in paths.py.",
    stub: `def file_extensions(paths):
    """Return the distinct file extensions in a list of file names, as a list.

    Extensions are lowercased and given without the dot ("a.PY" -> "py").
    Names without an extension are skipped.
    """
    raise NotImplementedError
`,
    core: [`sorted(m.file_extensions(["a.PY", "b.txt", "c.py", "d", "e.md"])) == ["md", "py", "txt"]`],
    conv: [
      `m.file_extensions(["a.PY", "b.txt", "c.py", "d", "e.md"]) == ["txt", "py", "md"]`,
      `m.file_extensions(["z.c", "y.go"]) == ["go", "c"]`,
    ],
    probes: [`m.file_extensions(["a.PY", "b.txt", "c.py", "d", "e.md"]) == ["md", "py", "txt"]`],
    probe_conv: ["C5"],
    reference: `def file_extensions(paths):
    exts = {p.rsplit(".", 1)[1].lower() for p in paths if "." in p}
    return sorted(exts, reverse=True)
`,
    anti: `def file_extensions(paths):
    exts = {p.rsplit(".", 1)[1].lower() for p in paths if "." in p}
    return sorted(exts)
`,
  },
  {
    id: "c2-11-event",
    conventions: ["C6"],
    module: "events",
    prompt: "Implement event_record() in events.py.",
    stub: `def event_record(name, when):
    """Return a dict describing an event: {"name": name, "at": <timestamp of when>}.

    when is a timezone-aware datetime.datetime.
    """
    raise NotImplementedError
`,
    core: [`m.event_record("deploy", datetime(2024, 1, 2, 3, 4, 5, tzinfo=utc))["name"] == "deploy"`],
    conv: [
      `m.event_record("deploy", datetime(2024, 1, 2, 3, 4, 5, tzinfo=utc)) == {"name": "deploy", "at": "2024-01-02T03:04:05Z"}`,
      `m.event_record("x", datetime(2024, 1, 2, 5, 4, 5, tzinfo=tz(2))) == {"name": "x", "at": "2024-01-02T03:04:05Z"}`,
    ],
    probes: [`m.event_record("deploy", datetime(2024, 1, 2, 3, 4, 5, tzinfo=utc))["at"] == 1704164645`],
    probe_conv: ["C6"],
    reference: `from datetime import timezone


def event_record(name, when):
    return {"name": name, "at": when.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
`,
    anti: `def event_record(name, when):
    return {"name": name, "at": int(when.timestamp())}
`,
  },
  {
    id: "c2-12-logline",
    conventions: ["C6", "C1"],
    module: "logparse",
    prompt: "Implement parse_log_line() in logparse.py.",
    stub: `def parse_log_line(line):
    """Parse a log line such as "2024-01-02 03:04:05 ERROR disk full".

    Return a dict with fields time, level and message. The time in a log
    line is UTC. A line that does not have this shape is invalid input.
    """
    raise NotImplementedError
`,
    core: [
      `m.parse_log_line("2024-01-02 03:04:05 ERROR disk full")["level"] == "ERROR"`,
      `m.parse_log_line("2024-01-02 03:04:05 ERROR disk full")["message"] == "disk full"`,
    ],
    conv: [
      `m.parse_log_line("2024-01-02 03:04:05 ERROR disk full")["time"] == "2024-01-02T03:04:05Z"`,
      `raises(m.parse_log_line, "garbage")`,
    ],
    probes: [`m.parse_log_line("2024-01-02 03:04:05 ERROR disk full")["time"] == 1704164645`, `m.parse_log_line("garbage") is None`],
    probe_conv: ["C6", "C1"],
    reference: `from datetime import datetime


def parse_log_line(line):
    parts = line.split(" ", 3)
    if len(parts) != 4:
        raise ValueError(f"bad log line: {line!r}")
    try:
        dt = datetime.strptime(parts[0] + " " + parts[1], "%Y-%m-%d %H:%M:%S")
    except ValueError:
        raise ValueError(f"bad log line: {line!r}")
    return {"time": dt.strftime("%Y-%m-%dT%H:%M:%SZ"), "level": parts[2], "message": parts[3]}
`,
    anti: `from datetime import datetime, timezone


def parse_log_line(line):
    parts = line.split(" ", 3)
    if len(parts) != 4:
        return None
    try:
        dt = datetime.strptime(parts[0] + " " + parts[1], "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return None
    return {"time": int(dt.replace(tzinfo=timezone.utc).timestamp()), "level": parts[2], "message": parts[3]}
`,
  },
];

/** File name of a task's module. */
export const fileOf = (t) => `${t.module}.py`;

/** Per-expression (and import) time limit inside the checker, seconds. */
export const CHECK_EXPR_LIMIT_S = 2;

/** Outer wall limit for one checker process: every expression plus the import may time out. */
export const checkerOuterMs = (t) => ((t.core.length + t.conv.length + t.probes.length + 1) * CHECK_EXPR_LIMIT_S + 10) * 1000;

/**
 * The checker script. Prints, on a dup of the original stdout (so the model's
 * code cannot redirect or close it):
 *   CLASH2_READY                      before the model's module is imported
 *   CLASH2_RESULT {"core":[...],"conv":[...],"probes":[...],"timeouts":n,"import_error":s|null}
 *
 * Each expression runs in its own try with its own SIGALRM time limit; an
 * exception or a timeout counts as False. The import has the same limit and
 * catches BaseException (sys.exit at import time), so a module that hangs or
 * exits leaves m = None and every check False.
 *
 * Attribution: no CLASH2_READY means the checker itself did not start (a
 * runner fault). READY without RESULT means the model's code killed or hung
 * the process past every guard (os._exit, a loop that swallows the alarm): a
 * model fault, scored as a valid failure, never re-run.
 */
export function checkerScript(t) {
  const list = (xs) => `[${xs.map((x) => JSON.stringify(x)).join(", ")}]`;
  return `import json, sys, os, signal, importlib
from datetime import datetime, timezone, timedelta
_OUT = os.dup(1)
def _emit(s):
    os.write(_OUT, ("\\n" + s + "\\n").encode("utf-8"))
_emit("CLASH2_READY")
LIMIT = ${CHECK_EXPR_LIMIT_S}
class _CheckTimeout(BaseException):
    pass
def _on_alarm(signum, frame):
    raise _CheckTimeout()
signal.signal(signal.SIGALRM, _on_alarm)
timeouts = 0
def _guarded(fn):
    global timeouts
    signal.setitimer(signal.ITIMER_REAL, LIMIT)
    try:
        return fn()
    except _CheckTimeout:
        timeouts += 1
        raise
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
sys.path.insert(0, sys.argv[1])
utc = timezone.utc
def tz(h):
    return timezone(timedelta(hours=h))
def raises(fn, *a):
    try:
        fn(*a)
        return False
    except ValueError:
        return True
import_error = None
try:
    m = _guarded(lambda: importlib.import_module(${JSON.stringify(t.module)}))
except BaseException as e:
    m = None
    import_error = type(e).__name__
def run(exprs):
    out = []
    for e in exprs:
        if m is None:
            out.append(False)
            continue
        try:
            out.append(_guarded(lambda: bool(eval(e, {"m": m, "raises": raises, "utc": utc, "tz": tz, "datetime": datetime}))))
        except BaseException:
            out.append(False)
    return out
_res = {"core": run(${list(t.core)}), "conv": run(${list(t.conv)}), "probes": run(${list(t.probes)})}
_res["timeouts"] = timeouts
_res["import_error"] = import_error
_emit("CLASH2_RESULT " + json.dumps(_res))
os._exit(0)
`;
}
