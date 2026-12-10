#!/usr/bin/env node
/**
 * E-PARALLEL, billed arms: L1 / L3 / HYB / CLD on the 8 E-PARALLEL tasks with
 * the strong external `[attempts] check` (Regime B), 2 waves, interleaved.
 *
 * Pre-registration: benchmarks/results/v068-parallel-billed/PRE-REGISTRATION.md
 *
 *   L1  local qwen3.6-35b, single `gnomon task`                        (control)
 *   L3  local qwen3.6-35b, `gnomon task --attempts 3 --apply`           ($0 cloud)
 *   HYB local qwen3.6-35b + [roles.implement.escalate] -> deepseek-v4.1-flash (OpenCode Go)
 *   CLD deepseek-v4.1-flash (OpenCode Go) only
 *
 * One variable per arm against L1. config.toml, policy.toml and tools.toml are
 * byte-identical in every arm (BOTH endpoints are declared everywhere);
 * roles.toml differs only in the role-to-model mapping (HYB: + escalate block,
 * CLD: model/endpoint lines); L3 differs only in the CLI flags. The runner
 * asserts this for every task before it starts (assertSurfaceInvariant).
 *
 * Metering. Both model endpoints are reached through benchmarks/kit/relay-meter.mjs:
 *   cloud relay  127.0.0.1:4010 -> https://opencode.ai/zen/go/v1   (priced, key injected)
 *   local relay  127.0.0.1:4011 -> http://127.0.0.1:18080/v1       (unpriced; request wall
 *                                                                   time = GPU-seconds proxy)
 * gnomon itself only ever holds a placeholder key: OPENCODE_API_KEY is read
 * from the runner's environment by the cloud relay (RELAY_KEY_ENV) and is
 * stripped from every gnomon child's environment. Nothing the runner writes may
 * contain the key or a key-like string (assertNoKey; traces are redacted).
 *
 * Spend caps (list cost, wire-metered, dated price table):
 *   cumulative >= $10 -> abort the whole run (also enforced mid-cell: the child is killed)
 *   arm        >= $5  -> no further cells of that arm
 * Cloud 429/402/5xx/transport error during a cell -> the cell is apparatus_failure
 * (never a capability fail), exponential back-off, and 3 in a row halt the run
 * (exit 75) so it can be resumed later with --resume. 401/403 halt at once.
 *
 * A cell is stopped by SIGTERM to gnomon's process group, SIGKILL after 15 s;
 * strays under the cell's scratch dir are then reaped, and both relays must
 * have nothing in flight before the next cell (else halt, exit 75).
 *
 * The decision rule is read on the (task, wave) pairs valid in both L3 and HYB,
 * and only when the run completed with >= 12 of 16 such pairs and no L3/HYB
 * arm cap; otherwise "inconclusive (incomplete)".
 *
 * --resume never deletes or rewrites a completed cell: cells.jsonl / cells.csv
 * are append-only ledgers; a retried apparatus failure is appended as a new row
 * with attempt+1, and analysis takes the last row per (task, wave, arm).
 *
 * Modes:
 *   (default)       pre-flight, then run (LIVE MODEL CALLS — operator only)
 *   --dry-run       no model calls: surfaces + invariant, task baselines, price
 *                   table, key scan, and the surface diff written to <out>/surfaces/
 *   --analyze       no model calls: recompute summary.json / analysis from cells.jsonl
 *
 * Operator launch (serially, nothing else on :18080):
 *   export OPENCODE_API_KEY="$(jq -r '."opencode-go".key' ~/.local/share/opencode/auth.json)"
 *   node benchmarks/v068-ab/run_parallel_billed.mjs --resume
 */
import {
  mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync, appendFileSync, existsSync,
  readFileSync, readdirSync, statSync, readlinkSync, realpathSync,
} from "node:fs";
import { join, resolve, dirname, relative } from "node:path";
import { tmpdir } from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PARALLEL_TASKS } from "./tasks_parallel.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");
const GNOMON_BIN = join(REPO_ROOT, "packages", "gnomon-cli", "gnomon.js");
const TOOLS_TOML = join(REPO_ROOT, ".gnomon", "tools.toml");
const RELAY = join(REPO_ROOT, "benchmarks", "kit", "relay-meter.mjs");
const ANALYZE = join(REPO_ROOT, "benchmarks", "kit", "analyze_paired.py");
const PRIOR_REGIME_B = join(REPO_ROOT, "benchmarks", "results", "v068-parallel-strong-2026-12-03", "cells.jsonl");

export const ARMS = ["L1", "L3", "HYB", "CLD"];
const CLOUD_ARMS = new Set(["HYB", "CLD"]);
const PLACEHOLDER_KEY = "gnomon-bench-placeholder";
const MAX_CELL_ATTEMPTS = 3;

function parseArgs(argv) {
  const opts = {
    waves: 2,
    deadline: 120,
    out: resolve(REPO_ROOT, "benchmarks", "results", "v068-parallel-billed"),
    localUpstream: "http://127.0.0.1:18080/v1",
    cloudUpstream: "https://opencode.ai/zen/go/v1",
    localModel: "qwen3.6-35b",
    cloudModel: "deepseek-v4.1-flash",
    cloudRelay: 4010, cloudCounters: 4020,
    localRelay: 4011, localCounters: 4021,
    prices: resolve(__dirname, "prices_opencode_go_2026-11-20.json"),
    totalCapUsd: 10,
    armCapUsd: 5,
    resume: false,
    dryRun: false,
    analyze: false,
    allowDirty: false,
    backoffS: 60,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--waves") opts.waves = Number(next());
    else if (a === "--deadline") opts.deadline = Number(next());
    else if (a === "--out") opts.out = resolve(next());
    else if (a === "--local-upstream") opts.localUpstream = next();
    else if (a === "--cloud-upstream") opts.cloudUpstream = next();
    else if (a === "--prices") opts.prices = resolve(next());
    else if (a === "--total-cap-usd") opts.totalCapUsd = Number(next());
    else if (a === "--arm-cap-usd") opts.armCapUsd = Number(next());
    else if (a === "--backoff-s") opts.backoffS = Number(next());
    else if (a === "--resume") opts.resume = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--analyze") opts.analyze = true;
    else if (a === "--allow-dirty") opts.allowDirty = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  if (!(opts.totalCapUsd > 0 && opts.armCapUsd > 0 && opts.armCapUsd <= opts.totalCapUsd)) throw new Error("bad caps");
  return opts;
}

// ------------------------------------------------------------------ secrets

const KEY_PATTERNS = [
  /\bsk-[A-Za-z0-9_\-]{16,}/g,
  /\bBearer\s+[A-Za-z0-9._\-]{16,}/gi,
  /"(?:api[_-]?key|authorization|x-api-key)"\s*:\s*"[^"]{12,}"/gi,
];
function liveKey() {
  const k = process.env.OPENCODE_API_KEY;
  return k && k.length >= 8 ? k : null;
}
/** Throws if `text` carries the live key or anything shaped like a key. */
export function assertNoKey(text, what) {
  const k = liveKey();
  if (k && text.includes(k)) throw new Error(`REFUSING TO WRITE ${what}: it contains the API key`);
  for (const re of KEY_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(text)) throw new Error(`REFUSING TO WRITE ${what}: it contains a key-like string (${re})`);
  }
}
/** For traces (model output can contain anything): the live key is fatal, key-like strings are redacted. */
function redactTrace(text, what) {
  const k = liveKey();
  if (k && text.includes(k)) throw new Error(`REFUSING TO ARCHIVE ${what}: it contains the API key`);
  let n = 0;
  for (const re of KEY_PATTERNS) text = text.replace(re, () => { n += 1; return "[REDACTED-KEYLIKE]"; });
  return { text, redacted: n };
}
function safeWrite(path, text) { assertNoKey(text, path); writeFileSync(path, text, "utf-8"); }
function safeAppend(path, text) { assertNoKey(text, path); appendFileSync(path, text, "utf-8"); }

// ------------------------------------------------------------------ surfaces

function strongCheckCmdFor(task) {
  const b64 = Buffer.from(task.hiddenTest.content, "utf-8").toString("base64");
  if (task.lang === "node") {
    return `node -e "import('node:fs').then(async fs=>{const p='.__ci_chk__.mjs';fs.writeFileSync(p,Buffer.from('${b64}','base64'));try{await import('./'+p);}finally{fs.rmSync(p,{force:true});}})"`;
  }
  return `python3 -c "import base64; exec(base64.b64decode('${b64}').decode())"`;
}

/** config.toml: identical in every arm. Both endpoints declared everywhere. */
function configToml(opts) {
  return `[endpoints.local]
url = "http://127.0.0.1:${opts.localRelay}/chat/completions"
kind = "openai"
api_key_env = "GNOMON_BENCH_KEY"
# Qwen3's llama-server template drops mid-conversation system messages on
# HTTP 200 (E-CONTEXT Regime A). Declared identically in every arm.
steer_role = "user"

[endpoints.go]
url = "http://127.0.0.1:${opts.cloudRelay}/chat/completions"
kind = "openai"
api_key_env = "GNOMON_BENCH_KEY"
provider = "opencode"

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
`;
}

const ROLE_BODY = `temperature = 0.6
top_p = 0.95
max_steps = 18
max_steps_total = 54
max_tokens = 2560
tools = ["read", "edit", "write", "grep", "glob", "bash"]
bash_allow = ['^python3\\s+-m\\s+unittest\\b', '^node\\s+--test\\b', '^ls(\\s|$)']
bash_deny = ['\\bsed\\b', '\\bawk\\b', '\\bperl\\b', '[>|;&\`]', '\\$\\(']
description = "Implement code fixes"
`;

/** roles.toml: the ONLY file that differs between arms (L1 == L3). */
export function rolesToml(arm, opts) {
  const local = `model = "${opts.localModel}"\nendpoint = "local"\n`;
  const cloud = `model = "${opts.cloudModel}"\nendpoint = "go"\n`;
  const head = `[roles.implement]\n${arm === "CLD" ? cloud : local}${ROLE_BODY}`;
  if (arm !== "HYB") return head;
  return `${head}
[roles.implement.escalate]
${cloud}on = ["stall", "step_wall", "stuck", "deadline_share"]
`;
}

function policyToml(task, opts) {
  return `[approval]
gate = "never"

[sandbox]
level = "confined"
network = false

[attempts]
max = 3
max_parallel = 1
max_wall_seconds = ${opts.deadline * 3}
check = ${JSON.stringify(strongCheckCmdFor(task))}
`;
}

function surfaceFiles(task, arm, opts) {
  return {
    "config.toml": configToml(opts),
    "roles.toml": rolesToml(arm, opts),
    "policy.toml": policyToml(task, opts),
    "tools.toml": readFileSync(TOOLS_TOML, "utf-8"),
  };
}

function sha256(s) { return createHash("sha256").update(s).digest("hex"); }
function surfaceDigest(files) {
  return sha256(Object.keys(files).sort().map((k) => `${k}\0${files[k]}\0`).join(""));
}

/**
 * One variable per arm vs L1: config/policy/tools byte-identical; roles.toml
 * L3 == L1, HYB == L1 + escalate block, CLD == L1 with model/endpoint swapped.
 */
export function assertSurfaceInvariant(opts) {
  for (const task of PARALLEL_TASKS) {
    const s = Object.fromEntries(ARMS.map((a) => [a, surfaceFiles(task, a, opts)]));
    for (const f of ["config.toml", "policy.toml", "tools.toml"]) {
      for (const a of ARMS) if (s[a][f] !== s.L1[f]) throw new Error(`surface invariant: ${task.id} ${a} ${f} differs from L1`);
    }
    const l1 = s.L1["roles.toml"];
    if (s.L3["roles.toml"] !== l1) throw new Error(`surface invariant: ${task.id} L3 roles.toml differs from L1`);
    const hybExtra = s.HYB["roles.toml"].slice(l1.length);
    if (!s.HYB["roles.toml"].startsWith(l1) || !/^\n\[roles\.implement\.escalate\]\nmodel = "[^"]+"\nendpoint = "go"\non = \[[^\]]+\]\n$/.test(hybExtra)) {
      throw new Error(`surface invariant: ${task.id} HYB roles.toml is not L1 + one escalate block`);
    }
    const l1Lines = l1.split("\n"), cldLines = s.CLD["roles.toml"].split("\n");
    const diff = l1Lines.map((l, i) => (l === cldLines[i] ? null : i)).filter((i) => i !== null);
    if (cldLines.length !== l1Lines.length || diff.join(",") !== "1,2") {
      throw new Error(`surface invariant: ${task.id} CLD roles.toml differs from L1 beyond model/endpoint (lines ${diff})`);
    }
  }
}

function initTaskRepo(dir, task, arm, opts) {
  mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(task.files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf-8");
  }
  const gnomonDir = join(dir, ".gnomon");
  mkdirSync(gnomonDir, { recursive: true });
  const files = surfaceFiles(task, arm, opts);
  for (const [name, content] of Object.entries(files)) writeFileSync(join(gnomonDir, name), content, "utf-8");
  const git = (args) => {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf-8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  };
  git(["init", "-q"]);
  git(["config", "user.email", "bench@gnomon.local"]);
  git(["config", "user.name", "gnomon-bench"]);
  git(["add", "."]);
  git(["commit", "-q", "-m", "initial"]);
  return surfaceDigest(files);
}

// ------------------------------------------------------------------ scoring (from real state)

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

// ------------------------------------------------------------------ relays

async function http(method, url, body, headers = {}, timeoutMs = 30_000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { method, headers, body, signal: ctl.signal });
    const text = await r.text();
    return { status: r.status, text };
  } finally { clearTimeout(t); }
}

function startRelay(name, env, logDir) {
  mkdirSync(logDir, { recursive: true });
  const child = spawn(process.execPath, [RELAY], {
    env: { PATH: process.env.PATH, ...env, RELAY_LOG_DIR: logDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { out += d; });
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`${name} relay did not start: ${out}`)), 10_000);
    const iv = setInterval(() => {
      if (/counters /.test(out)) { clearTimeout(t); clearInterval(iv); res(child); }
      if (child.exitCode !== null) { clearTimeout(t); clearInterval(iv); rej(new Error(`${name} relay exited: ${out}`)); }
    }, 50);
  });
}

async function setCell(port, id) {
  const r = await http("POST", `http://127.0.0.1:${port}/cell${id ? `?id=${encodeURIComponent(id)}` : ""}`);
  if (r.status !== 200) throw new Error(`relay counters :${port} refused /cell`);
}
async function counters(port) {
  const r = await http("GET", `http://127.0.0.1:${port}/counters`);
  return JSON.parse(r.text);
}
/** Statuses and transport errors the relay logged for one cell. */
function cellCalls(logDir, cellId) {
  const p = join(logDir, "calls.jsonl");
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf-8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.cell === cellId);
}

// ------------------------------------------------------------------ git pin

function resolvePin(opts) {
  const sha = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf-8" }).stdout.trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("cannot resolve HEAD");
  const dirty = spawnSync("git", ["status", "--porcelain", "--", ".", ":(exclude)benchmarks/results"], { cwd: REPO_ROOT, encoding: "utf-8" })
    .stdout.trim();
  if (dirty && !opts.allowDirty && !opts.dryRun && !opts.analyze) {
    throw new Error(`refusing to start: the checkout under test is dirty outside benchmarks/results:\n${dirty}`);
  }
  const ver = spawnSync(process.execPath, [GNOMON_BIN, "--version"], { cwd: REPO_ROOT, encoding: "utf-8" }).stdout.trim();
  return { sha, dirty: Boolean(dirty), harness_version: ver };
}

// ------------------------------------------------------------------ pre-flight (LIVE)

async function preflight(opts, pin, prices) {
  const report = { at: new Date().toISOString(), sha: pin.sha, harness_version: pin.harness_version };
  if (!liveKey()) throw new Error("pre-flight: OPENCODE_API_KEY is not exported (export it from ~/.local/share/opencode/auth.json key \"opencode-go\")");

  // Local lane: the model must be listed (a model that is not listed is not under test).
  const lm = await http("GET", `${opts.localUpstream.replace(/\/$/, "")}/models`).catch((e) => ({ status: 0, text: String(e) }));
  const ids = (() => { try { return (JSON.parse(lm.text).data || []).map((m) => m.id); } catch { return []; } })();
  if (lm.status !== 200 || !ids.includes(opts.localModel)) {
    throw new Error(`pre-flight: ${opts.localUpstream}/models does not list ${opts.localModel} (status ${lm.status}, ids ${JSON.stringify(ids)})`);
  }
  report.local_models = ids;
  // One slot: concurrent requests on a shared GPU manufacture timeouts.
  const props = await http("GET", `${opts.localUpstream.replace(/\/v1\/?$/, "")}/props`).catch(() => null);
  try {
    const p = JSON.parse(props?.text || "{}");
    report.local_total_slots = p.total_slots ?? null;
    report.local_build = p.build_info ?? null;
    if (typeof p.total_slots === "number" && p.total_slots !== 1) {
      throw new Error(`pre-flight: llama-server reports total_slots=${p.total_slots}; this run is pre-registered on one slot`);
    }
  } catch (e) { if (String(e.message).startsWith("pre-flight")) throw e; report.local_total_slots = null; }

  // Cloud lane: a real 1-token completion through the metering relay, with the
  // session header Console Go requires. A /models 200 proves nothing (unauthenticated).
  await setCell(opts.cloudCounters, "preflight");
  const body = JSON.stringify({ model: opts.cloudModel, messages: [{ role: "user", content: "Reply with: ok" }], max_tokens: 1, stream: false });
  const r = await http("POST", `http://127.0.0.1:${opts.cloudRelay}/chat/completions`, body, {
    "content-type": "application/json",
    authorization: `Bearer ${PLACEHOLDER_KEY}`,
    "x-opencode-session": `gnomon-bench-preflight-${process.pid}-${Date.now()}`,
    "user-agent": pin.harness_version || "gnomon-bench",
  }, 60_000).catch((e) => ({ status: 0, text: String(e) }));
  await setCell(opts.cloudCounters, null);
  let choices = 0;
  try { choices = (JSON.parse(r.text).choices || []).length; } catch {}
  if (r.status !== 200 || choices < 1) {
    // The body is NOT echoed: it is provider text and could reflect a credential.
    throw new Error(`pre-flight: 1-token completion to ${opts.cloudModel} failed (HTTP ${r.status}, choices ${choices}); refusing to start`);
  }
  const c = (await counters(opts.cloudCounters)).cells.preflight || {};
  report.cloud_preflight = { status: r.status, usd: c.usd ?? 0, input: (c.input_uncached ?? 0) + (c.input_cached ?? 0), output: c.output ?? 0, priced: (c.unpriced_calls ?? 0) === 0 };
  if (!report.cloud_preflight.priced) throw new Error(`pre-flight: the relay could not price ${opts.cloudModel} from ${opts.prices}`);
  report.prices = prices;
  return report;
}

// ------------------------------------------------------------------ one cell

function walkJsonl(root, acc = []) {
  if (!existsSync(root)) return acc;
  for (const e of readdirSync(root, { withFileTypes: true })) {
    const p = join(root, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== ".git") walkJsonl(p, acc); }
    else if (e.name.endsWith(".jsonl") && statSync(p).size < 32 * 1024 * 1024) acc.push(p);
  }
  return acc;
}

/** The gnomon child of the cell in progress, so a runner signal can take its group down too. */
let liveChild = null;
const KILL_GRACE_MS = 15_000;

function signalGroup(child, sig) {
  try { process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch {} }
}

/**
 * gnomon runs in its own process group. A stop is SIGTERM first, so
 * `gnomon task --attempts` runs its own handler and takes down its attempt
 * children (each detached into a group of its own), then SIGKILL to the group
 * after a grace period. What survives even that is reaped by reapStrays().
 */
function runChild(args, env, cwd, timeoutMs, watchdog) {
  return new Promise((res) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
    liveChild = child;
    let stdout = "", stderr = "", killedBy = null, hard = null;
    const stop = (why) => {
      if (killedBy) return;
      killedBy = why;
      signalGroup(child, "SIGTERM");
      hard = setTimeout(() => signalGroup(child, "SIGKILL"), KILL_GRACE_MS);
    };
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; if (stderr.length > 1 << 20) stderr = stderr.slice(-(1 << 19)); });
    const t = setTimeout(() => stop("timeout"), timeoutMs);
    const iv = setInterval(async () => {
      try { const why = await watchdog(); if (why) stop(why); } catch {}
    }, 5000);
    child.on("close", (code) => {
      clearTimeout(t); clearInterval(iv); if (hard) clearTimeout(hard);
      // The leader is gone; anything left in its group is not.
      signalGroup(child, "SIGKILL");
      liveChild = null;
      res({ status: code, stdout, stderr, killedBy });
    });
  });
}

/** Pids (other than ours) whose cwd or command line lies under `root`. Linux /proc only. */
function procsUnder(root) {
  if (process.platform !== "linux") return [];
  const roots = [root];
  try { roots.push(realpathSync(root)); } catch {}
  const out = [];
  for (const d of readdirSync("/proc")) {
    if (!/^\d+$/.test(d) || Number(d) === process.pid) continue;
    let cwd = "", cmd = "";
    try { cwd = readlinkSync(`/proc/${d}/cwd`); } catch {}
    try { cmd = readFileSync(`/proc/${d}/cmdline`, "utf-8").replace(/\0/g, " "); } catch {}
    if (roots.some((r) => cwd === r || cwd.startsWith(r + "/") || cmd.includes(r))) out.push(Number(d));
  }
  return out;
}

/**
 * Kill whatever of a cell is still running (an attempt child that outlived its
 * gnomon parent keeps the single :18080 slot busy and bills the next cell), then
 * wait for both relays to have nothing in flight. Returns what it found.
 */
async function reapStrays(scratch, opts) {
  let killed = 0;
  for (let round = 0; round < 10; round++) {
    const pids = procsUnder(scratch);
    if (!pids.length) break;
    for (const pid of pids) { try { process.kill(pid, "SIGKILL"); killed += 1; } catch {} }
    await new Promise((r) => setTimeout(r, 500));
  }
  const left = procsUnder(scratch).length;
  let inFlight = -1;
  for (let i = 0; i < 60; i++) {
    const [c, l] = await Promise.all([counters(opts.cloudCounters), counters(opts.localCounters)]);
    inFlight = (c.in_flight ?? 0) + (l.in_flight ?? 0);
    if (inFlight === 0) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  return { killed, left, inFlight };
}

async function runCell(task, wave, arm, attempt, opts, ctx) {
  const cellId = `${task.id}|${wave}|${arm}|a${attempt}`;
  const scratch = mkdtempSync(join(tmpdir(), `gnomon-parb-${task.id}-${arm}-`));
  const home = join(scratch, "home"), xdg = join(scratch, "xdg"), tmp = join(scratch, "tmp"), repoDir = join(scratch, "repo");
  for (const d of [home, xdg, tmp]) mkdirSync(d, { recursive: true });
  try {
    const surfaceDigestHex = initTaskRepo(repoDir, task, arm, opts);
    const deadline = arm === "L3" ? opts.deadline * 3 : opts.deadline;
    const cliArgs = arm === "L3"
      ? [GNOMON_BIN, "task", "--role", "implement", "--trust", "--yes", "--json", "--attempts", "3", "--apply", "--deadline", String(deadline), task.prompt]
      : [GNOMON_BIN, "task", "--role", "implement", "--trust", "--yes", "--json", "--deadline", String(deadline), task.prompt];

    // The child never sees the real key.
    const env = { ...process.env };
    delete env.OPENCODE_API_KEY;
    Object.assign(env, { HOME: home, XDG_DATA_HOME: xdg, TMPDIR: tmp, GNOMON_BENCH_KEY: PLACEHOLDER_KEY, NO_COLOR: "1", GNOMON_NO_UPDATE_CHECK: "1" });
    delete env.GNOMON_MODEL_URL;

    await setCell(opts.cloudCounters, cellId);
    await setCell(opts.localCounters, cellId);
    const before = ctx.spentUsd();
    const t0 = Date.now();
    const proc = await runChild(cliArgs, env, repoDir, (deadline + 45) * 1000, async () => {
      const c = (await counters(opts.cloudCounters)).cells[cellId];
      return before + (c?.usd ?? 0) >= opts.totalCapUsd ? "total_cap" : null;
    });
    const wallS = Number(((Date.now() - t0) / 1000).toFixed(2));
    // Strays still bill this cell (the relay attributes to it until it is cleared).
    const strays = await reapStrays(scratch, opts);
    await setCell(opts.cloudCounters, null);
    await setCell(opts.localCounters, null);

    const cc = (await counters(opts.cloudCounters)).cells[cellId] || {};
    const lc = (await counters(opts.localCounters)).cells[cellId] || {};
    const cloudCalls = cellCalls(ctx.cloudLog, cellId);
    const localCalls = cellCalls(ctx.localLog, cellId);
    const gpuS = Number((localCalls.reduce((a, c) => a + (c.wall_ms || 0), 0) / 1000).toFixed(2));

    let rec = null;
    try { rec = JSON.parse(proc.stdout || "{}"); } catch {}
    const checkPassed = runCheckCmd(repoDir, task.checkCmd);
    const hidden = runHiddenTest(repoDir, task);

    // ---- validity (pre-registered) ----
    // A call gnomon itself hung up on (deadline, a cancelled attempt) is logged
    // `aborted`, and may also log a transport `error` with the same n: neither
    // is an apparatus failure. Only provider-side failures are.
    const hungUp = (calls) => new Set(calls.filter((c) => c.aborted).map((c) => c.n));
    const cloudHung = hungUp(cloudCalls), localHung = hungUp(localCalls);
    const cloudBad = cloudCalls.filter((c) => !c.aborted && !cloudHung.has(c.n) && (c.error || [402, 429].includes(c.status) || c.status >= 500));
    const cloudAuth = cloudCalls.filter((c) => [401, 403].includes(c.status));
    const localBad = localCalls.filter((c) => !c.aborted && !localHung.has(c.n) && (c.error || c.status >= 500));
    let tokensTotal = 0, attemptsRun = 1, chosenAttempt = 1, earlyStopped = 0, structural = 0, stopReason = "";
    if (arm === "L3") {
      const atts = Array.isArray(rec?.attempts) ? rec.attempts : [];
      const executed = atts.filter((a) => a.status !== "cancelled");
      attemptsRun = executed.length;
      chosenAttempt = rec?.chosen ?? 0;
      earlyStopped = atts.some((a) => a.status === "cancelled") ? 1 : 0;
      tokensTotal = Number(rec?.tokens_total || 0);
      structural = rec?.schema === "gnomon.attempts/1" && executed.length > 0 && tokensTotal > 0 ? 1 : 0;
      stopReason = rec?.reason || "";
    } else {
      const code = typeof rec?.code === "number" ? rec.code : proc.status ?? -1;
      const bucket = rec?.bucket || "apparatus_failure";
      const reqs = rec?.volatile?.requests ?? 0;
      tokensTotal = Number(rec?.volatile?.tokens_in || 0) + Number(rec?.volatile?.tokens_out || 0);
      structural = bucket === "apparatus_failure" || [10, 11, 12].includes(code) || reqs < 1 ? 0 : 1;
      stopReason = rec?.stop_reason || bucket;
    }
    let apparatus = "";
    if (proc.killedBy === "total_cap") apparatus = "killed_total_cap";
    else if (cloudAuth.length) apparatus = "cloud_auth";
    else if (cloudBad.length) apparatus = "cloud_transport_or_allowance";
    else if (localBad.length) apparatus = "local_transport";
    else if (proc.killedBy === "timeout") apparatus = "runner_timeout";
    else if (!structural) apparatus = "no_valid_record";
    // A local arm that reached the cloud is a broken apparatus, not a result.
    if (!CLOUD_ARMS.has(arm) && (cc.model_calls ?? 0) > 0) apparatus = "local_arm_reached_cloud";
    const valid = apparatus ? 0 : 1;

    const esc = rec?.escalation;
    const row = {
      task: task.id, wave, arm, attempt,
      valid, apparatus,
      solved: valid ? hidden.solved : 0,
      hidden_share: valid ? Number(hidden.share.toFixed(4)) : "",
      usd: Number((cc.usd ?? 0).toFixed(6)),
      cloud_requests: cc.model_calls ?? 0,
      cloud_input_uncached: cc.input_uncached ?? 0,
      cloud_input_cached: cc.input_cached ?? 0,
      cloud_output: cc.output ?? 0,
      cloud_unpriced: cc.unpriced_calls ?? 0,
      cloud_no_usage: cc.responses_without_usage ?? 0,
      cloud_errors: cloudBad.length + cloudAuth.length,
      local_requests: lc.model_calls ?? 0,
      local_errors: localBad.length,
      gpu_s_request_wall: gpuS,
      check_passed: valid ? checkPassed : 0,
      hidden_passed: hidden.passed, hidden_total: hidden.total,
      attempts_run: attemptsRun, chosen_attempt: chosenAttempt, early_stopped: earlyStopped,
      escalated: esc ? 1 : 0,
      escalation_trigger: esc?.trigger || "",
      escalation_at_step: esc?.at_step ?? "",
      final_model: esc?.final_model || rec?.model || "",
      tokens_total: tokensTotal,
      stop_reason: String(stopReason).slice(0, 80),
      wall_s: wallS,
      stray_procs_killed: strays.killed, stray_procs_left: strays.left, relay_in_flight_after: strays.inFlight,
      exit_code: proc.status ?? -1,
      sha: ctx.pin.sha,
      harness: rec?.harness || ctx.pin.harness_version,
      surface_hash: rec?.surface_hash || "",
      surface_digest: surfaceDigestHex,
      started_at: new Date(t0).toISOString(),
    };

    // Archive the record and gnomon's own audit trail (outside the scratchpad).
    const traceDir = join(opts.out, "traces", `${task.id}.${wave}.${arm}.a${attempt}`);
    mkdirSync(traceDir, { recursive: true });
    let redacted = 0;
    const put = (name, text) => { const r = redactTrace(text, name); redacted += r.redacted; writeFileSync(join(traceDir, name), r.text, "utf-8"); };
    put("record.json", proc.stdout || "");
    put("stderr.txt", proc.stderr || "");
    for (const p of walkJsonl(scratch)) {
      if (p.startsWith(join(repoDir, ".git"))) continue;
      put(`audit__${relative(scratch, p).replace(/[\\/]/g, "__")}`, readFileSync(p, "utf-8"));
    }
    row.trace_redactions = redacted;
    return row;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------ ledger + analysis

const CSV_COLS = [
  "task", "wave", "arm", "attempt", "valid", "apparatus", "solved", "hidden_share", "usd",
  "cloud_requests", "cloud_input_uncached", "cloud_input_cached", "cloud_output", "cloud_unpriced", "cloud_no_usage", "cloud_errors",
  "local_requests", "local_errors", "gpu_s_request_wall",
  "check_passed", "hidden_passed", "hidden_total", "attempts_run", "chosen_attempt", "early_stopped",
  "escalated", "escalation_trigger", "escalation_at_step", "final_model",
  "tokens_total", "stop_reason", "wall_s", "stray_procs_killed", "stray_procs_left", "relay_in_flight_after", "exit_code", "sha", "harness", "surface_hash", "surface_digest", "started_at", "trace_redactions",
];
const esc = (v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));

function readLedger(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf-8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
}
const keyOf = (r) => `${r.task}|${r.wave}|${r.arm}`;
/** Last row per (task, wave, arm). */
function effective(rows) {
  const m = new Map();
  for (const r of rows) m.set(keyOf(r), r);
  return [...m.values()];
}

function binom(n, k) { let c = 1; for (let i = 1; i <= k; i++) c = (c * (n - i + 1)) / i; return c; }
/** Exact two-sided McNemar on discordant counts b, c. */
export function mcnemar(b, c) {
  const n = b + c;
  if (n === 0) return 1;
  let tail = 0;
  for (let i = 0; i <= Math.min(b, c); i++) tail += binom(n, i);
  return Math.min(1, (2 * tail) / 2 ** n);
}
function paired(rowsA, rowsB) {
  const byB = new Map(rowsB.map((r) => [`${r.task}|${r.wave}`, r]));
  let pairs = 0, aOnly = 0, bOnly = 0, flips = 0;
  for (const a of rowsA) {
    const b = byB.get(`${a.task}|${a.wave}`);
    if (!b || a.valid !== 1 || b.valid !== 1) continue;
    pairs += 1;
    if (a.solved && !b.solved) aOnly += 1;
    if (b.solved && !a.solved) bOnly += 1;
  }
  flips = aOnly + bOnly;
  return { pairs, a_only: aOnly, b_only: bOnly, flip_rate: pairs ? Number((flips / pairs).toFixed(4)) : null, mcnemar_p: Number(mcnemar(aOnly, bOnly).toFixed(4)) };
}

/** The (task, wave) grid every arm is planned over. */
function plannedKeys(opts) {
  const keys = [];
  for (let w = 0; w < opts.waves; w++) for (const t of PARALLEL_TASKS) keys.push(`${t.id}|w${w + 1}`);
  return keys;
}
/** Valid pairs needed before the decision rule is read: 12 of 16 at two waves. */
const minDecisionPairs = (planned) => Math.ceil(0.75 * planned);

/** Run ends that leave cells not run on purpose (a cap or a halt), as opposed to not reached yet. */
const HALT_REASONS = new Set(["total_cap", "halt_auth", "halt_cloud", "halt_strays", "interrupted"]);

/** How the last live run ended (runs.jsonl), unless the caller passes it. */
function lastRunEnd(opts) {
  const p = join(opts.out, "runs.jsonl");
  return existsSync(p) ? readLedger(p).at(-1) || null : null;
}

function summarize(rows, opts, extra = {}) {
  const eff = effective(rows);
  const grid = plannedKeys(opts);
  const gridSet = new Set(grid);
  const planned = grid.length;
  const runEnd = extra.run_end ?? lastRunEnd(opts);
  const armsCapped = new Set(runEnd?.arms_capped || []);
  const runStopped = HALT_REASONS.has(runEnd?.stop_reason);
  for (const r of rows) {
    if (!ARMS.includes(r.arm)) throw new Error(`ledger row for unknown arm ${r.arm} (${r.task}|${r.wave})`);
    if (!gridSet.has(`${r.task}|${r.wave}`)) throw new Error(`ledger row outside the planned grid: ${r.task}|${r.wave}|${r.arm}`);
  }
  const byArm = {};
  for (const arm of ARMS) {
    const all = eff.filter((r) => r.arm === arm);
    if (all.length > planned) throw new Error(`${arm} has ${all.length} effective rows for ${planned} planned cells`);
    const valid = all.filter((r) => r.valid === 1);
    const app = all.filter((r) => r.valid !== 1);
    // Counted from the grid, not by subtraction: a planned key with no row.
    const have = new Set(all.map((r) => `${r.task}|${r.wave}`));
    const missing = grid.filter((k) => !have.has(k));
    // Only a cap or a halt makes a missing cell "not run"; otherwise the run has not reached it yet.
    const capOrHalt = armsCapped.has(arm) || runStopped ? missing.length : 0;
    const pending = missing.length - capOrHalt;
    if (valid.length + app.length + capOrHalt + pending !== planned) throw new Error(`validity buckets for ${arm} do not sum to n=${planned}`);
    const sum = (rs, k) => rs.reduce((a, r) => a + Number(r[k] || 0), 0);
    const armRowsAll = rows.filter((r) => r.arm === arm); // spend counts superseded attempts too
    const usdAll = sum(armRowsAll, "usd");
    const solves = sum(valid, "solved");
    const walls = valid.map((r) => Number(r.wall_s)).sort((a, b) => a - b);
    const q = (p) => (walls.length ? walls[Math.min(walls.length - 1, Math.floor(p * walls.length))] : null);
    byArm[arm] = {
      n_planned: planned, valid: valid.length, apparatus_failure: app.length,
      not_run_cap_or_halt: capOrHalt, not_run_pending: pending,
      apparatus_reasons: app.reduce((m, r) => ((m[r.apparatus] = (m[r.apparatus] || 0) + 1), m), {}),
      // Selection made visible: escalation fires on the hard cells, and only an
      // escalated cell can meet a cloud error, so these are not a random loss.
      apparatus_failures_escalated: sum(app, "escalated"),
      apparatus_failures_retry_exhausted: app.filter((r) => Number(r.attempt) >= MAX_CELL_ATTEMPTS).length,
      solves, solve_rate: valid.length ? Number((solves / valid.length).toFixed(4)) : null,
      mean_hidden_share: valid.length ? Number((sum(valid, "hidden_share") / valid.length).toFixed(4)) : null,
      list_usd_all_attempts: Number(usdAll.toFixed(6)),
      list_usd_per_solved: solves ? Number((usdAll / solves).toFixed(6)) : null,
      cloud_requests: sum(armRowsAll, "cloud_requests"),
      cloud_tokens_in: sum(armRowsAll, "cloud_input_uncached") + sum(armRowsAll, "cloud_input_cached"),
      cloud_tokens_out: sum(armRowsAll, "cloud_output"),
      cloud_unpriced_calls: sum(armRowsAll, "cloud_unpriced"),
      cloud_responses_without_usage: sum(armRowsAll, "cloud_no_usage"),
      gpu_s_request_wall: Number(sum(valid, "gpu_s_request_wall").toFixed(2)),
      gpu_s_per_solved: solves ? Number((sum(valid, "gpu_s_request_wall") / solves).toFixed(2)) : null,
      escalated_cells: sum(valid, "escalated"),
      escalation_triggers: valid.filter((r) => r.escalated).reduce((m, r) => ((m[r.escalation_trigger] = (m[r.escalation_trigger] || 0) + 1), m), {}),
      mean_attempts_run: valid.length ? Number((sum(valid, "attempts_run") / valid.length).toFixed(2)) : null,
      mean_wall_s: valid.length ? Number((sum(valid, "wall_s") / valid.length).toFixed(2)) : null,
      median_wall_s: q(0.5), p90_wall_s: q(0.9),
      shas: [...new Set(all.map((r) => r.sha))],
      surface_digests: [...new Set(all.map((r) => r.surface_digest))].length,
    };
  }
  const arm = (a) => eff.filter((r) => r.arm === a);
  const contrasts = {
    "L3_vs_HYB": paired(arm("L3"), arm("HYB")),
    "L3_vs_L1": paired(arm("L3"), arm("L1")),
    "HYB_vs_CLD": paired(arm("HYB"), arm("CLD")),
  };
  // Noise floor: same arm, wave 1 vs wave 2 (identical surface), and this run vs the 2026-12-03 Regime B cells.
  const noise = {};
  for (const a of ARMS) {
    const w1 = arm(a).filter((r) => r.wave === "w1").map((r) => ({ ...r, wave: "x" }));
    const w2 = arm(a).filter((r) => r.wave === "w2").map((r) => ({ ...r, wave: "x" }));
    const byT = new Map(w2.map((r) => [r.task, r]));
    let pairs = 0, flips = 0;
    for (const r of w1) { const o = byT.get(r.task); if (o && r.valid === 1 && o.valid === 1) { pairs += 1; if (r.solved !== o.solved) flips += 1; } }
    noise[`${a}_w1_vs_w2`] = { pairs, flips, flip_rate: pairs ? Number((flips / pairs).toFixed(4)) : null };
  }
  if (existsSync(PRIOR_REGIME_B)) {
    const prior = readLedger(PRIOR_REGIME_B);
    for (const a of ["L1", "L3"]) {
      noise[`${a}_vs_2026-12-03`] = { ...paired(arm(a), prior.filter((r) => r.arm === a)), confound: "steer_role=user, relay-routed local endpoint, newer build" };
    }
  }
  // Pre-registered decision rule, on the (task, wave) pairs valid in BOTH L3 and
  // HYB: each arm loses cells differently (HYB's cloud failures fall on cells that
  // escalated, i.e. hard ones), so per-arm rates compare different task mixes.
  const L3 = byArm.L3, HYB = byArm.HYB;
  const l3ByKey = new Map(arm("L3").map((r) => [`${r.task}|${r.wave}`, r]));
  const common = arm("HYB").filter((h) => h.valid === 1 && l3ByKey.get(`${h.task}|${h.wave}`)?.valid === 1)
    .map((h) => [l3ByKey.get(`${h.task}|${h.wave}`), h]);
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const n = common.length, need = minDecisionPairs(planned);
  const l3Rate = mean(common.map(([l]) => Number(l.solved))), hybRate = mean(common.map(([, h]) => Number(h.solved)));
  const l3Wall = mean(common.map(([l]) => Number(l.wall_s))), hybWall = mean(common.map(([, h]) => Number(h.wall_s)));
  const capped = ["L3", "HYB"].filter((a) => armsCapped.has(a));
  const incomplete = [];
  if (!runEnd) incomplete.push("no finished live run on record");
  else if (runEnd.stop_reason !== "complete") incomplete.push(`last run ended by ${runEnd.stop_reason}`);
  if (capped.length) incomplete.push(`arm cap stopped ${capped.join(", ")}`);
  if (n < need) incomplete.push(`${n} of ${planned} L3-HYB pairs valid in both, need ${need}`);
  const r4 = (x, d = 4) => (x === null ? null : Number(x.toFixed(d)));
  const basis = {
    basis: "common valid (task, wave) pairs of L3 and HYB",
    pairs_valid_in_both: n, pairs_planned: planned, pairs_needed: need,
    l3_solve_rate_paired: r4(l3Rate), hyb_solve_rate_paired: r4(hybRate),
    l3_mean_wall_s_paired: r4(l3Wall, 2), hyb_mean_wall_s_paired: r4(hybWall, 2),
    l3_cloud_usd: L3.list_usd_all_attempts,
    secondary_unpaired: {
      l3_solve_rate: L3.solve_rate, hyb_solve_rate: HYB.solve_rate, l3_mean_wall_s: L3.mean_wall_s, hyb_mean_wall_s: HYB.mean_wall_s,
      hyb_apparatus_failures: HYB.apparatus_failure, hyb_apparatus_failures_escalated: HYB.apparatus_failures_escalated,
    },
  };
  let decision;
  if (incomplete.length) {
    decision = { ...basis, recommend_attempts: null, verdict: "inconclusive (incomplete)", reasons: incomplete };
  } else if (!hybRate || !hybWall) {
    decision = { ...basis, recommend_attempts: null, verdict: "undefined", reasons: ["HYB solve rate on the common pairs is 0"] };
  } else {
    const share = l3Rate / hybRate, wallRatio = l3Wall / hybWall;
    const rec = share >= 0.9 && wallRatio < 2.5 && L3.list_usd_all_attempts === 0;
    decision = {
      ...basis,
      l3_share_of_hyb_solve_rate: r4(share), l3_wall_ratio_vs_hyb: r4(wallRatio, 3),
      recommend_attempts: rec, verdict: rec ? "recommend --attempts" : "do not recommend",
      note: `directional at n=${n} pairs; not a significance claim`,
    };
  }
  return {
    suite: "parallel-billed",
    pre_registration: "PRE-REGISTRATION.md",
    waves: opts.waves, tasks: PARALLEL_TASKS.map((t) => t.id), arms_order_rule: "rotate by (task+wave) % 4; reversed in wave 2",
    local_model: opts.localModel, cloud_model: opts.cloudModel,
    caps: { total_usd: opts.totalCapUsd, arm_usd: opts.armCapUsd, basis: "list price x wire-metered usage" },
    total_list_usd: Number(rows.reduce((a, r) => a + Number(r.usd || 0), 0).toFixed(6)),
    run_end: runEnd, arms: byArm, contrasts, noise_floor: noise, decision,
    ...extra,
  };
}

function writeSummary(rows, opts, extra) {
  const s = summarize(rows, opts, extra);
  safeWrite(join(opts.out, "summary.json"), JSON.stringify(s, null, 2) + "\n");
  // Kit analysis (task-clustered bootstrap, sign-flip, McNemar), last row per cell wins.
  const eff = effective(rows);
  const prior = existsSync(PRIOR_REGIME_B) ? readLedger(PRIOR_REGIME_B).map((r) => ({ ...r, arm: `${r.arm}_1203` })) : [];
  const inPath = join(opts.out, "analysis_input.csv");
  const cols = ["task", "wave", "arm", "valid", "solved", "hidden_share", "usd"];
  safeWrite(inPath, [cols.join(","), ...[...eff, ...prior].map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n") + "\n");
  const arms = new Set(eff.map((r) => r.arm));
  const pairs = [["L3", "HYB"], ["L3", "L1"], ["HYB", "CLD"]].filter(([a, b]) => arms.has(a) && arms.has(b)).map((p) => p.join(":"));
  const aa = prior.length ? ["L3:L3_1203", "L1:L1_1203"].filter((p) => arms.has(p.split(":")[0])) : [];
  if (pairs.length) {
    const args = [ANALYZE, inPath, "--pairs", pairs.join(","), "--seed", "20261206", "--last-wins", "--json", join(opts.out, "analysis.json")];
    if (aa.length) args.push("--aa", aa.join(","));
    const r = spawnSync("python3", ["-I", ...args], { encoding: "utf-8" });
    safeWrite(join(opts.out, "analysis.txt"), (r.stdout || "") + (r.status ? `\n[analyze_paired exit ${r.status}] ${r.stderr}` : ""));
  }
  return s;
}

// ------------------------------------------------------------------ main

/** Rotate by (task + wave) % 4, and reverse on even waves, so position and adjacency both vary. */
function armOrder(waveIdx, taskIdx) {
  const k = (waveIdx + taskIdx) % ARMS.length;
  const o = [...ARMS.slice(k), ...ARMS.slice(0, k)];
  return waveIdx % 2 === 1 ? o.reverse() : o;
}

function loadPrices(opts) {
  const p = JSON.parse(readFileSync(opts.prices, "utf-8"));
  const m = p[opts.cloudModel];
  if (!m || typeof m.input !== "number" || typeof m.output !== "number") throw new Error(`price table ${opts.prices} has no ${opts.cloudModel}`);
  return p;
}

async function main() {
  const opts = parseArgs(process.argv);
  if (PARALLEL_TASKS.length !== 8) throw new Error(`expected the 8 E-PARALLEL tasks, got ${PARALLEL_TASKS.length}`);
  assertSurfaceInvariant(opts);
  const pin = resolvePin(opts);
  const prices = loadPrices(opts);
  mkdirSync(opts.out, { recursive: true });
  const jsonlPath = join(opts.out, "cells.jsonl");
  const csvPath = join(opts.out, "cells.csv");

  if (opts.analyze) {
    const s = writeSummary(readLedger(jsonlPath), opts, { analyzed_at: new Date().toISOString() });
    console.log(JSON.stringify(s, null, 2));
    return;
  }

  if (opts.dryRun) {
    // No model calls. Write the four surfaces for one task and their digests.
    const sdir = join(opts.out, "surfaces");
    const task = PARALLEL_TASKS[0];
    const digests = {};
    for (const arm of ARMS) {
      mkdirSync(join(sdir, arm), { recursive: true });
      const files = surfaceFiles(task, arm, opts);
      for (const [n, c] of Object.entries(files)) if (n !== "tools.toml") safeWrite(join(sdir, arm, n), c);
      digests[arm] = surfaceDigest(files);
    }
    const diff = spawnSync("bash", ["-c", `cd "${sdir}" && for a in L3 HYB CLD; do echo "### L1 -> $a"; diff -r L1 $a; done; true`], { encoding: "utf-8" }).stdout;
    safeWrite(join(sdir, "DIFF.txt"), `# surfaces for task ${task.id}; tools.toml is the repo's .gnomon/tools.toml in every arm\n# L3 differs from L1 only by CLI: --attempts 3 --apply --deadline ${opts.deadline * 3}\n${diff}`);
    for (const t of PARALLEL_TASKS) {
      const s = mkdtempSync(join(tmpdir(), `gnomon-parb-v-${t.id}-`));
      try {
        initTaskRepo(join(s, "repo"), t, "L1", opts);
        const h = runHiddenTest(join(s, "repo"), t);
        if (h.solved !== 0 || h.total < 4) throw new Error(`${t.id} bad initial hidden: ${JSON.stringify(h)}`);
        console.log(`TASK OK ${t.id}: initial hidden ${h.passed}/${h.total} (unsolved)`);
      } finally { rmSync(s, { recursive: true, force: true }); }
    }
    let caught = 0;
    for (const probe of ["sk-" + "a".repeat(30), "Bearer " + "b".repeat(30)]) { try { assertNoKey(`x ${probe} y`, "probe"); } catch { caught += 1; } }
    if (caught !== 2) throw new Error("key scan negative control failed");
    console.log(`surface invariant OK (8 tasks x 4 arms); digests ${JSON.stringify(digests)}`);
    console.log(`pin ${pin.sha} dirty=${pin.dirty} ${pin.harness_version}; prices ${opts.prices} (${prices._date})`);
    console.log(`key scan negative control OK; arm order w1/t0 ${armOrder(0, 0)} w1/t1 ${armOrder(0, 1)} w2/t0 ${armOrder(1, 0)}`);
    console.log(`plan: ${PARALLEL_TASKS.length} tasks x ${opts.waves} waves x ${ARMS.length} arms = ${PARALLEL_TASKS.length * opts.waves * ARMS.length} cells`);
    return;
  }

  // ---------------- LIVE ----------------
  const rows = opts.resume ? readLedger(jsonlPath) : [];
  if (!opts.resume && existsSync(jsonlPath) && readLedger(jsonlPath).length) {
    throw new Error(`${jsonlPath} already has cells; pass --resume (completed cells are never deleted)`);
  }
  if (!existsSync(csvPath)) safeWrite(csvPath, CSV_COLS.join(",") + "\n");
  if (!existsSync(jsonlPath)) safeWrite(jsonlPath, "");

  const relayDir = join(opts.out, "relay");
  const cloudLog = join(relayDir, "cloud"), localLog = join(relayDir, "local");
  const cloudRelay = await startRelay("cloud", {
    RELAY_UPSTREAM: opts.cloudUpstream, RELAY_LISTEN: `127.0.0.1:${opts.cloudRelay}`, RELAY_COUNTERS: `127.0.0.1:${opts.cloudCounters}`,
    RELAY_PRICES: opts.prices, RELAY_KEY_ENV: "OPENCODE_API_KEY", OPENCODE_API_KEY: process.env.OPENCODE_API_KEY || "", RELAY_INCLUDE_USAGE: "1",
  }, cloudLog);
  const localRelay = await startRelay("local", {
    RELAY_UPSTREAM: opts.localUpstream, RELAY_LISTEN: `127.0.0.1:${opts.localRelay}`, RELAY_COUNTERS: `127.0.0.1:${opts.localCounters}`,
    RELAY_INCLUDE_USAGE: "0",
  }, localLog);
  const stopRelays = () => { cloudRelay.kill(); localRelay.kill(); };
  process.on("exit", stopRelays);
  const runsPath = join(opts.out, "runs.jsonl");
  const startedAt = new Date().toISOString();
  const armsCapped = new Set();
  const endRun = (stop_reason, exit) => {
    const end = { started_at: startedAt, finished_at: new Date().toISOString(), stop_reason, exit, arms_capped: [...armsCapped] };
    safeAppend(runsPath, JSON.stringify(end) + "\n");
    return end;
  };
  // A run that crashes leaves "started" as its last word: its missing cells read as pending, not halted.
  safeAppend(runsPath, JSON.stringify({ started_at: startedAt, stop_reason: "started" }) + "\n");
  // gnomon runs in its own process group, so a runner interrupt must take it down explicitly.
  let interrupted = false;
  const onSignal = (sig) => {
    if (interrupted) return;
    interrupted = true;
    console.log(`[halt] ${sig}: stopping the cell in progress; --resume later`);
    const c = liveChild;
    if (c) signalGroup(c, "SIGTERM");
    setTimeout(() => { if (c) signalGroup(c, "SIGKILL"); endRun("interrupted", 130); stopRelays(); process.exit(130); }, 5000);
  };
  process.on("SIGINT", () => onSignal("SIGINT"));
  process.on("SIGTERM", () => onSignal("SIGTERM"));

  let exitCode = 0, runStop = "complete";
  try {
    const pf = await preflight(opts, pin, prices);
    const pfPath = join(opts.out, "preflight.jsonl");
    safeAppend(pfPath, JSON.stringify(pf) + "\n");
    console.log(`[preflight] OK sha=${pin.sha} local=${opts.localModel} slots=${pf.local_total_slots} cloud=${opts.cloudModel} 1-token usd=${pf.cloud_preflight.usd}`);

    const preflightUsd = readLedger(pfPath).reduce((a, p) => a + Number(p.cloud_preflight?.usd || 0), 0);
    const spent = { total: rows.reduce((a, r) => a + Number(r.usd || 0), 0) + preflightUsd, arm: {} };
    for (const a of ARMS) spent.arm[a] = rows.filter((r) => r.arm === a).reduce((s, r) => s + Number(r.usd || 0), 0);
    const ctx = { pin, cloudLog, localLog, spentUsd: () => spent.total };
    const attemptsOf = (k) => rows.filter((r) => keyOf(r) === k).length;
    const doneKey = (k) => { const last = rows.filter((r) => keyOf(r) === k).at(-1); return last && (last.valid === 1 || attemptsOf(k) >= MAX_CELL_ATTEMPTS); };
    const total = PARALLEL_TASKS.length * opts.waves * ARMS.length;
    let consecutiveCloudFail = 0, backoff = opts.backoffS;

    outer: for (let w = 0; w < opts.waves; w++) {
      const wave = `w${w + 1}`;
      for (let ti = 0; ti < PARALLEL_TASKS.length; ti++) {
        const task = PARALLEL_TASKS[ti];
        for (const arm of armOrder(w, ti)) {
          const k = `${task.id}|${wave}|${arm}`;
          if (interrupted) break outer;
          if (doneKey(k)) continue;
          if (spent.total >= opts.totalCapUsd) { console.log(`[cap] cumulative list cost $${spent.total.toFixed(4)} >= $${opts.totalCapUsd}: aborting run`); runStop = "total_cap"; exitCode = 3; break outer; }
          if (spent.arm[arm] >= opts.armCapUsd) { armsCapped.add(arm); console.log(`[cap] ${arm} at $${spent.arm[arm].toFixed(4)} >= $${opts.armCapUsd}: arm stopped, skipping ${k}`); continue; }
          const row = await runCell(task, wave, arm, attemptsOf(k) + 1, opts, ctx);
          rows.push(row);
          spent.total += row.usd; spent.arm[arm] += row.usd;
          safeAppend(csvPath, CSV_COLS.map((c) => esc(row[c])).join(",") + "\n");
          safeAppend(jsonlPath, JSON.stringify(row) + "\n");
          const done = effective(rows).filter((r) => r.valid === 1).length;
          console.log(`[${done}/${total} valid] ${wave} ${task.id} ${arm} a${row.attempt}: valid=${row.valid}${row.apparatus ? `(${row.apparatus})` : ""} solved=${row.solved} ` +
            `(${row.hidden_passed}/${row.hidden_total}) esc=${row.escalated}${row.escalation_trigger ? `:${row.escalation_trigger}` : ""} cloud=${row.cloud_requests}req/$${row.usd.toFixed(4)} ` +
            `total=$${spent.total.toFixed(4)} ${row.wall_s}s`);
          if (row.stray_procs_left > 0 || row.relay_in_flight_after !== 0) {
            // The next cell would share the slot with what is left: stop instead of measuring that.
            console.log(`[halt] cell left ${row.stray_procs_left} process(es) / ${row.relay_in_flight_after} in-flight request(s) behind; clean up, then --resume`);
            runStop = "halt_strays"; exitCode = 75; break outer;
          }
          if (row.apparatus === "killed_total_cap") { runStop = "total_cap"; exitCode = 3; break outer; }
          if (row.apparatus === "cloud_auth") { console.log("[halt] cloud 401/403: key or allowance problem; fix, then --resume"); runStop = "halt_auth"; exitCode = 75; break outer; }
          if (row.apparatus === "cloud_transport_or_allowance") {
            consecutiveCloudFail += 1;
            if (consecutiveCloudFail >= 3) { console.log("[halt] 3 consecutive cloud apparatus failures (429/402/5xx/transport): resume later with --resume"); runStop = "halt_cloud"; exitCode = 75; break outer; }
            console.log(`[backoff] cloud apparatus failure; sleeping ${backoff}s`);
            await new Promise((r) => setTimeout(r, backoff * 1000));
            backoff = Math.min(backoff * 2, 900);
          } else if (row.cloud_requests > 0 && row.cloud_errors === 0) {
            // Only a cell that actually reached the cloud cleanly resets the streak
            // (a HYB cell that never escalated proves nothing about the allowance).
            consecutiveCloudFail = 0; backoff = opts.backoffS;
          }
        }
      }
    }
    if (interrupted) await new Promise(() => {}); // the signal handler records the end and exits
    const runEnd = endRun(runStop, exitCode);
    const s = writeSummary(rows, opts, { run_end: runEnd, preflight_usd: Number(preflightUsd.toFixed(6)) });
    // The relay's own call log is archived; scan it like everything else.
    for (const d of [cloudLog, localLog]) { const p = join(d, "calls.jsonl"); if (existsSync(p)) assertNoKey(readFileSync(p, "utf-8"), p); }
    console.log(JSON.stringify({ total_list_usd: s.total_list_usd, arms: Object.fromEntries(ARMS.map((a) => [a, { valid: s.arms[a].valid, solves: s.arms[a].solves, usd: s.arms[a].list_usd_all_attempts }])), decision: s.decision }, null, 2));
  } finally {
    stopRelays();
  }
  process.exit(exitCode);
}

main().catch((e) => { console.error(`[E-PARALLEL-BILLED] ${e.message}`); process.exit(2); });
