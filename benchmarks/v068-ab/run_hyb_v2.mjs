#!/usr/bin/env node
/**
 * E-HYB-V2 — Paired A/B evaluation of fixed hybrid escalation (PR #336:
 * re-check [verify] before verify_failed escalation + carry="handover" +
 * steer_role="user") against local-only L1 on the 8 E-PARALLEL tasks.
 *
 * Surface parity: config.toml, policy.toml (including [verify]), and tools.toml
 * are byte-identical across L1 and HYB. Only roles.toml adds
 * [roles.implement.escalate] on HYB.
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
import { PARALLEL_TASKS } from "./tasks_parallel.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");
const DEFAULT_GNOMON_BIN = join(REPO_ROOT, "packages", "gnomon-cli", "gnomon.js");
const TOOLS_TOML = join(REPO_ROOT, ".gnomon", "tools.toml");
const ANALYZE_PY = join(REPO_ROOT, "benchmarks", "kit", "analyze_paired.py");
const VALIDATE_PY = join(REPO_ROOT, "benchmarks", "kit", "validate_reporting.py");

function parseArgs(argv) {
  const opts = {
    localUrl: "http://127.0.0.1:18080/v1/chat/completions",
    localModel: "qwen3.6-35b",
    rescueUrl: "http://127.0.0.1:18082/v1/chat/completions",
    rescueModel: "Qwen4-35B-A3B",
    rescueEffort: "none",
    rescueKeyEnv: "GNOMON_BENCH_KEY",
    gnomonBin: DEFAULT_GNOMON_BIN,
    waves: 2,
    deadline: 150,
    out: resolve(REPO_ROOT, "benchmarks", "results", "v069-hyb-v2", "run-2026-12-11"),
    resume: false,
    smoke: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--local-url") opts.localUrl = argv[++i];
    else if (a === "--local-model") opts.localModel = argv[++i];
    else if (a === "--rescue-url") opts.rescueUrl = argv[++i];
    else if (a === "--rescue-model") opts.rescueModel = argv[++i];
    else if (a === "--rescue-effort") opts.rescueEffort = argv[++i];
    else if (a === "--rescue-key-env") opts.rescueKeyEnv = argv[++i];
    else if (a === "--gnomon-bin") opts.gnomonBin = resolve(argv[++i]);
    else if (a === "--waves") opts.waves = Number(argv[++i]);
    else if (a === "--deadline") opts.deadline = Number(argv[++i]);
    else if (a === "--out") opts.out = resolve(argv[++i]);
    else if (a === "--resume") opts.resume = true;
    else if (a === "--smoke") opts.smoke = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  if (opts.smoke) opts.waves = 1;
  return opts;
}

function cleanEnv(home, xdg, keyEnvs = []) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLAUDE|OPENCODE|CURSOR|CODEX|GNOMON_DIR|GNOMON_SESSION)/i.test(k)) continue;
    env[k] = v;
  }
  env.HOME = home;
  env.XDG_DATA_HOME = xdg;
  env.XDG_CONFIG_HOME = xdg;
  env.GNOMON_BENCH_KEY = process.env.GNOMON_BENCH_KEY || "local-bench-key";
  for (const ke of keyEnvs) {
    if (ke && !env[ke]) env[ke] = "local-bench-key";
  }
  return env;
}

function strongCheckCmdFor(task) {
  const b64 = Buffer.from(task.hiddenTest.content, "utf-8").toString("base64");
  if (task.lang === "node") {
    return `node -e "import('node:fs').then(async fs=>{const p='.__ci_chk__.mjs';fs.writeFileSync(p,Buffer.from('${b64}','base64'));try{await import('./'+p);}finally{fs.rmSync(p,{force:true});}})"`;
  }
  return `python3 -c "import base64; exec(base64.b64decode('${b64}').decode())"`;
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

function initRepoWithSurface(repoDir, task, arm, opts) {
  mkdirSync(repoDir, { recursive: true });
  for (const [rel, content] of Object.entries(task.files)) {
    const full = join(repoDir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf-8");
  }
  const gnomonDir = join(repoDir, ".gnomon");
  mkdirSync(gnomonDir, { recursive: true });
  copyFileSync(TOOLS_TOML, join(gnomonDir, "tools.toml"));

  const effortLine = opts.rescueEffort ? `reasoning_effort = "${opts.rescueEffort}"\n` : "";
  writeFileSync(
    join(gnomonDir, "config.toml"),
    `[endpoints.local]
url = "${opts.localUrl}"
kind = "openai"
api_key_env = "GNOMON_BENCH_KEY"

[endpoints.rescue]
url = "${opts.rescueUrl}"
kind = "openai"
api_key_env = "${opts.rescueKeyEnv}"
${effortLine}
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

  const escalateBlock =
    arm === "HYB"
      ? `
[roles.implement.escalate]
model = "${opts.rescueModel}"
endpoint = "rescue"
carry = "handover"
on = ["verify_failed", "stall", "step_wall", "stuck", "deadline_share"]
deadline_share = 0.45
max_steps = 20
`
      : "";

  writeFileSync(
    join(gnomonDir, "roles.toml"),
    `[roles.implement]
model = "${opts.localModel}"
endpoint = "local"
temperature = 0.4
top_p = 0.95
max_steps = 18
max_steps_total = 40
max_tokens = 2560
tools = ["read", "edit", "write", "grep", "glob", "bash"]
description = "Implement code fixes"
${escalateBlock}`,
    "utf-8"
  );

  writeFileSync(
    join(gnomonDir, "policy.toml"),
    `[approval]
gate = "never"

[sandbox]
level = "confined"
network = false

[verify]
command = ${JSON.stringify(strongCheckCmdFor(task))}
after = "change"
max_rounds = 1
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

function runHiddenTest(repoDir, task) {
  const p = join(repoDir, task.hiddenTest.filename);
  writeFileSync(p, task.hiddenTest.content, "utf-8");
  try {
    const [cmd, ...args] = task.hiddenTest.cmd;
    const r = spawnSync(cmd, args, { cwd: repoDir, encoding: "utf-8", timeout: 25_000 });
    const out = `${r.stdout || ""}\n${r.stderr || ""}`;
    const m = /PASS=(\d+)\/(\d+)/.exec(out);
    if (!m) return { solved: r.status === 0 ? 1 : 0, hidden_share: r.status === 0 ? 1 : 0 };
    const passed = Number(m[1]), total = Number(m[2]);
    return {
      solved: passed === total && r.status === 0 ? 1 : 0,
      hidden_share: total ? Number((passed / total).toFixed(4)) : 0,
    };
  } finally {
    rmSync(p, { force: true });
  }
}

function runCell(task, waveId, arm, opts) {
  const scratch = mkdtempSync(join(tmpdir(), `gnomon-hybv2-${task.id}-${arm}-`));
  const home = join(scratch, "home");
  const xdg = join(scratch, "xdg");
  const repoDir = join(scratch, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(xdg, { recursive: true });

  const t0 = Date.now();
  try {
    initRepoWithSurface(repoDir, task, arm, opts);
    const env = cleanEnv(home, xdg, [opts.rescueKeyEnv]);
    const r = spawnSync(
      process.execPath,
      [opts.gnomonBin, "task", "--json", "--trust", "--deadline", String(opts.deadline), task.prompt],
      { cwd: repoDir, env, encoding: "utf-8", timeout: (opts.deadline + 60) * 1000 }
    );
    const wallS = Number(((Date.now() - t0) / 1000).toFixed(2));
    const rec = parseJsonStdout(r.stdout);
    const valid = rec !== null && (r.status === 0 || r.status === 1 || r.status === 2) ? 1 : 0;
    const ev = runHiddenTest(repoDir, task);
    const esc = rec?.escalation || null;
    return {
      task: task.id,
      wave: waveId,
      arm,
      valid,
      solved: valid ? ev.solved : 0,
      hidden_share: valid ? ev.hidden_share : 0,
      escalated: esc ? 1 : 0,
      esc_trigger: esc?.trigger || "",
      esc_carried: esc?.carried || "",
      esc_final_model: esc?.final_model || "",
      verify: rec?.verify || "",
      wall_s: wallS,
      exit_code: r.status ?? -1,
      stop_reason: rec?.stop_reason || "",
      steps: rec?.tool_steps ?? 0,
      tokens_in: rec?.volatile?.tokens_in ?? 0,
      tokens_out: rec?.volatile?.tokens_out ?? 0,
      surface_hash: rec?.surface_hash || "",
      harness: rec?.harness || "gnomon",
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const CSV_COLS = [
  "task",
  "wave",
  "arm",
  "valid",
  "solved",
  "hidden_share",
  "escalated",
  "esc_trigger",
  "esc_carried",
  "esc_final_model",
  "verify",
  "wall_s",
  "exit_code",
  "stop_reason",
  "steps",
  "tokens_in",
  "tokens_out",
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
  mkdirSync(opts.out, { recursive: true });
  const startedAt = new Date().toISOString();
  const tasks = opts.smoke ? PARALLEL_TASKS.slice(0, 2) : PARALLEL_TASKS;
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
    const arms = w % 2 === 1 ? ["L1", "HYB"] : ["HYB", "L1"];
    for (const task of tasks) {
      for (const arm of arms) plan.push({ task, waveId, arm });
    }
  }

  console.log(`[E-HYB-V2] tasks=${tasks.length} waves=${opts.waves} planned=${plan.length} local=${opts.localModel} rescue=${opts.rescueModel}`);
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
      `[${idx}/${plan.length}] ${row.wave} ${row.task} ${row.arm}: valid=${row.valid} solved=${row.solved} share=${row.hidden_share} esc=${row.escalated}(${row.esc_trigger}) verify=${row.verify} wall=${row.wall_s}s`
    );
  }

  const byArm = {};
  for (const arm of ["L1", "HYB"]) {
    const all = rows.filter((r) => r.arm === arm);
    const valid = all.filter((r) => r.valid === 1);
    const solves = valid.reduce((a, r) => a + r.solved, 0);
    const escRows = valid.filter((r) => r.escalated === 1);
    const escSolved = escRows.reduce((a, r) => a + r.solved, 0);
    byArm[arm] = {
      cells: all.length,
      valid: valid.length,
      apparatus_failures: all.length - valid.length,
      solves,
      solve_rate: valid.length ? Number((solves / valid.length).toFixed(4)) : 0,
      mean_share: valid.length ? Number((valid.reduce((a, r) => a + r.hidden_share, 0) / valid.length).toFixed(4)) : 0,
      escalated: escRows.length,
      escalated_solved: escSolved,
      triggers: escRows.reduce((acc, r) => {
        acc[r.esc_trigger] = (acc[r.esc_trigger] || 0) + 1;
        return acc;
      }, {}),
      median_wall_s: Number(median(valid.map((r) => r.wall_s)).toFixed(2)),
      tokens_in_total: valid.reduce((a, r) => a + r.tokens_in, 0),
      tokens_out_total: valid.reduce((a, r) => a + r.tokens_out, 0),
    };
  }

  let paired = null;
  const pairedPath = join(opts.out, "paired_analysis.json");
  if (existsSync(ANALYZE_PY)) {
    const ar = spawnSync("python3", [ANALYZE_PY, csvPath, "--baseline", "L1", "--seed", "20261211", "--json", pairedPath], {
      cwd: REPO_ROOT,
      encoding: "utf-8",
    });
    if (ar.status === 0 && existsSync(pairedPath)) {
      paired = JSON.parse(readFileSync(pairedPath, "utf-8"));
    }
  }

  const summary = {
    suite: "v069-hyb-v2",
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    local_model: opts.localModel,
    rescue_model: opts.rescueModel,
    waves: opts.waves,
    arms: byArm,
    paired_analysis: paired,
  };
  writeFileSync(join(opts.out, "summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf-8");

  const passCount = rows.filter((r) => r.valid === 1 && r.solved === 1).length;
  const failCount = rows.filter((r) => r.valid === 1 && r.solved === 0 && r.stop_reason !== "deadline").length;
  const timeoutCount = rows.filter((r) => r.valid === 1 && r.solved === 0 && r.stop_reason === "deadline").length;
  const appFailCount = rows.filter((r) => r.valid === 0).length;
  const hashes = [...new Set(rows.map((r) => r.surface_hash).filter(Boolean))];

  const gbsDoc = {
    spec: "GBS-REPORTING/0.2",
    level: "harness",
    result_type: "comparison",
    preregistration: "benchmarks/results/v069-hyb-v2/PRE-REGISTRATION.md",
    harness: rows.find((r) => r.harness)?.harness || "gnomon/0.6.9",
    harness_config_hash: hashes.join(",") || "unhashed",
    models: {
      L1: { model: opts.localModel, endpoint: opts.localUrl },
      HYB: { local: opts.localModel, rescue: opts.rescueModel, rescue_effort: opts.rescueEffort || "provider" },
    },
    hardware: { host_os: `${platform()}/${arch()}`, cpus: cpus().length, ram_gb: Math.round(totalmem() / 1024 ** 3) },
    apparatus: { runner: "benchmarks/v068-ab/run_hyb_v2.mjs", tasks: tasks.length, waves: opts.waves, deadline_s: opts.deadline },
    n: { trials_planned: plan.length, waves: opts.waves, arms: 2 },
    validity: { pass: passCount, fail: failCount, timeout: timeoutCount, apparatus_failure: appFailCount, excluded: 0 },
    mde: { method: "paired_permutation", seed: 20261211 },
    resolution: "n/a (comparison result)",
    primary: { metric: "solve_rate", by_arm: byArm, paired_analysis: paired || "see paired_analysis.json" },
    profile: "n/a (comparison result)",
    reliability: { escalation_summary: byArm.HYB },
    cost: { local_spend_usd: 0, note: "two-tier local hybrid (GX10 -> RTX 5090 Basalt)" },
    telemetry: {
      tokens_in: { L1: byArm.L1.tokens_in_total, HYB: byArm.HYB.tokens_in_total },
      tokens_out: { L1: byArm.L1.tokens_out_total, HYB: byArm.HYB.tokens_out_total },
    },
    latency: { median_wall_s: { L1: byArm.L1.median_wall_s, HYB: byArm.HYB.median_wall_s } },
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
  console.log("\n=== E-HYB-V2 SUMMARY ===");
  console.log(JSON.stringify(byArm, null, 2));
}

main();
