#!/usr/bin/env node
/**
 * run_gbs_v03.mjs — Unified 1-Command Runner for All 6 GBS v0.3 Community Suites.
 *
 * Zero third-party dependencies (Node 20+ built-ins + Python 3.9+ stdlib only).
 * Usage:
 *   node run_gbs_v03.mjs --all [--json]
 *   node run_gbs_v03.mjs --live --url <http://host:port> --model <id>
 *        [--gnomon <path/to/gnomon.js>] [--relay-url <url> --token <tok>]
 *        [--anchor-url <url> --admin-token <tok>] [--json]
 */
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const KIT_DIR = dirname(fileURLToPath(import.meta.url));

export function resolvePythonCmd() {
  for (const candidate of ["python3", "python"]) {
    const probe = spawnSync(candidate, ["-c", "import sys; assert sys.version_info >= (3, 9)"], {
      encoding: "utf8",
      timeout: 5000,
    });
    if (probe.status === 0) return candidate;
  }
  return process.platform === "win32" ? "python" : "python3";
}

const PYTHON_CMD = resolvePythonCmd();

function parseArgs(argv) {
  const opts = {
    all: false,
    live: false,
    json: false,
    url: null,
    model: null,
    token: null,
    gnomon: null,
    relayUrl: null,
    anchorUrl: null,
    adminToken: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--all") opts.all = true;
    else if (a === "--live") opts.live = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--url" && argv[i + 1]) opts.url = argv[++i];
    else if (a === "--model" && argv[i + 1]) opts.model = argv[++i];
    else if (a === "--token" && argv[i + 1]) opts.token = argv[++i];
    else if (a === "--gnomon" && argv[i + 1]) opts.gnomon = argv[++i];
    else if (a === "--relay-url" && argv[i + 1]) opts.relayUrl = argv[++i];
    else if (a === "--anchor-url" && argv[i + 1]) opts.anchorUrl = argv[++i];
    else if (a === "--admin-token" && argv[i + 1]) opts.adminToken = argv[++i];
  }
  return opts;
}

function runSuite(cmd, args) {
  const t0 = Date.now();
  const proc = spawnSync(cmd, args, { cwd: KIT_DIR, encoding: "utf8", timeout: 180000 });
  const duration_ms = Date.now() - t0;
  let result = null;
  try {
    result = JSON.parse(proc.stdout.trim());
  } catch {
    result = { pass: false, parse_error: true, stdout_tail: proc.stdout.slice(-300), stderr_tail: proc.stderr.slice(-300) };
  }
  return { exit_code: proc.status ?? 1, duration_ms, result };
}

export function runAllGbsV03(opts = {}) {
  const suites = [];

  // 1. GBS-ENGINE
  const engineArgs = ["gbs_engine.mjs"];
  if (opts.live && opts.url && !opts.gnomon) engineArgs.push("--url", opts.url, ...(opts.model ? ["--model", opts.model] : []));
  else engineArgs.push("--self-test");
  engineArgs.push("--json");
  suites.push(["GBS-ENGINE", "node", engineArgs]);

  // 2. GBS-DISTILL
  suites.push(["GBS-DISTILL", "node", ["gbs_distill.mjs", "--json"]]);

  // 3. GBS-QUANT-FLOOR
  const quantArgs = ["gbs_quant_floor.py"];
  if (opts.live && opts.url && opts.model) quantArgs.push("--url", opts.url, "--model", opts.model);
  else quantArgs.push("--self-test");
  quantArgs.push("--json");
  suites.push(["GBS-QUANT-FLOOR", PYTHON_CMD, quantArgs]);

  // 4. GBS-CONFORMAL
  suites.push(["GBS-CONFORMAL", "node", ["gbs_conformal.mjs", "--json"]]);

  // 5. GBS-AIRGAP-EGRESS
  const airArgs = ["gbs_airgap_egress.mjs"];
  if (opts.live && opts.relayUrl) {
    airArgs.push("--relay-url", opts.relayUrl);
    if (opts.token) airArgs.push("--token", opts.token);
    if (opts.model) airArgs.push("--local-model", opts.model);
    if (opts.anchorUrl) airArgs.push("--anchor-url", opts.anchorUrl);
    if (opts.adminToken) airArgs.push("--admin-token", opts.adminToken);
  }
  airArgs.push("--json");
  suites.push(["GBS-AIRGAP-EGRESS", "node", airArgs]);

  // 6. GBS-ATIF-PARITY
  const atifArgs = ["gbs_atif_parity.py"];
  if (opts.live && opts.gnomon && opts.url && opts.model) {
    atifArgs.push("--run-harness", opts.gnomon, "--url", opts.url, "--model", opts.model);
  } else {
    atifArgs.push("--self-test");
  }
  atifArgs.push("--json");
  suites.push(["GBS-ATIF-PARITY", PYTHON_CMD, atifArgs]);

  const results = {};
  let passedCount = 0;
  for (const [id, cmd, args] of suites) {
    const out = runSuite(cmd, [join(KIT_DIR, args[0]), ...args.slice(1)]);
    const ok = out.exit_code === 0 && out.result?.pass === true;
    if (ok) passedCount++;
    results[id] = { pass: ok, exit_code: out.exit_code, duration_ms: out.duration_ms, mode: out.result?.mode || "default", data: out.result };
  }

  const reportBody = {
    schema: "gbs.v03.run/1",
    mode: opts.live ? "live" : "self_test",
    ts: new Date().toISOString(),
    passed_count: passedCount,
    total_count: suites.length,
    all_passed: passedCount === suites.length,
    suites: results,
  };
  reportBody.sha256 = crypto.createHash("sha256").update(JSON.stringify(results)).digest("hex");
  return reportBody;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || (!opts.all && !opts.live)) {
    console.log("Usage: node run_gbs_v03.mjs (--all | --live --url <url> --model <id> [--gnomon <gnomon.js>] [--relay-url <url> --token <tok>] [--anchor-url <url> --admin-token <tok>]) [--json]");
    process.exit(opts.help ? 0 : 2);
  }
  const report = runAllGbsV03(opts);
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`GBS v0.3 (${report.mode}): ${report.passed_count}/${report.total_count} PASS  sha256=${report.sha256.slice(0, 12)}`);
    for (const [id, info] of Object.entries(report.suites)) {
      console.log(`  ${info.pass ? "PASS" : "FAIL"}  ${id.padEnd(18)} mode=${String(info.mode).padEnd(13)} ${info.duration_ms}ms`);
    }
  }
  process.exit(report.all_passed ? 0 : 1);
}
