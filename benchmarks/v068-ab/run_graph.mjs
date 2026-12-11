#!/usr/bin/env node
/**
 * E-GRAPH — Paired A/B evaluation of `gnomon task --graph <file> --apply`
 * vs single-turn `gnomon task` (`MONO`) across two orchestration regimes:
 *   - Regime P (parallel, 4 tasks): 3 independent modules, deps = []
 *   - Regime S (sequential, 4 tasks): 3 chained dependent stages, deps = [prev]
 *
 * Outputs cells.csv, cells.jsonl, summary.json, paired_analysis.json, and
 * GBS-REPORTING v0.2 result.json.
 */
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  copyFileSync,
  rmSync,
  appendFileSync,
  existsSync,
} from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir, cpus, totalmem, platform, arch } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");
const GNOMON_BIN = join(REPO_ROOT, "packages", "gnomon-cli", "gnomon.js");
const TOOLS_TOML = join(REPO_ROOT, ".gnomon", "tools.toml");
const ANALYZE_PY = join(REPO_ROOT, "benchmarks", "kit", "analyze_paired.py");
const VALIDATE_PY = join(REPO_ROOT, "benchmarks", "kit", "validate_reporting.py");

function b64Check(pyCode) {
  const b64 = Buffer.from(pyCode, "utf-8").toString("base64");
  return `python3 -B -c "import base64; exec(base64.b64decode('${b64}').decode())"`;
}

const GRAPH_TASKS = [
  // =========================================================================
  // REGIME P: Decomposable Parallel (3 disjoint modules, deps = [])
  // =========================================================================
  {
    id: "par-01-text-kit",
    regime: "parallel",
    files: {
      "slug.py": `def slugify(text: str) -> str:\n    return text.lower().replace(" ", "-")\n`,
      "truncate.py": `def truncate_words(text: str, limit: int) -> str:\n    return text[:limit]\n`,
      "mask.py": `def mask_email(email: str) -> str:\n    return email\n`,
    },
    monoPrompt:
      "Fix all three modules in this repository:\n" +
      "1. slug.py: slugify(text) must lowercase, replace any run of non-alphanumeric chars with a single '-', and strip leading/trailing '-'.\n" +
      "2. truncate.py: truncate_words(text, limit) must return text unchanged if len(text) <= limit; otherwise truncate at the last word boundary <= limit - 3 and append '...' (if no space fits, hard-cut at limit - 3 + '...').\n" +
      "3. mask.py: mask_email(email) must keep the first character of the local part, replace the remaining local characters with '***', and keep '@' + domain unchanged (if local part has 1 char, return first + '***@' + domain).",
    nodes: [
      {
        id: "slug",
        files: ["slug.py"],
        deps: [],
        instruction: "Fix slug.py: slugify(text) must lowercase, replace any run of non-alphanumeric chars with a single '-', and strip leading/trailing '-'.",
        checkPy: `import slug\nassert slug.slugify("  Hello,  World!! ") == "hello-world"\nassert slug.slugify("A__B---C 123") == "a-b-c-123"\nassert slug.slugify("!!!") == ""\n`,
      },
      {
        id: "truncate",
        files: ["truncate.py"],
        deps: [],
        instruction: "Fix truncate.py: truncate_words(text, limit) must return text unchanged if len(text) <= limit; otherwise truncate at the last word boundary <= limit - 3 and append '...' (if no space fits, hard-cut at limit - 3 + '...').",
        checkPy: `import truncate\nassert truncate.truncate_words("hello", 10) == "hello"\nassert truncate.truncate_words("hello world foo", 11) == "hello..."\nassert truncate.truncate_words("supercalifragilistic", 8) == "super..."\n`,
      },
      {
        id: "mask",
        files: ["mask.py"],
        deps: [],
        instruction: "Fix mask.py: mask_email(email) must keep the first character of the local part, replace the remaining local characters with '***', and keep '@' + domain unchanged (if local part has 1 char, return first + '***@' + domain).",
        checkPy: `import mask\nassert mask.mask_email("alice@example.com") == "a***@example.com"\nassert mask.mask_email("x@y.io") == "x***@y.io"\n`,
      },
    ],
  },
  {
    id: "par-02-math-stats",
    regime: "parallel",
    files: {
      "stats_mean.py": `def trimmed_mean(nums, pct=0.1):\n    return sum(nums) / len(nums)\n`,
      "stats_med.py": `def weighted_median(values, weights):\n    return values[0]\n`,
      "stats_norm.py": `def min_max_scale(nums):\n    return list(nums)\n`,
    },
    monoPrompt:
      "Fix all three modules:\n" +
      "1. stats_mean.py: trimmed_mean(nums, pct=0.1) sorts nums, drops k = int(len(nums) * pct) smallest and k largest elements, and returns the float mean of the remaining elements.\n" +
      "2. stats_med.py: weighted_median(values, weights) sorts (value, weight) pairs by value and returns the first value where cumulative weight >= total_weight / 2.\n" +
      "3. stats_norm.py: min_max_scale(nums) scales numbers to [0.0, 1.0]; if all numbers are equal, return [0.0] * len(nums); if empty, return [].",
    nodes: [
      {
        id: "mean",
        files: ["stats_mean.py"],
        deps: [],
        instruction: "Fix stats_mean.py: trimmed_mean(nums, pct=0.1) sorts nums, drops k = int(len(nums) * pct) smallest and k largest elements, and returns the float mean of the remaining elements.",
        checkPy: `import stats_mean\nassert abs(stats_mean.trimmed_mean([100, 1, 2, 3, 4, 5, 6, 7, 8, -99], 0.1) - 4.5) < 1e-9\nassert abs(stats_mean.trimmed_mean([1, 2, 3, 4], 0.25) - 2.5) < 1e-9\n`,
      },
      {
        id: "med",
        files: ["stats_med.py"],
        deps: [],
        instruction: "Fix stats_med.py: weighted_median(values, weights) sorts (value, weight) pairs by value and returns the first value where cumulative weight >= total_weight / 2.",
        checkPy: `import stats_med\nassert stats_med.weighted_median([10, 1, 5], [1, 1, 8]) == 5\nassert stats_med.weighted_median([10, 20, 30], [5, 1, 1]) == 10\n`,
      },
      {
        id: "norm",
        files: ["stats_norm.py"],
        deps: [],
        instruction: "Fix stats_norm.py: min_max_scale(nums) scales numbers to [0.0, 1.0]; if all numbers are equal, return [0.0] * len(nums); if empty, return [].",
        checkPy: `import stats_norm\nassert stats_norm.min_max_scale([2, 4, 6]) == [0.0, 0.5, 1.0]\nassert stats_norm.min_max_scale([5, 5, 5]) == [0.0, 0.0, 0.0]\nassert stats_norm.min_max_scale([]) == []\n`,
      },
    ],
  },
  {
    id: "par-03-data-validators",
    regime: "parallel",
    files: {
      "val_semver.py": `def is_valid_semver(s: str) -> bool:\n    return "." in s\n`,
      "val_ipv4.py": `def is_valid_ipv4(s: str) -> bool:\n    return len(s.split(".")) == 4\n`,
      "val_iso.py": `def is_valid_iso_date(s: str) -> bool:\n    return len(s) == 10\n`,
    },
    monoPrompt:
      "Fix all three validators:\n" +
      "1. val_semver.py: is_valid_semver(s) validates MAJOR.MINOR.PATCH with non-negative integers and NO leading zeros (e.g. '0.1.0' valid, '01.2.3' invalid), optional '-prerelease' (dot-separated non-empty [0-9A-Za-z-]+).\n" +
      "2. val_ipv4.py: is_valid_ipv4(s) validates 4 dot-separated decimal octets 0..255 with NO leading zeros (e.g. '0.0.0.0' valid, '01.2.3.4' invalid, '256.0.0.1' invalid).\n" +
      "3. val_iso.py: is_valid_iso_date(s) validates strict YYYY-MM-DD calendar dates (including leap years: 2024-02-29 valid, 2023-02-29 invalid, 2024-13-01 invalid).",
    nodes: [
      {
        id: "semver",
        files: ["val_semver.py"],
        deps: [],
        instruction: "Fix val_semver.py: is_valid_semver(s) validates MAJOR.MINOR.PATCH with non-negative integers and NO leading zeros (e.g. '0.1.0' valid, '01.2.3' invalid), optional '-prerelease' (dot-separated non-empty [0-9A-Za-z-]+).",
        checkPy: `import val_semver\nassert val_semver.is_valid_semver("0.1.0")\nassert val_semver.is_valid_semver("1.2.3-alpha.1")\nassert not val_semver.is_valid_semver("01.2.3")\nassert not val_semver.is_valid_semver("1.2")\nassert not val_semver.is_valid_semver("1.2.3-")\n`,
      },
      {
        id: "ipv4",
        files: ["val_ipv4.py"],
        deps: [],
        instruction: "Fix val_ipv4.py: is_valid_ipv4(s) validates 4 dot-separated decimal octets 0..255 with NO leading zeros (e.g. '0.0.0.0' valid, '01.2.3.4' invalid, '256.0.0.1' invalid).",
        checkPy: `import val_ipv4\nassert val_ipv4.is_valid_ipv4("0.0.0.0")\nassert val_ipv4.is_valid_ipv4("192.168.1.255")\nassert not val_ipv4.is_valid_ipv4("01.2.3.4")\nassert not val_ipv4.is_valid_ipv4("256.0.0.1")\nassert not val_ipv4.is_valid_ipv4("1.2.3")\n`,
      },
      {
        id: "iso",
        files: ["val_iso.py"],
        deps: [],
        instruction: "Fix val_iso.py: is_valid_iso_date(s) validates strict YYYY-MM-DD calendar dates (including leap years: 2024-02-29 valid, 2023-02-29 invalid, 2024-13-01 invalid).",
        checkPy: `import val_iso\nassert val_iso.is_valid_iso_date("2024-02-29")\nassert not val_iso.is_valid_iso_date("2023-02-29")\nassert not val_iso.is_valid_iso_date("2024-13-01")\nassert not val_iso.is_valid_iso_date("2024-2-9")\n`,
      },
    ],
  },
  {
    id: "par-04-collections-kit",
    regime: "parallel",
    files: {
      "col_chunk.py": `def chunk_list(items, size):\n    return [items]\n`,
      "col_flat.py": `def flatten(nested):\n    return list(nested)\n`,
      "col_dedup.py": `def dedup_by(items, key):\n    return list(items)\n`,
    },
    monoPrompt:
      "Fix all three modules:\n" +
      "1. col_chunk.py: chunk_list(items, size) splits items into consecutive lists of length size (last may be shorter); raises ValueError if size <= 0.\n" +
      "2. col_flat.py: flatten(nested) recursively flattens arbitrary nested lists/tuples (preserving strings/bytes as atomic items).\n" +
      "3. col_dedup.py: dedup_by(items, key) preserves first-seen order, keeping the first item for each key(item) value.",
    nodes: [
      {
        id: "chunk",
        files: ["col_chunk.py"],
        deps: [],
        instruction: "Fix col_chunk.py: chunk_list(items, size) splits items into consecutive lists of length size (last may be shorter); raises ValueError if size <= 0.",
        checkPy: `import col_chunk\nassert col_chunk.chunk_list([1,2,3,4,5], 2) == [[1,2],[3,4],[5]]\nassert col_chunk.chunk_list([], 3) == []\ntry:\n    col_chunk.chunk_list([1], 0); assert False\nexcept ValueError:\n    pass\n`,
      },
      {
        id: "flat",
        files: ["col_flat.py"],
        deps: [],
        instruction: "Fix col_flat.py: flatten(nested) recursively flattens arbitrary nested lists/tuples (preserving strings/bytes as atomic items).",
        checkPy: `import col_flat\nassert col_flat.flatten([1, [2, (3, [4])], "ab"]) == [1, 2, 3, 4, "ab"]\nassert col_flat.flatten([]) == []\n`,
      },
      {
        id: "dedup",
        files: ["col_dedup.py"],
        deps: [],
        instruction: "Fix col_dedup.py: dedup_by(items, key) preserves first-seen order, keeping the first item for each key(item) value.",
        checkPy: `import col_dedup\nassert col_dedup.dedup_by([{"id":2,"v":"a"},{"id":1,"v":"b"},{"id":2,"v":"c"}], lambda x: x["id"]) == [{"id":2,"v":"a"},{"id":1,"v":"b"}]\n`,
      },
    ],
  },

  // =========================================================================
  // REGIME S: Tightly Coupled Sequential (s1 -> s2 -> s3)
  // =========================================================================
  {
    id: "seq-01-order-pipeline",
    regime: "sequential",
    files: {
      "s1_parse.py": `def parse_lines(raw: str):\n    return []\n`,
      "s2_price.py": `import s1_parse\ndef price_order(raw: str, discount_pct: float = 0.0):\n    return {"subtotal": 0, "discount": 0, "total": 0}\n`,
      "s3_invoice.py": `import s2_price\ndef format_invoice(raw: str, discount_pct: float = 0.0) -> str:\n    return ""\n`,
    },
    monoPrompt:
      "Implement the 3-stage order pipeline:\n" +
      "1. s1_parse.py: parse_lines(raw) parses lines 'NAME,QTY,UNIT_CENTS' (ignoring blank lines and '#' comments, stripping whitespace) into list of dicts {'name': str, 'qty': int, 'unit_cents': int}. Raise ValueError if qty <= 0 or unit_cents < 0.\n" +
      "2. s2_price.py: price_order(raw, discount_pct=0.0) uses s1_parse.parse_lines(raw), computes subtotal = sum(qty * unit_cents), discount = round(subtotal * discount_pct), total = subtotal - discount, returns {'items': items, 'subtotal': subtotal, 'discount': discount, 'total': total}.\n" +
      "3. s3_invoice.py: format_invoice(raw, discount_pct=0.0) uses s2_price.price_order and returns lines: one 'NAME xQTY = $X.XX' per item, then 'TOTAL = $Y.YY'.",
    nodes: [
      {
        id: "s1",
        files: ["s1_parse.py"],
        deps: [],
        instruction: "Implement s1_parse.py: parse_lines(raw) parses lines 'NAME,QTY,UNIT_CENTS' (ignoring blank lines and '#' comments, stripping whitespace) into list of dicts {'name': str, 'qty': int, 'unit_cents': int}. Raise ValueError if qty <= 0 or unit_cents < 0.",
        checkPy: `import s1_parse\nres = s1_parse.parse_lines("# header\\n apple , 2 , 150 \\n\\nbanana,3,50")\nassert res == [{"name":"apple","qty":2,"unit_cents":150},{"name":"banana","qty":3,"unit_cents":50}]\ntry:\n    s1_parse.parse_lines("x,0,10"); assert False\nexcept ValueError:\n    pass\n`,
      },
      {
        id: "s2",
        files: ["s2_price.py"],
        deps: ["s1"],
        instruction: "Implement s2_price.py: price_order(raw, discount_pct=0.0) uses s1_parse.parse_lines(raw), computes subtotal = sum(qty * unit_cents), discount = round(subtotal * discount_pct), total = subtotal - discount, returns {'items': items, 'subtotal': subtotal, 'discount': discount, 'total': total}.",
        checkPy: `import s2_price\nr = s2_price.price_order("apple,2,150\\nbanana,3,50", 0.1)\nassert r["subtotal"] == 450 and r["discount"] == 45 and r["total"] == 405 and len(r["items"]) == 2\n`,
      },
      {
        id: "s3",
        files: ["s3_invoice.py"],
        deps: ["s2"],
        instruction: "Implement s3_invoice.py: format_invoice(raw, discount_pct=0.0) uses s2_price.price_order and returns lines joined by '\\n': one 'NAME xQTY = $X.XX' per item (line total = qty * unit_cents in dollars), then 'TOTAL = $Y.YY'.",
        checkPy: `import s3_invoice\nout = s3_invoice.format_invoice("apple,2,150\\nbanana,3,50", 0.1)\nassert out == "apple x2 = $3.00\\nbanana x3 = $1.50\\nTOTAL = $4.05"\n`,
      },
    ],
  },
  {
    id: "seq-02-log-analytics",
    regime: "sequential",
    files: {
      "s1_extract.py": `def parse_log(text: str):\n    return []\n`,
      "s2_agg.py": `import s1_extract\ndef aggregate(text: str):\n    return {}\n`,
      "s3_alert.py": `import s2_agg\ndef failing_services(text: str, error_rate_threshold: float = 0.2):\n    return []\n`,
    },
    monoPrompt:
      "Implement the 3-stage log analytics pipeline:\n" +
      "1. s1_extract.py: parse_log(text) parses 'SERVICE STATUS LATENCY_MS' lines (skipping blank/malformed lines) into dicts {'service': str, 'status': int, 'latency_ms': int}.\n" +
      "2. s2_agg.py: aggregate(text) uses s1_extract.parse_log and returns {service: {'count': n, 'errors': count(status>=500), 'p50_ms': median latency (float)}}.\n" +
      "3. s3_alert.py: failing_services(text, error_rate_threshold=0.2) uses s2_agg.aggregate and returns sorted list of service names where errors / count >= error_rate_threshold.",
    nodes: [
      {
        id: "s1",
        files: ["s1_extract.py"],
        deps: [],
        instruction: "Implement s1_extract.py: parse_log(text) parses 'SERVICE STATUS LATENCY_MS' lines (skipping blank/malformed lines) into dicts {'service': str, 'status': int, 'latency_ms': int}.",
        checkPy: `import s1_extract\nr = s1_extract.parse_log("auth 200 10\\nbad line\\nauth 500 30\\n")\nassert r == [{"service":"auth","status":200,"latency_ms":10},{"service":"auth","status":500,"latency_ms":30}]\n`,
      },
      {
        id: "s2",
        files: ["s2_agg.py"],
        deps: ["s1"],
        instruction: "Implement s2_agg.py: aggregate(text) uses s1_extract.parse_log and returns {service: {'count': n, 'errors': count(status>=500), 'p50_ms': float median latency}}.",
        checkPy: `import s2_agg\na = s2_agg.aggregate("auth 200 10\\nauth 500 30\\nauth 200 20\\npay 200 50\\n")\nassert a["auth"] == {"count":3,"errors":1,"p50_ms":20.0}\nassert a["pay"] == {"count":1,"errors":0,"p50_ms":50.0}\n`,
      },
      {
        id: "s3",
        files: ["s3_alert.py"],
        deps: ["s2"],
        instruction: "Implement s3_alert.py: failing_services(text, error_rate_threshold=0.2) uses s2_agg.aggregate and returns sorted list of service names where errors / count >= error_rate_threshold.",
        checkPy: `import s3_alert\nassert s3_alert.failing_services("b 500 10\\nb 200 10\\na 503 10\\na 200 10\\na 200 10\\nc 200 10", 0.25) == ["a", "b"]\n`,
      },
    ],
  },
  {
    id: "seq-03-rbac-chain",
    regime: "sequential",
    files: {
      "s1_roles.py": `def expand_roles(role_map: dict, user_roles: list) -> set:\n    return set(user_roles)\n`,
      "s2_perms.py": `import s1_roles\ndef effective_permissions(role_map: dict, role_perms: dict, user_roles: list) -> set:\n    return set()\n`,
      "s3_check.py": `import s2_perms\ndef can_access(role_map: dict, role_perms: dict, user_roles: list, required: list) -> bool:\n    return False\n`,
    },
    monoPrompt:
      "Implement the 3-stage RBAC evaluator:\n" +
      "1. s1_roles.py: expand_roles(role_map, user_roles) transitively expands inherited roles from role_map (dict of role -> list of parent roles), handling cycles safely without infinite recursion.\n" +
      "2. s2_perms.py: effective_permissions(role_map, role_perms, user_roles) uses s1_roles.expand_roles and returns the union of permissions from role_perms for all expanded roles.\n" +
      "3. s3_check.py: can_access(role_map, role_perms, user_roles, required) uses s2_perms.effective_permissions; returns True if every permission in required is present OR '*' is in effective permissions.",
    nodes: [
      {
        id: "s1",
        files: ["s1_roles.py"],
        deps: [],
        instruction: "Implement s1_roles.py: expand_roles(role_map, user_roles) transitively expands inherited roles from role_map (dict of role -> list of parent roles), handling cycles safely without infinite recursion.",
        checkPy: `import s1_roles\nassert s1_roles.expand_roles({"admin":["editor"],"editor":["viewer"],"viewer":["admin"]}, ["admin"]) == {"admin","editor","viewer"}\n`,
      },
      {
        id: "s2",
        files: ["s2_perms.py"],
        deps: ["s1"],
        instruction: "Implement s2_perms.py: effective_permissions(role_map, role_perms, user_roles) uses s1_roles.expand_roles and returns the union of permissions from role_perms for all expanded roles.",
        checkPy: `import s2_perms\np = s2_perms.effective_permissions({"ed":["vw"]}, {"ed":["write"],"vw":["read"]}, ["ed"])\nassert p == {"read","write"}\n`,
      },
      {
        id: "s3",
        files: ["s3_check.py"],
        deps: ["s2"],
        instruction: "Implement s3_check.py: can_access(role_map, role_perms, user_roles, required) uses s2_perms.effective_permissions; returns True if every permission in required is present OR '*' is in effective permissions.",
        checkPy: `import s3_check\nassert s3_check.can_access({"ed":["vw"]}, {"ed":["write"],"vw":["read"]}, ["ed"], ["read","write"])\nassert not s3_check.can_access({"ed":["vw"]}, {"ed":["write"],"vw":["read"]}, ["ed"], ["delete"])\nassert s3_check.can_access({}, {"root":["*"]}, ["root"], ["delete","nuke"])\n`,
      },
    ],
  },
  {
    id: "seq-04-task-scheduler",
    regime: "sequential",
    files: {
      "s1_topo.py": `def topo_sort(deps: dict) -> list:\n    return list(deps.keys())\n`,
      "s2_times.py": `import s1_topo\ndef earliest_finish(deps: dict, durations: dict) -> dict:\n    return {}\n`,
      "s3_crit.py": `import s2_times\ndef project_makespan(deps: dict, durations: dict) -> int:\n    return 0\n`,
    },
    monoPrompt:
      "Implement the 3-stage DAG scheduler:\n" +
      "1. s1_topo.py: topo_sort(deps) takes {task: [prereq_tasks]} and returns a valid topological order (tie-breaking alphabetically by task name); raises ValueError on cycle.\n" +
      "2. s2_times.py: earliest_finish(deps, durations) uses s1_topo.topo_sort and computes {task: max([0] + [finish[p] for p in deps[task]]) + durations[task]}.\n" +
      "3. s3_crit.py: project_makespan(deps, durations) uses s2_times.earliest_finish and returns max finish time (0 if empty).",
    nodes: [
      {
        id: "s1",
        files: ["s1_topo.py"],
        deps: [],
        instruction: "Implement s1_topo.py: topo_sort(deps) takes {task: [prereq_tasks]} and returns a valid topological order (tie-breaking alphabetically by task name); raises ValueError on cycle.",
        checkPy: `import s1_topo\nassert s1_topo.topo_sort({"c":["a","b"],"b":["a"],"a":[]}) == ["a","b","c"]\ntry:\n    s1_topo.topo_sort({"a":["b"],"b":["a"]}); assert False\nexcept ValueError:\n    pass\n`,
      },
      {
        id: "s2",
        files: ["s2_times.py"],
        deps: ["s1"],
        instruction: "Implement s2_times.py: earliest_finish(deps, durations) uses s1_topo.topo_sort and computes {task: max([0] + [finish[p] for p in deps[task]]) + durations[task]}.",
        checkPy: `import s2_times\nef = s2_times.earliest_finish({"a":[],"b":["a"],"c":["a"],"d":["b","c"]}, {"a":2,"b":5,"c":3,"d":4})\nassert ef == {"a":2,"b":7,"c":5,"d":11}\n`,
      },
      {
        id: "s3",
        files: ["s3_crit.py"],
        deps: ["s2"],
        instruction: "Implement s3_crit.py: project_makespan(deps, durations) uses s2_times.earliest_finish and returns max finish time (0 if empty).",
        checkPy: `import s3_crit\nassert s3_crit.project_makespan({"a":[],"b":["a"],"c":["a"],"d":["b","c"]}, {"a":2,"b":5,"c":3,"d":4}) == 11\nassert s3_crit.project_makespan({}, {}) == 0\n`,
      },
    ],
  },
];

function parseArgs(argv) {
  const opts = {
    endpoint: "http://127.0.0.1:18080/v1/chat/completions",
    model: "qwen3.6-35b",
    waves: 2,
    deadline: 150,
    out: resolve(REPO_ROOT, "benchmarks", "results", "v069-graph", "run-2026-12-11"),
    verify: false,
    smoke: false,
    resume: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--endpoint") opts.endpoint = argv[++i];
    else if (a === "--model") opts.model = argv[++i];
    else if (a === "--waves") opts.waves = Number(argv[++i]);
    else if (a === "--deadline") opts.deadline = Number(argv[++i]);
    else if (a === "--out") opts.out = resolve(argv[++i]);
    else if (a === "--verify") opts.verify = true;
    else if (a === "--smoke") opts.smoke = true;
    else if (a === "--resume") opts.resume = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  if (opts.smoke) opts.waves = 1;
  return opts;
}

function cleanEnv(home, xdg) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLAUDE|OPENCODE|CURSOR|CODEX|GNOMON_DIR|GNOMON_SESSION)/i.test(k)) continue;
    env[k] = v;
  }
  env.HOME = home;
  env.XDG_DATA_HOME = xdg;
  env.XDG_CONFIG_HOME = xdg;
  env.GNOMON_BENCH_KEY = process.env.GNOMON_BENCH_KEY || "local-bench-key";
  return env;
}

function buildGraphToml(task) {
  return task.nodes
    .map(
      (n) => `[nodes.${n.id}]
instruction = ${JSON.stringify(n.instruction)}
files = ${JSON.stringify(n.files)}
deps = ${JSON.stringify(n.deps)}
check = ${JSON.stringify(b64Check(n.checkPy))}
`
    )
    .join("\n");
}

function initRepo(repoDir, task, opts) {
  mkdirSync(repoDir, { recursive: true });
  for (const [rel, content] of Object.entries(task.files)) {
    const full = join(repoDir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf-8");
  }
  const gnomonDir = join(repoDir, ".gnomon");
  mkdirSync(gnomonDir, { recursive: true });
  copyFileSync(TOOLS_TOML, join(gnomonDir, "tools.toml"));

  writeFileSync(
    join(gnomonDir, "config.toml"),
    `[endpoints.local]
url = "${opts.endpoint}"
kind = "openai"
api_key_env = "GNOMON_BENCH_KEY"

[defaults]
edit_format = "str_replace"
approval = "never"
sandbox = "confined"
max_context_tokens = 32768
compaction = "summary"

[context]
steer_role = "user"

[resilience]
attempts = 2
backoff_ms = 500
request_timeout_ms = 90000
transport_grace_ms = 10000

[audit]
enabled = true
record = "metadata"
chain = true
`,
    "utf-8"
  );

  writeFileSync(
    join(gnomonDir, "roles.toml"),
    `[roles.implement]
model = "${opts.model}"
endpoint = "local"
temperature = 0.2
top_p = 0.95
max_steps = 20
max_steps_total = 40
max_tokens = 2560
tools = ["read", "edit", "write", "grep", "glob", "bash"]
description = "Implement code fixes"
`,
    "utf-8"
  );

  writeFileSync(join(repoDir, ".gitignore"), "__pycache__/\n*.pyc\n", "utf-8");
  writeFileSync(
    join(gnomonDir, "policy.toml"),
    `[approval]
gate = "never"

[sandbox]
level = "confined"
network = false

[attempts]
max_parallel = 1
max_wall_seconds = ${opts.deadline * 2}
`,
    "utf-8"
  );

  const git = (args) => {
    const r = spawnSync("git", args, { cwd: repoDir, encoding: "utf-8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  };
  git(["init", "-q"]);
  git(["config", "user.email", "bench@gnomon.local"]);
  git(["config", "user.name", "gnomon-bench"]);
  git(["add", "."]);
  git(["commit", "-q", "-m", "initial"]);
}

function evaluateTask(repoDir, task) {
  let passed = 0;
  for (const node of task.nodes) {
    const r = spawnSync("python3", ["-c", node.checkPy], { cwd: repoDir, encoding: "utf-8", timeout: 15_000 });
    if (r.status === 0) passed++;
  }
  return {
    passed,
    total: task.nodes.length,
    solved: passed === task.nodes.length ? 1 : 0,
    hidden_share: Number((passed / task.nodes.length).toFixed(4)),
  };
}

function parseJsonStdout(raw) {
  const txt = (raw || "").trim();
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {
    for (const line of txt.split(/\r?\n/).reverse()) {
      if (line.trim().startsWith("{")) {
        try {
          return JSON.parse(line.trim());
        } catch {
          // continue
        }
      }
    }
    return null;
  }
}

function runCell(task, waveId, arm, opts) {
  const scratch = mkdtempSync(join(tmpdir(), `gnomon-graph-${task.id}-${arm}-`));
  const home = join(scratch, "home");
  const xdg = join(scratch, "xdg");
  const repoDir = join(scratch, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(xdg, { recursive: true });
  const t0 = Date.now();
  try {
    initRepo(repoDir, task, opts);
    const env = cleanEnv(home, xdg);
    let args;
    if (arm === "GRAPH") {
      const graphPath = join(scratch, "graph.toml");
      writeFileSync(graphPath, buildGraphToml(task), "utf-8");
      args = [GNOMON_BIN, "task", "--graph", graphPath, "--apply", "--yes", "--trust", "--json"];
    } else {
      args = [GNOMON_BIN, "task", "--json", "--trust", "--deadline", String(opts.deadline), task.monoPrompt];
    }
    const r = spawnSync(process.execPath, args, {
      cwd: repoDir,
      env,
      encoding: "utf-8",
      timeout: (opts.deadline * (arm === "GRAPH" ? 2 : 1) + 60) * 1000,
    });
    const wallS = Number(((Date.now() - t0) / 1000).toFixed(2));
    const rec = parseJsonStdout(r.stdout);
    const graphTransportFail = arm === "GRAPH" && rec !== null && !rec.verified && Number(rec.tokens_total ?? 0) === 0;
    const valid = rec !== null && !graphTransportFail && (r.status === 0 || r.status === 1 || r.status === 2) ? 1 : 0;
    const ev = evaluateTask(repoDir, task);
    return {
      regime: task.regime,
      task: task.id,
      wave: waveId,
      arm,
      valid,
      solved: valid ? ev.solved : 0,
      hidden_share: valid ? ev.hidden_share : 0,
      nodes_passed: ev.passed,
      nodes_total: ev.total,
      wall_s: wallS,
      exit_code: r.status ?? -1,
      surface_hash: rec?.surface_hash || "",
      harness: rec?.harness || "gnomon/0.6.9",
      stderr: valid ? "" : (r.stderr || "").slice(0, 300),
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const CSV_COLS = [
  "regime",
  "task",
  "wave",
  "arm",
  "valid",
  "solved",
  "hidden_share",
  "nodes_passed",
  "nodes_total",
  "wall_s",
  "exit_code",
  "surface_hash",
];

function csvEsc(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function main() {
  const opts = parseArgs(process.argv);
  if (opts.verify) {
    let ok = true;
    for (const t of GRAPH_TASKS) {
      const scratch = mkdtempSync(join(tmpdir(), `gnomon-graph-ver-${t.id}-`));
      try {
        initRepo(scratch, t, opts);
        const ev = evaluateTask(scratch, t);
        if (ev.solved !== 0) {
          console.error(`FAIL ${t.id}: unedited repo unexpectedly passed`);
          ok = false;
        }
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    }
    console.log(`OK E-GRAPH: ${GRAPH_TASKS.length} task(s) (4 parallel + 4 sequential) fail cleanly unedited`);
    process.exit(ok ? 0 : 1);
  }

  mkdirSync(opts.out, { recursive: true });
  const startedAt = new Date().toISOString();
  const tasks = opts.smoke ? [GRAPH_TASKS[0], GRAPH_TASKS[4]] : GRAPH_TASKS;
  const csvPath = join(opts.out, "cells.csv");
  const jsonlPath = join(opts.out, "cells.jsonl");
  const rows = [];
  const doneKeys = new Set();

  if (opts.resume && existsSync(jsonlPath)) {
    for (const line of readFileSync(jsonlPath, "utf-8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      const r = JSON.parse(line);
      rows.push(r);
      doneKeys.add(`${r.wave}|${r.task}|${r.arm}`);
    }
  } else {
    writeFileSync(csvPath, CSV_COLS.join(",") + "\n", "utf-8");
    writeFileSync(jsonlPath, "", "utf-8");
  }

  const plan = [];
  for (let w = 1; w <= opts.waves; w++) {
    const waveId = `w${w}`;
    const arms = w % 2 === 1 ? ["MONO", "GRAPH"] : ["GRAPH", "MONO"];
    for (const task of tasks) {
      for (const arm of arms) plan.push({ task, waveId, arm });
    }
  }

  console.log(`[E-GRAPH] tasks=${tasks.length} waves=${opts.waves} planned=${plan.length} model=${opts.model}`);
  let idx = 0;
  for (const item of plan) {
    idx++;
    const key = `${item.waveId}|${item.task.id}|${item.arm}`;
    if (doneKeys.has(key)) continue;
    const row = runCell(item.task, item.waveId, item.arm, opts);
    rows.push(row);
    appendFileSync(csvPath, CSV_COLS.map((c) => csvEsc(row[c])).join(",") + "\n", "utf-8");
    appendFileSync(jsonlPath, JSON.stringify(row) + "\n", "utf-8");
    console.log(
      `[${idx}/${plan.length}] ${row.wave} [${row.regime}] ${row.task} ${row.arm}: valid=${row.valid} solved=${row.solved} (${row.nodes_passed}/${row.nodes_total}) wall=${row.wall_s}s`
    );
  }

  const agg = (sub) => {
    const valid = sub.filter((r) => r.valid === 1);
    const solves = valid.reduce((a, r) => a + r.solved, 0);
    return {
      cells: sub.length,
      valid: valid.length,
      apparatus_failures: sub.length - valid.length,
      solves,
      solve_rate: valid.length ? Number((solves / valid.length).toFixed(4)) : 0,
      mean_share: valid.length ? Number((valid.reduce((a, r) => a + r.hidden_share, 0) / valid.length).toFixed(4)) : 0,
      median_wall_s: Number(median(valid.map((r) => r.wall_s)).toFixed(2)),
    };
  };

  const byArm = { MONO: agg(rows.filter((r) => r.arm === "MONO")), GRAPH: agg(rows.filter((r) => r.arm === "GRAPH")) };
  const byRegime = {};
  for (const reg of ["parallel", "sequential"]) {
    byRegime[reg] = {
      MONO: agg(rows.filter((r) => r.regime === reg && r.arm === "MONO")),
      GRAPH: agg(rows.filter((r) => r.regime === reg && r.arm === "GRAPH")),
    };
  }

  let paired = null;
  const pairedPath = join(opts.out, "paired_analysis.json");
  if (existsSync(ANALYZE_PY)) {
    const ar = spawnSync("python3", [ANALYZE_PY, csvPath, "--baseline", "MONO", "--seed", "20261211", "--json", pairedPath], {
      cwd: REPO_ROOT,
      encoding: "utf-8",
    });
    if (ar.status === 0 && existsSync(pairedPath)) {
      paired = JSON.parse(readFileSync(pairedPath, "utf-8"));
    }
  }

  const summary = {
    suite: "v069-graph",
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    model: opts.model,
    waves: opts.waves,
    arms: byArm,
    by_regime: byRegime,
    paired_analysis: paired,
  };
  writeFileSync(join(opts.out, "summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf-8");

  const passCount = rows.filter((r) => r.valid === 1 && r.solved === 1).length;
  const failCount = rows.filter((r) => r.valid === 1 && r.solved === 0).length;
  const appFailCount = rows.filter((r) => r.valid === 0).length;
  const hashes = [...new Set(rows.map((r) => r.surface_hash).filter(Boolean))];

  const gbsDoc = {
    spec: "GBS-REPORTING/0.2",
    level: "harness",
    result_type: "comparison",
    preregistration: "benchmarks/results/v069-graph/PRE-REGISTRATION.md",
    harness: rows.find((r) => r.harness)?.harness || "gnomon/0.6.9",
    harness_config_hash: hashes.join(",") || "unhashed",
    models: { MONO: { model: opts.model, endpoint: opts.endpoint }, GRAPH: { model: opts.model, endpoint: opts.endpoint } },
    hardware: { host_os: `${platform()}/${arch()}`, cpus: cpus().length, ram_gb: Math.round(totalmem() / 1024 ** 3) },
    apparatus: { runner: "benchmarks/v068-ab/run_graph.mjs", tasks: tasks.length, waves: opts.waves, deadline_s: opts.deadline },
    n: { trials_planned: plan.length, waves: opts.waves, arms: 2 },
    validity: { pass: passCount, fail: failCount, timeout: 0, apparatus_failure: appFailCount, excluded: 0 },
    mde: { method: "paired_permutation", seed: 20261211 },
    resolution: "n/a (comparison result)",
    primary: { metric: "solve_rate", by_arm: byArm, by_regime: byRegime, paired_analysis: paired || "see paired_analysis.json" },
    profile: "n/a (comparison result)",
    reliability: { by_regime: byRegime },
    cost: { local_spend_usd: 0 },
    telemetry: { note: "per-node execution via gnomon task --graph" },
    latency: { median_wall_s: { MONO: byArm.MONO.median_wall_s, GRAPH: byArm.GRAPH.median_wall_s } },
    incidents: appFailCount > 0 ? [`${appFailCount} apparatus failure(s)`] : [],
    deviations: [],
    traces: { cells_csv: "cells.csv", cells_jsonl: "cells.jsonl", summary_json: "summary.json" },
    scope: "system",
    authorship: "author-run",
  };
  const resultPath = join(opts.out, "result.json");
  writeFileSync(resultPath, JSON.stringify(gbsDoc, null, 2) + "\n", "utf-8");

  if (existsSync(VALIDATE_PY)) {
    const vr = spawnSync("python3", [VALIDATE_PY, resultPath], { cwd: REPO_ROOT, encoding: "utf-8" });
    process.stdout.write(vr.stdout || "");
    process.stderr.write(vr.stderr || "");
    if (vr.status !== 0) process.exit(1);
  }
  console.log("\n=== E-GRAPH SUMMARY ===");
  console.log(JSON.stringify({ arms: byArm, by_regime: byRegime }, null, 2));
}

main();
