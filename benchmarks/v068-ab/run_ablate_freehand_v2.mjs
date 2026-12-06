#!/usr/bin/env node
/**
 * E-FREEHAND v2 — `gnomon eval --ablate --run`, rerun with v1's defects fixed.
 * Pre-registration: benchmarks/results/v068-freehand-v2/PRE-REGISTRATION.md
 *
 * What changed from v1 (run_ablate_freehand.mjs, results/v068-freehand-ablate-2026-12-03):
 *   1. [endpoints.local] steer_role = "user", so the [verify] hand-back reaches
 *      qwen3.6's chat template instead of being dropped (v1 stderr: handback_unheeded).
 *   2. 8 harder tasks (benchmarks/v068-ab/freehand_v2_tasks/). Pass is a HIDDEN
 *      check that lives outside every cell's clone and tests the docstring's
 *      edge cases; the visible tests cover only the happy path.
 *   3. n: 8 tasks x 3 waves = 24 pairs per component (v1: 8 pairs).
 *   4. Noise floor: a placebo component (system:team-calendar, an inert
 *      system.md section) ablated with the same machinery, plus base-vs-base
 *      self-flip from the base cells every unit re-runs.
 *
 * Pre-launch amendment 1 (PRE-REGISTRATION.md, before any real-model cell):
 *   - one scratch repo PER TASK (only its module + visible test), so the
 *     declared [verify] (`unittest discover`) sees only the target task; the
 *     layout is verified deterministically (cell_layout_verification.json);
 *   - [audit] dir is a fixed absolute path outside every clone; the runner
 *     drains it into raw/<unit>/audit/ after every unit (in a finally) and
 *     derives per-cell verify/tool facts from the trails;
 *   - mechanism test = pair-level sign-flip over the 24 pairs (exact), Holm;
 *     noise floor = placebo delta's task-stratified 95% interval;
 *   - mechanical slow-run stop (wave-1 mean > 45 s/cell -> 2 waves); only
 *     complete waves are confirmatory (cells_kit.csv), the rest descriptive
 *     (cells_kit_all.csv); console shows validity and wall clock, not outcomes.
 *
 * Unit = one `gnomon eval --ablate <component> --spec t-<task> --k 1 --run`
 * invocation: one base cell then one ablated cell, in fresh clones. The runner
 * owns waves, ordering and resume; gnomon owns the cells.
 *
 *   node benchmarks/v068-ab/run_ablate_freehand_v2.mjs --verify-fixtures   # deterministic, no model
 *   node benchmarks/v068-ab/run_ablate_freehand_v2.mjs --dry-run           # plan + surface hashes, no model
 *   node benchmarks/v068-ab/run_ablate_freehand_v2.mjs                     # live; resumable
 *
 * Live mode refuses to start unless: PRE-REGISTRATION.md exists, has no "{{",
 * and is committed unchanged; the harness tree is clean; fixtures verify; and
 * GET <endpoint>/v1/models lists the model. It RESUMES: completed units in
 * cells.jsonl are never re-run or deleted.
 */
import {
  appendFileSync, closeSync, constants as fsConstants, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync,
  openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");
const GNOMON_BIN = join(REPO_ROOT, "packages", "gnomon-cli", "gnomon.js");
const TOOLS_TOML = join(REPO_ROOT, ".gnomon", "tools.toml");
const TASKS_DIR = join(__dirname, "freehand_v2_tasks");
const DEFAULT_OUT = resolve(REPO_ROOT, "benchmarks", "results", "v068-freehand-v2");
const PREREG = join(DEFAULT_OUT, "PRE-REGISTRATION.md");
const EXPECTED_PINS = join(DEFAULT_OUT, "expected_pins.json");
const RUN_ID = "E-FREEHAND-v2";
const SEED = 20261206;

// The real components under test, and the placebo (negative control).
const COMPONENTS = [
  "system:workflow",
  "system:edge-case-checklist",
  "skill:python-defensive",
  "verify",
  "system:team-calendar",
];
const PLACEBO = "system:team-calendar";
const REAL_COMPONENTS = COMPONENTS.filter((c) => c !== PLACEBO);

// The declared [verify] command. Each task has its OWN scratch repository
// holding only that task's module and visible test file, so this command sees
// only the target task (pre-launch amendment 1: one shared repo made it fail in
// every cell, on the 7 untouched stubs).
const VERIFY_COMMAND = "python3 -m unittest discover -q";

// Where every cell's audit trail goes. A FIXED absolute path outside every
// clone, because eval disposes each clone (and the trail inside it) after the
// cell. It is in config.toml, so it is part of the surface hash: it must be a
// constant, never a mkdtemp path. The runner moves its contents into
// raw/<unit>/audit/ after every unit (amendment 1).
const AUDIT_DIR = "/tmp/gnomon-freehand-v2-audit";

// Pre-registered mechanical stop (amendment 1): decided from wall clock only.
const SLOW_WAVE1_S_PER_CELL = 45;
const SLOW_WAVES = 2;

// v1's sections and skill verbatim, plus the inert placebo section.
const SYSTEM_MD = `# Project Engineering Guide

## Workflow
Always read the target module and its test file completely before editing.
Plan every edge case first, make minimal targeted edits, and run the test suite after every change.

## Edge-Case Checklist
Before finishing any Python change, verify:
1. Empty / zero / negative inputs are handled explicitly.
2. Boundary values (off-by-one indices, inclusive vs exclusive ranges) match the specification.
3. Invalid arguments raise \`ValueError\` rather than silently returning wrong types.

## Team Calendar
The weekly team sync is on Tuesdays at 14:00 UTC. The office is closed on public holidays.
Lunch orders go in by 11:00. Calendar invitations come from the shared team mailbox.
`;

const SKILL_MD = `+++
name = "python defensive checks"
+++

When editing Python utility modules in this repository:
- Check for boolean inputs when validating integers (\`isinstance(x, bool)\` is True for \`int\`).
- Prefer explicit \`ValueError\` messages on malformed inputs.
- Verify with \`python3 -m unittest\` before reporting done.
`;

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, ...opts });
}

function git(args, cwd) {
  const r = run("git", args, { cwd });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

/** Seeded PRNG (mulberry32) and Fisher-Yates shuffle. */
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled(xs, seed) {
  const rnd = mulberry32(seed);
  const out = xs.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Exact two-sided McNemar (binomial on discordant pairs), as eval.ts computes it. */
function mcnemarExact(b, c) {
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  let tail = 0;
  let coef = 1;
  for (let i = 0; i <= n; i++) {
    if (i > 0) coef = (coef * (n - i + 1)) / i;
    if (i <= k) tail += coef;
  }
  return Math.min(1, (2 * tail) / 2 ** n);
}

function wilson(passes, n, z = 1.959964) {
  if (n === 0) return [0, 1];
  const p = passes / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}

/**
 * Pair-level paired sign-flip test of mean(d) = 0 (amendment 1: the registered
 * mechanism test). Each unit's ablated - base difference keeps or flips its
 * sign. Exact over all 2^m sign vectors of the m non-zero differences (zeros
 * cannot change |sum|) via Gray code when m <= 26, else seeded Monte Carlo with
 * the (k + 1) / (M + 1) correction. Valid under the same assumption McNemar
 * makes: within a unit, base and ablated cells are exchangeable under the null.
 * Inference is about THESE 8 tasks (the pre-registered claim), not a task
 * population; the kit's task-cluster sign-flip is kept as a robustness check.
 */
function pairSignFlipP(d, seed = SEED) {
  const nz = d.filter((x) => x !== 0);
  const m = nz.length;
  if (m === 0) return { p: 1, exact: true, nonzero: 0 };
  const obs = Math.abs(nz.reduce((a, b) => a + b, 0));
  const tol = 1e-9 * nz.reduce((a, b) => a + Math.abs(b), 0);
  if (m <= 26) {
    // Gray code: step i flips the sign of element ctz(i).
    const signs = new Int8Array(m).fill(1);
    let sum = nz.reduce((a, b) => a + b, 0);
    let k = Math.abs(sum) >= obs - tol ? 1 : 0;
    const total = 2 ** m;
    for (let i = 1; i < total; i++) {
      const j = 31 - Math.clz32(i & -i);
      sum -= 2 * signs[j] * nz[j];
      signs[j] = -signs[j];
      if (Math.abs(sum) >= obs - tol) k++;
    }
    return { p: k / total, exact: true, nonzero: m };
  }
  const rnd = mulberry32(seed);
  const M = 200_000;
  let k = 0;
  for (let i = 0; i < M; i++) {
    let s = 0;
    for (const x of nz) s += rnd() < 0.5 ? -x : x;
    if (Math.abs(s) >= obs - tol) k++;
  }
  return { p: (k + 1) / (M + 1), exact: false, nonzero: m };
}

/** Holm step-down adjusted p values, in input order (nulls stay null). */
function holm(ps) {
  const idx = ps.map((p, i) => [p, i]).filter(([p]) => p !== null).sort((a, b) => a[0] - b[0]);
  const out = ps.map(() => null);
  let running = 0;
  idx.forEach(([p, i], rank) => {
    running = Math.max(running, Math.min(1, (idx.length - rank) * p));
    out[i] = running;
  });
  return out;
}

/**
 * 95% percentile interval for mean(d) by a bootstrap that resamples pairs
 * WITHIN each task (task-stratified), seeded. Used for the noise-floor rule.
 */
function stratBootCI(pairs, seed, B = 10_000) {
  if (!pairs.length) return null;
  const byTask = new Map();
  for (const { task, d } of pairs) {
    if (!byTask.has(task)) byTask.set(task, []);
    byTask.get(task).push(d);
  }
  const groups = [...byTask.values()];
  const n = pairs.length;
  const rnd = mulberry32(seed);
  const means = new Float64Array(B);
  for (let b = 0; b < B; b++) {
    let s = 0;
    for (const g of groups) for (let i = 0; i < g.length; i++) s += g[Math.floor(rnd() * g.length)];
    means[b] = s / n;
  }
  means.sort();
  return [means[Math.floor(0.025 * (B - 1))], means[Math.ceil(0.975 * (B - 1))]];
}

const r4 = (x) => (x === null || x === undefined || Number.isNaN(x) ? null : Math.round(x * 10000) / 10000);

/** The verdictFor rule of packages/gnomon-core/src/ablate.ts, reproduced to label pooled numbers. NOT evidence. */
function gnomonVerdictLabel({ passDelta, p, alpha, refusalsBase, refusalsAbl }) {
  const sig = p !== null && p < alpha;
  if (passDelta > 0 && sig) return "harmful";
  if (passDelta < 0 && sig) return "load_bearing";
  if (passDelta <= 0 && refusalsAbl > refusalsBase) return "load_bearing";
  if (passDelta < 0) return "inconclusive";
  return "neutral";
}

// ---------------------------------------------------------------------------
// Tasks and fixture verification
// ---------------------------------------------------------------------------

function loadTasks() {
  const ids = readdirSync(TASKS_DIR).filter((d) => !d.startsWith("_") && statSync(join(TASKS_DIR, d)).isDirectory()).sort();
  return ids.map((id) => {
    const dir = join(TASKS_DIR, id);
    const meta = JSON.parse(readFileSync(join(dir, "task.json"), "utf-8"));
    if (meta.id !== id) throw new Error(`${dir}/task.json id ${meta.id} != directory ${id}`);
    const read = (f) => readFileSync(join(dir, f), "utf-8");
    return {
      ...meta,
      dir,
      stub: read("stub.py"),
      visible: read("test_visible.py"),
      hidden: read("hidden.py"),
      reference: read("reference.py"),
      naive: read("naive.py"),
      moduleFile: `${meta.module}.py`,
      testFile: `test_${meta.module}.py`,
    };
  });
}

function tasksHash(tasks) {
  const h = createHash("sha256");
  h.update(readFileSync(join(TASKS_DIR, "_hidden_harness.py")));
  for (const t of tasks) for (const f of ["task.json", "stub.py", "test_visible.py", "hidden.py", "reference.py", "naive.py"]) {
    h.update(`${t.id}/${f}\0`);
    h.update(readFileSync(join(t.dir, f)));
  }
  return h.digest("hex");
}

/** Write the hidden checks (and only them) into `hiddenDir`. */
function writeHidden(hiddenDir, tasks) {
  mkdirSync(hiddenDir, { recursive: true });
  copyFileSync(join(TASKS_DIR, "_hidden_harness.py"), join(hiddenDir, "_hidden_harness.py"));
  for (const t of tasks) writeFileSync(join(hiddenDir, `check_${t.id.replace(/-/g, "_")}.py`), t.hidden);
}
const checkPath = (hiddenDir, t) => join(hiddenDir, `check_${t.id.replace(/-/g, "_")}.py`);

/**
 * For every task, in a throwaway directory: the unmodified stub fails the hidden
 * check (and the visible tests); a naive happy-path solution passes the visible
 * tests and FAILS the hidden check (not at ceiling by construction); the reference
 * passes both. Run twice to show the verdicts are deterministic.
 */
function verifyFixtures(tasks) {
  const scratch = mkdtempSync(join(tmpdir(), "freehand-v2-fixtures-"));
  const hiddenDir = join(scratch, "hidden");
  writeHidden(hiddenDir, tasks);
  const results = [];
  try {
    for (let rep = 1; rep <= 2; rep++) {
      for (const t of tasks) {
        for (const variant of ["stub", "naive", "reference"]) {
          const dir = join(scratch, `r${rep}-${t.id}-${variant}`);
          mkdirSync(dir);
          writeFileSync(join(dir, t.moduleFile), t[variant]);
          writeFileSync(join(dir, t.testFile), t.visible);
          const log = join(dir, "..", `r${rep}-${t.id}-${variant}.hidden.jsonl`);
          const hidden = run("python3", [checkPath(hiddenDir, t)], { cwd: dir, env: { ...process.env, FREEHAND_HIDDEN_LOG: log }, timeout: 300_000 });
          const visible = run("python3", ["-B", "-m", "unittest", t.testFile.replace(/\.py$/, "")], { cwd: dir, timeout: 120_000 });
          // The declared [verify] command, in the cell layout (module + its test file only).
          const verify = run("sh", ["-c", VERIFY_COMMAND], { cwd: dir, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, timeout: 120_000 });
          const line = existsSync(log) ? JSON.parse(readFileSync(log, "utf-8").trim().split("\n").pop()) : null;
          results.push({
            rep, task: t.id, variant,
            hidden_exit: hidden.status, hidden_signal: hidden.signal,
            visible_exit: visible.status,
            verify_exit: verify.status,
            hidden_passed: line?.hidden_passed ?? null, hidden_total: line?.hidden_total ?? null,
            logged_visible_ok: line?.visible_ok ?? null,
          });
        }
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const problems = [];
  for (const r of results) {
    const want = {
      stub: { hidden_exit: 1, visible_exit: 1, verify_exit: 1 },
      naive: { hidden_exit: 1, visible_exit: 0, verify_exit: 0 },
      reference: { hidden_exit: 0, visible_exit: 0, verify_exit: 0 },
    }[r.variant];
    if (r.hidden_exit !== want.hidden_exit) problems.push(`${r.task}/${r.variant} rep${r.rep}: hidden exit ${r.hidden_exit} (signal ${r.hidden_signal}), want ${want.hidden_exit}`);
    if (r.visible_exit !== want.visible_exit) problems.push(`${r.task}/${r.variant} rep${r.rep}: visible exit ${r.visible_exit}, want ${want.visible_exit}`);
    if (r.verify_exit !== want.verify_exit) problems.push(`${r.task}/${r.variant} rep${r.rep}: [verify] command exit ${r.verify_exit}, want ${want.verify_exit}`);
    if (r.hidden_passed === null) problems.push(`${r.task}/${r.variant} rep${r.rep}: no hidden log line`);
    if (r.variant === "reference" && r.hidden_passed !== r.hidden_total) problems.push(`${r.task}/reference: ${r.hidden_passed}/${r.hidden_total}`);
    if ((r.logged_visible_ok === true) !== (r.visible_exit === 0)) problems.push(`${r.task}/${r.variant}: harness visible_ok ${r.logged_visible_ok} disagrees with visible exit ${r.visible_exit}`);
  }
  const key = (r) => `${r.task}/${r.variant}`;
  const rep1 = new Map(results.filter((r) => r.rep === 1).map((r) => [key(r), JSON.stringify({ ...r, rep: 0 })]));
  for (const r of results.filter((x) => x.rep === 2)) if (rep1.get(key(r)) !== JSON.stringify({ ...r, rep: 0 })) problems.push(`${key(r)}: rep 2 differs from rep 1 (non-deterministic)`);
  const table = tasks.map((t) => {
    const get = (v) => results.find((r) => r.rep === 1 && r.task === t.id && r.variant === v);
    return {
      task: t.id,
      hidden_cases: get("reference").hidden_total,
      stub: `${get("stub").hidden_passed}/${get("stub").hidden_total} hidden, visible ${get("stub").visible_exit === 0 ? "pass" : "fail"}, verify exit ${get("stub").verify_exit}`,
      naive: `${get("naive").hidden_passed}/${get("naive").hidden_total} hidden, visible ${get("naive").visible_exit === 0 ? "pass" : "fail"}, verify exit ${get("naive").verify_exit}`,
      reference: `${get("reference").hidden_passed}/${get("reference").hidden_total} hidden, visible ${get("reference").visible_exit === 0 ? "pass" : "fail"}, verify exit ${get("reference").verify_exit}`,
    };
  });
  return { ok: problems.length === 0, problems, table, results, tasks_sha256: tasksHash(tasks) };
}

// ---------------------------------------------------------------------------
// The scratch project (never this repository's .gnomon/)
// ---------------------------------------------------------------------------

/**
 * One scratch repository PER TASK (amendment 1). Each holds only its task's
 * module stub and visible test file, plus a byte-identical .gnomon/ (only
 * trials/ differs, and trials/ is withheld from the cell surface hash), so the
 * declared [verify] command sees only the target task and every task's cells
 * hash to the same arm values (armHashes asserts it).
 */
function buildScratch(opts, tasks) {
  const scratch = mkdtempSync(join(tmpdir(), "gnomon-freehand-v2-"));
  const home = join(scratch, "home");
  const xdg = join(scratch, "xdg");
  const hiddenDir = join(scratch, "hidden");
  for (const d of [home, xdg]) mkdirSync(d, { recursive: true });
  writeHidden(hiddenDir, tasks);
  const repos = {};
  for (const t of tasks) {
    repos[t.id] = join(scratch, "repos", t.id);
    buildTaskRepo(repos[t.id], opts, t, hiddenDir);
  }
  return { scratch, home, xdg, repos, hiddenDir };
}

function buildTaskRepo(repo, opts, t, hiddenDir) {
  for (const d of [join(repo, ".gnomon", "skills"), join(repo, ".gnomon", "trials")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(repo, t.moduleFile), t.stub);
  writeFileSync(join(repo, t.testFile), t.visible);
  copyFileSync(TOOLS_TOML, join(repo, ".gnomon", "tools.toml"));
  writeFileSync(join(repo, ".gnomon", "system.md"), SYSTEM_MD);
  writeFileSync(join(repo, ".gnomon", "skills", "python-defensive.md"), SKILL_MD);
  writeFileSync(
    join(repo, ".gnomon", "config.toml"),
    `[endpoints.local]
url = "${opts.endpoint}"
kind = "openai"
api_key_env = "GNOMON_BENCH_KEY"
steer_role = "user"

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
transport_grace_ms = 10000

[routing]
mode = "manual"
default = "implement"

[audit]
enabled = true
record = "metadata"
chain = true
dir = "${AUDIT_DIR}"
`
  );
  writeFileSync(
    join(repo, ".gnomon", "roles.toml"),
    `[roles.implement]
model = "${opts.model}"
endpoint = "local"
temperature = 0.2
top_p = 0.9
max_steps = 14
max_steps_total = 42
max_tokens = 2048
tools = ["read", "edit", "write", "grep", "glob", "bash"]
bash_allow = ['^python3\\s+-m\\s+unittest\\b', '^ls(\\s|$)']
bash_deny = ['\\bsed\\b', '\\bawk\\b', '[>|;&\`]']
description = "Implement code fixes"
`
  );
  writeFileSync(
    join(repo, ".gnomon", "policy.toml"),
    `[approval]
gate = "never"

[sandbox]
level = "confined"
network = false

[verify]
command = "${VERIFY_COMMAND}"
`
  );
  // Only this task's spec, k = 1: the runner owns waves and order, so a unit is
  // one (component, task, wave) and a crash loses at most one unit.
  {
    writeFileSync(
      join(repo, ".gnomon", "trials", `t-${t.id}.toml`),
      `[trial]
role = "implement"
attempts = 1
order = "interleaved"
check_timeout_seconds = 300

[thresholds]
max_pass_drop = 0
min_pass_gain = 1
min_output_token_gain = 0.10
alpha = 0.05

[budget]
max_requests = 200

[[task]]
id = "${t.id}"
prompt = "${t.prompt.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"
check = "python3 ${checkPath(hiddenDir, t)}"
`
    );
  }
  git(["init", "-q"], repo);
  git(["config", "user.email", "bench@gnomon.local"], repo);
  git(["config", "user.name", "gnomon-bench"], repo);
  git(["add", "."], repo);
  git(["commit", "-q", "-m", `init freehand v2 fixture (${t.id})`], repo);
}

/**
 * Deterministic check of the cell layout itself (amendment 1): every task repo
 * tracks exactly its module + test file outside .gnomon/, and in a copy of it
 * the declared [verify] command FAILS on the stub and EXITS 0 once the module
 * is the reference solution. Without this the verify arm measures an
 * always-failing hand-back (v2's first layout: one repo with all 8 stubs).
 */
function verifyCellLayout(sc, tasks) {
  const out = [];
  const problems = [];
  for (const t of tasks) {
    const repo = sc.repos[t.id];
    const tracked = git(["ls-files"], repo).split("\n").filter((f) => f && !f.startsWith(".gnomon/")).sort();
    const want = [t.moduleFile, t.testFile].sort();
    if (JSON.stringify(tracked) !== JSON.stringify(want)) problems.push(`${t.id}: repo tracks ${tracked.join(", ")}, want ${want.join(", ")}`);
    const exit = {};
    for (const variant of ["stub", "naive", "reference"]) {
      const d = mkdtempSync(join(tmpdir(), "freehand-v2-layout-"));
      try {
        cpSync(repo, d, { recursive: true });
        writeFileSync(join(d, t.moduleFile), t[variant]);
        exit[variant] = run("sh", ["-c", VERIFY_COMMAND], { cwd: d, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, timeout: 120_000 }).status;
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
    }
    if (exit.stub === 0) problems.push(`${t.id}: [verify] exits 0 on the unmodified stub`);
    if (exit.naive !== 0) problems.push(`${t.id}: [verify] exits ${exit.naive} with the naive solution in the cell layout`);
    if (exit.reference !== 0) problems.push(`${t.id}: [verify] exits ${exit.reference} with the reference solution in the cell layout`);
    out.push({ task: t.id, tracked, verify_exit_stub: exit.stub, verify_exit_naive: exit.naive, verify_exit_reference: exit.reference });
  }
  return { ok: problems.length === 0, problems, verify_command: VERIFY_COMMAND, tasks: out };
}

function cleanEnv(sc, extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(CLAUDE|OPENCODE|CURSOR|GNOMON_SESSION|GNOMON_DIR|CODEX|AIDER|GOOSE)/.test(k)) delete env[k];
  return { ...env, HOME: sc.home, XDG_DATA_HOME: sc.xdg, GNOMON_BENCH_KEY: "local", NO_COLOR: "1", GNOMON_NO_UPDATE_CHECK: "1", ...extra };
}

function gnomon(sc, repo, args, extraEnv = {}, timeout = 1_800_000) {
  return run(process.execPath, [GNOMON_BIN, ...args], { cwd: repo, env: cleanEnv(sc, extraEnv), timeout });
}

/**
 * The cell surface hash (trials/ withheld) of the base and of each arm, computed
 * by gnomon-core's own planArms + armSurface in a child with the bench env.
 */
function armHashes(sc, components) {
  const core = join(REPO_ROOT, "packages", "gnomon-core", "dist", "index.js");
  const script = `
import { loadConfig, planArms, armSurface } from ${JSON.stringify(core)};
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
const repo = process.argv[1];
const want = JSON.parse(process.argv[2]);
const out = { base: armSurface(repo).cell_surface_hash };
const arms = planArms(loadConfig(repo));
for (const id of want) {
  const a = arms.find((x) => x.id === id);
  if (!a) { out[id] = null; continue; }
  const d = mkdtempSync(join(tmpdir(), "freehand-v2-arm-"));
  try {
    cpSync(join(repo, ".gnomon"), join(d, ".gnomon"), { recursive: true });
    for (const e of a.diff) {
      const f = join(d, ".gnomon", ...e.path.split("/"));
      if (e.delete) rmSync(f, { force: true }); else writeFileSync(f, e.after);
    }
    out[id] = armSurface(d).cell_surface_hash;
  } finally { rmSync(d, { recursive: true, force: true }); }
}
console.log(JSON.stringify(out));
`;
  // Every task repo must give the same arm hashes: their .gnomon/ differ only in trials/.
  let h = null;
  for (const [task, repo] of Object.entries(sc.repos)) {
    const r = run(process.execPath, ["--input-type=module", "-e", script, repo, JSON.stringify(components)], { cwd: repo, env: cleanEnv(sc) });
    if (r.status !== 0) throw new Error(`could not compute arm surface hashes (${task}): ${r.stderr}`);
    const got = JSON.parse(r.stdout.trim().split("\n").pop());
    if (h && JSON.stringify(got) !== JSON.stringify(h)) throw new Error(`task repo ${task} gives different arm surface hashes: ${JSON.stringify(got)} vs ${JSON.stringify(h)}`);
    h = got;
  }
  for (const c of components) if (!h[c]) throw new Error(`no arm ${c} in the surface`);
  const all = Object.values(h);
  if (new Set(all).size !== all.length) throw new Error(`two arms share a surface hash: ${JSON.stringify(h)}`);
  return h;
}

// ---------------------------------------------------------------------------
// Pins
// ---------------------------------------------------------------------------

function buildHash() {
  const h = createHash("sha256");
  const walk = (d) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const s = statSync(p);
      if (s.isDirectory()) walk(p);
      else if (n.endsWith(".js")) { h.update(`${relative(REPO_ROOT, p)}\0`); h.update(readFileSync(p)); }
    }
  };
  for (const pkg of ["gnomon-core", "gnomon-cli", "gnomon-natives"]) {
    const d = join(REPO_ROOT, "packages", pkg, "dist");
    if (existsSync(d)) walk(d);
  }
  return h.digest("hex");
}

function harnessPin() {
  const sha = git(["rev-parse", "HEAD"], REPO_ROOT);
  const dirty = git(["status", "--porcelain", "--", "packages", "crates", "benchmarks/v068-ab"], REPO_ROOT);
  const version = run(process.execPath, [GNOMON_BIN, "--version"], { cwd: REPO_ROOT }).stdout.trim();
  return { sha, dirty: dirty.length > 0, dirty_paths: dirty ? dirty.split("\n") : [], build_hash: buildHash(), version };
}

function preregState() {
  if (!existsSync(PREREG)) return { ok: false, why: `${relative(REPO_ROOT, PREREG)} is missing` };
  const text = readFileSync(PREREG, "utf-8");
  if (text.includes("{{")) return { ok: false, why: "PRE-REGISTRATION.md still has a {{placeholder}}" };
  const tracked = run("git", ["ls-files", "--error-unmatch", PREREG], { cwd: REPO_ROOT }).status === 0;
  if (!tracked) return { ok: false, why: "PRE-REGISTRATION.md is not committed" };
  const clean = run("git", ["diff", "--quiet", "HEAD", "--", PREREG], { cwd: REPO_ROOT }).status === 0;
  if (!clean) return { ok: false, why: "PRE-REGISTRATION.md differs from its committed version" };
  return { ok: true, sha256: sha256(text), commit: git(["log", "-1", "--format=%H", "--", PREREG], REPO_ROOT) };
}

// A single failed probe ended two live runs on 2026-12-06 ("fetch failed" at a
// unit boundary while llama-server stayed up and answered curl). Network-level
// failures are retried on a fresh connection with backoff (~1 min) before the
// run stops; a reachable server that does not list the model still stops at once.
async function modelListed(...args) {
  const delays = [2, 4, 8, 15, 30];
  let r = await modelListedOnce(...args);
  for (const d of delays) {
    if (r.ok || !r.network) return r;
    console.log(`[probe] ${r.why}; retrying in ${d} s`);
    await new Promise((res) => setTimeout(res, d * 1000));
    r = await modelListedOnce(...args);
  }
  return r;
}

async function modelListedOnce(endpoint, model) {
  const base = endpoint.replace(/\/v1\/chat\/completions\/?$/, "").replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}/v1/models`, { headers: { connection: "close" }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return { ok: false, why: `GET ${base}/v1/models -> HTTP ${res.status}` };
    const body = await res.json();
    const ids = [...(body.data ?? []).map((m) => m.id), ...(body.models ?? []).flatMap((m) => [m.name, m.model, ...(m.aliases ?? [])])].filter(Boolean);
    return ids.includes(model) ? { ok: true, ids } : { ok: false, why: `GET ${base}/v1/models does not list ${model} (lists: ${ids.join(", ") || "nothing"})` };
  } catch (e) {
    return { ok: false, network: true, why: `GET ${base}/v1/models failed: ${e instanceof Error ? e.message : String(e)}${e?.cause?.code ? ` (${e.cause.code})` : ""}` };
  }
}

// ---------------------------------------------------------------------------
// Plan, resume, summary
// ---------------------------------------------------------------------------

function planUnits(tasks, waves, components) {
  const units = [];
  for (let w = 1; w <= waves; w++) {
    const wave = [];
    for (const c of components) for (const t of tasks) wave.push({ wave: w, component: c, task: t.id, unit_id: `w${w}|${c}|${t.id}` });
    // Interleaved per wave: a seeded shuffle, so component order differs every wave
    // and a truncated run leaves whole waves balanced across components.
    units.push(...shuffled(wave, SEED + w));
  }
  return units;
}

function readJsonl(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf-8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

const CSV_COLS = [
  "run_id", "unit_id", "wave", "component", "task", "arm", "analysis_arm", "valid", "invalid_reason", "bucket", "passed",
  "hidden_passed", "hidden_total", "hidden_share", "visible_ok", "check_exit", "stop_reason", "code", "requests", "tokens_out",
  "duration_ms", "model", "endpoint", "surface_hash", "arm_surface_hash", "harness", "harness_sha", "build_hash",
  "spec_sha256", "handback_unheeded_unit", "unit_wall_s", "ts",
  "trail_map_ok", "verify_runs", "verify_failed", "verify_last_passed", "tool_calls", "files_written", "wrote_outside_task",
  "confirmatory",
];
/**
 * Waves that are COMPLETE: every planned (component, task) unit of the wave has
 * both cells recorded (valid or not). Only these enter the confirmatory
 * analysis (amendment 1); units of a partial wave are reported descriptively.
 * Waves past the effective plan (the slow-run stop) are never confirmatory.
 */
function completeWaves(rows, ctx) {
  const perUnit = new Map();
  for (const r of rows) perUnit.set(r.unit_id, (perUnit.get(r.unit_id) ?? 0) + 1);
  const out = [];
  for (let w = 1; w <= ctx.wavesEffective; w++) {
    let all = true;
    for (const c of ctx.components) for (const t of ctx.taskIds) if ((perUnit.get(`w${w}|${c}|${t}`) ?? 0) < 2) all = false;
    if (all) out.push(w);
  }
  return out;
}

function writeCsv(file, rows, ctx) {
  const conf = new Set(completeWaves(rows, ctx));
  const tagged = rows.map((r) => ({ ...r, confirmatory: conf.has(r.wave) }));
  const esc = (v) => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "boolean" ? (v ? "1" : "0") : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  writeFileSync(file, [CSV_COLS.join(","), ...tagged.map((r) => CSV_COLS.map((c) => esc(r[c])).join(","))].join("\n") + "\n");
  // The kit's input shape (benchmarks/kit/analyze_paired.py): one row per cell.
  // cells_kit.csv holds the CONFIRMATORY rows only (complete waves); every row
  // is in cells_kit_all.csv, for description.
  const kitRows = (xs) => ["task,wave,arm,valid,solved,hidden_share,usd", ...xs.map((r) => [r.task, String(r.wave).padStart(2, "0"), r.analysis_arm, r.valid ? 1 : 0, r.valid ? (r.passed ? 1 : 0) : "", r.hidden_share ?? "", ""].join(","))].join("\n") + "\n";
  writeFileSync(join(dirname(file), "cells_kit.csv"), kitRows(tagged.filter((r) => r.confirmatory)));
  writeFileSync(join(dirname(file), "cells_kit_all.csv"), kitRows(tagged));
}

/** Per-component statistics over `rows` (one analysis set). */
function componentStats(rows, ctx) {
  const byUnit = new Map();
  for (const r of rows) {
    if (!byUnit.has(r.unit_id)) byUnit.set(r.unit_id, {});
    byUnit.get(r.unit_id)[r.arm] = r;
  }
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const components = {};
  ctx.components.forEach((c, ci) => {
    const units = [...byUnit.values()].filter((u) => (u.base ?? u.ablated)?.component === c);
    const pairs = units.filter((u) => u.base?.valid && u.ablated?.valid);
    const bp = pairs.filter((u) => u.base.passed).length;
    const ap = pairs.filter((u) => u.ablated.passed).length;
    const b10 = pairs.filter((u) => u.base.passed && !u.ablated.passed).length; // base pass, ablated fail
    const b01 = pairs.filter((u) => !u.base.passed && u.ablated.passed).length;
    const p = mcnemarExact(b10, b01);
    const hs = pairs.filter((u) => u.base.hidden_share !== null && u.ablated.hidden_share !== null);
    const hsD = hs.map((u) => ({ task: u.base.task, d: u.ablated.hidden_share - u.base.hidden_share }));
    const passD = pairs.map((u) => ({ task: u.base.task, d: (u.ablated.passed ? 1 : 0) - (u.base.passed ? 1 : 0) }));
    const sf = hsD.length ? pairSignFlipP(hsD.map((x) => x.d)) : null;
    const ref = (arm) => units.filter((u) => u[arm]?.bucket === "refusal").length;
    const handback = units.reduce((a, u) => a + (u.base?.handback_unheeded_unit ?? 0), 0);
    const passDelta = pairs.length ? (ap - bp) / pairs.length : null;
    const vis = (arm) => {
      const xs = pairs.filter((u) => u[arm].visible_ok !== null && u[arm].visible_ok !== undefined);
      return xs.length ? `${xs.filter((u) => u[arm].visible_ok).length}/${xs.length}` : null;
    };
    const tr = (arm, f) => {
      const xs = pairs.map((u) => u[arm].trail).filter(Boolean);
      return xs.length ? mean(xs.map(f)) : null;
    };
    components[c] = {
      placebo: c === PLACEBO,
      units_planned: ctx.wavesEffective * ctx.tasks,
      units_done: units.length,
      pairs_valid: pairs.length,
      base_pass: `${bp}/${pairs.length}`,
      ablated_pass: `${ap}/${pairs.length}`,
      base_wilson95: pairs.length ? wilson(bp, pairs.length).map(r4) : null,
      ablated_wilson95: pairs.length ? wilson(ap, pairs.length).map(r4) : null,
      pass_delta: r4(passDelta),
      pass_delta_stratboot95: passD.length ? stratBootCI(passD, SEED + 1000 + ci).map(r4) : null,
      discordant: { base_pass_ablated_fail: b10, base_fail_ablated_pass: b01 },
      mcnemar_p: r4(p),
      hidden_share_base: r4(mean(hs.map((u) => u.base.hidden_share))),
      hidden_share_ablated: r4(mean(hs.map((u) => u.ablated.hidden_share))),
      hidden_share_delta: r4(mean(hsD.map((x) => x.d))),
      hidden_share_delta_stratboot95: hsD.length ? stratBootCI(hsD, SEED + 2000 + ci).map(r4) : null,
      hidden_share_pair_signflip_p: sf ? r4(sf.p) : null,
      hidden_share_pair_signflip: sf ? { exact: sf.exact, nonzero_pairs: sf.nonzero, pairs: hsD.length } : null,
      visible_ok_base: vis("base"),
      visible_ok_ablated: vis("ablated"),
      verify_runs_mean_base: r4(tr("base", (t) => t.verify_runs)),
      verify_runs_mean_ablated: r4(tr("ablated", (t) => t.verify_runs)),
      verify_failed_mean_base: r4(tr("base", (t) => t.verify_failed)),
      verify_failed_mean_ablated: r4(tr("ablated", (t) => t.verify_failed)),
      requests_mean_base: r4(mean(pairs.map((u) => u.base.requests))),
      requests_mean_ablated: r4(mean(pairs.map((u) => u.ablated.requests))),
      tokens_out_mean_base: r4(mean(pairs.filter((u) => u.base.tokens_out != null).map((u) => u.base.tokens_out))),
      tokens_out_mean_ablated: r4(mean(pairs.filter((u) => u.ablated.tokens_out != null).map((u) => u.ablated.tokens_out))),
      refusals_base: ref("base"),
      refusals_ablated: ref("ablated"),
      handback_unheeded_stderr_lines: handback,
      gnomon_verdict_label_NOT_EVIDENCE: passDelta === null ? null : gnomonVerdictLabel({ passDelta, p, alpha: 0.05, refusalsBase: ref("base"), refusalsAbl: ref("ablated") }),
    };
  });
  // Holm across the 4 REAL components, per endpoint (the placebo is not in the family).
  const real = ctx.components.filter((c) => c !== PLACEBO && components[c]);
  const hp = holm(real.map((c) => (components[c].pairs_valid ? components[c].mcnemar_p : null)));
  const hh = holm(real.map((c) => components[c].hidden_share_pair_signflip_p));
  real.forEach((c, i) => {
    components[c].mcnemar_p_holm = r4(hp[i]);
    components[c].hidden_share_pair_signflip_p_holm = r4(hh[i]);
  });
  // Noise floor (amendment 1): a component is "within the measured noise
  // floor" on an endpoint iff its delta lies INSIDE the placebo delta's
  // task-stratified 95% interval. The A/A flip rate is not compared with a
  // delta (it is a gross discordance, not a net difference).
  const pl = components[PLACEBO];
  for (const c of real) {
    const inside = (x, ci) => (x === null || !ci ? null : x >= ci[0] && x <= ci[1]);
    components[c].within_noise_floor_pass = pl ? inside(components[c].pass_delta, pl.pass_delta_stratboot95) : null;
    components[c].within_noise_floor_hidden_share = pl ? inside(components[c].hidden_share_delta, pl.hidden_share_delta_stratboot95) : null;
  }
  return components;
}

function summarise(rows, ctx) {
  const n = rows.length;
  const buckets = { result: 0, refusal: 0, apparatus_failure: 0 };
  for (const r of rows) buckets[r.bucket] = (buckets[r.bucket] ?? 0) + 1;
  const validity = { valid_pass: 0, valid_fail: 0, invalid: 0 };
  for (const r of rows) validity[!r.valid ? "invalid" : r.passed ? "valid_pass" : "valid_fail"]++;
  if (buckets.result + buckets.refusal + buckets.apparatus_failure !== n) throw new Error(`bucket counts ${JSON.stringify(buckets)} do not sum to n=${n}`);
  if (validity.valid_pass + validity.valid_fail + validity.invalid !== n) throw new Error(`validity counts ${JSON.stringify(validity)} do not sum to n=${n}`);

  const waves = completeWaves(rows, ctx);
  const conf = rows.filter((r) => waves.includes(r.wave));
  const partial = rows.filter((r) => !waves.includes(r.wave));
  const components = componentStats(conf, ctx);

  // Base-vs-base self-flip: within one (task, wave), every unit re-runs the
  // identical base surface. Each pair of valid base cells is an A/A pair.
  const baseByTW = new Map();
  for (const r of conf) if (r.arm === "base" && r.valid) {
    const k = `${r.task}|${r.wave}`;
    if (!baseByTW.has(k)) baseByTW.set(k, []);
    baseByTW.get(k).push(r);
  }
  let aaPairs = 0, aaFlips = 0;
  const baseHashes = new Set(rows.filter((r) => r.arm === "base").map((r) => r.surface_hash).filter(Boolean));
  for (const cells of baseByTW.values()) for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) {
    aaPairs++;
    if (cells[i].passed !== cells[j].passed) aaFlips++;
  }
  const validBase = conf.filter((r) => r.arm === "base" && r.valid);
  const basePass = validBase.filter((r) => r.passed).length;
  const perTask = {};
  for (const r of validBase) {
    perTask[r.task] ??= { pass: 0, n: 0 };
    perTask[r.task].n++;
    if (r.passed) perTask[r.task].pass++;
  }
  const baseRate = validBase.length ? basePass / validBase.length : null;
  const flipRate = aaPairs ? aaFlips / aaPairs : null;
  const pairsPerComponent = waves.length * ctx.tasks;
  return {
    run_id: RUN_ID,
    generated: new Date().toISOString(),
    pins: ctx.pins,
    plan: { tasks: ctx.tasks, waves_planned: ctx.waves, waves_effective: ctx.wavesEffective, stop_rule: ctx.stopRule ?? null, components: ctx.components, placebo: PLACEBO, units_planned: ctx.unitsPlanned, cells_planned: ctx.unitsPlanned * 2 },
    n_cells: n,
    buckets,
    validity,
    buckets_sum_to_n: true,
    confirmatory_waves: waves,
    confirmatory_cells: conf.length,
    partial_wave_cells: partial.length,
    base_pass_rate: r4(baseRate),
    base_pass_wilson95: validBase.length ? wilson(basePass, validBase.length).map(r4) : null,
    base_in_preregistered_band_10_90: baseRate === null ? null : baseRate >= 0.1 && baseRate <= 0.9,
    base_pass_by_task: perTask,
    base_surface_hashes: [...baseHashes],
    base_surface_single: baseHashes.size <= 1,
    noise_floor: {
      placebo_component: PLACEBO,
      placebo: components[PLACEBO] ?? null,
      base_vs_base: {
        pairs: aaPairs, flips: aaFlips, flip_rate: r4(flipRate),
        null_sd_of_pass_delta: flipRate === null || !pairsPerComponent ? null : r4(Math.sqrt(flipRate / pairsPerComponent)),
        note: "pairs share (task, wave) and are NOT independent; descriptive. flip_rate is a gross discordance (~2p(1-p)); it is never compared with a net delta. null_sd_of_pass_delta = sqrt(flip_rate / pairs per component) is the delta's approximate null SD.",
      },
      rule: "a real component is 'within the measured noise floor' on an endpoint iff its delta lies inside the placebo delta's task-stratified bootstrap 95% interval (within_noise_floor_*)",
    },
    components,
    descriptive_partial_waves: partial.length ? { note: "units of incomplete waves; descriptive only, never confirmatory", components: componentStats(partial, ctx) } : null,
    note: "Confirmatory numbers use complete waves only. gnomon_verdict_label_NOT_EVIDENCE reproduces ablate.ts verdictFor on pooled numbers. It labels any refusal rise load_bearing without a test; the pre-registered results are pass_delta with mcnemar_p_holm, and hidden_share_delta with hidden_share_pair_signflip_p_holm.",
  };
}

// ---------------------------------------------------------------------------
// One unit
// ---------------------------------------------------------------------------

/**
 * Move everything in AUDIT_DIR into dest (the trails of the cells that just
 * ran, the eval_run records, a stale run.lock). Called after every unit, in a
 * finally, so a crashed unit keeps its trail too; and at start/exit for
 * anything left behind.
 */
function drainAudit(dest) {
  if (!existsSync(AUDIT_DIR)) return 0;
  const files = readdirSync(AUDIT_DIR);
  if (!files.length) return 0;
  mkdirSync(dest, { recursive: true });
  for (const f of files) {
    const src = join(AUDIT_DIR, f);
    cpSync(src, join(dest, f), { recursive: true });
    rmSync(src, { recursive: true, force: true });
  }
  return files.length;
}

/**
 * Per-cell mechanism facts from the archived trails. Cells of one unit run
 * serially in one process (base, then ablated); each runTask opens one trail
 * named task-<ISO time>-<pid>.jsonl, so sorted trail names map 1:1 onto cells
 * in run order. If the counts differ the mapping is refused (trail_map_ok false).
 */
function trailFacts(auditDest, cells, task) {
  if (!existsSync(auditDest)) return { ok: false, facts: [] };
  const trails = readdirSync(auditDest).filter((f) => /^task-.*\.jsonl$/.test(f)).sort();
  if (trails.length !== cells.length) return { ok: false, facts: [] };
  const facts = trails.map((f) => {
    const recs = readJsonl(join(auditDest, f));
    const verify = recs.filter((x) => x.kind === "verify" && !x.declined);
    const calls = recs.filter((x) => x.kind === "tool_call");
    const written = [...new Set(calls.filter((x) => (x.tool === "edit" || x.tool === "write") && typeof x.target === "string").map((x) => x.target.replace(/^\.\//, "")))].sort();
    const last = verify.length ? verify[verify.length - 1] : null;
    return {
      trail: f,
      verify_runs: verify.length,
      verify_failed: verify.filter((x) => x.passed === false || x.ok === false).length,
      verify_last_passed: last ? last.passed === true : null,
      tool_calls: calls.length,
      files_written: written,
      wrote_outside_task: written.some((w) => w !== task.moduleFile && w !== task.testFile),
    };
  });
  return { ok: true, facts };
}

function runUnit(sc, unit, opts, pins, outDir, tasksById) {
  const rawDir = join(outDir, "raw", unit.unit_id.replace(/[|:]/g, "_"));
  if (existsSync(rawDir)) {
    // A raw dir without rows in cells.jsonl is an earlier, unfinished attempt: kept, not deleted.
    const keep = join(outDir, "raw", "_failed_attempts", `${unit.unit_id.replace(/[|:]/g, "_")}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    mkdirSync(dirname(keep), { recursive: true });
    renameSync(rawDir, keep);
  }
  mkdirSync(rawDir, { recursive: true });
  const auditDest = join(rawDir, "audit");
  try {
    return runUnitInner(sc, unit, pins, rawDir, auditDest, tasksById[unit.task]);
  } finally {
    drainAudit(auditDest);
  }
}

function runUnitInner(sc, unit, pins, rawDir, auditDest, task) {
  const repo = sc.repos[unit.task];
  const hiddenLog = join(rawDir, "hidden.jsonl");
  const t0 = Date.now();
  const r = gnomon(sc, repo, [
    "eval", "--ablate", unit.component, "--spec", `t-${unit.task}`, "--k", "1",
    "--max-requests", "200", "--allow-host-probes", "--trust", "--json", "--run",
  ], { FREEHAND_HIDDEN_LOG: hiddenLog });
  const wall = (Date.now() - t0) / 1000;
  drainAudit(auditDest);
  writeFileSync(join(rawDir, "ablate_stdout.json"), r.stdout ?? "");
  writeFileSync(join(rawDir, "ablate_stderr.txt"), r.stderr ?? "");
  let report;
  try { report = JSON.parse(r.stdout); } catch { report = null; }
  const row = report?.rows?.[0];
  if (r.status !== 0 || !row || !row.report) {
    return { ok: false, why: `exit ${r.status}${r.signal ? ` signal ${r.signal}` : ""}; ${report?.error ?? row?.reason ?? (r.stderr || "").slice(-400)}`, wall };
  }
  const evalDir = join(repo, dirname(row.report));
  const evalReport = JSON.parse(readFileSync(join(repo, row.report), "utf-8"));
  const cells = readJsonl(join(evalDir, "cells.jsonl")).sort((a, b) => a.n - b.n);
  copyFileSync(join(repo, row.report), join(rawDir, "eval_report.json"));
  if (existsSync(join(evalDir, "cells.jsonl"))) copyFileSync(join(evalDir, "cells.jsonl"), join(rawDir, "eval_cells.jsonl"));
  if (cells.length === 0) return { ok: false, why: "the eval recorded no cells", wall };
  // Hidden-check lines, in check order; a cell whose check ran has one.
  const lines = readJsonl(hiddenLog);
  const checked = cells.filter((c) => c.check_exit !== null && c.check_exit !== undefined);
  const mapOk = lines.length === checked.length;
  const handback = ((r.stderr || "").match(/handback_unheeded|word for word/g) || []).length;
  const armSurface = { base: evalReport.arms?.base?.cell_surface_hash, candidate: evalReport.arms?.candidate?.cell_surface_hash };
  const tf = trailFacts(auditDest, cells, task);
  const out = cells.map((c, ci) => {
    const trail = tf.ok ? tf.facts[ci] : null;
    const li = mapOk ? lines[checked.indexOf(c)] : undefined;
    const hidden = li && c.check_exit !== null ? li : null;
    if (hidden && hidden.passed !== (c.check_exit === 0)) throw new Error(`${unit.unit_id}: hidden log says passed=${hidden.passed} but check_exit=${c.check_exit}`);
    const arm = c.arm === "candidate" ? "ablated" : "base";
    const wantHash = arm === "base" ? pins.arm_cell_surface_hashes.base : pins.arm_cell_surface_hashes[unit.component];
    if (c.valid && c.surface_hash !== wantHash) {
      c.valid = false;
      c.bucket = "apparatus_failure";
      c.invalid_reason = `runner: cell surface ${String(c.surface_hash).slice(0, 12)} is not the pre-computed ${arm} hash ${String(wantHash).slice(0, 12)}`;
    }
    return {
      run_id: RUN_ID,
      unit_id: unit.unit_id,
      wave: unit.wave,
      component: unit.component,
      task: unit.task,
      arm,
      analysis_arm: `${arm}@${unit.component.replace(/:/g, ".")}`,
      valid: c.valid,
      invalid_reason: c.invalid_reason ?? null,
      bucket: c.bucket,
      passed: c.valid ? c.passed : null,
      hidden_passed: hidden?.hidden_passed ?? null,
      hidden_total: hidden?.hidden_total ?? null,
      hidden_share: hidden ? r4(hidden.hidden_passed / hidden.hidden_total) : null,
      visible_ok: hidden?.visible_ok ?? null,
      hidden_failures: hidden?.failures ?? null,
      check_exit: c.check_exit,
      stop_reason: c.stop_reason,
      code: c.code,
      requests: c.requests,
      tokens_out: c.tokens_out ?? null,
      duration_ms: c.duration_ms,
      model: c.model,
      endpoint: c.endpoint ?? null,
      surface_hash: c.surface_hash,
      arm_surface_hash: c.arm === "candidate" ? armSurface.candidate : armSurface.base,
      harness: evalReport.harness,
      harness_sha: pins.sha,
      build_hash: pins.build_hash,
      spec_sha256: evalReport.spec?.sha256 ?? null,
      hidden_map_ok: mapOk,
      handback_unheeded_unit: handback,
      unit_wall_s: r4(wall),
      gnomon_row_verdict: row.verdict,
      trail_map_ok: tf.ok,
      trail,
      verify_runs: trail?.verify_runs ?? null,
      verify_failed: trail?.verify_failed ?? null,
      verify_last_passed: trail?.verify_last_passed ?? null,
      tool_calls: trail?.tool_calls ?? null,
      files_written: trail ? trail.files_written.join(" ") : null,
      wrote_outside_task: trail?.wrote_outside_task ?? null,
      ts: new Date().toISOString(),
    };
  });
  return { ok: true, rows: out, wall };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const o = { out: DEFAULT_OUT, endpoint: "http://127.0.0.1:18080/v1/chat/completions", model: "qwen3.6-35b", waves: 3, components: COMPONENTS, dryRun: false, verifyOnly: false, allowDirty: false, allowBuildChange: false, maxUnits: Infinity };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") o.out = resolve(argv[++i]);
    else if (a === "--endpoint") o.endpoint = argv[++i];
    else if (a === "--model") o.model = argv[++i];
    else if (a === "--waves") o.waves = Number(argv[++i]);
    else if (a === "--components") o.components = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--max-units") o.maxUnits = Number(argv[++i]);
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--verify-fixtures") o.verifyOnly = true;
    else if (a === "--allow-dirty") o.allowDirty = true;
    else if (a === "--allow-build-change") o.allowBuildChange = true;
    else throw new Error(`unknown arg: ${a}`);
  }
  if (!(o.waves >= 1)) throw new Error("--waves must be >= 1");
  return o;
}

async function main() {
  const opts = parseArgs(process.argv);
  const tasks = loadTasks();
  if (tasks.length < 8) throw new Error(`task set has ${tasks.length} tasks; the pre-registration fixes 8`);
  mkdirSync(opts.out, { recursive: true });

  // 1. Fixtures, always first: deterministic, no model.
  const fx = verifyFixtures(tasks);
  writeFileSync(join(opts.out, "fixture_verification.json"), JSON.stringify({ ok: fx.ok, problems: fx.problems, tasks_sha256: fx.tasks_sha256, table: fx.table, results: fx.results }, null, 2) + "\n");
  console.log(`[freehand-v2] fixtures: ${fx.ok ? "OK" : "FAILED"} (tasks sha256 ${fx.tasks_sha256.slice(0, 12)})`);
  for (const row of fx.table) console.log(`  ${row.task.padEnd(18)} stub ${row.stub} | naive ${row.naive} | reference ${row.reference}`);
  for (const p of fx.problems) console.log(`  PROBLEM ${p}`);
  if (!fx.ok) process.exit(2);
  if (opts.verifyOnly) return;

  const pins = { ...harnessPin(), tasks_sha256: fx.tasks_sha256, model: opts.model, endpoint: opts.endpoint, seed: SEED, flags: { allow_dirty: opts.allowDirty, allow_build_change: opts.allowBuildChange, max_units: Number.isFinite(opts.maxUnits) ? opts.maxUnits : null }, verify_command: VERIFY_COMMAND, audit_dir: AUDIT_DIR };
  console.log(`[freehand-v2] harness ${pins.version} @ ${pins.sha.slice(0, 12)}${pins.dirty ? " (DIRTY)" : ""}, build ${pins.build_hash.slice(0, 12)}`);
  const units = planUnits(tasks, opts.waves, opts.components);
  const sc = buildScratch(opts, tasks);
  let releaseLock = null;
  try {
    // Cell surface hashes per arm, from gnomon-core itself (no model call):
    // every recorded cell must hash to its arm's value.
    pins.arm_cell_surface_hashes = armHashes(sc, opts.components);
    pins.base_surface_hash = pins.arm_cell_surface_hashes.base;
    // The cell layout: [verify] sees only the target task (deterministic, no model).
    const layout = verifyCellLayout(sc, tasks);
    writeFileSync(join(opts.out, "cell_layout_verification.json"), JSON.stringify(layout, null, 2) + "\n");
    console.log(`[freehand-v2] cell layout: ${layout.ok ? "OK" : "FAILED"} ([verify] ${VERIFY_COMMAND}: stub fails, naive and reference exit 0, in every task repo)`);
    for (const p of layout.problems) console.log(`  PROBLEM ${p}`);
    if (!layout.ok) throw new Error("cell layout verification failed");
    const dry = gnomon(sc, sc.repos[tasks[0].id], ["eval", "--ablate", opts.components.join(","), "--spec", `t-${tasks[0].id}`, "--k", "1", "--json"]);
    let plan;
    try { plan = JSON.parse(dry.stdout); } catch { throw new Error(`eval --ablate dry run did not print JSON: ${dry.stdout}${dry.stderr}`); }
    if (plan.error) throw new Error(`eval --ablate dry run refused: ${plan.error}`);
    const ids = plan.plan.arms.map((a) => a.id);
    for (const c of opts.components) if (!ids.includes(c)) throw new Error(`component ${c} is not in the surface (arms: ${ids.join(", ")})`);
    const ctx = { components: opts.components, tasks: tasks.length, taskIds: tasks.map((t) => t.id), waves: opts.waves, wavesEffective: opts.waves, unitsPlanned: units.length, pins };
    const tasksById = Object.fromEntries(tasks.map((t) => [t.id, t]));

    if (opts.dryRun) {
      const preview = { mode: "dry-run", pins, prereg: preregState(), arms: plan.plan.arms, families: plan.families, never_ablated: plan.never_ablated, units_planned: units.length, cells_planned: units.length * 2, order: units.map((u) => u.unit_id) };
      writeFileSync(join(opts.out, "dry_run_plan.json"), JSON.stringify(preview, null, 2) + "\n");
      if (opts.out === DEFAULT_OUT && opts.waves === 3 && opts.components.join() === COMPONENTS.join()) {
        // What the pre-registration pins: content-determined, so a later run must match.
        const expected = { tasks_sha256: pins.tasks_sha256, arm_cell_surface_hashes: pins.arm_cell_surface_hashes, verify_command: VERIFY_COMMAND, audit_dir: AUDIT_DIR, layout: "one scratch repo per task", build_hash: pins.build_hash, harness_sha_at_pin: pins.sha, model: pins.model, endpoint: pins.endpoint, seed: SEED, units: units.length };
        writeFileSync(EXPECTED_PINS, JSON.stringify(expected, null, 2) + "\n");
      }
      console.log(`[freehand-v2] dry run: ${units.length} units (${units.length * 2} cells), arms ${ids.join(", ")}; base surface ${pins.base_surface_hash}`);
      console.log(`[freehand-v2] wave 1 order: ${units.filter((u) => u.wave === 1).slice(0, 10).map((u) => `${u.component}/${u.task}`).join(", ")} ...`);
      console.log(`[freehand-v2] pre-registration: ${preview.prereg.ok ? "committed" : preview.prereg.why}`);
      return;
    }

    // 2. Live refusals, before any cell.
    const pr = preregState();
    if (!pr.ok && opts.out === DEFAULT_OUT) throw new Error(`refusing to start: ${pr.why}`);
    pins.preregistration = pr;
    if (opts.out === DEFAULT_OUT) {
      if (!existsSync(EXPECTED_PINS)) throw new Error(`refusing to start: ${relative(REPO_ROOT, EXPECTED_PINS)} is missing`);
      const want = JSON.parse(readFileSync(EXPECTED_PINS, "utf-8"));
      if (want.tasks_sha256 !== pins.tasks_sha256) throw new Error(`refusing to start: tasks sha256 ${pins.tasks_sha256} is not the pre-registered ${want.tasks_sha256}`);
      if (JSON.stringify(want.arm_cell_surface_hashes) !== JSON.stringify(pins.arm_cell_surface_hashes)) throw new Error(`refusing to start: arm surface hashes differ from the pre-registered ones (${JSON.stringify(pins.arm_cell_surface_hashes)})`);
      if (want.build_hash !== pins.build_hash && !opts.allowBuildChange) throw new Error(`refusing to start: build ${pins.build_hash} is not the pre-registered ${want.build_hash} (rebuild from the pinned commit, or pass --allow-build-change, recorded)`);
      if (opts.waves !== 3 || opts.components.join() !== COMPONENTS.join()) throw new Error("refusing to start: --waves/--components differ from the pre-registered plan; use another --out");
    }
    if (pins.dirty && !opts.allowDirty) throw new Error(`refusing to start: the harness tree is dirty (${pins.dirty_paths.join("; ")}); commit, or pass --allow-dirty (recorded)`);
    const m = await modelListed(opts.endpoint, opts.model);
    if (!m.ok) throw new Error(`refusing to start: ${m.why}`);
    // One runner at a time owns AUDIT_DIR; anything a crashed run left there is archived, not mixed in.
    releaseLock = acquireRunnerLock();
    const orphans = drainAudit(join(opts.out, "raw", "_audit_orphan", new Date().toISOString().replace(/[:.]/g, "-")));
    if (orphans) console.log(`[freehand-v2] archived ${orphans} leftover file(s) from ${AUDIT_DIR} to raw/_audit_orphan/`);

    // 3. Resume: completed units are kept, never re-run, never deleted.
    const cellsFile = join(opts.out, "cells.jsonl");
    const existing = readJsonl(cellsFile);
    const done = new Set();
    const perUnit = new Map();
    for (const r of existing) perUnit.set(r.unit_id, (perUnit.get(r.unit_id) ?? 0) + 1);
    for (const [u, k] of perUnit) if (k >= 1) done.add(u);
    for (const r of existing) {
      if (r.harness_sha !== pins.sha || r.build_hash !== pins.build_hash) throw new Error(`refusing to resume: cells.jsonl holds cells from harness ${r.harness_sha?.slice(0, 12)} build ${r.build_hash?.slice(0, 12)}, this is ${pins.sha.slice(0, 12)} build ${pins.build_hash.slice(0, 12)}. Results from two builds are not one run.`);
    }
    const metaFile = join(opts.out, "run_meta.json");
    const meta = existsSync(metaFile) ? JSON.parse(readFileSync(metaFile, "utf-8")) : { run_id: RUN_ID, starts: [] };
    if (meta.base_surface_hash && meta.base_surface_hash !== pins.base_surface_hash) throw new Error(`refusing to resume: base surface ${pins.base_surface_hash} differs from the run's ${meta.base_surface_hash}`);
    meta.base_surface_hash = pins.base_surface_hash;
    meta.pins = pins;
    meta.starts.push({ at: new Date().toISOString(), resumed_units: done.size, models: m.ids });
    writeFileSync(metaFile, JSON.stringify(meta, null, 2) + "\n");
    console.log(`[freehand-v2] ${done.size}/${units.length} units already done; running the rest`);

    // Pre-registered mechanical stop (amendment 1), from wall clock only: once
    // wave 1 is complete, if its mean s/cell exceeds SLOW_WAVE1_S_PER_CELL the
    // run is cut to SLOW_WAVES waves. Recomputed from the records on every
    // start, so a resume reaches the same decision.
    const applyStopRule = (rows) => {
      if (completeWaves(rows, { ...ctx, wavesEffective: 1 }).length !== 1) return;
      const w1 = rows.filter((r) => r.wave === 1 && r.arm === "base");
      const sPerCell = w1.reduce((a, r) => a + (r.unit_wall_s ?? 0), 0) / (2 * w1.length);
      const slow = sPerCell > SLOW_WAVE1_S_PER_CELL;
      ctx.wavesEffective = slow ? Math.min(opts.waves, SLOW_WAVES) : opts.waves;
      ctx.stopRule = { wave1_mean_s_per_cell: r4(sPerCell), threshold: SLOW_WAVE1_S_PER_CELL, triggered: slow, waves_effective: ctx.wavesEffective };
      if (JSON.stringify(meta.stop_rule) !== JSON.stringify(ctx.stopRule)) {
        meta.stop_rule = ctx.stopRule;
        writeFileSync(metaFile, JSON.stringify(meta, null, 2) + "\n");
        console.log(`[freehand-v2] stop rule: wave 1 mean ${sPerCell.toFixed(1)} s/cell -> ${ctx.wavesEffective} wave(s)`);
      }
    };
    applyStopRule(existing);

    let consecutiveFailures = 0;
    let ran = 0;
    const attemptsFile = join(opts.out, "attempts.jsonl");
    for (const u of units) {
      if (done.has(u.unit_id)) continue;
      if (u.wave > ctx.wavesEffective) break;
      if (ran >= opts.maxUnits) break;
      const alive = await modelListed(opts.endpoint, opts.model);
      if (!alive.ok) throw new Error(`stopping before ${u.unit_id}: ${alive.why}`);
      const res = runUnit(sc, u, opts, pins, opts.out, tasksById);
      ran++;
      appendFileSync(attemptsFile, JSON.stringify({ unit_id: u.unit_id, ok: res.ok, why: res.why ?? null, wall_s: r4(res.wall), at: new Date().toISOString() }) + "\n");
      if (!res.ok) {
        consecutiveFailures++;
        console.log(`[freehand-v2] ${u.unit_id}: NOT recorded (${res.why}); it re-runs on resume`);
        if (consecutiveFailures >= 3) throw new Error("three consecutive units failed before producing cells; stopping (apparatus)");
        continue;
      }
      consecutiveFailures = 0;
      appendFileSync(cellsFile, res.rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
      const all = readJsonl(cellsFile);
      applyStopRule(all);
      writeCsv(join(opts.out, "cells.csv"), all, ctx);
      writeFileSync(join(opts.out, "summary.json"), JSON.stringify(summarise(all, ctx), null, 2) + "\n");
      // Progress only: validity and wall clock, never outcomes (the operator
      // must not see pass/fail while the run is under way).
      const v = res.rows.filter((x) => x.valid).length;
      console.log(`[freehand-v2] ${u.unit_id}: recorded ${res.rows.length} cells, ${v} valid (${res.wall.toFixed(1)} s)`);
    }
    const all = readJsonl(cellsFile);
    if (all.length) {
      applyStopRule(all);
      writeCsv(join(opts.out, "cells.csv"), all, ctx);
      writeFileSync(join(opts.out, "summary.json"), JSON.stringify(summarise(all, ctx), null, 2) + "\n");
    }
    console.log(`[freehand-v2] ${all.length / 2}/${units.length} units recorded`);
  } finally {
    // Before the scratch goes: anything still in the audit dir (a throw between
    // units) and each task repo's own .gnomon-audit, if gnomon wrote one there.
    if (releaseLock) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      drainAudit(join(opts.out, "raw", "_audit", stamp));
      for (const [task, repo] of Object.entries(sc.repos)) {
        const local = join(repo, ".gnomon-audit");
        if (existsSync(local) && readdirSync(local).length) cpSync(local, join(opts.out, "raw", "_audit", stamp, `repo-${task}`), { recursive: true });
      }
      releaseLock();
    }
    rmSync(sc.scratch, { recursive: true, force: true });
  }
}

/** Exclusive ownership of AUDIT_DIR for this process (a stale lock of a dead pid is taken over). */
function acquireRunnerLock() {
  const lock = `${AUDIT_DIR}.runner.lock`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lock, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
      writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }) + "\n");
      closeSync(fd);
      return () => rmSync(lock, { force: true });
    } catch (e) {
      if (e?.code !== "EEXIST") throw e;
      let pid = null;
      try { pid = JSON.parse(readFileSync(lock, "utf-8")).pid; } catch { /* unreadable: treat as stale */ }
      let alive = false;
      if (pid) { try { process.kill(pid, 0); alive = true; } catch (k) { alive = k?.code === "EPERM"; } }
      if (alive) throw new Error(`refusing to start: another runner (pid ${pid}) holds ${lock}`);
      rmSync(lock, { force: true });
    }
  }
  throw new Error(`could not acquire ${lock}`);
}

main().catch((e) => {
  console.error(`[freehand-v2] ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
