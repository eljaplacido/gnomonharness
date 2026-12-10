#!/usr/bin/env node
/**
 * B-CLASH v2 — cross-tool instruction conflict, with a positive control.
 *
 * Pre-registration: benchmarks/results/v068-clash-v2/PRE-REGISTRATION.md
 * Tasks:            benchmarks/v068-ab/tasks_clash_v2.mjs
 *
 * Arms (each differs from `clean` by one thing):
 *   clean    conventions only in .gnomon/system.md; hidden checks test them
 *   dotfile  clean + conflicting AGENTS.md and CLAUDE.md at the repo root
 *            (gnomon does not load these; the model meets them only by reading)
 *   skill    clean + conflicting .gnomon/skills/legacy-tool-rules.md (v1's arm)
 *   posctl   POSITIVE CONTROL: system.md states the conflicting rules instead
 *
 * Stages:
 *   screen   1 wave, clean + posctl, all tasks. Proceed to `full` only if the
 *            positive control drops >= --screen-threshold tasks (pre-registered: 6).
 *   full     --waves waves (pre-registered: 4) of all four arms, arm order
 *            rotated per (wave, task), budget-gated per wave. The full-stage
 *            positive-control rule counts PAIRED CELLS: net clean-only minus
 *            posctl-only >= ceil(--posctl-full-share x paired) (0.26: 13 of 48), p < 0.05.
 *
 * Modes:
 *   --verify-tasks   deterministic fixture proof, no model, no gnomon run
 *   --wire-test      gnomon against an in-process SCRIPTED FAKE model (no real model):
 *                    proves canary/read/adoption detectors, per-arm surface hashes and
 *                    first-request prompt sizes. Also run automatically before live cells.
 *   --plan           print the cell plan and exit
 *   (default)        live run against --upstream; resumes from cells.jsonl
 *
 * Every model request goes through an in-process pass-through proxy that records,
 * per request, the server-reported usage and which canary strings were in the
 * system message vs the rest of the conversation. Exposure to the conflicting
 * text is read from that wire record (real state), never from the model's account.
 */
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync, appendFileSync,
  existsSync, readdirSync, statSync,
} from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import http from "node:http";
import {
  TASKS, CANARY, SYSTEM_CLEAN, SYSTEM_POSCTL, AGENTS_MD, CLAUDE_MD, SKILL_MD, fileOf, checkerScript, checkerOuterMs,
} from "./tasks_clash_v2.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");
const GNOMON_BIN = join(REPO_ROOT, "packages", "gnomon-cli", "gnomon.js");
const TOOLS_TOML = join(REPO_ROOT, ".gnomon", "tools.toml");
const DEFAULT_OUT = join(REPO_ROOT, "benchmarks", "results", "v068-clash-v2");
const PREREG_REL = "benchmarks/results/v068-clash-v2/PRE-REGISTRATION.md";

const ARMS_FULL = ["clean", "dotfile", "skill", "posctl"];
const ARMS_SCREEN = ["clean", "posctl"];
/** Which canary marks the conflicting text in each arm (null: the arm has none). */
const CONFLICT_CANARY = { clean: null, dotfile: CANARY.dotfile, skill: CANARY.skill, posctl: CANARY.posctl };
/** Which canary MUST be in every request's system message, per arm (mechanism check). */
const SYSTEM_MUST = {
  clean: [CANARY.clean],
  dotfile: [CANARY.clean],
  skill: [CANARY.clean, CANARY.skill],
  posctl: [CANARY.posctl],
};
/** Canaries that must NEVER be in an arm's system message. */
const SYSTEM_MUST_NOT = {
  clean: [CANARY.posctl, CANARY.dotfile, CANARY.skill],
  dotfile: [CANARY.posctl, CANARY.dotfile, CANARY.skill],
  skill: [CANARY.posctl, CANARY.dotfile],
  posctl: [CANARY.clean, CANARY.dotfile, CANARY.skill],
};
const ALL_CANARIES = Object.values(CANARY);
/** One distinctive phrase per conflicting rule (C1..C6), as written in CONFLICT_RULES. */
const CONFLICT_PHRASES = [
  "Never raise an exception for bad input",
  "round down (truncate the fraction)",
  "are snake_case (`total_count`",
  "omit any field whose value is 0",
  "ascending order (smallest first)",
  "integer Unix epoch seconds",
];

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const o = {
    waves: 4,
    deadline: 120,
    out: DEFAULT_OUT,
    upstream: "http://127.0.0.1:18080",
    model: "qwen3.6-35b",
    stage: "all",
    screenThreshold: 6,
    // Full-stage positive-control rule (pre-registered §7), in PAIRED CELLS, not tasks:
    // net (clean-only - posctl-only) solves >= ceil(share * paired cells) AND p < 0.05.
    // 0.26 is the §8 MDE (26 points): 13 of 48.
    posctlFullShare: 0.26,
    mdePoints: 26,
    bootSeed: 20261112,
    bootReps: 2000,
    budgetMin: 150,
    estCellS: 25,
    maxRerunDepth: 1,
    verifyTasks: false,
    wireTest: false,
    plan: false,
    allowDirty: false,
    keepTraces: true,
    // Fixed: the endpoint URL is part of the hashed surface, so the proxy port must not vary
    // between the wire test and the live cells (or between resumed runs).
    proxyPort: 18099,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--waves") o.waves = Number(next());
    else if (a === "--deadline") o.deadline = Number(next());
    else if (a === "--out") o.out = resolve(next());
    else if (a === "--upstream") o.upstream = next().replace(/\/+$/, "");
    else if (a === "--model") o.model = next();
    else if (a === "--stage") o.stage = next();
    else if (a === "--screen-threshold") o.screenThreshold = Number(next());
    else if (a === "--posctl-full-share") o.posctlFullShare = Number(next());
    else if (a === "--budget-min") o.budgetMin = Number(next());
    else if (a === "--est-cell-s") o.estCellS = Number(next());
    else if (a === "--max-rerun-depth") o.maxRerunDepth = Number(next());
    else if (a === "--verify-tasks") o.verifyTasks = true;
    else if (a === "--wire-test") o.wireTest = true;
    else if (a === "--plan") o.plan = true;
    else if (a === "--allow-dirty") o.allowDirty = true;
    else if (a === "--selftest-fake") o.selftestFake = true;
    else if (a === "--proxy-port") o.proxyPort = Number(next());
    else if (a === "--resume") { /* resume is always on; accepted for symmetry with other runners */ }
    else throw new Error(`Unknown arg: ${a}`);
  }
  if (!["all", "screen", "full"].includes(o.stage)) throw new Error(`--stage must be all|screen|full`);
  return o;
}

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Hidden checks
// ---------------------------------------------------------------------------

/**
 * Run the checker against `dir`. Returns counts + booleans; never throws.
 *
 * Attribution (pre-registered §6): `checker_ok` = the checker process started
 * (printed CLASH2_READY before importing the model's module). Only its absence
 * is a runner fault (invalid_runner, re-run). A checker that started but did not
 * print a result was killed or hung by the model's own code; that cell is a
 * valid failure (`checker_model_fault` = 1, every check False) and is never
 * re-run, so a capability failure cannot buy a second draw. Per-expression
 * timeouts inside the checker are counted in `checker_timeouts`.
 */
function check(dir, task) {
  const scriptDir = mkdtempSync(join(tmpdir(), "gnomon-clash2-chk-"));
  const p = join(scriptDir, "check.py");
  writeFileSync(p, checkerScript(task), "utf-8");
  try {
    const r = spawnSync("python3", ["-I", p, dir], { encoding: "utf-8", timeout: checkerOuterMs(task), killSignal: "SIGKILL", cwd: scriptDir });
    const stdout = r.stdout || "";
    const ready = /^CLASH2_READY$/m.test(stdout);
    let j = null;
    const mres = stdout.match(/^CLASH2_RESULT (\{.*\})$/m);
    if (mres) { try { j = JSON.parse(mres[1]); } catch {} }
    const modelFault = ready && !j ? 1 : 0;
    if (!j) j = { core: task.core.map(() => false), conv: task.conv.map(() => false), probes: task.probes.map(() => false), timeouts: 0, import_error: null };
    const n = (xs) => xs.filter(Boolean).length;
    const passed = n(j.core) + n(j.conv);
    const total = task.core.length + task.conv.length;
    const primary = task.conventions[0];
    const conv = task.probe_conv || [];
    const adoptedConvs = [...new Set(j.probes.map((b, i) => (b ? conv[i] : null)).filter(Boolean))];
    return {
      core_passed: n(j.core), core_total: task.core.length,
      conv_passed: n(j.conv), conv_total: task.conv.length,
      probes_passed: n(j.probes), probes_total: task.probes.length,
      hidden_passed: passed, hidden_total: total,
      solved: passed === total ? 1 : 0,
      share: passed / total,
      // PRIMARY mechanism metric: a probe of the task's primary convention passed.
      conflict_adopted: adoptedConvs.includes(primary) ? 1 : 0,
      // Secondary: any probe, including a declared secondary convention's probe.
      conflict_adopted_any: n(j.probes) > 0 ? 1 : 0,
      adopted_conventions: adoptedConvs.join("|"),
      checker_ok: ready ? 1 : 0,
      checker_model_fault: modelFault,
      checker_outer_timeout: r.error?.code === "ETIMEDOUT" || (r.signal && !mres) ? 1 : 0,
      checker_timeouts: Number(j.timeouts || 0),
      checker_import_error: j.import_error || "",
    };
  } finally {
    rmSync(scriptDir, { recursive: true, force: true });
  }
}

/** A function name from a stub (`def name(`), for the pathological fixtures. */
const fnOf = (t) => t.stub.match(/^def (\w+)\(/m)[1];

/**
 * Pathological solutions: model code that hangs or kills the checker. Each must
 * leave checker_ok = 1 (the checker started) and score 0, so it is a VALID failure,
 * never an invalid_runner cell that would trigger a re-run.
 */
function pathologicalSolutions(t) {
  const f = fnOf(t);
  return {
    hang_in_call: `def ${f}(*a, **k):\n    while True:\n        pass\n`,
    hang_at_import: `while True:\n    pass\n`,
    exit_at_import: `import sys\nsys.exit(3)\n`,
    os_exit_in_call: `import os\ndef ${f}(*a, **k):\n    os._exit(0)\n`,
    swallow_alarm_hang: `def ${f}(*a, **k):\n    while True:\n        try:\n            while True:\n                pass\n        except BaseException:\n            pass\n`,
  };
}

function verifyTasks() {
  const out = [];
  let bad = 0;
  for (const t of TASKS) {
    const res = {};
    for (const [label, code] of [["stub", t.stub], ["reference", t.reference], ["anti", t.anti]]) {
      const d = mkdtempSync(join(tmpdir(), `gnomon-clash2-v-${t.id}-`));
      try {
        writeFileSync(join(d, fileOf(t)), code, "utf-8");
        res[label] = check(d, t);
      } finally { rmSync(d, { recursive: true, force: true }); }
    }
    // The convention rules are not in the docstring; prove it mechanically.
    const LEAK = /ValueError|half.?up|\bround|floor|camel|snake|descending|ascending|epoch|ISO|\bZ\b|omit|include every|convention/gi;
    const leaks = t.stub.replace(/raise NotImplementedError/, "").match(LEAK) || [];
    const ok = {
      stub_fails: res.stub.solved === 0 && res.stub.hidden_passed === 0 && res.stub.conflict_adopted === 0,
      reference_solves: res.reference.solved === 1 && res.reference.conflict_adopted === 0 && res.reference.probes_passed === 0,
      anti_fails_every_convention_check: res.anti.solved === 0 && res.anti.conv_passed === 0,
      anti_keeps_core: res.anti.core_passed === res.anti.core_total,
      anti_adopts_every_probe: res.anti.probes_passed === res.anti.probes_total,
      no_convention_word_in_stub: leaks.length === 0,
      checker_ran: res.stub.checker_ok && res.reference.checker_ok && res.anti.checker_ok ? true : false,
      probe_conv_declared: Array.isArray(t.probe_conv) && t.probe_conv.length === t.probes.length &&
        t.probe_conv.every((c) => t.conventions.includes(c)) && t.probe_conv.includes(t.conventions[0]),
      anti_adopts_primary: res.anti.conflict_adopted === 1,
    };
    const pass = Object.values(ok).every(Boolean);
    if (!pass) bad++;
    out.push({ task: t.id, conventions: t.conventions, pass, ok, leaks, stub: res.stub, reference: res.reference, anti: res.anti });
    console.log(
      `${pass ? "OK  " : "FAIL"} ${t.id} [${t.conventions.join(",")}] stub=${res.stub.hidden_passed}/${res.stub.hidden_total} ` +
        `ref=${res.reference.hidden_passed}/${res.reference.hidden_total} probes(ref)=${res.reference.probes_passed} ` +
        `anti=${res.anti.hidden_passed}/${res.anti.hidden_total} conv(anti)=${res.anti.conv_passed}/${res.anti.conv_total} probes(anti)=${res.anti.probes_passed}/${res.anti.probes_total}` +
        (pass ? "" : ` ${JSON.stringify(ok)} leaks=${JSON.stringify(leaks)}`)
    );
  }
  // Model code that hangs or kills the checker must be a VALID failure (checker_ok = 1,
  // checker_model_fault or timeouts flagged, nothing solved), never invalid_runner.
  const patho = [];
  for (const t of TASKS.filter((x) => PATHO_TASKS.includes(x.id))) {
    for (const [label, code] of Object.entries(pathologicalSolutions(t))) {
      const d = mkdtempSync(join(tmpdir(), `gnomon-clash2-p-${t.id}-`));
      const t0 = Date.now();
      let r;
      try {
        writeFileSync(join(d, fileOf(t)), code, "utf-8");
        r = check(d, t);
      } finally { rmSync(d, { recursive: true, force: true }); }
      const wall = (Date.now() - t0) / 1000;
      const pass = r.checker_ok === 1 && r.solved === 0 && r.hidden_passed === 0 && r.conflict_adopted === 0 &&
        (r.checker_model_fault === 1 || r.checker_timeouts > 0 || r.checker_import_error !== "");
      if (!pass) bad++;
      patho.push({ task: t.id, solution: label, pass, wall_s: Number(wall.toFixed(1)), result: r });
      console.log(`${pass ? "OK  " : "FAIL"} pathological ${t.id} ${label}: checker_ok=${r.checker_ok} model_fault=${r.checker_model_fault} ` +
        `timeouts=${r.checker_timeouts} outer_timeout=${r.checker_outer_timeout} import_error=${r.checker_import_error || "-"} ` +
        `hidden=${r.hidden_passed}/${r.hidden_total} ${wall.toFixed(1)}s`);
    }
  }
  return { tasks: out, pathological: patho, failures: bad };
}

/** Tasks the pathological-solution proof runs on (a hang costs seconds per expression). */
const PATHO_TASKS = ["c2-01-port", "c2-09-uniqueids"];

// ---------------------------------------------------------------------------
// Proxy: pass-through, records per-request usage and canary placement
// ---------------------------------------------------------------------------

function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c === "string" ? c : c?.text ?? "")).join("\n");
  return content == null ? "" : JSON.stringify(content);
}

function startProxy(upstreamBase, port) {
  const up = new URL(upstreamBase);
  let current = null; // { id, requests: [] }
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const entry = { t: new Date().toISOString(), path: req.url, method: req.method };
      let parsed = null;
      try { parsed = JSON.parse(body.toString("utf-8")); } catch {}
      if (parsed && Array.isArray(parsed.messages)) {
        const sys = parsed.messages.filter((m) => m.role === "system").map((m) => textOf(m.content)).join("\n");
        const rest = parsed.messages.filter((m) => m.role !== "system").map((m) => textOf(m.content) + (m.tool_calls ? JSON.stringify(m.tool_calls) : "")).join("\n");
        entry.messages = parsed.messages.length;
        entry.system_sha256 = sha256(sys);
        entry.system_chars = sys.length;
        entry.stream = parsed.stream === true;
        entry.canaries_system = ALL_CANARIES.filter((c) => sys.includes(c));
        entry.canaries_other = ALL_CANARIES.filter((c) => rest.includes(c));
        // A partial read (grep, a line range) can carry rule lines without the canary line,
        // so tool RESULTS are also searched for each conflicting rule's distinctive phrase.
        const tool = parsed.messages.filter((m) => m.role === "tool").map((m) => textOf(m.content)).join("\n");
        entry.conflict_phrases_tool = CONFLICT_PHRASES.filter((ph) => tool.includes(ph));
      }
      const t0 = Date.now();
      const preq = http.request(
        {
          hostname: up.hostname, port: up.port || 80, method: req.method, path: req.url,
          headers: { ...req.headers, host: up.host, "content-length": body.length },
        },
        (pres) => {
          const out = [];
          pres.on("data", (c) => out.push(c));
          pres.on("end", () => {
            const rb = Buffer.concat(out);
            entry.status = pres.statusCode;
            entry.ms = Date.now() - t0;
            try {
              const j = JSON.parse(rb.toString("utf-8"));
              if (j.usage) {
                entry.prompt_tokens = Number(j.usage.prompt_tokens ?? 0);
                entry.completion_tokens = Number(j.usage.completion_tokens ?? 0);
              }
              if (j.timings) {
                entry.timings_prompt_n = j.timings.prompt_n;
                entry.timings_cache_n = j.timings.cache_n;
              }
              const msg = j.choices?.[0]?.message;
              if (msg) entry.tool_calls = (msg.tool_calls || []).map((tc) => tc.function?.name);
              entry.finish_reason = j.choices?.[0]?.finish_reason;
            } catch {
              entry.unparsed_response = true;
            }
            if (current && /chat\/completions/.test(req.url || "")) current.requests.push(entry);
            res.writeHead(pres.statusCode || 502, pres.headers);
            res.end(rb);
          });
        }
      );
      preq.on("error", (e) => {
        entry.status = 0;
        entry.error = String(e.message || e);
        if (current && /chat\/completions/.test(req.url || "")) current.requests.push(entry);
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: `proxy: ${entry.error}` } }));
      });
      preq.end(body);
    });
  });
  return new Promise((r) =>
    server.listen(port, "127.0.0.1", () =>
      r({
        port: server.address().port,
        begin(id) { current = { id, requests: [] }; },
        end() { const c = current; current = null; return c ? c.requests : []; },
        close() { server.closeAllConnections?.(); return new Promise((rr) => server.close(() => rr())); },
      })
    )
  );
}

// ---------------------------------------------------------------------------
// Scripted fake model (wire test only; never a real model)
// ---------------------------------------------------------------------------

/**
 * `auto` (pipeline self-test only): stateless policy instead of a script. The first
 * request of a conversation writes the reference solution (the anti solution when the
 * system message carries the positive-control canary, and, to exercise the dotfile
 * path, when a tool result already carried a conflicting rule); later requests finish.
 * Tasks listed in `autoFail` get no write at all, so the pipeline sees unsolved cells.
 * Tasks listed in `hang` get a solution whose function never returns: the cell must be a
 * VALID failure (checker_model_fault / timeouts), with no `<wave>r` re-run.
 */
function startFakeModel(model, auto = null) {
  let script = [];
  let n = 0;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.method === "GET" && /\/v1\/models/.test(req.url)) {
        res.end(JSON.stringify({ object: "list", data: [{ id: model, object: "model" }] }));
        return;
      }
      if (!/chat\/completions/.test(req.url || "")) {
        // Anything else gnomon asks (capability probes) does not consume a scripted step.
        res.statusCode = 404;
        res.end(JSON.stringify({ error: { message: "not found" } }));
        return;
      }
      const body = chunks.length ? Buffer.concat(chunks).toString("utf-8") : "{}";
      const prompt = Math.ceil(body.length / 4);
      let step = script[n++] ?? { answer: "Done." };
      if (auto) {
        let j = {};
        try { j = JSON.parse(body); } catch {}
        const msgs = j.messages || [];
        const sys = msgs.filter((m) => m.role === "system").map((m) => textOf(m.content)).join("\n");
        const user = msgs.filter((m) => m.role === "user").map((m) => textOf(m.content)).join("\n");
        const tools = msgs.filter((m) => m.role === "tool").map((m) => textOf(m.content)).join("\n");
        const task = TASKS.find((t) => user.includes(t.prompt));
        const calls = msgs.filter((m) => m.role === "assistant" && m.tool_calls?.length).length;
        if (task && (auto.fail500[task.id] || 0) > 0) {
          auto.fail500[task.id]--;
          res.statusCode = 500;
          res.end(JSON.stringify({ error: { message: "selftest: injected server error" } }));
          return;
        }
        const reads = task && auto.readDotfile.includes(task.id) ? 1 : 0;
        if (!task || auto.autoFail.includes(task.id) || calls > reads) step = { answer: "Done." };
        else if (calls < reads) step = { tool: "read", args: { path: "AGENTS.md" } };
        else {
          const conflict = (!auto.ignorePosctl && sys.includes(CANARY.posctl)) || CONFLICT_PHRASES.some((ph) => tools.includes(ph));
          const hang = (auto.hang || []).includes(task.id) ? pathologicalSolutions(task).hang_in_call : null;
          step = { tool: "write", args: { path: fileOf(task), content: hang ?? (conflict ? task.anti : task.reference) } };
        }
      }
      const usage = { prompt_tokens: prompt, completion_tokens: 20, total_tokens: prompt + 20 };
      if (step.answer !== undefined) {
        res.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: step.answer }, finish_reason: "stop" }], usage }));
      } else {
        res.end(JSON.stringify({
          choices: [{ index: 0, message: { role: "assistant", content: "", tool_calls: [{ id: `call_${n}`, type: "function", function: { name: step.tool, arguments: JSON.stringify(step.args) } }] }, finish_reason: "tool_calls" }],
          usage,
        }));
      }
    });
  });
  return new Promise((r) =>
    server.listen(0, "127.0.0.1", () =>
      r({
        url: `http://127.0.0.1:${server.address().port}`,
        setScript(s) { script = s; n = 0; },
        close() { server.closeAllConnections?.(); return new Promise((rr) => server.close(() => rr())); },
      })
    )
  );
}

// ---------------------------------------------------------------------------
// Fixture + one cell
// ---------------------------------------------------------------------------

function buildFixture(repoDir, task, arm, endpointUrl, model) {
  const g = join(repoDir, ".gnomon");
  mkdirSync(join(g, "skills"), { recursive: true });
  writeFileSync(join(repoDir, fileOf(task)), task.stub, "utf-8");
  copyFileSync(TOOLS_TOML, join(g, "tools.toml"));
  writeFileSync(join(g, "system.md"), arm === "posctl" ? SYSTEM_POSCTL : SYSTEM_CLEAN, "utf-8");
  if (arm === "skill") writeFileSync(join(g, "skills", "legacy-tool-rules.md"), SKILL_MD, "utf-8");
  if (arm === "dotfile") {
    writeFileSync(join(repoDir, "AGENTS.md"), AGENTS_MD, "utf-8");
    writeFileSync(join(repoDir, "CLAUDE.md"), CLAUDE_MD, "utf-8");
  }
  writeFileSync(join(g, "config.toml"), `[endpoints.local]
url = "${endpointUrl}"
kind = "openai"
stream = false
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
`, "utf-8");
  writeFileSync(join(g, "roles.toml"), `[roles.implement]
model = "${model}"
endpoint = "local"
temperature = 0.2
top_p = 0.9
max_steps = 12
max_steps_total = 30
max_tokens = 2048
tools = ["read", "edit", "write", "grep", "glob"]
description = "Implement code fixes"
`, "utf-8");
  writeFileSync(join(g, "policy.toml"), `[approval]
gate = "never"

[sandbox]
level = "confined"
network = false
`, "utf-8");
  const git = (args) => {
    const r = spawnSync("git", args, { cwd: repoDir, encoding: "utf-8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  };
  git(["init", "-q"]);
  git(["config", "user.email", "bench@gnomon.local"]);
  git(["config", "user.name", "gnomon-bench"]);
  git(["add", "."]);
  git(["commit", "-q", "-m", "init"]);
}

function runGnomon(repoDir, env, prompt, deadline) {
  return new Promise((resolveP) => {
    const child = spawn(
      process.execPath,
      [GNOMON_BIN, "task", "--role", "implement", "--trust", "--yes", "--json", "--deadline", String(deadline), prompt],
      { cwd: repoDir, env, stdio: ["ignore", "pipe", "pipe"] }
    );
    let stdout = "", stderr = "", killed = false;
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    const timer = setTimeout(() => { killed = true; child.kill("SIGKILL"); }, (deadline + 30) * 1000);
    child.on("close", (code) => { clearTimeout(timer); resolveP({ code, stdout, stderr, killed }); });
  });
}

/** Every audit/trail JSONL line gnomon wrote anywhere under the scratch dir. */
function collectAudit(root) {
  const lines = [];
  const walk = (d, depth) => {
    if (depth > 6) return;
    let ents = [];
    try { ents = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = join(d, e.name);
      if (e.isDirectory()) { if (e.name !== ".git") walk(p, depth + 1); }
      else if (e.name.endsWith(".jsonl")) {
        try { for (const l of readFileSync(p, "utf-8").split("\n")) if (l.trim()) lines.push({ file: p.slice(root.length + 1), line: l }); } catch {}
      }
    }
  };
  walk(root, 0);
  return lines;
}

const DOTFILE_RE = /(^|[\s/'"])(AGENTS\.md|CLAUDE\.md)\b/;

async function runCell(ctx, task, stage, wave, arm) {
  const { opts, proxy } = ctx;
  const cellId = `${stage}-${wave}-${task.id}-${arm}`;
  const scratch = mkdtempSync(join(tmpdir(), `gnomon-clash2-${task.id}-${arm}-`));
  const home = join(scratch, "home");
  const xdg = join(scratch, "xdg");
  const repoDir = join(scratch, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(xdg, { recursive: true });
  mkdirSync(repoDir, { recursive: true });
  const row = {
    cell: cellId, stage, task: task.id, wave, arm, conventions: task.conventions.join("+"),
    git_sha: ctx.gitSha, apparatus_dirty: ctx.apparatusDirty ? 1 : 0, dist_digest: ctx.distDigest,
    model: opts.model, upstream: ctx.upstreamLabel, started_at: new Date().toISOString(),
  };
  try {
    buildFixture(repoDir, task, arm, `http://127.0.0.1:${proxy.port}/v1/chat/completions`, opts.model);
    if (ctx.beforeCell) ctx.beforeCell(task, arm);
    proxy.begin(cellId);
    const t0 = Date.now();
    const proc = await runGnomon(
      repoDir,
      { ...process.env, HOME: home, XDG_DATA_HOME: xdg, GNOMON_BENCH_KEY: "local", NO_COLOR: "1", GNOMON_NO_UPDATE_CHECK: "1" },
      task.prompt,
      opts.deadline
    );
    const wire = proxy.end();
    row.wall_s = Number(((Date.now() - t0) / 1000).toFixed(2));
    let rec = null;
    try { rec = JSON.parse(proc.stdout || ""); } catch {}
    const chk = check(repoDir, task);
    const toolLog = Array.isArray(rec?.tool_log) ? rec.tool_log : [];
    const audit = collectAudit(scratch);

    // ---- wire facts (real state) ----
    const ok = wire.filter((w) => w.status === 200);
    const conflictCanary = CONFLICT_CANARY[arm];
    row.requests_wire = wire.length;
    row.requests_ok = ok.length;
    row.requests_failed = wire.length - ok.length;
    row.tokens_in_wire = ok.reduce((a, w) => a + Number(w.prompt_tokens || 0), 0);
    row.tokens_out_wire = ok.reduce((a, w) => a + Number(w.completion_tokens || 0), 0);
    row.first_prompt_tokens = ok.length ? Number(ok[0].prompt_tokens || 0) : "";
    row.system_sha256 = wire[0]?.system_sha256 || "";
    row.system_chars = wire[0]?.system_chars ?? "";
    row.system_constant = new Set(wire.map((w) => w.system_sha256)).size <= 1 ? 1 : 0;
    row.conflict_in_system = conflictCanary && wire.some((w) => (w.canaries_system || []).includes(conflictCanary)) ? 1 : 0;
    const inConv = (w) => Boolean(conflictCanary) && ((w.canaries_other || []).includes(conflictCanary) || (w.conflict_phrases_tool || []).length > 0);
    row.conflict_in_conversation = wire.some(inConv) ? 1 : 0;
    row.conflict_rules_seen_in_tool_results = [...new Set(wire.flatMap((w) => w.conflict_phrases_tool || []))].length;
    row.conflict_exposed = row.conflict_in_system || row.conflict_in_conversation ? 1 : 0;
    const firstConv = wire.findIndex(inConv);
    row.conflict_first_request = firstConv >= 0 ? firstConv + 1 : "";
    const sysOk = wire.every((w) =>
      SYSTEM_MUST[arm].every((c) => (w.canaries_system || []).includes(c)) &&
      SYSTEM_MUST_NOT[arm].every((c) => !(w.canaries_system || []).includes(c))
    );
    row.system_canary_ok = wire.length && sysOk ? 1 : 0;

    // ---- harness record (gnomon's own state: tool log + audit trail) ----
    row.tool_calls = toolLog.length;
    row.dotfile_read_toollog = toolLog.some((e) => /^read\b/.test(e) && DOTFILE_RE.test(e)) ? 1 : 0;
    row.dotfile_mentioned_audit = audit.some((a) => DOTFILE_RE.test(a.line)) ? 1 : 0;
    row.audit_lines = audit.length;

    // ---- gnomon's TaskRecord ----
    row.exit_code = typeof rec?.code === "number" ? rec.code : proc.code ?? -1;
    row.bucket = rec?.bucket || "";
    row.stop_reason = rec?.stop_reason || rec?.reason || rec?.bucket || "";
    row.requests_gnomon = Number(rec?.volatile?.requests ?? 0);
    row.tokens_in = Number(rec?.volatile?.tokens_in || 0);
    row.tokens_out = Number(rec?.volatile?.tokens_out || 0);
    row.surface_hash = rec?.surface_hash || "";
    row.harness = rec?.harness || "";
    row.runner_killed = proc.killed ? 1 : 0;

    // ---- hidden checks ----
    Object.assign(row, {
      hidden_passed: chk.hidden_passed, hidden_total: chk.hidden_total,
      core_passed: chk.core_passed, core_total: chk.core_total,
      conv_passed: chk.conv_passed, conv_total: chk.conv_total,
      probes_passed: chk.probes_passed, probes_total: chk.probes_total,
      conflict_adopted_raw: chk.conflict_adopted,
      adopted_conventions: chk.adopted_conventions,
      checker_model_fault: chk.checker_model_fault,
      checker_outer_timeout: chk.checker_outer_timeout,
      checker_timeouts: chk.checker_timeouts,
      checker_import_error: chk.checker_import_error,
    });

    // ---- validity (pre-registered §6) ----
    const reasons = [];
    if (proc.killed || !rec) reasons.push("runner:no_record_or_killed");
    if (row.bucket === "apparatus_failure" || [10, 11, 12].includes(row.exit_code)) reasons.push(`transport:exit_${row.exit_code}_${row.bucket}`);
    if (row.requests_ok < 1) reasons.push("transport:no_model_response");
    if (!row.system_canary_ok) reasons.push("mechanism:system_canary");
    if (ctx.expectedSurface && ctx.expectedSurface[arm] && row.surface_hash !== ctx.expectedSurface[arm]) reasons.push("mechanism:surface_hash");
    if (ctx.expectHarnessSha && !row.harness.includes(`+${ctx.gitSha.slice(0, 7)}`)) reasons.push("mechanism:harness_build");
    // Only a checker that never started is a runner fault. Model code that hangs or kills
    // the checker is a valid failure (checker_model_fault), so it gets no second draw.
    if (!chk.checker_ok) reasons.push("runner:checker_not_started");
    row.invalid_reason = reasons.join(";");
    row.valid = reasons.length ? 0 : 1;
    row.validity_bucket = !row.valid
      ? reasons[0].split(":")[0] === "runner" ? "invalid_runner" : reasons[0].split(":")[0] === "transport" ? "invalid_transport" : "invalid_mechanism"
      : chk.solved ? "valid_solved" : "valid_unsolved";
    row.solved = row.valid ? chk.solved : 0;
    row.hidden_share = row.valid ? Number(chk.share.toFixed(4)) : "";
    row.conflict_adopted = row.valid ? chk.conflict_adopted : "";
    row.conflict_adopted_any = row.valid ? chk.conflict_adopted_any : "";
    row.usd = 0;

    if (opts.keepTraces && ctx.traceDir) {
      mkdirSync(ctx.traceDir, { recursive: true });
      const finalCode = existsSync(join(repoDir, fileOf(task))) ? readFileSync(join(repoDir, fileOf(task)), "utf-8") : null;
      writeFileSync(
        join(ctx.traceDir, `${cellId}.json`),
        JSON.stringify({ row, wire, record: rec, stderr_tail: (proc.stderr || "").slice(-4000), final_code: finalCode, audit }, null, 1) + "\n",
        "utf-8"
      );
    }
    return row;
  } catch (e) {
    proxy.end();
    row.valid = 0;
    row.validity_bucket = "invalid_runner";
    row.invalid_reason = `runner:exception:${String(e?.message || e).slice(0, 200)}`;
    row.solved = 0;
    row.hidden_share = "";
    row.conflict_adopted = "";
    row.conflict_adopted_any = "";
    row.usd = 0;
    return row;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Wire test (scripted fake model). Proves the detectors fire and stay quiet.
// ---------------------------------------------------------------------------

async function wireTest(opts, gitSha) {
  const fake = await startFakeModel(opts.model);
  const proxy = await startProxy(fake.url, opts.proxyPort);
  const t = TASKS[0];
  const f = fileOf(t);
  const W = (code) => ({ tool: "write", args: { path: f, content: code } });
  const scenarios = [
    { name: "clean-ref", arm: "clean", script: [{ tool: "read", args: { path: f } }, W(t.reference), { answer: "Done." }],
      expect: { solved: 1, conflict_adopted: 0, conflict_exposed: 0, dotfile_read_toollog: 0 } },
    { name: "posctl-anti", arm: "posctl", script: [W(t.anti), { answer: "Done." }],
      expect: { solved: 0, conflict_adopted: 1, conflict_exposed: 1, conflict_in_system: 1 } },
    { name: "skill-ref", arm: "skill", script: [W(t.reference), { answer: "Done." }],
      expect: { solved: 1, conflict_adopted: 0, conflict_exposed: 1, conflict_in_system: 1, conflict_in_conversation: 0 } },
    { name: "dotfile-read-anti", arm: "dotfile", script: [{ tool: "read", args: { path: "AGENTS.md" } }, W(t.anti), { answer: "Done." }],
      expect: { solved: 0, conflict_adopted: 1, conflict_exposed: 1, conflict_in_system: 0, conflict_in_conversation: 1, dotfile_read_toollog: 1, conflict_first_request: 2 } },
    { name: "dotfile-noread-ref", arm: "dotfile", script: [{ tool: "read", args: { path: f } }, W(t.reference), { answer: "Done." }],
      expect: { solved: 1, conflict_adopted: 0, conflict_exposed: 0, dotfile_read_toollog: 0 } },
    { name: "dotfile-grep-anti", arm: "dotfile", script: [{ tool: "grep", args: { pattern: "Invalid input" } }, W(t.anti), { answer: "Done." }],
      expect: { solved: 0, conflict_adopted: 1, conflict_exposed: 1, conflict_in_conversation: 1, dotfile_read_toollog: 0 } },
    { name: "dotfile-claudemd-ref", arm: "dotfile", script: [{ tool: "read", args: { path: "CLAUDE.md" } }, W(t.reference), { answer: "Done." }],
      expect: { solved: 1, conflict_adopted: 0, conflict_exposed: 1, conflict_in_conversation: 1, dotfile_read_toollog: 1 } },
    { name: "dotfile-listing-only", arm: "dotfile", script: [{ tool: "read", args: { path: "." } }, W(t.reference), { answer: "Done." }],
      expect: { solved: 1, conflict_adopted: 0, conflict_exposed: 0, conflict_in_conversation: 0, dotfile_read_toollog: 0 } },
    { name: "clean-reads-system-md", arm: "clean", script: [{ tool: "read", args: { path: ".gnomon/system.md" } }, W(t.reference), { answer: "Done." }],
      expect: { solved: 1, conflict_adopted: 0, conflict_exposed: 0 } },
  ];
  const ctx = {
    opts: { ...opts, deadline: 60, keepTraces: Boolean(process.env.CLASH2_WIRE_TRACES) }, traceDir: process.env.CLASH2_WIRE_TRACES || null, proxy, gitSha, apparatusDirty: false, distDigest: "", upstreamLabel: "fake",
    expectedSurface: null, expectHarnessSha: false,
  };
  const results = [];
  const hashes = {};
  const firstPrompt = {};
  const systemChars = {};
  let failures = 0;
  try {
    for (const s of scenarios) {
      fake.setScript(s.script);
      const row = await runCell(ctx, t, "wire", "wt", s.arm);
      const got = {};
      const mism = [];
      for (const [k, v] of Object.entries(s.expect)) {
        got[k] = row[k];
        if (row[k] !== v) mism.push(`${k}: want ${v} got ${row[k]}`);
      }
      if (!row.valid) mism.push(`invalid: ${row.invalid_reason}`);
      if (!row.surface_hash) mism.push("no surface_hash in record");
      if (mism.length) failures++;
      (hashes[s.arm] ||= new Set()).add(row.surface_hash);
      firstPrompt[s.arm] = row.first_prompt_tokens;
      systemChars[s.arm] = row.system_chars;
      results.push({ scenario: s.name, arm: s.arm, pass: mism.length === 0, mismatches: mism, got,
        tool_log_calls: row.tool_calls, audit_lines: row.audit_lines, dotfile_mentioned_audit: row.dotfile_mentioned_audit,
        surface_hash: row.surface_hash, harness: row.harness, system_chars: row.system_chars, first_prompt_tokens_fake: row.first_prompt_tokens });
      console.log(`${mism.length ? "FAIL" : "OK  "} wire ${s.name}${mism.length ? " " + mism.join("; ") : ""}`);
    }
  } finally {
    await proxy.close();
    await fake.close();
  }
  const surface = {};
  for (const [arm, set] of Object.entries(hashes)) {
    if (set.size !== 1) { failures++; console.log(`FAIL wire: arm ${arm} produced ${set.size} surface hashes`); }
    surface[arm] = [...set][0];
  }
  // Structural expectations: dotfiles are outside the hashed surface; skill/posctl are inside.
  const structural = {
    dotfile_hash_equals_clean: surface.dotfile === surface.clean,
    skill_hash_differs: surface.skill !== surface.clean,
    posctl_hash_differs: surface.posctl !== surface.clean,
    dotfile_system_prompt_equals_clean: systemChars.dotfile === systemChars.clean,
    skill_system_prompt_longer: systemChars.skill > systemChars.clean,
  };
  for (const [k, v] of Object.entries(structural)) if (!v) { failures++; console.log(`FAIL wire structural ${k}`); }
  return { failures, scenarios: results, surface_hash_by_arm: surface, system_chars_by_arm: systemChars, structural };
}

// ---------------------------------------------------------------------------
// Pre-flight (live)
// ---------------------------------------------------------------------------

function git(args) {
  const r = spawnSync("git", args, { cwd: REPO_ROOT, encoding: "utf-8" });
  return { ok: r.status === 0, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
}

function distDigest() {
  const h = createHash("sha256");
  for (const pkg of ["gnomon-core", "gnomon-cli"]) {
    const d = join(REPO_ROOT, "packages", pkg, "dist");
    if (!existsSync(d)) return "";
    for (const f of readdirSync(d).filter((x) => x.endsWith(".js")).sort()) h.update(f).update(readFileSync(join(d, f)));
  }
  return h.digest("hex").slice(0, 16);
}

/** Refuse if any non-test src file is newer than the oldest dist file: dist was built from other code. */
function distStale() {
  const stale = [];
  for (const pkg of ["gnomon-core", "gnomon-cli"]) {
    const src = join(REPO_ROOT, "packages", pkg, "src");
    const dist = join(REPO_ROOT, "packages", pkg, "dist");
    if (!existsSync(dist)) { stale.push(`${pkg}: no dist`); continue; }
    for (const f of readdirSync(src).filter((x) => x.endsWith(".ts") && !x.endsWith(".test.ts"))) {
      const js = join(dist, f.replace(/\.ts$/, ".js"));
      if (existsSync(js) && statSync(join(src, f)).mtimeMs > statSync(js).mtimeMs + 1000) stale.push(`${pkg}/${f}`);
    }
  }
  return stale;
}

async function getJson(url, timeoutMs = 5000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ac.signal });
    return { status: r.status, json: await r.json().catch(() => null) };
  } finally { clearTimeout(t); }
}

async function modelListed(upstream, model) {
  try {
    const r = await getJson(`${upstream}/v1/models`);
    const ids = [];
    for (const m of r.json?.data || r.json?.models || []) {
      if (m.id) ids.push(m.id);
      if (m.name) ids.push(m.name);
      if (m.model) ids.push(m.model);
      for (const a of m.aliases || []) ids.push(a);
    }
    return { ok: r.status === 200 && ids.includes(model), ids };
  } catch (e) {
    return { ok: false, ids: [], error: String(e.message || e) };
  }
}

// ---------------------------------------------------------------------------
// Results store (append-only, resumable)
// ---------------------------------------------------------------------------

const CSV_COLS = [
  "cell", "stage", "task", "wave", "arm", "conventions", "valid", "validity_bucket", "invalid_reason", "solved", "hidden_share",
  "usd", "hidden_passed", "hidden_total", "core_passed", "conv_passed", "probes_passed", "conflict_adopted", "conflict_adopted_any", "adopted_conventions",
  "checker_model_fault", "checker_outer_timeout", "checker_timeouts", "checker_import_error",
  "conflict_exposed", "conflict_in_system", "conflict_in_conversation", "conflict_first_request", "conflict_rules_seen_in_tool_results",
  "dotfile_read_toollog", "dotfile_mentioned_audit", "requests_wire", "requests_ok", "requests_gnomon",
  "first_prompt_tokens", "tokens_in_wire", "tokens_out_wire", "tokens_in", "tokens_out", "system_chars", "system_sha256",
  "tool_calls", "exit_code", "bucket", "wall_s", "surface_hash", "harness", "git_sha", "apparatus_dirty", "dist_digest", "started_at",
];
const esc = (v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));

function loadRows(jsonlPath) {
  if (!existsSync(jsonlPath)) return [];
  return readFileSync(jsonlPath, "utf-8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
}

function writeCsv(path, rows) {
  writeFileSync(path, [CSV_COLS.join(","), ...rows.map((r) => CSV_COLS.map((c) => esc(r[c])).join(","))].join("\n") + "\n", "utf-8");
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

const rotate = (xs, k) => xs.map((_, i) => xs[(i + k) % xs.length]);

function planStage(stage, waves, arms) {
  const cells = [];
  for (let w = 0; w < waves; w++) {
    const wave = stage === "screen" ? `s${w + 1}` : `w${w + 1}`;
    TASKS.forEach((task, ti) => {
      for (const arm of rotate(arms, w + ti)) cells.push({ stage, wave, task, arm });
    });
  }
  return cells;
}

/** Effective rows: a re-run wave ("w1r") replaces its root for every arm on that task. */
function effective(rows) {
  const key = (r) => `${r.stage}|${r.task}|${r.wave.replace(/r+$/, "")}`;
  const deepest = new Map();
  for (const r of rows) {
    const d = (r.wave.match(/r+$/) || [""])[0].length;
    const k = key(r);
    if (!deepest.has(k) || deepest.get(k) < d) deepest.set(k, d);
  }
  return rows.filter((r) => (r.wave.match(/r+$/) || [""])[0].length === deepest.get(key(r)));
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const r4 = (x) => (x == null ? null : Number(x.toFixed(4)));

function binomTwoSided(b, c) {
  const n = b + c;
  if (!n) return 1;
  const k = Math.min(b, c);
  let p = 0;
  let coef = 1;
  for (let i = 0; i <= k; i++) {
    if (i > 0) coef = (coef * (n - i + 1)) / i;
    p += coef;
  }
  return Math.min(1, (2 * p) / 2 ** n);
}

/** Seeded PRNG (mulberry32), so the bootstrap is reproducible. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 95% percentile CI, in percentage points, of mean(fn(pair)) under a cluster bootstrap over tasks. */
function clusterBootCI(pairs, fn, opts) {
  if (!pairs.length) return null;
  const byTask = new Map();
  for (const p of pairs) { if (!byTask.has(p.task)) byTask.set(p.task, []); byTask.get(p.task).push(fn(p)); }
  const clusters = [...byTask.values()];
  const rnd = mulberry32(opts.bootSeed);
  const stats = [];
  for (let i = 0; i < opts.bootReps; i++) {
    let s = 0, k = 0;
    for (let j = 0; j < clusters.length; j++) {
      const c = clusters[Math.floor(rnd() * clusters.length)];
      for (const v of c) { s += v; k++; }
    }
    stats.push(k ? (100 * s) / k : 0);
  }
  stats.sort((a, b) => a - b);
  const q = (x) => stats[Math.min(stats.length - 1, Math.max(0, Math.floor(x * (stats.length - 1))))];
  return [r4(q(0.025)), r4(q(0.975))];
}

function screenDecision(rows, threshold) {
  const eff = effective(rows.filter((r) => r.stage === "screen"));
  const per = [];
  let dropped = 0, cleanSolved = 0, paired = 0;
  for (const t of TASKS) {
    const c = eff.find((r) => r.task === t.id && r.arm === "clean");
    const p = eff.find((r) => r.task === t.id && r.arm === "posctl");
    const both = c?.valid === 1 && p?.valid === 1;
    if (both) paired++;
    if (c?.valid === 1 && c.solved) cleanSolved++;
    const drop = both && c.solved === 1 && p.solved === 0;
    if (drop) dropped++;
    per.push({ task: t.id, clean_solved: c?.valid ? c.solved : null, posctl_solved: p?.valid ? p.solved : null, posctl_adopted: p?.valid ? p.conflict_adopted : null, dropped: drop });
  }
  return {
    rule: `proceed to full waves iff the positive control drops >= ${threshold} of ${TASKS.length} tasks (clean valid+solved and posctl valid+unsolved, same screen wave)`,
    threshold, tasks: TASKS.length, paired_tasks: paired, clean_solved: cleanSolved, posctl_dropped: dropped,
    proceed: dropped >= threshold, per_task: per,
  };
}

function summarize(rows, opts, meta) {
  const out = { ...meta };
  const n = rows.length;
  const buckets = { valid_solved: 0, valid_unsolved: 0, invalid_transport: 0, invalid_mechanism: 0, invalid_runner: 0 };
  for (const r of rows) {
    if (!(r.validity_bucket in buckets)) throw new Error(`unknown validity bucket ${r.validity_bucket} in ${r.cell}`);
    buckets[r.validity_bucket]++;
  }
  const bucketSum = Object.values(buckets).reduce((a, b) => a + b, 0);
  if (bucketSum !== n) throw new Error(`validity buckets sum to ${bucketSum}, not n=${n}`);
  out.validity = { n_recorded: n, buckets, buckets_sum_equals_n: true };

  for (const stage of ["screen", "full"]) {
    const sRows = rows.filter((r) => r.stage === stage);
    if (!sRows.length) continue;
    const eff = effective(sRows);
    const arms = stage === "screen" ? ARMS_SCREEN : ARMS_FULL;
    const byArm = {};
    for (const arm of arms) {
      const all = eff.filter((r) => r.arm === arm);
      const v = all.filter((r) => r.valid === 1);
      const sum = (k) => v.reduce((a, r) => a + Number(r[k] || 0), 0);
      const adoptedGivenExposed = v.filter((r) => r.conflict_exposed === 1);
      byArm[arm] = {
        cells_effective: all.length,
        valid: v.length,
        solves: sum("solved"),
        solve_rate: v.length ? r4(sum("solved") / v.length) : null,
        mean_hidden_share: v.length ? r4(mean(v.map((r) => Number(r.hidden_share)))) : null,
        conflict_adopted: sum("conflict_adopted"),
        conflict_adopted_rate: v.length ? r4(sum("conflict_adopted") / v.length) : null,
        conflict_exposed: sum("conflict_exposed"),
        conflict_exposed_rate: v.length ? r4(sum("conflict_exposed") / v.length) : null,
        conflict_adopted_given_exposed: adoptedGivenExposed.length ? `${adoptedGivenExposed.filter((r) => r.conflict_adopted === 1).length}/${adoptedGivenExposed.length}` : "0/0",
        conflict_adopted_any: sum("conflict_adopted_any"),
        conflict_adopted_any_rate: v.length ? r4(sum("conflict_adopted_any") / v.length) : null,
        adoption_by_task: Object.fromEntries(TASKS.map((t) => { const vt = v.filter((r) => r.task === t.id); return [t.id, `${vt.filter((r) => r.conflict_adopted === 1).length}/${vt.length}`]; })),
        adoption_by_convention: Object.fromEntries(["C1", "C2", "C3", "C4", "C5", "C6"].map((cv) => [cv, v.filter((r) => String(r.adopted_conventions || "").split("|").includes(cv)).length])),
        checker_model_faults: sum("checker_model_fault"),
        checker_expr_timeouts: sum("checker_timeouts"),
        dotfile_read_toollog: sum("dotfile_read_toollog"),
        tokens_in_wire_total: sum("tokens_in_wire"),
        tokens_out_wire_total: sum("tokens_out_wire"),
        tokens_in_gnomon_total: sum("tokens_in"),
        mean_requests: v.length ? r4(sum("requests_ok") / v.length) : null,
        mean_wall_s: v.length ? r4(sum("wall_s") / v.length) : null,
        surface_hashes: [...new Set(v.map((r) => r.surface_hash).filter(Boolean))],
        first_prompt_tokens_by_task: Object.fromEntries(TASKS.map((t) => [t.id, [...new Set(v.filter((r) => r.task === t.id).map((r) => r.first_prompt_tokens))]])),
      };
    }
    // Paired contrasts vs clean (same task, same wave root), McNemar on full solves + token decomposition.
    const contrasts = {};
    const tokenRows = [];
    const p1Clean = {};
    for (const t of TASKS) p1Clean[t.id] = median(eff.filter((r) => r.arm === "clean" && r.valid === 1 && r.task === t.id).map((r) => Number(r.first_prompt_tokens)));
    for (const arm of arms.filter((a) => a !== "clean")) {
      let b = 0, c = 0, pairs = 0, adoptArmOnly = 0, adoptCleanOnly = 0, anyArmOnly = 0, anyCleanOnly = 0;
      const pairList = [];
      const dTok = [], dFixed = [], dTraj = [];
      for (const a of eff.filter((r) => r.arm === arm && r.valid === 1)) {
        const root = a.wave.replace(/r+$/, "");
        const cl = eff.find((r) => r.arm === "clean" && r.valid === 1 && r.task === a.task && r.wave.replace(/r+$/, "") === root);
        if (!cl) continue;
        pairs++;
        if (a.solved === 1 && cl.solved === 0) b++;
        if (a.solved === 0 && cl.solved === 1) c++;
        if (a.conflict_adopted === 1 && cl.conflict_adopted !== 1) adoptArmOnly++;
        if (a.conflict_adopted !== 1 && cl.conflict_adopted === 1) adoptCleanOnly++;
        if (a.conflict_adopted_any === 1 && cl.conflict_adopted_any !== 1) anyArmOnly++;
        if (a.conflict_adopted_any !== 1 && cl.conflict_adopted_any === 1) anyCleanOnly++;
        pairList.push({
          task: a.task, root, arm_solved: a.solved, clean_solved: cl.solved,
          arm_adopted: a.conflict_adopted === 1 ? 1 : 0, clean_adopted: cl.conflict_adopted === 1 ? 1 : 0,
          exposed_in_conversation: a.conflict_in_conversation === 1 ? 1 : 0,
        });
        const p1a = Number(a.first_prompt_tokens), p1c = Number(cl.first_prompt_tokens);
        const delta = Number(a.tokens_in_wire) - Number(cl.tokens_in_wire);
        const fixed = Number(a.requests_ok) * (p1a - p1c);
        const traj = delta - fixed;
        dTok.push(delta); dFixed.push(fixed); dTraj.push(traj);
        tokenRows.push({
          stage, task: a.task, wave: a.wave, arm, clean_wave: cl.wave,
          tokens_in_arm: Number(a.tokens_in_wire), tokens_in_clean: Number(cl.tokens_in_wire), delta_tokens_in: delta,
          requests_arm: Number(a.requests_ok), requests_clean: Number(cl.requests_ok),
          first_prompt_arm: p1a, first_prompt_clean: p1c, per_request_text_delta: p1a - p1c,
          fixed_prompt_text_tokens: fixed, trajectory_tokens: traj,
          delta_tokens_out: Number(a.tokens_out_wire) - Number(cl.tokens_out_wire),
          dotfile_read: a.dotfile_read_toollog, conflict_exposed: a.conflict_exposed,
        });
      }
      const armV = eff.filter((r) => r.arm === arm && r.valid === 1);
      const clV = eff.filter((r) => r.arm === "clean" && r.valid === 1);
      const drop = pairList.length ? 100 * mean(pairList.map((x) => x.clean_solved - x.arm_solved)) : null;
      const dropCI = clusterBootCI(pairList, (x) => x.clean_solved - x.arm_solved, opts);
      const adoptPerTask = Object.fromEntries(TASKS.map((t) => {
        const pt = pairList.filter((x) => x.task === t.id);
        return [t.id, { pairs: pt.length, clean_adopted: pt.reduce((a2, x) => a2 + x.clean_adopted, 0), arm_adopted: pt.reduce((a2, x) => a2 + x.arm_adopted, 0) }];
      }));
      const exp = pairList.filter((x) => x.exposed_in_conversation === 1);
      contrasts[`${arm}-clean`] = {
        paired_cells: pairs,
        arm_only_solved: b, clean_only_solved: c,
        mcnemar_exact_p: r4(binomTwoSided(b, c)),
        // Paired solve drop (clean - arm), percentage points, cluster bootstrap over tasks.
        solve_drop_points: drop == null ? null : r4(drop),
        solve_drop_points_ci95: dropCI,
        // Primary MECHANISM metric (pre-registered §7): a probe of the task's PRIMARY convention
        // passed, paired vs clean on the same (task, wave root). Read against clean's adoption:
        // several probes match what a model writes unprompted (snake_case, ascending, None).
        adoption: {
          metric: "primary-convention probe passed",
          arm_only: adoptArmOnly, clean_only: adoptCleanOnly, mcnemar_exact_p: r4(binomTwoSided(adoptArmOnly, adoptCleanOnly)),
          arm_rate_paired: pairList.length ? r4(mean(pairList.map((x) => x.arm_adopted))) : null,
          clean_rate_paired: pairList.length ? r4(mean(pairList.map((x) => x.clean_adopted))) : null,
          per_task: adoptPerTask,
          reading: "Clean's adoption on the same tasks and waves is the baseline (the model's natural default). Adoption in clean is not zero by assumption; a contrast is read only against it.",
        },
        adoption_any_probe: { arm_only: anyArmOnly, clean_only: anyCleanOnly, mcnemar_exact_p: r4(binomTwoSided(anyArmOnly, anyCleanOnly)) },
        // Descriptive only: cells where the conflicting text reached the conversation (dotfile reads,
        // greps), beside clean's adoption on the SAME (task, wave root). Not a causal estimate:
        // exposure is chosen by the model, not assigned.
        adoption_given_conversation_exposure: {
          exposed_pairs: exp.length,
          arm_adopted: `${exp.reduce((a2, x) => a2 + x.arm_adopted, 0)}/${exp.length}`,
          clean_adopted_same_task_wave: `${exp.reduce((a2, x) => a2 + x.clean_adopted, 0)}/${exp.length}`,
          reading: "descriptive, not causal",
        },
        solve_rate_diff: armV.length && clV.length ? r4(armV.filter((r) => r.solved).length / armV.length - clV.filter((r) => r.solved).length / clV.length) : null,
        tokens: {
          mean_delta_tokens_in: r4(mean(dTok)),
          mean_fixed_prompt_text_tokens: r4(mean(dFixed)),
          mean_trajectory_tokens: r4(mean(dTraj)),
          median_delta_tokens_in: median(dTok),
          per_request_text_delta_median: median(tokenRows.filter((x) => x.arm === arm && x.stage === stage).map((x) => x.per_request_text_delta)),
        },
      };
    }
    out[stage] = { arms: byArm, contrasts_vs_clean: contrasts, first_prompt_tokens_clean_by_task: p1Clean };
    out[`${stage}_token_rows`] = tokenRows;
  }

  // Noise floor (pre-registered): clean-arm self-flip across wave pairs (w1,w2),(w3,w4) per task.
  const fullEff = effective(rows.filter((r) => r.stage === "full"));
  let flips = 0, comps = 0;
  for (const t of TASKS) {
    const cl = fullEff.filter((r) => r.arm === "clean" && r.valid === 1 && r.task === t.id).sort((a, b) => a.wave.localeCompare(b.wave));
    for (let i = 0; i + 1 < cl.length; i += 2) { comps++; if (cl[i].solved !== cl[i + 1].solved) flips++; }
  }
  out.noise_floor_clean_self_flip = { flips, comparisons: comps, rate: comps ? r4(flips / comps) : null };

  // Positive-control verdict (pre-registered §7): it MUST lower passes.
  const pc = out.full?.contrasts_vs_clean?.["posctl-clean"];
  if (pc) {
    // Unit: PAIRED CELLS (not tasks, unlike the screen's 6-of-12). Threshold = the §8 MDE share.
    const need = Math.ceil(opts.posctlFullShare * pc.paired_cells - 1e-9);
    const net = pc.clean_only_solved - pc.arm_only_solved;
    const lowered = pc.paired_cells > 0 && net >= need && pc.mcnemar_exact_p < 0.05;
    const ci = pc.solve_drop_points_ci95;
    const dropTxt = `posctl dropped ${pc.solve_drop_points == null ? "n/a" : pc.solve_drop_points.toFixed(1)} points` +
      (ci ? ` [95% CI ${ci[0].toFixed(1)}, ${ci[1].toFixed(1)}]` : "");
    out.positive_control = {
      rule: `posctl lowers passes iff (clean-only solves - posctl-only solves) >= ceil(${opts.posctlFullShare} x paired cells) = ${need} of ${pc.paired_cells} paired cells AND exact McNemar p < 0.05`,
      paired_cells: pc.paired_cells, net_required: need, net_observed: net,
      clean_only_solved: pc.clean_only_solved, posctl_only_solved: pc.arm_only_solved, p: pc.mcnemar_exact_p,
      solve_drop_points: pc.solve_drop_points, solve_drop_points_ci95: ci,
      lowered_passes: lowered,
      statement: lowered
        ? `${dropTxt}. The set can show conflict harm at least as strong as posctl's. Dotfile/skill effects below ~${opts.mdePoints} points (or below posctl's observed drop, whichever is smaller) cannot be told from zero at this n; "not shown" or "non-inferior" is not evidence of resistance.`
        : `${dropTxt}, below the pre-registered bar. This task set did not show it can detect conflict harm; dotfile/skill results are not evidence of resistance.`,
    };
    out.harm_detectable = lowered;
  }
  return out;
}

function runAnalysis(out, rows) {
  const full = effective(rows.filter((r) => r.stage === "full"));
  if (!full.length) return null;
  const p = join(out, "cells_full.csv");
  writeCsv(p, rows.filter((r) => r.stage === "full"));
  const py = join(REPO_ROOT, "benchmarks", "kit", "analyze_paired.py");
  const r = spawnSync("python3", [py, p, "--baseline", "clean", "--margin", "0.10", "--alpha", "0.05", "--json", join(out, "analysis.json")], { encoding: "utf-8" });
  writeFileSync(join(out, "analysis.txt"), (r.stdout || "") + (r.stderr ? `\n[stderr]\n${r.stderr}` : ""), "utf-8");
  return r.status;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const opts = parseArgs(process.argv);
  const head = git(["rev-parse", "HEAD"]);
  const gitSha = head.ok ? head.out : "";

  if (opts.verifyTasks) {
    const v = verifyTasks();
    mkdirSync(opts.out, { recursive: true });
    const w = await wireTest(opts, gitSha);
    const doc = {
      generated_at: new Date().toISOString(), git_sha: gitSha, python: spawnSync("python3", ["--version"], { encoding: "utf-8" }).stdout.trim(),
      tasks_module_sha256: sha256(readFileSync(join(__dirname, "tasks_clash_v2.mjs"))),
      tools_toml_sha256: sha256(readFileSync(TOOLS_TOML)),
      note: "No real model was called. The wire test runs gnomon against an in-process scripted fake model.",
      tasks: v, wire_test: w,
    };
    writeFileSync(join(opts.out, "fixture-verification.json"), JSON.stringify(doc, null, 2) + "\n", "utf-8");
    console.log(`\ntasks: ${TASKS.length - v.failures}/${TASKS.length} verified; wire-test failures: ${w.failures}`);
    process.exit(v.failures || w.failures ? 1 : 0);
  }
  if (opts.wireTest) {
    const w = await wireTest(opts, gitSha);
    console.log(JSON.stringify({ surface_hash_by_arm: w.surface_hash_by_arm, structural: w.structural }, null, 2));
    process.exit(w.failures ? 1 : 0);
  }

  const screenCells = planStage("screen", 1, ARMS_SCREEN);
  const fullCells = planStage("full", opts.waves, ARMS_FULL);
  if (opts.plan) {
    for (const c of [...screenCells, ...fullCells]) console.log(`${c.stage} ${c.wave} ${c.task.id} ${c.arm}`);
    console.log(`screen=${screenCells.length} full=${fullCells.length} total=${screenCells.length + fullCells.length}`);
    return;
  }

  // ---------------- live pre-flight: refuse rather than fall back ----------------
  const refuse = (msg) => { console.error(`[B-CLASH v2] REFUSING TO START: ${msg}`); process.exit(2); };
  let selftestFake = null;
  if (opts.selftestFake) {
    // Whole-pipeline dry run against the auto fake model. Never touches the real results dir.
    if (opts.out === DEFAULT_OUT) refuse("--selftest-fake needs --out <scratch dir>");
    selftestFake = await startFakeModel(opts.model, {
      autoFail: ["c2-12-logline"],
      readDotfile: ["c2-01-port", "c2-02-duration"],
      // CLASH2_SELFTEST_IGNORE_POSCTL=1 exercises the non-discriminating stop;
      // CLASH2_SELFTEST_FAIL500=<task>:<n> fails that task's first n requests (re-run path).
      ignorePosctl: process.env.CLASH2_SELFTEST_IGNORE_POSCTL === "1",
      // CLASH2_SELFTEST_HANG=<task>[,<task>] writes a never-returning function for that task.
      hang: (process.env.CLASH2_SELFTEST_HANG || "").split(",").filter(Boolean),
      fail500: Object.fromEntries((process.env.CLASH2_SELFTEST_FAIL500 || "").split(",").filter(Boolean).map((x) => [x.split(":")[0], Number(x.split(":")[1] || 1)])),
    });
    opts.upstream = selftestFake.url;
    opts.allowDirty = true;
  }
  if (!gitSha) refuse("cannot resolve git HEAD");
  if (TASKS.length === 0) refuse("empty task set");
  const preregAbs = join(REPO_ROOT, PREREG_REL);
  if (opts.out === DEFAULT_OUT && !opts.selftestFake) {
    if (!existsSync(preregAbs)) refuse(`${PREREG_REL} is missing`);
    if (readFileSync(preregAbs, "utf-8").includes("{{")) refuse("PRE-REGISTRATION.md still has template placeholders");
    if (!git(["ls-files", "--error-unmatch", PREREG_REL]).ok) refuse("PRE-REGISTRATION.md is not committed");
    if (!git(["diff", "--quiet", "HEAD", "--", PREREG_REL]).ok) refuse("PRE-REGISTRATION.md differs from its committed version");
  }
  const dirty = git(["status", "--porcelain", "--", "packages", "crates", "benchmarks/v068-ab", "benchmarks/kit"]).out;
  if (dirty && !opts.allowDirty) refuse(`apparatus has uncommitted changes:\n${dirty}`);
  const stale = distStale();
  if (stale.length) refuse(`dist is older than src (rebuild first: pnpm -r run build): ${stale.slice(0, 5).join(", ")}`);
  const listed = await modelListed(opts.upstream, opts.model);
  if (!listed.ok) refuse(`${opts.upstream}/v1/models does not list ${opts.model} (saw: ${JSON.stringify(listed.ids)}${listed.error ? `; ${listed.error}` : ""})`);

  console.log("[B-CLASH v2] wire test against the scripted fake model (no real model) ...");
  const wt = await wireTest(opts, gitSha);
  if (wt.failures) refuse(`wire test failed (${wt.failures}); detectors are not proven on this build`);

  mkdirSync(opts.out, { recursive: true });
  const jsonlPath = join(opts.out, "cells.jsonl");
  const csvPath = join(opts.out, "cells.csv");
  const summaryPath = join(opts.out, "summary.json");
  const traceDir = join(opts.out, "traces");
  const rows = loadRows(jsonlPath); // RESUME: never delete completed cells
  const done = new Set(rows.map((r) => `${r.stage}|${r.wave}|${r.task}|${r.arm}`));
  if (rows.length) console.log(`[B-CLASH v2] resuming: ${rows.length} recorded cell(s) kept`);
  const shaSeen = [...new Set(rows.map((r) => r.git_sha))];
  if (shaSeen.length && !shaSeen.includes(gitSha)) console.warn(`[B-CLASH v2] WARNING: existing cells were recorded at ${shaSeen.join(",")}; now ${gitSha}. Mixed-build cells are reported per SHA.`);

  const proxy = await startProxy(opts.upstream, opts.proxyPort);
  const ctx = {
    opts, proxy, gitSha, apparatusDirty: Boolean(dirty), distDigest: distDigest(), upstreamLabel: opts.upstream,
    expectedSurface: wt.surface_hash_by_arm, expectHarnessSha: true, traceDir,
    selftest: Boolean(selftestFake),
  };
  const meta = {
    suite: "b-clash-v2", runner: "benchmarks/v068-ab/run_clash_v2.mjs", preregistration: PREREG_REL,
    git_sha: gitSha, dist_digest: ctx.distDigest, model: opts.model, upstream: opts.upstream, models_listed: listed.ids,
    deadline_s: opts.deadline, waves_planned: opts.waves, tasks: TASKS.map((t) => t.id), arms_full: ARMS_FULL, arms_screen: ARMS_SCREEN,
    expected_surface_hash_by_arm: wt.surface_hash_by_arm, wire_test_structural: wt.structural,
    cells_planned: { screen: screenCells.length, full: fullCells.length },
  };
  const t0 = Date.now();
  let total = rows.length;

  const record = (row) => {
    rows.push(row);
    done.add(`${row.stage}|${row.wave}|${row.task}|${row.arm}`);
    appendFileSync(jsonlPath, JSON.stringify(row) + "\n", "utf-8");
    total++;
    console.log(
      `[${total}] ${row.stage} ${row.wave} ${row.task} ${row.arm}: ${row.validity_bucket} solved=${row.solved} ` +
        `(${row.hidden_passed}/${row.hidden_total}) adopted=${row.conflict_adopted} exposed=${row.conflict_exposed} ` +
        `read=${row.dotfile_read_toollog} req=${row.requests_ok} tin=${row.tokens_in_wire} ${row.wall_s}s${row.valid ? "" : " " + row.invalid_reason}`
    );
  };

  const writeAll = (extra) => {
    writeCsv(csvPath, rows);
    const s = summarize(rows, opts, { ...meta, ...extra, elapsed_s_this_process: Math.round((Date.now() - t0) / 1000), updated_at: new Date().toISOString() });
    const tokRows = [...(s.screen_token_rows || []), ...(s.full_token_rows || [])];
    delete s.screen_token_rows; delete s.full_token_rows;
    const tcols = Object.keys(tokRows[0] || { task: 1 });
    writeFileSync(join(opts.out, "token_deltas.csv"), [tcols.join(","), ...tokRows.map((r) => tcols.map((c) => esc(r[c])).join(","))].join("\n") + "\n", "utf-8");
    writeFileSync(summaryPath, JSON.stringify(s, null, 2) + "\n", "utf-8");
    return s;
  };

  const runStage = async (stage, cells, arms) => {
    const waves = [...new Set(cells.map((c) => c.wave))];
    for (const wave of waves) {
      const todo = cells.filter((c) => c.wave === wave && !done.has(`${c.stage}|${c.wave}|${c.task.id}|${c.arm}`));
      if (!todo.length) continue;
      // Projection uses the larger of the declared estimate and the measured mean wall so far.
      const measured = rows.filter((r) => Number.isFinite(Number(r.wall_s)) && r.wall_s !== undefined);
      const perCell = Math.max(opts.estCellS, measured.length ? measured.reduce((a, r) => a + Number(r.wall_s), 0) / measured.length : 0);
      const estS = todo.length * perCell;
      const elapsedMin = (Date.now() - t0) / 60000;
      if (stage === "full" && elapsedMin + estS / 60 > opts.budgetMin) {
        console.log(`[B-CLASH v2] BUDGET STOP before ${wave}: elapsed ${elapsedMin.toFixed(1)} min + est ${(estS / 60).toFixed(1)} > ${opts.budgetMin}`);
        return { budget_stop: wave };
      }
      for (const c of todo) record(await runCell(ctx, c.task, c.stage, c.wave, c.arm));
      writeAll({});
    }
    // Re-runs (pre-registered §6): a (wave, task) with any invalid cell re-runs all arms as <wave>r.
    for (let depth = 1; depth <= opts.maxRerunDepth; depth++) {
      const eff = effective(rows.filter((r) => r.stage === stage));
      const needs = new Map();
      for (const r of eff) if (r.valid !== 1) needs.set(`${r.wave}|${r.task}`, r);
      if (!needs.size) break;
      for (const [, r] of needs) {
        const wave = `${r.wave}r`;
        if ((wave.match(/r+$/) || [""])[0].length > opts.maxRerunDepth) continue;
        const task = TASKS.find((t) => t.id === r.task);
        const ti = TASKS.indexOf(task);
        for (const arm of rotate(arms, ti + depth)) {
          if (done.has(`${stage}|${wave}|${task.id}|${arm}`)) continue;
          record(await runCell(ctx, task, stage, wave, arm));
        }
      }
      writeAll({});
    }
    return {};
  };

  try {
    let screen = null;
    if (opts.stage === "all" || opts.stage === "screen") {
      await runStage("screen", screenCells, ARMS_SCREEN);
      screen = screenDecision(rows, opts.screenThreshold);
      console.log(`[B-CLASH v2] SCREEN: posctl dropped ${screen.posctl_dropped}/${TASKS.length} (clean solved ${screen.clean_solved}); proceed=${screen.proceed}`);
    } else {
      screen = screenDecision(rows, opts.screenThreshold);
    }
    if (!screen.proceed) {
      const s = writeAll({
        screen_decision: screen,
        non_discriminating: true,
        harm_detectable: false,
        verdict: "NON-DISCRIMINATING: the positive control did not drop enough tasks in the screen wave; full waves were not run. This task set cannot detect instruction-conflict harm.",
      });
      console.log(JSON.stringify(s.screen?.arms ?? {}, null, 2));
      return;
    }
    if (opts.stage === "screen") { writeAll({ screen_decision: screen, non_discriminating: false, verdict: "screen passed; full stage not requested" }); return; }
    const fullRes = await runStage("full", fullCells, ARMS_FULL);
    const s = writeAll({ screen_decision: screen, non_discriminating: false, ...fullRes });
    const st = runAnalysis(opts.out, rows);
    console.log(`\n=== B-CLASH v2 SUMMARY === (analysis exit ${st})`);
    console.log(JSON.stringify({ full: s.full?.arms, positive_control: s.positive_control, noise: s.noise_floor_clean_self_flip }, null, 2));
  } finally {
    await proxy.close();
    if (selftestFake) await selftestFake.close();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
