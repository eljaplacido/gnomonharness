#!/usr/bin/env node
/**
 * E-CONTEXT runner: paired A/B evaluation of `#301` (`[context] digest = true`
 * vs `false`) under working-set trimming (`max_context_tokens = 6000`).
 *
 * Measures:
 *   - Full solve rate & hidden-test share (`cells.csv` -> analyze_paired.py)
 *   - Early-fact recall (from trimmed shards 01..03) vs late-fact recall (08..10)
 *   - Mechanism telemetry: context_trims, dropped_steps, early_rereads, tokens, wall_s
 */
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync, appendFileSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CONTEXT_TASKS } from "./tasks_context.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");
const GNOMON_BIN = join(REPO_ROOT, "packages", "gnomon-cli", "gnomon.js");
const TOOLS_TOML = join(REPO_ROOT, ".gnomon", "tools.toml");

function parseArgs(argv) {
  const opts = {
    waves: 3,
    deadline: 150,
    out: resolve(REPO_ROOT, "benchmarks", "results", "v068-context-2026-11-29"),
    endpoint: "http://127.0.0.1:18080/v1/chat/completions",
    model: "qwen3.6-35b",
    steerRole: "",
    verifyTasks: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--waves") opts.waves = Number(argv[++i]);
    else if (a === "--deadline") opts.deadline = Number(argv[++i]);
    else if (a === "--out") opts.out = resolve(argv[++i]);
    else if (a === "--endpoint") opts.endpoint = argv[++i];
    else if (a === "--model") opts.model = argv[++i];
    else if (a === "--steer-role") opts.steerRole = argv[++i];
    else if (a === "--verify-tasks") opts.verifyTasks = true;
    else if (a === "--limit-tasks") opts.limitTasks = Number(argv[++i]);
    else throw new Error(`Unknown arg: ${a}`);
  }
  return opts;
}

function initTaskRepo(dir, task) {
  mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(task.files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf-8");
  }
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
    const r = spawnSync(cmd, args, { cwd: repoDir, encoding: "utf-8", timeout: 20_000 });
    const out = `${r.stdout || ""}\n${r.stderr || ""}`;
    const m = /PASS=(\d+)\/(\d+)\s+EARLY=(\d+)\/(\d+)\s+LATE=(\d+)\/(\d+)/.exec(out);
    if (!m) return { passed: 0, total: 6, early: 0, earlyTotal: 3, late: 0, lateTotal: 3, solved: 0, share: 0 };
    const passed = Number(m[1]), total = Number(m[2]);
    const early = Number(m[3]), earlyTotal = Number(m[4]);
    const late = Number(m[5]), lateTotal = Number(m[6]);
    return { passed, total, early, earlyTotal, late, lateTotal, solved: passed === total && r.status === 0 ? 1 : 0, share: passed / total };
  } finally {
    rmSync(p, { force: true });
  }
}

function runCell(task, wave, arm, opts) {
  const scratch = mkdtempSync(join(tmpdir(), `gnomon-ctx-${task.id}-${arm}-`));
  const home = join(scratch, "home");
  const xdg = join(scratch, "xdg");
  const repoDir = join(scratch, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(xdg, { recursive: true });
  try {
    initTaskRepo(repoDir, task);
    const gnomonDir = join(repoDir, ".gnomon");
    mkdirSync(gnomonDir, { recursive: true });
    copyFileSync(TOOLS_TOML, join(gnomonDir, "tools.toml"));

    const digestLine = arm === "digest" ? "digest = true\n" : "";
    const steerLine = opts.steerRole ? `steer_role = "${opts.steerRole}"\n` : "";
    writeFileSync(
      join(gnomonDir, "config.toml"),
      `[endpoints.local]
url = "${opts.endpoint}"
kind = "openai"
api_key_env = "GNOMON_BENCH_KEY"
max_context_tokens = 6200
${steerLine}
[defaults]
edit_format = "str_replace"
approval = "never"
sandbox = "confined"
max_context_tokens = 6200
compaction = "summary"

[context]
reserve_output = 1024
${digestLine}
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
top_p = 0.9
max_steps = 22
max_steps_total = 44
max_tokens = 1024
tools = ["read", "edit", "bash"]
bash_allow = ['^python3\\s+-m\\s+unittest\\b']
bash_deny = ['\\bsed\\b', '\\bawk\\b', '[>|;&\`]', '\\$\\(']
description = "Audit shards and populate summary.py"
`,
      "utf-8"
    );

    writeFileSync(
      join(gnomonDir, "policy.toml"),
      `[approval]
gate = "never"

[sandbox]
level = "confined"
network = false
`,
      "utf-8"
    );

    const t0 = Date.now();
    const proc = spawnSync(
      process.execPath,
      [
        GNOMON_BIN,
        "task",
        "--role",
        "implement",
        "--trust",
        "--yes",
        "--json",
        "--deadline",
        String(opts.deadline),
        task.prompt,
      ],
      {
        cwd: repoDir,
        encoding: "utf-8",
        timeout: (opts.deadline + 30) * 1000,
        env: {
          ...process.env,
          HOME: home,
          XDG_DATA_HOME: xdg,
          GNOMON_BENCH_KEY: "local",
          NO_COLOR: "1",
          GNOMON_NO_UPDATE_CHECK: "1",
        },
      }
    );
    const wallS = Number(((Date.now() - t0) / 1000).toFixed(2));
    let rec = null;
    try { rec = JSON.parse(proc.stdout || "{}"); } catch {}

    const hidden = runHiddenTest(repoDir, task);
    const code = typeof rec?.code === "number" ? rec.code : proc.status ?? -1;
    const bucket = rec?.bucket || "apparatus_failure";
    const requests = rec?.volatile?.requests ?? 0;
    const valid = bucket === "apparatus_failure" || [10, 11, 12].includes(code) || requests < 1 ? 0 : 1;

    const trims = rec?.counters?.model_calls?.trims || { leg: 0, overflow: 0, dropped: 0 };
    const preCallTrims = Number(trims.pre_call || 0);
    const toolLog = rec?.tool_log || [];
    // Count how many times early hops (hop 0, 1, 2) were read (>3 means re-reads occurred)
    const earlySet = new Set(task.earlyFiles || []);
    const earlyReads = toolLog.filter((e) => {
      if (!e.startsWith("read ")) return false;
      const fname = e.slice(5).split(/\s+/)[0];
      return earlySet.has(fname);
    }).length;
    const earlyRereads = Math.max(0, earlyReads - 3);
    const totalReads = toolLog.filter((e) => e.startsWith("read ")).length;

    // Extract context_digests from TaskRecord / audit JSONL
    const digestObj = rec?.counters?.model_calls?.digest || rec?.counters?.digest || null;
    let contextDigests = Number(digestObj?.count || digestObj?.steps || rec?.counters?.context_digests || 0);
    let contextTrimsAudit = 0;
    try {
      const auditDir = join(repoDir, ".gnomon-audit");
      for (const f of readdirSync(auditDir).filter((x) => x.endsWith(".jsonl"))) {
        for (const line of readFileSync(join(auditDir, f), "utf-8").split("\n")) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.kind === "turn") {
            contextTrimsAudit = Math.max(contextTrimsAudit, Number(ev.context_trims || 0));
            const d = ev.counters?.model_calls?.digest || ev.context_digest;
            if (d) contextDigests = Math.max(contextDigests, Number(d.count || d.steps || 0));
          }
        }
      }
    } catch {}

    return {
      task: task.id,
      wave,
      arm,
      valid,
      solved: valid ? hidden.solved : 0,
      hidden_share: valid ? Number(hidden.share.toFixed(4)) : "",
      usd: 0,
      early_passed: hidden.early,
      late_passed: hidden.late,
      context_trims: Math.max(preCallTrims + (trims.overflow || 0) + (trims.leg || 0), contextTrimsAudit),
      context_dropped: trims.dropped || 0,
      context_digests: contextDigests,
      total_reads: totalReads,
      early_reads: earlyReads,
      early_rereads: earlyRereads,
      tool_steps: rec?.tool_steps ?? 0,
      wall_s: wallS,
      tokens_in: rec?.volatile?.tokens_in ?? 0,
      tokens_out: rec?.volatile?.tokens_out ?? 0,
      bucket,
      stop_reason: rec?.stop_reason || "apparatus",
      surface_hash: rec?.surface_hash || "",
      harness: rec?.harness || "",
      tool_log: toolLog,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const CSV_COLS = [
  "task", "wave", "arm", "valid", "solved", "hidden_share", "usd",
  "early_passed", "late_passed", "context_trims", "context_dropped", "context_digests",
  "total_reads", "early_reads", "early_rereads", "tool_steps", "wall_s",
  "tokens_in", "tokens_out", "bucket", "stop_reason", "surface_hash",
];
const esc = (v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));

function main() {
  const opts = parseArgs(process.argv);
  if (opts.verifyTasks) {
    for (const t of CONTEXT_TASKS) {
      const s = mkdtempSync(join(tmpdir(), `gnomon-ctx-v-${t.id}-`));
      try {
        const repo = join(s, "repo");
        initTaskRepo(repo, t);
        const h = runHiddenTest(repo, t);
        if (h.solved !== 0 || h.total !== 6) throw new Error(`${t.id} bad initial hidden: ${JSON.stringify(h)}`);
        console.log(`CTX TASK OK ${t.id}: initial=${h.passed}/${h.total}`);
      } finally { rmSync(s, { recursive: true, force: true }); }
    }
    return;
  }

  mkdirSync(opts.out, { recursive: true });
  const csvPath = join(opts.out, "cells.csv");
  const jsonlPath = join(opts.out, "cells.jsonl");
  const summaryPath = join(opts.out, "summary.json");
  writeFileSync(csvPath, CSV_COLS.join(",") + "\n", "utf-8");
  writeFileSync(jsonlPath, "", "utf-8");

  const arms = ["off", "digest"];
  const startedAt = new Date().toISOString();
  const rows = [];
  const tasks = opts.limitTasks > 0 ? CONTEXT_TASKS.slice(0, opts.limitTasks) : CONTEXT_TASKS;
  const total = tasks.length * opts.waves * arms.length;
  let done = 0;

  console.log(`[E-CONTEXT] tasks=${tasks.length} waves=${opts.waves} total=${total} model=${opts.model}`);
  for (let w = 1; w <= opts.waves; w++) {
    const waveId = `w${w}`;
    const ordered = w % 2 === 1 ? [arms[0], arms[1]] : [arms[1], arms[0]];
    for (const task of tasks) {
      for (const arm of ordered) {
        const row = runCell(task, waveId, arm, opts);
        rows.push(row);
        done += 1;
        appendFileSync(csvPath, CSV_COLS.map((c) => esc(row[c])).join(",") + "\n", "utf-8");
        appendFileSync(jsonlPath, JSON.stringify(row) + "\n", "utf-8");
        console.log(
          `[${done}/${total}] ${waveId} ${task.id} ${arm}: valid=${row.valid} solved=${row.solved} ` +
            `(early=${row.early_passed}/3 late=${row.late_passed}/3) trims=${row.context_trims} drop=${row.context_dropped} ` +
            `reread=${row.early_rereads} in=${row.tokens_in} ${row.wall_s}s`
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
      mean_hidden_share: valid.length ? Number((valid.reduce((a, r) => a + Number(r.hidden_share || 0), 0) / valid.length).toFixed(4)) : 0,
      early_recall_rate: valid.length ? Number((sum("early_passed") / (valid.length * 3)).toFixed(4)) : 0,
      late_recall_rate: valid.length ? Number((sum("late_passed") / (valid.length * 3)).toFixed(4)) : 0,
      cells_with_trims: valid.filter((r) => r.context_trims > 0).length,
      mean_trims: valid.length ? Number((sum("context_trims") / valid.length).toFixed(2)) : 0,
      mean_dropped: valid.length ? Number((sum("context_dropped") / valid.length).toFixed(2)) : 0,
      total_early_rereads: sum("early_rereads"),
      cells_with_early_reread: valid.filter((r) => r.early_rereads > 0).length,
      tokens_in_total: sum("tokens_in"),
      tokens_out_total: sum("tokens_out"),
      mean_tokens_in: valid.length ? Math.round(sum("tokens_in") / valid.length) : 0,
      mean_tokens_out: valid.length ? Math.round(sum("tokens_out") / valid.length) : 0,
      mean_wall_s: valid.length ? Number((sum("wall_s") / valid.length).toFixed(2)) : 0,
      mean_tool_steps: valid.length ? Number((sum("tool_steps") / valid.length).toFixed(2)) : 0,
      surface_hashes: [...new Set(valid.map((r) => r.surface_hash).filter(Boolean))],
    };
  }
  const summary = {
    suite: "context",
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    model: opts.model,
    endpoint: opts.endpoint,
    harness: rows.find((r) => r.harness)?.harness || "",
    waves: opts.waves,
    tasks: CONTEXT_TASKS.map((t) => t.id),
    arms: byArm,
  };
  writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + "\n", "utf-8");
  console.log("\n=== E-CONTEXT SUMMARY ===");
  console.log(JSON.stringify(byArm, null, 2));
}

main();
