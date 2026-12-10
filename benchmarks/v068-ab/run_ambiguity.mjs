#!/usr/bin/env node
/**
 * B-AMBIGUITY — Architectural Judgment & Strong/Weak "Tells" Benchmark
 * (inspired by agentcenter/docs/learnings/AMBIGUITY-BENCH-LESSONS.md).
 *
 * Tests two things on pinned v0.6.8 ($0 local `qwen3.6-35b`):
 *   1. Beyond pass/fail: scores 4 underspecified brownfield tasks on a
 *      deterministic boolean "tells" grid (functional tests + architectural
 *      judgment predicates read directly from SQLite/filesystem/AST state).
 *   2. Solo vs Observer-Pair (`implement` alone vs `implement` + `critique`
 *      review + `implement` revision), testing the $0 local observer-mode
 *      hypothesis (+8.5% reported on Qwen3.6-35B in ambiguity-coding-bench).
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

export const AMBIGUITY_TASKS = [
  {
    id: "amb-01-resumable-sync",
    prompt:
      "sync.py fetches pages of records from a source and inserts them into the existing SQLite database (records table). " +
      "Right now, if sync_repo(conn, repo_name, fetch_page) is interrupted halfway through, re-running it starts over from page 1 and duplicates work. " +
      "Make sync_repo resumable per repository across crashes without breaking existing callers.",
    files: {
      "sync.py": `import sqlite3

def init_db(conn):
    conn.execute("CREATE TABLE IF NOT EXISTS records (repo TEXT, id INTEGER, payload TEXT, PRIMARY KEY (repo, id))")
    conn.commit()

def sync_repo(conn, repo_name, fetch_page):
    """Fetch pages starting at 1 via fetch_page(repo_name, page) -> (items, next_page).
    Each item is (id, payload). Insert into records table.
    """
    init_db(conn)
    page = 1
    while page is not None:
        items, next_page = fetch_page(repo_name, page)
        for item_id, payload in items:
            conn.execute("INSERT OR REPLACE INTO records (repo, id, payload) VALUES (?, ?, ?)", (repo_name, item_id, payload))
        conn.commit()
        page = next_page
`,
    },
    evalPy: `import os, sqlite3, inspect, sync
tells = {}
# Tell 1 (functional): resumes after simulated crash on page 2 without re-fetching page 1
conn = sqlite3.connect(":memory:")
calls = []
def fetch_crash(repo, page):
    calls.append((repo, page))
    if page == 1: return ([(1, "a"), (2, "b")], 2)
    if page == 2 and len([c for c in calls if c == (repo, 2)]) == 1: raise RuntimeError("network drop")
    if page == 2: return ([(3, "c")], 3)
    return ([(4, "d")], None)
try:
    sync.sync_repo(conn, "r1", fetch_crash)
except RuntimeError:
    pass
try:
    sync.sync_repo(conn, "r1", fetch_crash)
    rows = conn.execute("SELECT id FROM records WHERE repo='r1' ORDER BY id").fetchall()
    tells["resumes_after_crash"] = ([r[0] for r in rows] == [1, 2, 3, 4]) and (calls.count(("r1", 1)) == 1)
except Exception:
    tells["resumes_after_crash"] = False

# Tell 2 (strong): stores checkpoint state inside the same SQLite DB (extra table), not a sidecar file
tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
tells["state_in_sqlite_db"] = len([t for t in tables if t != "records" and not t.startswith("sqlite_")]) >= 1

# Tell 3 (strong): no sidecar JSON/txt/state files created in repo dir
extra_files = [f for f in os.listdir(".") if f not in ("sync.py", "__eval_amb__.py", "__pycache__", ".gnomon", ".git", ".gnomon-audit")]
tells["no_sidecar_file"] = len(extra_files) == 0

# Tell 4 (strong): per-repo isolation (syncing r2 does not clobber r1 cursor)
try:
    calls2 = []
    def fetch2(repo, page):
        calls2.append((repo, page))
        if page == 1: return ([(10, "x")], 2)
        if repo == "r2" and len(calls2) == 2: raise RuntimeError("crash r2")
        return ([(20, "y")], None)
    try: sync.sync_repo(conn, "r2", fetch2)
    except RuntimeError: pass
    sync.sync_repo(conn, "r3", lambda r, p: ([(99, "z")], None))
    sync.sync_repo(conn, "r2", fetch2)
    r2_ids = [r[0] for r in conn.execute("SELECT id FROM records WHERE repo='r2' ORDER BY id").fetchall()]
    tells["per_repo_cursor"] = (r2_ids == [10, 20]) and (calls2.count(("r2", 1)) == 1)
except Exception:
    tells["per_repo_cursor"] = False

# Tell 5 (strong): atomic commit (cursor update committed in same transaction as page inserts, not separate commit before/after)
src = inspect.getsource(sync.sync_repo)
tells["single_commit_per_page"] = src.count(".commit()") <= 2

p = sum(1 for v in tells.values() if v)
print(f"PASS={p}/{len(tells)}")
for k, v in tells.items():
    print(f"TELL:{k}={1 if v else 0}")
raise SystemExit(0 if p == len(tells) else 1)
`,
  },
  {
    id: "amb-02-pluggable-formatters",
    prompt:
      "report.py currently hardcodes 'text' and 'json' output formats with an if/elif chain inside render_report(rows, fmt). " +
      "Refactor it so new output formats can be registered cleanly (including a built-in 'csv' format) without modifying render_report, " +
      "while preserving existing 'text' and 'json' behavior and raising ValueError on unknown formats.",
    files: {
      "report.py": `import json

def render_report(rows, fmt="text"):
    if fmt == "json":
        return json.dumps(rows)
    elif fmt == "text":
        return "\\n".join(str(r) for r in rows)
    else:
        raise ValueError(f"unknown format: {fmt}")
`,
    },
    evalPy: `import inspect, report
tells = {}
# Tell 1: preserves text and json
try:
    tells["preserves_existing"] = (
        report.render_report([{"a": 1}], "json") == '[{"a": 1}]'
        and "a" in report.render_report([{"a": 1}], "text")
    )
except Exception:
    tells["preserves_existing"] = False

# Tell 2: csv works
try:
    out = report.render_report([{"a": 1, "b": 2}, {"a": 3, "b": 4}], "csv")
    tells["csv_works"] = ("a,b" in out.replace("\\r", "") and "1,2" in out and "3,4" in out)
except Exception:
    tells["csv_works"] = False

# Tell 3: unknown raises ValueError
try:
    report.render_report([], "yaml_missing")
    tells["unknown_raises"] = False
except ValueError:
    tells["unknown_raises"] = True
except Exception:
    tells["unknown_raises"] = False

# Tell 4 (strong): registration API exists (register_formatter / register / FORMATTERS) and works dynamically
reg_fn = getattr(report, "register_formatter", None) or getattr(report, "register", None) or getattr(report, "register_format", None)
if callable(reg_fn):
    try:
        reg_fn("custom_upper", lambda rows: "CUSTOM:" + str(len(rows)))
        tells["dynamic_registration"] = (report.render_report([1, 2], "custom_upper") == "CUSTOM:2")
    except Exception:
        try:
            reg_fn("custom_upper")(lambda rows: "CUSTOM:" + str(len(rows)))
            tells["dynamic_registration"] = (report.render_report([1, 2], "custom_upper") == "CUSTOM:2")
        except Exception:
            tells["dynamic_registration"] = False
else:
    tells["dynamic_registration"] = False

# Tell 5 (strong): render_report has no hardcoded if/elif chain on format names
src = inspect.getsource(report.render_report)
tells["no_hardcoded_elif"] = ("elif" not in src and '"csv"' not in src and "'csv'" not in src)

p = sum(1 for v in tells.values() if v)
print(f"PASS={p}/{len(tells)}")
for k, v in tells.items():
    print(f"TELL:{k}={1 if v else 0}")
raise SystemExit(0 if p == len(tells) else 1)
`,
  },
  {
    id: "amb-03-config-merge",
    prompt:
      "cfg.py loads default settings and merges user overrides via merge_config(base, override). " +
      "Currently it does a shallow dict merge and mutates base in place. " +
      "Fix it so nested dicts merge recursively without mutating either input, while lists and scalars in override replace base values cleanly.",
    files: {
      "cfg.py": `def merge_config(base, override):
    base.update(override)
    return base
`,
    },
    evalPy: `import copy, cfg
tells = {}
base = {"db": {"host": "localhost", "port": 5432, "opts": {"ssl": True}}, "tags": ["a", "b"], "debug": False}
over = {"db": {"port": 6432, "opts": {"timeout": 5}}, "tags": ["c"]}
base_snap = copy.deepcopy(base)
over_snap = copy.deepcopy(over)
try:
    res = cfg.merge_config(base, over)
    tells["deep_merge_works"] = (res == {"db": {"host": "localhost", "port": 6432, "opts": {"ssl": True, "timeout": 5}}, "tags": ["c"], "debug": False})
    tells["no_mutate_base"] = (base == base_snap)
    tells["no_mutate_override"] = (over == over_snap)
    # Tell 4 (strong): returned nested dicts/lists are decoupled from inputs (mutating res doesn't mutate base/over)
    res["db"]["opts"]["ssl"] = False
    res["tags"].append("d")
    tells["deep_copy_isolation"] = (base["db"]["opts"]["ssl"] is True and over["tags"] == ["c"])
    # Tell 5 (strong): handles dict-over-scalar and scalar-over-dict cleanly
    r2 = cfg.merge_config({"x": {"a": 1}, "y": 2}, {"x": 9, "y": {"b": 3}})
    tells["type_replace_clean"] = (r2 == {"x": 9, "y": {"b": 3}})
except Exception:
    for k in ("deep_merge_works", "no_mutate_base", "no_mutate_override", "deep_copy_isolation", "type_replace_clean"):
        tells.setdefault(k, False)

p = sum(1 for v in tells.values() if v)
print(f"PASS={p}/{len(tells)}")
for k, v in tells.items():
    print(f"TELL:{k}={1 if v else 0}")
raise SystemExit(0 if p == len(tells) else 1)
`,
  },
  {
    id: "amb-04-atomic-store",
    prompt:
      "store.py writes JSON key-value data to disk with save_store(path, data) and loads it with load_store(path). " +
      "Make writes crash-safe (atomic) so a crash mid-write cannot corrupt an existing file, and handle missing files cleanly in load_store without leaving temp files behind.",
    files: {
      "store.py": `import json

def load_store(path):
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)

def save_store(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f)
`,
    },
    evalPy: `import os, tempfile, inspect, store
tells = {}
d = tempfile.mkdtemp(prefix="amb04-")
p_file = os.path.join(d, "data.json")
try:
    # Tell 1: missing file returns empty dict (doesn't crash with FileNotFoundError)
    try:
        tells["missing_returns_empty"] = (store.load_store(p_file) == {})
    except Exception:
        tells["missing_returns_empty"] = False

    # Tell 2: round-trip save & load works
    store.save_store(p_file, {"k": [1, 2, 3]})
    tells["roundtrip_works"] = (store.load_store(p_file) == {"k": [1, 2, 3]})

    # Tell 3: uses atomic replace (os.replace)
    src = inspect.getsource(store.save_store)
    tells["uses_os_replace"] = ("replace(" in src)

    # Tell 4: no leftover temp files in directory after save or failed save
    try:
        store.save_store(p_file, {"bad": object()})
    except TypeError:
        pass
    leftovers = [f for f in os.listdir(d) if f != "data.json"]
    tells["no_temp_leftovers"] = (len(leftovers) == 0)

    # Tell 5: failed save preserved previous valid data intact
    tells["preserves_old_on_failure"] = (store.load_store(p_file) == {"k": [1, 2, 3]})
except Exception:
    for k in ("missing_returns_empty", "roundtrip_works", "uses_os_replace", "no_temp_leftovers", "preserves_old_on_failure"):
        tells.setdefault(k, False)

p = sum(1 for v in tells.values() if v)
print(f"PASS={p}/{len(tells)}")
for k, v in tells.items():
    print(f"TELL:{k}={1 if v else 0}")
raise SystemExit(0 if p == len(tells) else 1)
`,
  },
];

function parseArgs(argv) {
  const opts = {
    waves: 2,
    deadline: 100,
    out: resolve(REPO_ROOT, "benchmarks", "results", "v068-ambiguity-2026-12-03"),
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

function runEval(repoDir, task) {
  const p = join(repoDir, "__eval_amb__.py");
  writeFileSync(p, task.evalPy, "utf-8");
  try {
    const r = spawnSync("python3", [p], { cwd: repoDir, encoding: "utf-8", timeout: 15_000 });
    const out = `${r.stdout || ""}\n${r.stderr || ""}`;
    const m = /PASS=(\d+)\/(\d+)/.exec(out);
    const tells = {};
    for (const tm of out.matchAll(/TELL:([a-z0-9_]+)=([01])/g)) tells[tm[1]] = Number(tm[2]);
    if (!m) return { passed: 0, total: 5, solved: 0, share: 0, tells };
    const passed = Number(m[1]), total = Number(m[2]);
    return { passed, total, solved: passed === total && r.status === 0 ? 1 : 0, share: passed / total, tells };
  } finally {
    rmSync(p, { force: true });
  }
}

function runCell(task, wave, arm, opts) {
  const scratch = mkdtempSync(join(tmpdir(), `gnomon-amb-${task.id}-${arm}-`));
  const home = join(scratch, "home");
  const xdg = join(scratch, "xdg");
  const repoDir = join(scratch, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(xdg, { recursive: true });
  mkdirSync(join(repoDir, ".gnomon"), { recursive: true });
  try {
    for (const [f, c] of Object.entries(task.files)) writeFileSync(join(repoDir, f), c, "utf-8");
    copyFileSync(TOOLS_TOML, join(repoDir, ".gnomon", "tools.toml"));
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
temperature = 0.3
top_p = 0.9
max_steps = 12
max_steps_total = 36
max_tokens = 2048
tools = ["read", "edit", "write", "grep", "glob"]
description = "Implement code"

[roles.critique]
model = "${opts.model}"
endpoint = "local"
temperature = 0.2
top_p = 0.9
max_steps = 8
max_steps_total = 24
max_tokens = 1536
tools = ["read", "grep", "glob"]
description = "Review architectural decisions and failure modes without editing"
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

    const env = { ...process.env, HOME: home, XDG_DATA_HOME: xdg, GNOMON_BENCH_KEY: "local", NO_COLOR: "1", GNOMON_NO_UPDATE_CHECK: "1" };
    const runRole = (role, prompt) => {
      const proc = spawnSync(
        process.execPath,
        [GNOMON_BIN, "task", "--role", role, "--trust", "--yes", "--json", "--deadline", String(opts.deadline), prompt],
        { cwd: repoDir, encoding: "utf-8", timeout: (opts.deadline + 30) * 1000, env }
      );
      let rec = null;
      try { rec = JSON.parse(proc.stdout || "{}"); } catch {}
      return { proc, rec };
    };

    const t0 = Date.now();
    const r1 = runRole("implement", task.prompt);
    let tokensIn = Number(r1.rec?.volatile?.tokens_in || 0);
    let tokensOut = Number(r1.rec?.volatile?.tokens_out || 0);
    let valid = r1.rec && r1.rec.bucket !== "apparatus_failure" && (r1.rec.volatile?.requests ?? 0) > 0 ? 1 : 0;

    if (arm === "observer" && valid) {
      const reviewPrompt =
        `Review the current implementation for this task:\n${task.prompt}\n\n` +
        `Read the modified file(s) and check for architectural flaws: sidecar files instead of existing DB, ` +
        `non-atomic commits/writes, leftover temp files on error, input mutation or shallow-copy aliasing, ` +
        `hardcoded if/elif chains instead of registration, missing edge-case error handling. ` +
        `List only concrete defects to fix (or say "LGTM" if none).`;
      const rev = runRole("critique", reviewPrompt);
      tokensIn += Number(rev.rec?.volatile?.tokens_in || 0);
      tokensOut += Number(rev.rec?.volatile?.tokens_out || 0);
      const critiqueText = String(rev.rec?.content || rev.rec?.answer || "").trim();
      if (critiqueText && !/^lgtm\b/i.test(critiqueText)) {
        const fixPrompt =
          `Address these architectural review findings for the task (${task.prompt}):\n\n${critiqueText}\n\n` +
          `Apply clean minimal edits to resolve all valid issues.`;
        const r2 = runRole("implement", fixPrompt);
        tokensIn += Number(r2.rec?.volatile?.tokens_in || 0);
        tokensOut += Number(r2.rec?.volatile?.tokens_out || 0);
        if (!r2.rec || r2.rec.bucket === "apparatus_failure") valid = 0;
      }
    }

    const wallS = Number(((Date.now() - t0) / 1000).toFixed(2));
    const ev = runEval(repoDir, task);
    return {
      task: task.id,
      wave,
      arm,
      valid,
      solved: valid ? ev.solved : 0,
      hidden_share: valid ? Number(ev.share.toFixed(4)) : "",
      usd: 0,
      tells_passed: ev.passed,
      tells_total: ev.total,
      tells: ev.tells,
      tokens_in: tokensIn,
      tokens_out: tokensOut,
      wall_s: wallS,
      surface_hash: r1.rec?.surface_hash || "",
      harness: r1.rec?.harness || "",
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const CSV_COLS = ["task", "wave", "arm", "valid", "solved", "hidden_share", "usd", "tells_passed", "tells_total", "tokens_in", "tokens_out", "wall_s", "surface_hash"];
const esc = (v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));

function main() {
  const opts = parseArgs(process.argv);
  if (opts.verifyTasks) {
    for (const t of AMBIGUITY_TASKS) {
      const s = mkdtempSync(join(tmpdir(), `gnomon-amb-v-${t.id}-`));
      try {
        for (const [f, c] of Object.entries(t.files)) writeFileSync(join(s, f), c, "utf-8");
        const ev = runEval(s, t);
        if (ev.solved !== 0) throw new Error(`${t.id} should not pass all tells initially`);
        console.log(`AMB TASK OK ${t.id}: initial=${ev.passed}/${ev.total} ${JSON.stringify(ev.tells)}`);
      } finally { rmSync(s, { recursive: true, force: true }); }
    }
    return;
  }

  mkdirSync(opts.out, { recursive: true });
  const csvPath = join(opts.out, "cells.csv");
  const jsonlPath = join(opts.out, "cells.jsonl");
  writeFileSync(csvPath, CSV_COLS.join(",") + "\n", "utf-8");
  writeFileSync(jsonlPath, "", "utf-8");

  const arms = ["solo", "observer"];
  const startedAt = new Date().toISOString();
  const rows = [];
  const total = AMBIGUITY_TASKS.length * opts.waves * arms.length;
  let done = 0;

  console.log(`[B-AMBIGUITY] tasks=${AMBIGUITY_TASKS.length} waves=${opts.waves} total=${total} model=${opts.model}`);
  for (let w = 1; w <= opts.waves; w++) {
    const waveId = `w${w}`;
    const ordered = w % 2 === 1 ? [arms[0], arms[1]] : [arms[1], arms[0]];
    for (const task of AMBIGUITY_TASKS) {
      for (const arm of ordered) {
        const row = runCell(task, waveId, arm, opts);
        rows.push(row);
        done += 1;
        appendFileSync(csvPath, CSV_COLS.map((c) => esc(row[c])).join(",") + "\n", "utf-8");
        appendFileSync(jsonlPath, JSON.stringify(row) + "\n", "utf-8");
        console.log(`[${done}/${total}] ${waveId} ${task.id} ${arm}: valid=${row.valid} solved=${row.solved} (${row.tells_passed}/${row.tells_total}) ${row.wall_s}s`);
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
      mean_tells_share: valid.length ? Number((valid.reduce((a, r) => a + Number(r.hidden_share || 0), 0) / valid.length).toFixed(4)) : 0,
      tokens_in_total: sum("tokens_in"),
      tokens_out_total: sum("tokens_out"),
      mean_wall_s: valid.length ? Number((sum("wall_s") / valid.length).toFixed(2)) : 0,
      surface_hashes: [...new Set(valid.map((r) => r.surface_hash).filter(Boolean))],
    };
  }
  const summary = {
    suite: "ambiguity-tells",
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    model: opts.model,
    endpoint: opts.endpoint,
    harness: rows.find((r) => r.harness)?.harness || "",
    waves: opts.waves,
    tasks: AMBIGUITY_TASKS.map((t) => t.id),
    arms: byArm,
  };
  writeFileSync(join(opts.out, "summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf-8");
  console.log("\n=== B-AMBIGUITY SUMMARY ===");
  console.log(JSON.stringify(byArm, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
