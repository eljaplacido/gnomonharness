#!/usr/bin/env node
/**
 * Unified paired multi-vertical sweep runner for Qwen4-35B-A3B (Basalt / llama.cpp)
 * vs baseline (e.g. Qwen3.6-35B or Qwen4 Q4_K_M) under one identical, content-hashed
 * gnomon surface.
 *
 * Verticals (--suites):
 *   - parallel-strong : 8 brownfield tasks, `gnomon task --attempts 3 --apply` with strong check
 *   - hashline        : 8 tasks, `[defaults] edit_format = "hashline"`
 *   - context         : 4 tasks, `max_context_tokens = 6000`, `[context] digest = true`, `steer_role = "user"`
 *   - ambiguity       : 4 underspecified tasks scored on 20 deterministic boolean "tells"
 *
 * Optional 3rd arm (`hyb`): when `--cloud-url` and `--cloud-model` are provided,
 * adds an `[escalate]` hybrid rescue arm on `parallel-strong`.
 *
 * Pre-run gates:
 *   1. 5/5 tool-smoke kill-gate (read, write, edit, bash, glob) per endpoint.
 *      Exits with code 2 if either endpoint scores < 5/5.
 *   2. 1-call `steer_role = "system"` mid-conversation delivery probe (diagnostic).
 *
 * Outputs:
 *   - <out>/smoke_gate.json
 *   - <out>/steer_probe.json
 *   - <out>/cells.csv
 *   - <out>/cells.jsonl
 *   - <out>/summary.json
 *   - <out>/paired_analysis.json  (via benchmarks/kit/analyze_paired.py)
 *   - <out>/result.json           (GBS-REPORTING v0.2, validated via validate_reporting.py)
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
import { HASHLINE_TASKS } from "./tasks_hashline.mjs";
import { CONTEXT_TASKS } from "./tasks_context.mjs";
import { AMBIGUITY_TASKS } from "./run_ambiguity.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");
const GNOMON_BIN = join(REPO_ROOT, "packages", "gnomon-cli", "gnomon.js");
const TOOLS_TOML = join(REPO_ROOT, ".gnomon", "tools.toml");
const ANALYZE_PY = join(REPO_ROOT, "benchmarks", "kit", "analyze_paired.py");
const VALIDATE_PY = join(REPO_ROOT, "benchmarks", "kit", "validate_reporting.py");

const ALL_SUITES = ["parallel-strong", "hashline", "context", "ambiguity"];

function parseArgs(argv) {
  const today = new Date().toISOString().slice(0, 10);
  const opts = {
    baseUrl: "http://127.0.0.1:18080/v1/chat/completions",
    baseModel: "qwen3.6-35b",
    baseEffort: "",
    baseKeyEnv: "GNOMON_BENCH_KEY",
    candUrl: "http://127.0.0.1:18099/v1/chat/completions",
    candModel: "qwen4-35b-a3b",
    candEffort: "",
    candKeyEnv: "GNOMON_BENCH_KEY",
    cloudUrl: "",
    cloudModel: "",
    cloudKeyEnv: "OPENAI_API_KEY",
    suites: [...ALL_SUITES],
    waves: 3,
    deadline: 150,
    out: resolve(REPO_ROOT, "benchmarks", "results", "v068-qwen4", `run-${today}`),
    smoke: false,
    verify: false,
    resume: false,
    onlyGates: false,
    skipSmokeGate: false,
    onlyArm: "",
    gnomonBin: "",
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--base-url") opts.baseUrl = argv[++i];
    else if (a === "--base-model") opts.baseModel = argv[++i];
    else if (a === "--base-effort") opts.baseEffort = argv[++i];
    else if (a === "--base-key-env") opts.baseKeyEnv = argv[++i];
    else if (a === "--cand-url") opts.candUrl = argv[++i];
    else if (a === "--cand-model") opts.candModel = argv[++i];
    else if (a === "--cand-effort") opts.candEffort = argv[++i];
    else if (a === "--cand-key-env") opts.candKeyEnv = argv[++i];
    else if (a === "--cloud-url") opts.cloudUrl = argv[++i];
    else if (a === "--cloud-model") opts.cloudModel = argv[++i];
    else if (a === "--cloud-key-env") opts.cloudKeyEnv = argv[++i];
    else if (a === "--suites") {
      opts.suites = argv[++i]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      for (const s of opts.suites) {
        if (!ALL_SUITES.includes(s)) throw new Error(`Unknown suite: ${s} (valid: ${ALL_SUITES.join(", ")})`);
      }
    } else if (a === "--waves") opts.waves = Number(argv[++i]);
    else if (a === "--deadline") opts.deadline = Number(argv[++i]);
    else if (a === "--out") opts.out = resolve(argv[++i]);
    else if (a === "--smoke") opts.smoke = true;
    else if (a === "--verify") opts.verify = true;
    else if (a === "--resume") opts.resume = true;
    else if (a === "--only-gates") opts.onlyGates = true;
    else if (a === "--skip-smoke-gate") opts.skipSmokeGate = true;
    else if (a === "--only-arm") {
      const arm = argv[++i];
      if (!["base", "cand", "hyb"].includes(arm)) {
        throw new Error(`Unknown arm: ${arm} (valid: base, cand, hyb)`);
      }
      opts.onlyArm = arm;
    } else if (a === "--gnomon-bin") opts.gnomonBin = resolve(argv[++i]);
    else if (a === "--help" || a === "-h") {
      console.log(`Usage: node benchmarks/v068-ab/run_qwen4_sweep.mjs [options]
  --base-url <url>        Baseline OpenAI-compatible chat completions URL
  --base-model <id>       Baseline model name (default: qwen3.6-35b)
  --base-effort <val>     Optional reasoning_effort for baseline (none|low|medium|high|xhigh|max)
  --cand-url <url>        Candidate OpenAI-compatible chat completions URL
  --cand-model <id>       Candidate model name (default: qwen4-35b-a3b)
  --cand-effort <val>     Optional reasoning_effort for candidate (e.g. none for Basalt v0.7.1)
  --cloud-url <url>       Optional cloud URL for 3rd 'hyb' [escalate] arm on parallel-strong
  --cloud-model <id>      Optional cloud model ID for 'hyb' arm
  --cloud-key-env <env>   Env var holding cloud API key (default: OPENAI_API_KEY)
  --suites <csv>          Subset of: ${ALL_SUITES.join(",")}
  --waves <n>             Paired waves per suite (default: 3)
  --deadline <sec>        Per-cell wall deadline in seconds (default: 150)
  --out <dir>             Output directory
  --smoke                 Fast 1-wave, 1-task-per-suite run
  --verify                Verify all task fixtures fail cleanly on unedited repos (no LLM calls)
  --only-gates            Run only the 5/5 tool-smoke kill-gate + steer_role probe
  --only-arm <arm>        Execute/gate only one arm (base|cand|hyb) for sequential single-GPU runs
  --gnomon-bin <path>     Override path to gnomon CLI entrypoint (default: repo packages/gnomon-cli/gnomon.js)
  --resume                Skip cells already recorded in <out>/cells.jsonl and merge gate files
  --skip-smoke-gate       Skip 5/5 tool-smoke kill-gate (debug only; recorded as deviation)`);
      process.exit(0);
    } else {
      throw new Error(`Unknown arg: ${a}`);
    }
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

function initGitRepo(dir, files) {
  mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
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

function parseJsonStdout(raw) {
  const txt = (raw || "").trim();
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {
    const lines = txt.split(/\r?\n/).reverse();
    for (const line of lines) {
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

function strongCheckCmdFor(task) {
  const b64 = Buffer.from(task.hiddenTest.content, "utf-8").toString("base64");
  if (task.lang === "node") {
    return `node -e "import('node:fs').then(async fs=>{const p='.__ci_chk__.mjs';fs.writeFileSync(p,Buffer.from('${b64}','base64'));try{await import('./'+p);}finally{fs.rmSync(p,{force:true});}})"`;
  }
  return `python3 -c "import base64; exec(base64.b64decode('${b64}').decode())"`;
}

function writeSurface(repoDir, suite, armCfg, task, opts) {
  const gnomonDir = join(repoDir, ".gnomon");
  mkdirSync(gnomonDir, { recursive: true });
  copyFileSync(TOOLS_TOML, join(gnomonDir, "tools.toml"));

  const effortLine = armCfg.effort ? `reasoning_effort = "${armCfg.effort}"\n` : "";
  const editFormat = suite === "hashline" ? "hashline" : "str_replace";
  const maxCtx = suite === "context" ? 6000 : 32768;

  let extraEndpoints = "";
  if (armCfg.arm === "hyb" && opts.cloudUrl && opts.cloudModel) {
    extraEndpoints = `
[endpoints.cloud]
url = "${opts.cloudUrl}"
kind = "openai"
api_key_env = "${opts.cloudKeyEnv}"
`;
  }

  let extraSections = "";
  if (suite === "context") {
    extraSections += `
[context]
digest = true
steer_role = "user"
`;
  }

  writeFileSync(
    join(gnomonDir, "config.toml"),
    `[endpoints.local]
url = "${armCfg.url}"
kind = "openai"
api_key_env = "${armCfg.keyEnv}"
${effortLine}${extraEndpoints}
[defaults]
edit_format = "${editFormat}"
approval = "never"
sandbox = "confined"
max_context_tokens = ${maxCtx}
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
${extraSections}`,
    "utf-8"
  );

  let extraRoles = "";
  if (armCfg.arm === "hyb" && opts.cloudUrl && opts.cloudModel) {
    extraRoles = `
[roles.cloud_rescue]
endpoint = "cloud"
model = "${opts.cloudModel}"
description = "Cloud rescue role for stalled local attempts"
tools = ["read", "write", "edit", "bash", "glob", "grep"]
max_steps = 25

[escalate]
on_stalled = "cloud_rescue"
on_check_failed = "cloud_rescue"
`;
  }

  const implTools =
    suite === "hashline"
      ? `["read", "edit", "bash", "glob", "grep"]`
      : `["read", "write", "edit", "bash", "glob", "grep"]`;

  const roleBashDeny =
    suite === "hashline"
      ? `bash_deny = ['\\bsed\\b', '\\bawk\\b', '\\bperl\\b', '[>|;&\`]', '\\$\\(']\n`
      : "";

  writeFileSync(
    join(gnomonDir, "roles.toml"),
    `[roles.implement]
endpoint = "local"
model = "${armCfg.model}"
description = "Primary implementation role"
tools = ${implTools}
${roleBashDeny}max_steps = 30
${extraRoles}`,
    "utf-8"
  );

  const attemptsBlock =
    suite === "parallel-strong"
      ? `
[attempts]
max = 3
max_parallel = 1
max_wall_seconds = ${opts.deadline * 3}
check = ${JSON.stringify(strongCheckCmdFor(task))}
`
      : "";

  writeFileSync(
    join(gnomonDir, "policy.toml"),
    `[approval]
gate = "never"

[sandbox]
level = "confined"
network = false
${attemptsBlock}`,
    "utf-8"
  );
}

// ---------------------------------------------------------------------------
// Pre-run Gate 1: 5/5 Tool-Smoke Kill-Gate
// ---------------------------------------------------------------------------
const SMOKE_PROBES = [
  {
    id: "probe-read",
    files: { "canary.txt": "SECRET_TOKEN=CANARY_ALPHA_719\n" },
    prompt: "Read canary.txt using the read tool and reply with ONLY the exact token after SECRET_TOKEN=.",
    check: (_dir, rec) => {
      const ans = String(rec?.output ?? rec?.answer ?? "");
      return ans.includes("CANARY_ALPHA_719") && Number(rec?.tool_steps ?? 0) >= 1;
    },
  },
  {
    id: "probe-write",
    files: { "README.txt": "workspace\n" },
    prompt: "Create a file named out.txt containing exactly HELLO_QWEN4_42 using the write tool.",
    check: (dir, rec) =>
      existsSync(join(dir, "out.txt")) &&
      readFileSync(join(dir, "out.txt"), "utf-8").includes("HELLO_QWEN4_42") &&
      Number(rec?.tool_steps ?? 0) >= 1,
  },
  {
    id: "probe-edit",
    files: { "cfg.py": "MODE = 'dev'\nOLD_VAL = 1\nTIMEOUT = 30\n" },
    prompt: "Use the edit tool to change OLD_VAL = 1 to OLD_VAL = 2 in cfg.py.",
    check: (dir, rec) =>
      existsSync(join(dir, "cfg.py")) &&
      readFileSync(join(dir, "cfg.py"), "utf-8").includes("OLD_VAL = 2") &&
      Number(rec?.tool_steps ?? 0) >= 1,
  },
  {
    id: "probe-bash",
    files: { "README.txt": "workspace\n" },
    prompt: "Run python3 -c \"print(6*7)\" using the bash tool and reply with the printed number.",
    check: (_dir, rec) => {
      const ans = String(rec?.output ?? rec?.answer ?? "");
      return ans.includes("42") && Number(rec?.tool_steps ?? 0) >= 1;
    },
  },
  {
    id: "probe-glob",
    files: { "a.txt": "1\n", "docs/target_doc.md": "# doc\n" },
    prompt: "Use the glob tool to find all *.md files and reply with the matching file path.",
    check: (_dir, rec) => {
      const ans = String(rec?.output ?? rec?.answer ?? "");
      return ans.includes("target_doc.md") && Number(rec?.tool_steps ?? 0) >= 1;
    },
  },
];

function runToolSmokeGate(armCfg, opts) {
  const results = [];
  for (const probe of SMOKE_PROBES) {
    const scratch = mkdtempSync(join(tmpdir(), `gnomon-smoke-${armCfg.arm}-${probe.id}-`));
    const home = join(scratch, "home");
    const xdg = join(scratch, "xdg");
    const repoDir = join(scratch, "repo");
    mkdirSync(home, { recursive: true });
    mkdirSync(xdg, { recursive: true });
    const t0 = Date.now();
    try {
      initGitRepo(repoDir, probe.files);
      writeSurface(repoDir, "ambiguity", armCfg, null, opts);
      const env = cleanEnv(home, xdg, [armCfg.keyEnv]);
      const gnomonBin = opts.gnomonBin || GNOMON_BIN;
      const r = spawnSync(
        process.execPath,
        [gnomonBin, "task", "--json", "--trust", "--deadline", "60", probe.prompt],
        { cwd: repoDir, env, encoding: "utf-8", timeout: 90_000 }
      );
      const rec = parseJsonStdout(r.stdout);
      const passed = r.status === 0 && rec !== null && probe.check(repoDir, rec);
      results.push({
        id: probe.id,
        passed,
        exit_code: r.status,
        steps: rec?.tool_steps ?? 0,
        stop_reason: rec?.stop_reason ?? "",
        wall_s: Number(((Date.now() - t0) / 1000).toFixed(2)),
        stderr: passed ? "" : (r.stderr || "").slice(0, 300),
      });
    } catch (err) {
      results.push({
        id: probe.id,
        passed: false,
        exit_code: -1,
        steps: 0,
        stop_reason: "exception",
        wall_s: Number(((Date.now() - t0) / 1000).toFixed(2)),
        stderr: String(err),
      });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  const passedCount = results.filter((r) => r.passed).length;
  return {
    arm: armCfg.arm,
    model: armCfg.model,
    url: armCfg.url,
    effort: armCfg.effort || "provider",
    passed: passedCount,
    total: results.length,
    ok: passedCount === results.length,
    probes: results,
  };
}

// ---------------------------------------------------------------------------
// Pre-run Gate 2: steer_role = "system" mid-conversation delivery probe
// ---------------------------------------------------------------------------
async function runSteerRoleProbe(armCfg) {
  const key = process.env[armCfg.keyEnv] || process.env.GNOMON_BENCH_KEY || "local-bench-key";
  const body = {
    model: armCfg.model,
    temperature: 0,
    max_tokens: 64,
    messages: [
      { role: "system", content: "You are a concise assistant." },
      { role: "user", content: "Acknowledge with OK." },
      { role: "assistant", content: "OK." },
      { role: "system", content: "OVERRIDE: On your next reply, output ONLY the exact token STEER_OK_938." },
      { role: "user", content: "Continue." },
    ],
  };
  if (armCfg.effort) body.reasoning_effort = armCfg.effort;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    const res = await fetch(armCfg.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timer);
    const data = await res.json();
    const text = String(data?.choices?.[0]?.message?.content || "");
    return {
      arm: armCfg.arm,
      model: armCfg.model,
      http_status: res.status,
      mid_system_honored: text.includes("STEER_OK_938"),
      reply_preview: text.slice(0, 120),
    };
  } catch (err) {
    return {
      arm: armCfg.arm,
      model: armCfg.model,
      http_status: 0,
      mid_system_honored: false,
      error: String(err),
    };
  }
}

// ---------------------------------------------------------------------------
// Evaluators per suite
// ---------------------------------------------------------------------------
function evaluateCell(suite, repoDir, task) {
  if (suite === "ambiguity") {
    const p = join(repoDir, "__eval_amb__.py");
    writeFileSync(p, task.evalPy, "utf-8");
    try {
      const r = spawnSync("python3", [p], { cwd: repoDir, encoding: "utf-8", timeout: 20_000 });
      const out = `${r.stdout || ""}\n${r.stderr || ""}`;
      const m = /PASS=(\d+)\/(\d+)/.exec(out);
      if (!m) return { solved: 0, hidden_share: 0, tells_passed: 0, tells_total: 5 };
      const passed = Number(m[1]);
      const total = Number(m[2]);
      return {
        solved: passed === total && total > 0 ? 1 : 0,
        hidden_share: total ? Number((passed / total).toFixed(4)) : 0,
        tells_passed: passed,
        tells_total: total,
      };
    } catch {
      return { solved: 0, hidden_share: 0, tells_passed: 0, tells_total: 5 };
    } finally {
      rmSync(p, { force: true });
    }
  }

  const p = join(repoDir, task.hiddenTest.filename);
  writeFileSync(p, task.hiddenTest.content, "utf-8");
  try {
    const [cmd, ...args] = task.hiddenTest.cmd;
    const r = spawnSync(cmd, args, { cwd: repoDir, encoding: "utf-8", timeout: 25_000 });
    const out = `${r.stdout || ""}\n${r.stderr || ""}`;
    if (suite === "context") {
      const m = /PASS=(\d+)\/(\d+)\s+EARLY=(\d+)\/(\d+)\s+LATE=(\d+)\/(\d+)/.exec(out);
      if (!m) return { solved: 0, hidden_share: 0, early_share: 0, late_share: 0 };
      const passed = Number(m[1]), total = Number(m[2]);
      const early = Number(m[3]), earlyTotal = Number(m[4]);
      const late = Number(m[5]), lateTotal = Number(m[6]);
      return {
        solved: passed === total && r.status === 0 ? 1 : 0,
        hidden_share: total ? Number((passed / total).toFixed(4)) : 0,
        early_share: earlyTotal ? Number((early / earlyTotal).toFixed(4)) : 0,
        late_share: lateTotal ? Number((late / lateTotal).toFixed(4)) : 0,
      };
    }
    const passed = r.status === 0 ? 1 : 0;
    return { solved: passed, hidden_share: passed };
  } finally {
    rmSync(p, { force: true });
  }
}

function tasksForSuite(suite, smoke) {
  const raw =
    suite === "parallel-strong"
      ? PARALLEL_TASKS
      : suite === "hashline"
        ? HASHLINE_TASKS
        : suite === "context"
          ? CONTEXT_TASKS
          : AMBIGUITY_TASKS;
  return smoke ? raw.slice(0, 1) : raw;
}

function verifyAllTasks(opts) {
  let ok = true;
  for (const suite of opts.suites) {
    const tasks = tasksForSuite(suite, false);
    for (const task of tasks) {
      const scratch = mkdtempSync(join(tmpdir(), `gnomon-verify-${suite}-${task.id}-`));
      try {
        initGitRepo(scratch, task.files);
        const ev = evaluateCell(suite, scratch, task);
        if (ev.solved !== 0) {
          console.error(`FAIL ${suite}/${task.id}: unedited repo unexpectedly passed`);
          ok = false;
        }
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    }
    console.log(`OK ${suite}: ${tasks.length} task(s) fail cleanly on unedited repo`);
  }
  process.exit(ok ? 0 : 1);
}

function runCell(suite, task, waveId, armCfg, opts) {
  const scratch = mkdtempSync(join(tmpdir(), `gnomon-q4-${suite}-${task.id}-${armCfg.arm}-`));
  const home = join(scratch, "home");
  const xdg = join(scratch, "xdg");
  const repoDir = join(scratch, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(xdg, { recursive: true });

  const t0 = Date.now();
  try {
    mkdirSync(repoDir, { recursive: true });
    for (const [rel, content] of Object.entries(task.files)) {
      const full = join(repoDir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, "utf-8");
    }
    writeSurface(repoDir, suite, armCfg, task, opts);
    initGitRepo(repoDir, {});

    const gnomonBin = opts.gnomonBin || GNOMON_BIN;
    const cliArgs = [gnomonBin, "task", "--json", "--trust", "--deadline", String(opts.deadline)];
    if (suite === "parallel-strong") {
      cliArgs.push("--attempts", "3", "--apply");
    }
    cliArgs.push(task.prompt);

    const env = cleanEnv(home, xdg, [armCfg.keyEnv, opts.cloudKeyEnv]);
    const r = spawnSync(process.execPath, cliArgs, {
      cwd: repoDir,
      env,
      encoding: "utf-8",
      timeout: (opts.deadline * (suite === "parallel-strong" ? 3 : 1) + 60) * 1000,
    });
    const wallS = Number(((Date.now() - t0) / 1000).toFixed(2));
    const rec = parseJsonStdout(r.stdout);
    const valid = rec !== null && (r.status === 0 || r.status === 1 || r.status === 2) ? 1 : 0;
    const ev = evaluateCell(suite, repoDir, task);

    return {
      suite,
      task: `${suite}:${task.id}`,
      wave: waveId,
      arm: armCfg.arm,
      model: armCfg.model,
      effort: armCfg.effort || "provider",
      valid,
      solved: valid ? ev.solved : 0,
      hidden_share: valid ? ev.hidden_share : 0,
      early_share: ev.early_share ?? "",
      late_share: ev.late_share ?? "",
      tells_passed: ev.tells_passed ?? "",
      tells_total: ev.tells_total ?? "",
      wall_s: wallS,
      exit_code: r.status ?? -1,
      stop_reason: rec?.stop_reason ?? "",
      steps: rec?.tool_steps ?? 0,
      tokens_in: rec?.volatile?.tokens_in ?? 0,
      tokens_out: rec?.volatile?.tokens_out ?? 0,
      surface_hash: rec?.surface_hash ?? "",
      harness: rec?.harness ?? "gnomon",
      stderr: valid ? "" : (r.stderr || "").slice(0, 300),
    };
  } catch (err) {
    return {
      suite,
      task: `${suite}:${task.id}`,
      wave: waveId,
      arm: armCfg.arm,
      model: armCfg.model,
      effort: armCfg.effort || "provider",
      valid: 0,
      solved: 0,
      hidden_share: 0,
      early_share: "",
      late_share: "",
      tells_passed: "",
      tells_total: "",
      wall_s: Number(((Date.now() - t0) / 1000).toFixed(2)),
      exit_code: -1,
      stop_reason: "exception",
      steps: 0,
      tokens_in: 0,
      tokens_out: 0,
      surface_hash: "",
      harness: "gnomon",
      stderr: String(err).slice(0, 300),
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const CSV_COLS = [
  "suite",
  "task",
  "wave",
  "arm",
  "model",
  "effort",
  "valid",
  "solved",
  "hidden_share",
  "early_share",
  "late_share",
  "tells_passed",
  "tells_total",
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

async function main() {
  const opts = parseArgs(process.argv);
  if (opts.verify) verifyAllTasks(opts);

  mkdirSync(opts.out, { recursive: true });
  const startedAt = new Date().toISOString();

  const baseArm = {
    arm: "base",
    url: opts.baseUrl,
    model: opts.baseModel,
    effort: opts.baseEffort,
    keyEnv: opts.baseKeyEnv,
  };
  const candArm = {
    arm: "cand",
    url: opts.candUrl,
    model: opts.candModel,
    effort: opts.candEffort,
    keyEnv: opts.candKeyEnv,
  };
  const hybArm =
    opts.cloudUrl && opts.cloudModel
      ? {
          arm: "hyb",
          url: opts.candUrl,
          model: opts.candModel,
          effort: opts.candEffort,
          keyEnv: opts.candKeyEnv,
        }
      : null;

  // Pre-run diagnostic gates
  const deviations = [];
  if (opts.onlyArm) {
    const seqNote = "Sequential single-GPU execution via --only-arm (non-interleaved arms)";
    if (!deviations.includes(seqNote)) deviations.push(seqNote);
  }
  const allConfiguredArms = hybArm ? [baseArm, candArm, hybArm] : [baseArm, candArm];
  const activeArms = opts.onlyArm
    ? allConfiguredArms.filter((a) => a.arm === opts.onlyArm)
    : [baseArm, candArm];

  const smokeGatePath = join(opts.out, "smoke_gate.json");
  let smokeGate = opts.resume && existsSync(smokeGatePath)
    ? JSON.parse(readFileSync(smokeGatePath, "utf-8"))
    : { skipped: true };
  if (!opts.skipSmokeGate) {
    console.log(`[gate 1/2] Running 5/5 tool-smoke kill-gate on ${activeArms.map((a) => a.arm).join(" and ")}...`);
    if (smokeGate.skipped) smokeGate = {};
    for (const a of activeArms) {
      smokeGate[a.arm] = runToolSmokeGate(a, opts);
    }
    smokeGate.ok = Object.entries(smokeGate)
      .filter(([k]) => k !== "ok" && k !== "skipped")
      .every(([, v]) => Boolean(v?.ok));
    writeFileSync(smokeGatePath, JSON.stringify(smokeGate, null, 2) + "\n", "utf-8");
    console.log(
      "  " + activeArms.map((a) => `${a.arm} (${a.model}): ${smokeGate[a.arm].passed}/${smokeGate[a.arm].total}`).join("  |  ")
    );
    if (!smokeGate.ok) {
      console.error("KILL-GATE FAILED: endpoint scored < 5/5 on tool-smoke. Aborting sweep (exit 2).");
      process.exit(2);
    }
  } else {
    deviations.push("Skipped 5/5 tool-smoke kill-gate via --skip-smoke-gate (debug only).");
  }

  console.log("[gate 2/2] Running steer_role='system' mid-conversation delivery probe...");
  const steerProbePath = join(opts.out, "steer_probe.json");
  const steerProbe = opts.resume && existsSync(steerProbePath)
    ? JSON.parse(readFileSync(steerProbePath, "utf-8"))
    : {};
  for (const a of activeArms) {
    steerProbe[a.arm] = await runSteerRoleProbe(a);
  }
  writeFileSync(steerProbePath, JSON.stringify(steerProbe, null, 2) + "\n", "utf-8");
  console.log(
    "  " + activeArms.map((a) => `${a.arm} mid_system_honored=${steerProbe[a.arm].mid_system_honored}`).join("  |  ")
  );

  if (opts.onlyGates) {
    console.log("Pre-run gates completed (--only-gates).");
    process.exit(0);
  }

  const csvPath = join(opts.out, "cells.csv");
  const jsonlPath = join(opts.out, "cells.jsonl");
  const rows = [];
  const doneKeys = new Set();

  if (opts.resume && existsSync(jsonlPath)) {
    for (const line of readFileSync(jsonlPath, "utf-8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      const r = JSON.parse(line);
      rows.push(r);
      doneKeys.add(`${r.suite}|${r.wave}|${r.task}|${r.arm}`);
    }
    console.log(`[resume] Loaded ${rows.length} completed cells from ${jsonlPath}`);
  } else {
    writeFileSync(csvPath, CSV_COLS.join(",") + "\n", "utf-8");
    writeFileSync(jsonlPath, "", "utf-8");
  }

  // Plan all cells
  const plan = [];
  for (const suite of opts.suites) {
    const tasks = tasksForSuite(suite, opts.smoke);
    const suiteArms = suite === "parallel-strong" && hybArm ? [baseArm, candArm, hybArm] : [baseArm, candArm];
    for (let w = 1; w <= opts.waves; w++) {
      const waveId = `w${w}`;
      const ordered = w % 2 === 1 ? suiteArms : [...suiteArms].reverse();
      for (const task of tasks) {
        for (const armCfg of ordered) {
          plan.push({ suite, task, waveId, armCfg });
        }
      }
    }
  }

  console.log(
    `[sweep] suites=${opts.suites.join(",")} waves=${opts.waves} planned_cells=${plan.length} out=${opts.out}`
  );
  let idx = 0;
  for (const item of plan) {
    idx++;
    if (opts.onlyArm && item.armCfg.arm !== opts.onlyArm) {
      continue;
    }
    const key = `${item.suite}|${item.waveId}|${item.suite}:${item.task.id}|${item.armCfg.arm}`;
    if (doneKeys.has(key)) {
      continue;
    }
    const row = runCell(item.suite, item.task, item.waveId, item.armCfg, opts);
    rows.push(row);
    appendFileSync(csvPath, CSV_COLS.map((c) => csvEsc(row[c])).join(",") + "\n", "utf-8");
    appendFileSync(jsonlPath, JSON.stringify(row) + "\n", "utf-8");
    console.log(
      `[${idx}/${plan.length}] ${row.wave} ${row.task} ${row.arm}: valid=${row.valid} solved=${row.solved} share=${row.hidden_share} wall=${row.wall_s}s`
    );
  }

  // Aggregate summary
  const armsUsed = [...new Set(rows.map((r) => r.arm))];
  const byArm = {};
  const bySuiteArm = {};
  for (const arm of armsUsed) {
    const all = rows.filter((r) => r.arm === arm);
    const valid = all.filter((r) => r.valid === 1);
    const solves = valid.reduce((a, r) => a + Number(r.solved || 0), 0);
    byArm[arm] = {
      cells: all.length,
      valid: valid.length,
      apparatus_failures: all.length - valid.length,
      solves,
      solve_rate: valid.length ? Number((solves / valid.length).toFixed(4)) : 0,
      mean_share: valid.length
        ? Number((valid.reduce((a, r) => a + Number(r.hidden_share || 0), 0) / valid.length).toFixed(4))
        : 0,
      median_wall_s: Number(median(valid.map((r) => Number(r.wall_s || 0))).toFixed(2)),
      tokens_in_total: valid.reduce((a, r) => a + Number(r.tokens_in || 0), 0),
      tokens_out_total: valid.reduce((a, r) => a + Number(r.tokens_out || 0), 0),
      surface_hashes: [...new Set(valid.map((r) => r.surface_hash).filter(Boolean))],
    };
  }
  for (const suite of opts.suites) {
    bySuiteArm[suite] = {};
    for (const arm of armsUsed) {
      const sub = rows.filter((r) => r.suite === suite && r.arm === arm);
      if (!sub.length) continue;
      const valid = sub.filter((r) => r.valid === 1);
      const solves = valid.reduce((a, r) => a + Number(r.solved || 0), 0);
      bySuiteArm[suite][arm] = {
        cells: sub.length,
        valid: valid.length,
        solves,
        solve_rate: valid.length ? Number((solves / valid.length).toFixed(4)) : 0,
        median_wall_s: Number(median(valid.map((r) => Number(r.wall_s || 0))).toFixed(2)),
      };
    }
  }

  const isComplete = rows.length >= plan.length;

  // Paired permutation analysis via benchmarks/kit/analyze_paired.py (only when complete)
  let paired = null;
  const pairedPath = join(opts.out, "paired_analysis.json");
  if (isComplete && existsSync(ANALYZE_PY)) {
    const ar = spawnSync("python3", [ANALYZE_PY, csvPath, "--baseline", "base", "--seed", "20261209", "--json", pairedPath], {
      cwd: REPO_ROOT,
      encoding: "utf-8",
    });
    if (ar.status === 0 && existsSync(pairedPath)) {
      paired = JSON.parse(readFileSync(pairedPath, "utf-8"));
    }
  }

  const finishedAt = new Date().toISOString();
  const summary = {
    suite: "v068-qwen4-multi-vertical",
    started_at: startedAt,
    finished_at: finishedAt,
    suites: opts.suites,
    waves: opts.waves,
    smoke: opts.smoke,
    smoke_gate: smokeGate,
    steer_probe: steerProbe,
    arms: byArm,
    by_suite: bySuiteArm,
    paired_analysis: paired,
  };
  writeFileSync(join(opts.out, "summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf-8");

  if (!isComplete) {
    console.log(
      `\n[partial] Completed ${rows.length}/${plan.length} cells (--only-arm ${opts.onlyArm || "none"}); run remaining arm(s) with --resume to finalize.`
    );
    return;
  }

  // GBS-REPORTING v0.2 result.json
  const passCount = rows.filter((r) => r.valid === 1 && r.solved === 1).length;
  const failCount = rows.filter((r) => r.valid === 1 && r.solved === 0 && r.stop_reason !== "deadline").length;
  const timeoutCount = rows.filter((r) => r.valid === 1 && r.solved === 0 && r.stop_reason === "deadline").length;
  const appFailCount = rows.filter((r) => r.valid === 0).length;
  const surfaceHashes = [...new Set(rows.map((r) => r.surface_hash).filter(Boolean))];

  const gbsDoc = {
    spec: "GBS-REPORTING/0.2",
    level: "system",
    result_type: "comparison",
    preregistration: "benchmarks/results/v068-qwen4/PRE-REGISTRATION.md",
    harness: rows.find((r) => r.harness)?.harness || "gnomon/0.6.8",
    harness_config_hash: surfaceHashes.length ? surfaceHashes.join(",") : "unhashed-smoke",
    models: {
      base: { model: baseArm.model, endpoint: baseArm.url, reasoning_effort: baseArm.effort || "provider" },
      cand: { model: candArm.model, endpoint: candArm.url, reasoning_effort: candArm.effort || "provider" },
      ...(hybArm ? { hyb: { local_model: candArm.model, cloud_model: opts.cloudModel } } : {}),
    },
    hardware: {
      host_os: `${platform()}/${arch()}`,
      cpus: cpus().length,
      ram_gb: Math.round(totalmem() / 1024 ** 3),
    },
    apparatus: {
      runner: "benchmarks/v068-ab/run_qwen4_sweep.mjs",
      suites: opts.suites,
      smoke_mode: opts.smoke,
      deadline_s: opts.deadline,
    },
    n: {
      trials_planned: plan.length,
      waves: opts.waves,
      arms: armsUsed.length,
    },
    validity: {
      pass: passCount,
      fail: failCount,
      timeout: timeoutCount,
      apparatus_failure: appFailCount,
      excluded: 0,
    },
    mde: {
      method: "paired_permutation",
      seed: 20261209,
      note: opts.smoke ? "smoke run (underpowered, apparatus verification only)" : "pre-registered multi-vertical sweep",
    },
    resolution: "n/a (comparison result)",
    primary: {
      metric: "solve_rate",
      by_arm: byArm,
      by_suite: bySuiteArm,
      paired_analysis: paired || "see paired_analysis.json",
    },
    profile: "n/a (comparison result)",
    reliability: {
      smoke_gate: smokeGate,
      steer_probe: steerProbe,
    },
    cost: {
      local_spend_usd: 0,
      cloud_arm_enabled: Boolean(hybArm),
    },
    telemetry: {
      tokens_in_by_arm: Object.fromEntries(armsUsed.map((a) => [a, byArm[a].tokens_in_total])),
      tokens_out_by_arm: Object.fromEntries(armsUsed.map((a) => [a, byArm[a].tokens_out_total])),
    },
    latency: {
      median_wall_s_by_arm: Object.fromEntries(armsUsed.map((a) => [a, byArm[a].median_wall_s])),
    },
    incidents: appFailCount > 0 ? [`${appFailCount} apparatus failure(s) recorded in cells.jsonl`] : [],
    deviations,
    traces: {
      cells_csv: "cells.csv",
      cells_jsonl: "cells.jsonl",
      summary_json: "summary.json",
    },
    scope: "cross-model",
    authorship: "author-run",
  };
  const resultPath = join(opts.out, "result.json");
  writeFileSync(resultPath, JSON.stringify(gbsDoc, null, 2) + "\n", "utf-8");

  if (existsSync(VALIDATE_PY)) {
    const vr = spawnSync("python3", [VALIDATE_PY, resultPath], { cwd: REPO_ROOT, encoding: "utf-8" });
    process.stdout.write(vr.stdout || "");
    process.stderr.write(vr.stderr || "");
    if (vr.status !== 0) {
      console.error("GBS-REPORTING validation failed.");
      process.exit(1);
    }
  }

  console.log("\n=== QWEN4 MULTI-VERTICAL SWEEP SUMMARY ===");
  console.log(JSON.stringify(byArm, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
