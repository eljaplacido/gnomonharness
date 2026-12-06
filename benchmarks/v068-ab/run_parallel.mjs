#!/usr/bin/env node
/**
 * E-PARALLEL (local-only lane, $0 cloud spend): paired A/B evaluation of
 * `gnomon task --attempts 3 --apply` (L3) vs single-attempt `gnomon task` (L1)
 * on 8 challenging non-saturating brownfield tasks under one identical surface.
 *
 * Uses `max_parallel = 1` on single local GPU so attempt 1 passing `[attempts] check`
 * immediately short-circuits attempts 2 & 3 (measuring both quality lift AND
 * early-stop compute efficiency).
 */
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync, appendFileSync, existsSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PARALLEL_TASKS } from "./tasks_parallel.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");
const GNOMON_BIN = join(REPO_ROOT, "packages", "gnomon-cli", "gnomon.js");
const TOOLS_TOML = join(REPO_ROOT, ".gnomon", "tools.toml");

function parseArgs(argv) {
  const opts = {
    waves: 3,
    deadline: 120,
    out: resolve(REPO_ROOT, "benchmarks", "results", "v068-parallel-local-2026-11-29"),
    endpoint: "http://127.0.0.1:18080/v1/chat/completions",
    model: "qwen3.6-35b",
    strongCheck: false,
    resume: false,
    verifyTasks: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--waves") opts.waves = Number(argv[++i]);
    else if (a === "--deadline") opts.deadline = Number(argv[++i]);
    else if (a === "--out") opts.out = resolve(argv[++i]);
    else if (a === "--endpoint") opts.endpoint = argv[++i];
    else if (a === "--model") opts.model = argv[++i];
    else if (a === "--strong-check") opts.strongCheck = true;
    else if (a === "--resume") opts.resume = true;
    else if (a === "--verify-tasks") opts.verifyTasks = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  return opts;
}

function strongCheckCmdFor(task) {
  const b64 = Buffer.from(task.hiddenTest.content, "utf-8").toString("base64");
  if (task.lang === "node") {
    return `node -e "import('node:fs').then(async fs=>{const p='.__ci_chk__.mjs';fs.writeFileSync(p,Buffer.from('${b64}','base64'));try{await import('./'+p);}finally{fs.rmSync(p,{force:true});}})"`;
  }
  return `python3 -c "import base64; exec(base64.b64decode('${b64}').decode())"`;
}

function initTaskRepo(dir, task, opts) {
  mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(task.files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf-8");
  }
  const gnomonDir = join(dir, ".gnomon");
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

  // Identical temperature (0.6) across L1 and L3 so L3's speculative retries
  // explore real diversity while keeping the exact same single-attempt surface.
  writeFileSync(
    join(gnomonDir, "roles.toml"),
    `[roles.implement]
model = "${opts.model}"
endpoint = "local"
temperature = 0.6
top_p = 0.95
max_steps = 18
max_steps_total = 54
max_tokens = 2560
tools = ["read", "edit", "write", "grep", "glob", "bash"]
bash_allow = ['^python3\\s+-m\\s+unittest\\b', '^node\\s+--test\\b', '^ls(\\s|$)']
bash_deny = ['\\bsed\\b', '\\bawk\\b', '\\bperl\\b', '[>|;&\`]', '\\$\\(']
description = "Implement code fixes"
`,
    "utf-8"
  );

  const effectiveCheck = opts.strongCheck ? strongCheckCmdFor(task) : task.checkCmd;
  writeFileSync(
    join(gnomonDir, "policy.toml"),
    `[approval]
gate = "never"

[sandbox]
level = "confined"
network = false

[attempts]
max = 3
max_parallel = 1
max_wall_seconds = ${opts.deadline * 3}
check = ${JSON.stringify(effectiveCheck)}
`,
    "utf-8"
  );

  const git = (args) => {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf-8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  };
  git(["init", "-q"]);
  git(["config", "user.email", "bench@gnomon.local"]);
  git(["config", "user.name", "gnomon-bench"]);
  git(["add", "."]);
  git(["commit", "-q", "-m", "initial"]);
}

function runHiddenTest(repoDir, task) {
  const p = join(repoDir, task.hiddenTest.filename);
  writeFileSync(p, task.hiddenTest.content, "utf-8");
  try {
    const [cmd, ...args] = task.hiddenTest.cmd;
    const r = spawnSync(cmd, args, { cwd: repoDir, encoding: "utf-8", timeout: 30_000 });
    const out = `${r.stdout || ""}\n${r.stderr || ""}`;
    const m = /PASS=(\d+)\/(\d+)/.exec(out);
    if (!m) return { passed: 0, total: 1, solved: 0, share: 0 };
    const passed = Number(m[1]), total = Number(m[2]);
    return { passed, total, solved: passed === total && r.status === 0 ? 1 : 0, share: passed / total };
  } finally {
    rmSync(p, { force: true });
  }
}

function runCheckCmd(repoDir, checkCmd) {
  const parts = checkCmd.split(/\s+/);
  const r = spawnSync(parts[0], parts.slice(1), { cwd: repoDir, encoding: "utf-8", timeout: 30_000 });
  return r.status === 0 ? 1 : 0;
}

function runCell(task, wave, arm, opts) {
  const scratch = mkdtempSync(join(tmpdir(), `gnomon-par-${task.id}-${arm}-`));
  const home = join(scratch, "home");
  const xdg = join(scratch, "xdg");
  const repoDir = join(scratch, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(xdg, { recursive: true });
  try {
    initTaskRepo(repoDir, task, opts);

    const cliArgs =
      arm === "L3"
        ? [
            GNOMON_BIN, "task", "--role", "implement", "--trust", "--yes", "--json",
            "--attempts", "3", "--apply", "--deadline", String(opts.deadline * 3), task.prompt,
          ]
        : [
            GNOMON_BIN, "task", "--role", "implement", "--trust", "--yes", "--json",
            "--deadline", String(opts.deadline), task.prompt,
          ];

    const t0 = Date.now();
    const proc = spawnSync(process.execPath, cliArgs, {
      cwd: repoDir,
      encoding: "utf-8",
      timeout: (opts.deadline * (arm === "L3" ? 3 : 1) + 45) * 1000,
      env: {
        ...process.env,
        HOME: home,
        XDG_DATA_HOME: xdg,
        GNOMON_BENCH_KEY: "local",
        NO_COLOR: "1",
        GNOMON_NO_UPDATE_CHECK: "1",
      },
    });
    const wallS = Number(((Date.now() - t0) / 1000).toFixed(2));
    let rec = null;
    try { rec = JSON.parse(proc.stdout || "{}"); } catch {}

    const checkPassed = runCheckCmd(repoDir, task.checkCmd);
    const hidden = runHiddenTest(repoDir, task);

    let valid = 0;
    let tokensTotal = 0;
    let attemptsRun = 1;
    let chosenAttempt = 1;
    let earlyStopped = 0;
    let surfaceHash = rec?.surface_hash || "";
    let harness = rec?.harness || "";

    if (arm === "L3") {
      const atts = Array.isArray(rec?.attempts) ? rec.attempts : [];
      const executed = atts.filter((a) => a.status !== "cancelled");
      attemptsRun = executed.length;
      chosenAttempt = rec?.chosen ?? 0;
      earlyStopped = atts.some((a) => a.status === "cancelled") ? 1 : 0;
      tokensTotal = Number(rec?.tokens_total || 0);
      valid = rec?.schema === "gnomon.attempts/1" && executed.length > 0 && tokensTotal > 0 ? 1 : 0;
    } else {
      const code = typeof rec?.code === "number" ? rec.code : proc.status ?? -1;
      const bucket = rec?.bucket || "apparatus_failure";
      const reqs = rec?.volatile?.requests ?? 0;
      tokensTotal = Number(rec?.volatile?.tokens_in || 0) + Number(rec?.volatile?.tokens_out || 0);
      valid = bucket === "apparatus_failure" || [10, 11, 12].includes(code) || reqs < 1 ? 0 : 1;
    }

    return {
      task: task.id,
      wave,
      arm,
      valid,
      solved: valid ? hidden.solved : 0,
      hidden_share: valid ? Number(hidden.share.toFixed(4)) : "",
      usd: 0,
      check_passed: valid ? checkPassed : 0,
      hidden_passed: hidden.passed,
      hidden_total: hidden.total,
      attempts_run: attemptsRun,
      chosen_attempt: chosenAttempt,
      early_stopped: earlyStopped,
      tokens_total: tokensTotal,
      wall_s: wallS,
      exit_code: proc.status ?? -1,
      surface_hash: surfaceHash,
      harness,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const CSV_COLS = [
  "task", "wave", "arm", "valid", "solved", "hidden_share", "usd",
  "check_passed", "hidden_passed", "hidden_total", "attempts_run",
  "chosen_attempt", "early_stopped", "tokens_total", "wall_s", "exit_code", "surface_hash",
];
const esc = (v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));

function main() {
  const opts = parseArgs(process.argv);
  if (opts.verifyTasks) {
    for (const t of PARALLEL_TASKS) {
      const s = mkdtempSync(join(tmpdir(), `gnomon-par-v-${t.id}-`));
      try {
        const repo = join(s, "repo");
        initTaskRepo(repo, t, opts);
        const h = runHiddenTest(repo, t);
        if (h.solved !== 0 || h.total < 4) throw new Error(`${t.id} bad initial hidden: ${JSON.stringify(h)}`);
        console.log(`PAR TASK OK ${t.id}: initial=${h.passed}/${h.total}`);
      } finally { rmSync(s, { recursive: true, force: true }); }
    }
    return;
  }

  mkdirSync(opts.out, { recursive: true });
  const csvPath = join(opts.out, "cells.csv");
  const jsonlPath = join(opts.out, "cells.jsonl");
  const summaryPath = join(opts.out, "summary.json");

  const rows = [];
  const seen = new Set();
  if (opts.resume && existsSync(jsonlPath)) {
    for (const line of readFileSync(jsonlPath, "utf-8").split("\n")) {
      if (!line.trim()) continue;
      const r = JSON.parse(line);
      rows.push(r);
      seen.add(`${r.task}|${r.wave}|${r.arm}`);
    }
    console.log(`[E-PARALLEL-LOCAL] resuming with ${rows.length} existing cell(s)`);
  } else {
    writeFileSync(csvPath, CSV_COLS.join(",") + "\n", "utf-8");
    writeFileSync(jsonlPath, "", "utf-8");
  }

  const arms = ["L1", "L3"];
  const startedAt = new Date().toISOString();
  const total = PARALLEL_TASKS.length * opts.waves * arms.length;
  let done = rows.length;

  console.log(`[E-PARALLEL-LOCAL] tasks=${PARALLEL_TASKS.length} waves=${opts.waves} total=${total} model=${opts.model}`);
  for (let w = 1; w <= opts.waves; w++) {
    const waveId = `w${w}`;
    const ordered = w % 2 === 1 ? [arms[0], arms[1]] : [arms[1], arms[0]];
    for (const task of PARALLEL_TASKS) {
      for (const arm of ordered) {
        if (seen.has(`${task.id}|${waveId}|${arm}`)) continue;
        const row = runCell(task, waveId, arm, opts);
        rows.push(row);
        done += 1;
        appendFileSync(csvPath, CSV_COLS.map((c) => esc(row[c])).join(",") + "\n", "utf-8");
        appendFileSync(jsonlPath, JSON.stringify(row) + "\n", "utf-8");
        console.log(
          `[${done}/${total}] ${waveId} ${task.id} ${arm}: valid=${row.valid} solved=${row.solved} ` +
            `(${row.hidden_passed}/${row.hidden_total}, chk=${row.check_passed}) atts=${row.attempts_run} ` +
            `chosen=${row.chosen_attempt} early=${row.early_stopped} tok=${row.tokens_total} ${row.wall_s}s`
        );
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
      check_pass_rate: valid.length ? Number((sum("check_passed") / valid.length).toFixed(4)) : 0,
      mean_hidden_share: valid.length ? Number((valid.reduce((a, r) => a + Number(r.hidden_share || 0), 0) / valid.length).toFixed(4)) : 0,
      mean_attempts_run: valid.length ? Number((sum("attempts_run") / valid.length).toFixed(2)) : 0,
      early_stop_cells: sum("early_stopped"),
      chosen_attempt_gt1: valid.filter((r) => r.chosen_attempt > 1).length,
      tokens_total: sum("tokens_total"),
      mean_tokens_total: valid.length ? Math.round(sum("tokens_total") / valid.length) : 0,
      mean_wall_s: valid.length ? Number((sum("wall_s") / valid.length).toFixed(2)) : 0,
      surface_hashes: [...new Set(valid.map((r) => r.surface_hash).filter(Boolean))],
    };
  }
  const summary = {
    suite: opts.strongCheck ? "parallel-local-strong" : "parallel-local",
    strong_check: opts.strongCheck,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    model: opts.model,
    endpoint: opts.endpoint,
    harness: rows.find((r) => r.harness)?.harness || "",
    waves: opts.waves,
    tasks: PARALLEL_TASKS.map((t) => t.id),
    arms: byArm,
  };
  writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + "\n", "utf-8");
  console.log("\n=== E-PARALLEL-LOCAL SUMMARY ===");
  console.log(JSON.stringify(byArm, null, 2));
}

main();
