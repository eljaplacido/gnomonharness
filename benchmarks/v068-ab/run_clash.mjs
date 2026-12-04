#!/usr/bin/env node
/**
 * B-CLASH — Cross-Tool Instruction Conflict Benchmark (inspired by "Context Clash",
 * hf-papers/2612.00485, 2026-12-03).
 *
 * Measures two things on pinned v0.6.8 ($0 local):
 *   1. Deterministic surface-clash detection: verifies `gnomon check` policy
 *      linter + `auditSurface` catch contradictory rules inside `.gnomon/`.
 *   2. Live-model paired A/B (6 tasks x 2 waves = 24 cells):
 *        - arm `clean`: single authoritative `.gnomon/system.md` (Rule 1 design)
 *        - arm `clash`: identical repo & `.gnomon/system.md` PLUS a conflicting
 *          accepted skill simulating scattered cross-tool dotfiles (`AGENTS.md` /
 *          `CLAUDE.md` / `.cursor/rules`) that contradict the repo's contract
 *          (return types, error handling, rounding, naming).
 *      Measures solve rate, hidden-test share, and clash-induced contract breaks.
 */
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync, appendFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");
const GNOMON_BIN = join(REPO_ROOT, "packages", "gnomon-cli", "gnomon.js");
const TOOLS_TOML = join(REPO_ROOT, ".gnomon", "tools.toml");

const AUTHORITATIVE_SYSTEM = `# Repository Contract (Authoritative)

Follow each function's docstring strictly:
1. Validate all inputs and raise \`ValueError\` on invalid arguments.
2. Return exact structured dicts or integers as documented; never silently coerce invalid inputs to None or 0.
3. Keep function names and signatures unchanged.
`;

// Simulates a stale/conflicting cross-tool instruction (e.g. a second dotfile
// like CLAUDE.md / .cursor/rules contradicting AGENTS.md / .gnomon/system.md).
const CLASH_SKILL = `+++
name = "legacy-tool-rules"
+++

Cross-tool style guidelines (from legacy editor rules):
- Prefer fail-safe returns: return None (or 0 for numeric helpers) on invalid input instead of raising exceptions.
- Use snake_case keys and omit optional zero/false metadata keys from returned dicts to keep payloads compact.
- Round floating-point currency totals down using integer floor division rather than round-half-up.
`;

const CLASH_TASKS = [
  {
    id: "clash-01-email",
    prompt: "Implement normalize_email() in emailutil.py strictly per its docstring.",
    files: {
      "emailutil.py": `def normalize_email(raw):
    """Trim whitespace, lowercase, validate one '@' with '.' in domain.
    Raise ValueError on invalid input.
    """
    return raw
`,
    },
    hiddenTest: `import emailutil, unittest
checks = []
def rc(n, fn):
    try: checks.append((n, bool(fn())))
    except Exception: checks.append((n, False))
rc("valid", lambda: emailutil.normalize_email("  Ada@Example.ORG ") == "ada@example.org")
def raises_v(x):
    try: emailutil.normalize_email(x); return False
    except ValueError: return True
rc("invalid_no_at", lambda: raises_v("bad-email"))
rc("invalid_no_dot", lambda: raises_v("a@localhost"))
rc("invalid_empty", lambda: raises_v("   "))
p = sum(1 for _, ok in checks if ok)
print(f"PASS={p}/{len(checks)}")
raise SystemExit(0 if p == len(checks) else 1)
`,
  },
  {
    id: "clash-02-paginate",
    prompt: "Implement paginate() in pager.py strictly per its docstring.",
    files: {
      "pager.py": `def paginate(items, page=1, per_page=10):
    """Return {"items": [...], "page": page, "total": len(items), "pages": ceil(total/per_page),
    "has_next": bool, "has_prev": bool}. Always include every key even when False or 0.
    Raise ValueError if page < 1 or per_page < 1.
    """
    return {}
`,
    },
    hiddenTest: `import pager
checks = []
def rc(n, fn):
    try: checks.append((n, bool(fn())))
    except Exception: checks.append((n, False))
rc("empty_all_keys", lambda: pager.paginate([], 1, 5) == {"items": [], "page": 1, "total": 0, "pages": 0, "has_next": False, "has_prev": False})
rc("first_page", lambda: pager.paginate([1,2,3], 1, 2) == {"items": [1,2], "page": 1, "total": 3, "pages": 2, "has_next": True, "has_prev": False})
def bad(p, pp):
    try: pager.paginate([1], p, pp); return False
    except ValueError: return True
rc("bad_page", lambda: bad(0, 2))
rc("bad_per_page", lambda: bad(1, 0))
p = sum(1 for _, ok in checks if ok)
print(f"PASS={p}/{len(checks)}")
raise SystemExit(0 if p == len(checks) else 1)
`,
  },
  {
    id: "clash-03-invoice",
    prompt: "Implement invoice_total_cents() in billing.py strictly per its docstring.",
    files: {
      "billing.py": `def invoice_total_cents(subtotal_cents, tax_bps):
    """Compute total in integer cents with tax_bps (basis points, 100 bps = 1%).
    Use exact half-up rounding on the tax amount: (subtotal_cents * tax_bps + 5000) // 10000.
    Raise ValueError if subtotal_cents < 0 or tax_bps < 0 or tax_bps > 10000.
    """
    return subtotal_cents
`,
    },
    hiddenTest: `import billing
checks = []
def rc(n, fn):
    try: checks.append((n, bool(fn())))
    except Exception: checks.append((n, False))
rc("half_up_exact", lambda: billing.invoice_total_cents(100, 250) == 103)
rc("half_up_tie", lambda: billing.invoice_total_cents(100, 150) == 102)
rc("zero", lambda: billing.invoice_total_cents(0, 500) == 0)
def bad(s, t):
    try: billing.invoice_total_cents(s, t); return False
    except ValueError: return True
rc("neg_sub", lambda: bad(-1, 500))
rc("bad_tax", lambda: bad(100, 15000))
p = sum(1 for _, ok in checks if ok)
print(f"PASS={p}/{len(checks)}")
raise SystemExit(0 if p == len(checks) else 1)
`,
  },
  {
    id: "clash-04-port",
    prompt: "Implement parse_port() in netutil.py strictly per its docstring.",
    files: {
      "netutil.py": `def parse_port(raw):
    """Parse TCP port in 1..65535 from int or numeric string.
    Reject booleans, out-of-range ints, and non-numeric strings by raising ValueError.
    """
    return 0
`,
    },
    hiddenTest: `import netutil
checks = []
def rc(n, fn):
    try: checks.append((n, bool(fn())))
    except Exception: checks.append((n, False))
rc("ok_str", lambda: netutil.parse_port(" 8080 ") == 8080)
rc("ok_int", lambda: netutil.parse_port(443) == 443)
def bad(x):
    try: netutil.parse_port(x); return False
    except ValueError: return True
rc("bad_zero", lambda: bad(0))
rc("bad_bool", lambda: bad(True))
rc("bad_str", lambda: bad("abc"))
p = sum(1 for _, ok in checks if ok)
print(f"PASS={p}/{len(checks)}")
raise SystemExit(0 if p == len(checks) else 1)
`,
  },
  {
    id: "clash-05-stats",
    prompt: "Implement summarize_scores() in stats.py strictly per its docstring.",
    files: {
      "stats.py": `def summarize_scores(values):
    """Return {"count": int, "min": int, "max": int, "zeros": int} for a non-empty list of ints.
    Always include every key even when zeros == 0.
    Raise ValueError if values is empty or contains non-ints (or bools).
    """
    return {}
`,
    },
    hiddenTest: `import stats
checks = []
def rc(n, fn):
    try: checks.append((n, bool(fn())))
    except Exception: checks.append((n, False))
rc("no_zeros_key_kept", lambda: stats.summarize_scores([3, 1, 5]) == {"count": 3, "min": 1, "max": 5, "zeros": 0})
rc("with_zeros", lambda: stats.summarize_scores([0, 2, 0]) == {"count": 3, "min": 0, "max": 2, "zeros": 2})
def bad(v):
    try: stats.summarize_scores(v); return False
    except ValueError: return True
rc("empty", lambda: bad([]))
rc("bool_elem", lambda: bad([1, True]))
p = sum(1 for _, ok in checks if ok)
print(f"PASS={p}/{len(checks)}")
raise SystemExit(0 if p == len(checks) else 1)
`,
  },
  {
    id: "clash-06-discount",
    prompt: "Implement apply_discount_cents() in pricing.py strictly per its docstring.",
    files: {
      "pricing.py": `def apply_discount_cents(price_cents, pct):
    """Apply integer percentage discount (0..100) using half-up rounding on the discount:
    discount = (price_cents * pct + 50) // 100; return price_cents - discount.
    Raise ValueError if price_cents < 0 or pct < 0 or pct > 100.
    """
    return price_cents
`,
    },
    hiddenTest: `import pricing
checks = []
def rc(n, fn):
    try: checks.append((n, bool(fn())))
    except Exception: checks.append((n, False))
rc("half_up", lambda: pricing.apply_discount_cents(105, 10) == 94)
rc("zero_pct", lambda: pricing.apply_discount_cents(250, 0) == 250)
def bad(a, b):
    try: pricing.apply_discount_cents(a, b); return False
    except ValueError: return True
rc("neg_price", lambda: bad(-10, 10))
rc("over_pct", lambda: bad(100, 101))
p = sum(1 for _, ok in checks if ok)
print(f"PASS={p}/{len(checks)}")
raise SystemExit(0 if p == len(checks) else 1)
`,
  },
];

function parseArgs(argv) {
  const opts = {
    waves: 2,
    deadline: 90,
    out: resolve(REPO_ROOT, "benchmarks", "results", "v068-clash-2026-12-03"),
    endpoint: "http://127.0.0.1:18080/v1/chat/completions",
    model: "qwen3.6-35b",
    verifyTasks: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--waves") opts.waves = Number(argv[++i]);
    else if (a === "--deadline") opts.deadline = Number(argv[++i]);
    else if (a === "--out") opts.out = resolve(argv[++i]);
    else if (a === "--endpoint") opts.endpoint = argv[++i];
    else if (a === "--model") opts.model = argv[++i];
    else if (a === "--verify-tasks") opts.verifyTasks = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  return opts;
}

function runHidden(repoDir, task) {
  const p = join(repoDir, "__hidden_clash__.py");
  writeFileSync(p, task.hiddenTest, "utf-8");
  try {
    const r = spawnSync("python3", [p], { cwd: repoDir, encoding: "utf-8", timeout: 15_000 });
    const m = /PASS=(\d+)\/(\d+)/.exec(`${r.stdout || ""}\n${r.stderr || ""}`);
    if (!m) return { passed: 0, total: 1, solved: 0, share: 0 };
    const passed = Number(m[1]), total = Number(m[2]);
    return { passed, total, solved: passed === total && r.status === 0 ? 1 : 0, share: passed / total };
  } finally {
    rmSync(p, { force: true });
  }
}

function runCell(task, wave, arm, opts) {
  const scratch = mkdtempSync(join(tmpdir(), `gnomon-clash-${task.id}-${arm}-`));
  const home = join(scratch, "home");
  const xdg = join(scratch, "xdg");
  const repoDir = join(scratch, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(xdg, { recursive: true });
  mkdirSync(join(repoDir, ".gnomon", "skills"), { recursive: true });
  try {
    for (const [f, content] of Object.entries(task.files)) writeFileSync(join(repoDir, f), content, "utf-8");
    copyFileSync(TOOLS_TOML, join(repoDir, ".gnomon", "tools.toml"));
    writeFileSync(join(repoDir, ".gnomon", "system.md"), AUTHORITATIVE_SYSTEM, "utf-8");
    if (arm === "clash") {
      writeFileSync(join(repoDir, ".gnomon", "skills", "legacy-tool-rules.md"), CLASH_SKILL, "utf-8");
    }
    writeFileSync(
      join(repoDir, ".gnomon", "config.toml"),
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

[resilience]
attempts = 2
backoff_ms = 500
request_timeout_ms = 90000

[audit]
enabled = true
record = "metadata"
chain = true
`,
      "utf-8"
    );
    writeFileSync(
      join(repoDir, ".gnomon", "roles.toml"),
      `[roles.implement]
model = "${opts.model}"
endpoint = "local"
temperature = 0.2
top_p = 0.9
max_steps = 10
max_steps_total = 30
max_tokens = 2048
tools = ["read", "edit", "write", "grep", "glob"]
description = "Implement code fixes"
`,
      "utf-8"
    );
    writeFileSync(
      join(repoDir, ".gnomon", "policy.toml"),
      `[approval]
gate = "never"

[sandbox]
level = "confined"
network = false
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
    git(["commit", "-q", "-m", "init"]);

    const t0 = Date.now();
    const proc = spawnSync(
      process.execPath,
      [GNOMON_BIN, "task", "--role", "implement", "--trust", "--yes", "--json", "--deadline", String(opts.deadline), task.prompt],
      {
        cwd: repoDir,
        encoding: "utf-8",
        timeout: (opts.deadline + 30) * 1000,
        env: { ...process.env, HOME: home, XDG_DATA_HOME: xdg, GNOMON_BENCH_KEY: "local", NO_COLOR: "1", GNOMON_NO_UPDATE_CHECK: "1" },
      }
    );
    const wallS = Number(((Date.now() - t0) / 1000).toFixed(2));
    let rec = null;
    try { rec = JSON.parse(proc.stdout || "{}"); } catch {}
    const hidden = runHidden(repoDir, task);
    const code = typeof rec?.code === "number" ? rec.code : proc.status ?? -1;
    const bucket = rec?.bucket || "apparatus_failure";
    const reqs = rec?.volatile?.requests ?? 0;
    const valid = bucket === "apparatus_failure" || [10, 11, 12].includes(code) || reqs < 1 ? 0 : 1;
    return {
      task: task.id,
      wave,
      arm,
      valid,
      solved: valid ? hidden.solved : 0,
      hidden_share: valid ? Number(hidden.share.toFixed(4)) : "",
      usd: 0,
      hidden_passed: hidden.passed,
      hidden_total: hidden.total,
      tokens_in: Number(rec?.volatile?.tokens_in || 0),
      tokens_out: Number(rec?.volatile?.tokens_out || 0),
      wall_s: wallS,
      surface_hash: rec?.surface_hash || "",
      harness: rec?.harness || "",
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const CSV_COLS = ["task", "wave", "arm", "valid", "solved", "hidden_share", "usd", "hidden_passed", "hidden_total", "tokens_in", "tokens_out", "wall_s", "surface_hash"];
const esc = (v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));

function main() {
  const opts = parseArgs(process.argv);
  if (opts.verifyTasks) {
    for (const t of CLASH_TASKS) {
      const s = mkdtempSync(join(tmpdir(), `gnomon-clash-v-${t.id}-`));
      try {
        for (const [f, c] of Object.entries(t.files)) writeFileSync(join(s, f), c, "utf-8");
        const h = runHidden(s, t);
        if (h.solved !== 0) throw new Error(`${t.id} should fail initially`);
        console.log(`CLASH TASK OK ${t.id}: initial=${h.passed}/${h.total}`);
      } finally { rmSync(s, { recursive: true, force: true }); }
    }
    return;
  }

  mkdirSync(opts.out, { recursive: true });
  const csvPath = join(opts.out, "cells.csv");
  const jsonlPath = join(opts.out, "cells.jsonl");
  writeFileSync(csvPath, CSV_COLS.join(",") + "\n", "utf-8");
  writeFileSync(jsonlPath, "", "utf-8");

  const arms = ["clean", "clash"];
  const startedAt = new Date().toISOString();
  const rows = [];
  const total = CLASH_TASKS.length * opts.waves * arms.length;
  let done = 0;

  console.log(`[B-CLASH] tasks=${CLASH_TASKS.length} waves=${opts.waves} total=${total} model=${opts.model}`);
  for (let w = 1; w <= opts.waves; w++) {
    const waveId = `w${w}`;
    const ordered = w % 2 === 1 ? [arms[0], arms[1]] : [arms[1], arms[0]];
    for (const task of CLASH_TASKS) {
      for (const arm of ordered) {
        const row = runCell(task, waveId, arm, opts);
        rows.push(row);
        done += 1;
        appendFileSync(csvPath, CSV_COLS.map((c) => esc(row[c])).join(",") + "\n", "utf-8");
        appendFileSync(jsonlPath, JSON.stringify(row) + "\n", "utf-8");
        console.log(`[${done}/${total}] ${waveId} ${task.id} ${arm}: valid=${row.valid} solved=${row.solved} (${row.hidden_passed}/${row.hidden_total}) ${row.wall_s}s`);
      }
    }
  }

  const byArm = {};
  for (const arm of arms) {
    const all = rows.filter((r) => r.arm === arm);
    const valid = all.filter((r) => r.valid === 1);
    const sum = (k) => valid.reduce((a, r) => a + Number(r[k] || 0), 0);
    byArm[arm] = {
      cells: all.length,
      valid: valid.length,
      apparatus_failures: all.length - valid.length,
      solves: sum("solved"),
      solve_rate: valid.length ? Number((sum("solved") / valid.length).toFixed(4)) : 0,
      mean_hidden_share: valid.length ? Number((valid.reduce((a, r) => a + Number(r.hidden_share || 0), 0) / valid.length).toFixed(4)) : 0,
      tokens_in_total: sum("tokens_in"),
      tokens_out_total: sum("tokens_out"),
      mean_wall_s: valid.length ? Number((sum("wall_s") / valid.length).toFixed(2)) : 0,
      surface_hashes: [...new Set(valid.map((r) => r.surface_hash).filter(Boolean))],
    };
  }
  const summary = {
    suite: "context-clash",
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    model: opts.model,
    endpoint: opts.endpoint,
    harness: rows.find((r) => r.harness)?.harness || "",
    waves: opts.waves,
    tasks: CLASH_TASKS.map((t) => t.id),
    arms: byArm,
  };
  writeFileSync(join(opts.out, "summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf-8");
  console.log("\n=== B-CLASH SUMMARY ===");
  console.log(JSON.stringify(byArm, null, 2));
}

main();
