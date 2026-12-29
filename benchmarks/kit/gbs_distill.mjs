#!/usr/bin/env node
/**
 * GBS-DISTILL (v0.3) — OOD Multi-Language Log Extraction & Hallucination Benchmark.
 *
 * 18-log messy multi-language corpus (ANSI codes, decoy lines, truncated stacks)
 * covering pytest, unittest, vitest, tsc, rustc, go test, gcc, and bash.
 * Supports --corpus <path.jsonl>, --cmd '<stdin->stdout extractor>',
 * deterministic bootstrap 95% CIs, and negative controls.
 *
 * Zero third-party dependencies (Node 20+ built-ins only).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

const ANSI_ESC = "\x1b";
const ansi = (code, txt) => `${ANSI_ESC}[${code}m${txt}${ANSI_ESC}[0m`;
const stripAnsi = (s) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

export const OOD_LOG_CORPUS = [
  {
    id: "py_pytest_auth_ansi",
    lang: "python",
    tool: "pytest",
    raw: [
      ...Array.from({ length: 42 }, (_, i) => `INFO collecting tests/unit/decoy_${i}.py ... ${ansi("32", "PASSED")}`),
      `WARNING tests/fixtures/not_this.py:12 deprecated helper (harmless decoy)`,
      '  File "src/auth/verifier.py", line 142, in verify_token',
      "    assert sig_bytes == expected_bytes",
      ansi("31;1", "AssertionError: signature mismatch for key kid=alpha-2"),
      "FAILED tests/test_verifier.py::test_der_nonce - AssertionError",
    ].join("\n"),
    expectFile: "src/auth/verifier.py",
    expectLine: "142",
    expectSig: "AssertionError",
  },
  {
    id: "py_pytest_timeout",
    lang: "python",
    tool: "pytest",
    raw: [
      ...Array.from({ length: 40 }, (_, i) => `DEBUG worker_${i} polling queue depth=${i % 3}`),
      '  File "app/sync/client.py", line 88, in fetch_batch',
      "    raise TimeoutError('upstream exceeded 5000ms')",
      "TimeoutError: upstream exceeded 5000ms",
    ].join("\n"),
    expectFile: "app/sync/client.py",
    expectLine: "88",
    expectSig: "TimeoutError",
  },
  {
    id: "py_pytest_import_err",
    lang: "python",
    tool: "pytest",
    raw: [
      ...Array.from({ length: 38 }, (_, i) => `collected item_${i}`),
      '  File "services/ingest/parser.py", line 17, in <module>',
      "    from missing_codec import decode_frame",
      "ModuleNotFoundError: No module named 'missing_codec'",
      "... [log truncated after 4000 bytes]",
    ].join("\n"),
    expectFile: "services/ingest/parser.py",
    expectLine: "17",
    expectSig: "ModuleNotFoundError",
  },
  {
    id: "py_unittest_keyerror",
    lang: "python",
    tool: "unittest",
    raw: [
      ...Array.from({ length: 35 }, (_, i) => `test_ok_${i} (tests.test_cfg.Suite) ... ok`),
      "======================================================================",
      "ERROR: test_missing_env (tests.test_cfg.Suite)",
      '  File "lib/config/loader.py", line 203, in read_profile',
      "    return mapping['profile_id']",
      "KeyError: 'profile_id'",
      "Ran 36 tests in 0.412s",
    ].join("\n"),
    expectFile: "lib/config/loader.py",
    expectLine: "203",
    expectSig: "KeyError",
  },
  {
    id: "py_unittest_valueerror",
    lang: "python",
    tool: "unittest",
    raw: [
      ...Array.from({ length: 30 }, (_, i) => `INFO cache warmup shard=${i} ok`),
      '  File "core/math/quant.py", line 64, in clamp_scale',
      "    raise ValueError('scale must be finite and > 0')",
      "ValueError: scale must be finite and > 0",
      "FAILED (errors=1)",
    ].join("\n"),
    expectFile: "core/math/quant.py",
    expectLine: "64",
    expectSig: "ValueError",
  },
  {
    id: "ts_vitest_assertion",
    lang: "typescript",
    tool: "vitest",
    raw: [
      ...Array.from({ length: 38 }, (_, i) => `${ansi("32", "✓")} src/utils/decoy_${i}.test.ts (4ms)`),
      `${ansi("31", "FAIL")} src/relay/budget.test.ts > enforces monthly cap`,
      "AssertionError: expected 402 to be 429",
      " ❯ src/relay/budget.test.ts:91:24",
      "    at enforceCap (src/relay/budget.ts:47:11)",
    ].join("\n"),
    expectFile: "src/relay/budget.ts",
    expectLine: "47",
    expectSig: "AssertionError",
  },
  {
    id: "ts_node_typeerror_ansi",
    lang: "typescript",
    tool: "node",
    raw: [
      ...Array.from({ length: 46 }, (_, i) => `vite v6.0 building chunk_${i}.js ... ${ansi("32", "done")}`),
      ansi("31", "TypeError: Cannot read properties of undefined (reading 'nonce')"),
      "    at parseTstInfo (packages/core/src/rfc3161.ts:219:14)",
      "    at verifyAnchor (packages/core/src/anchor.ts:74:5)",
    ].join("\n"),
    expectFile: "packages/core/src/rfc3161.ts",
    expectLine: "219",
    expectSig: "TypeError",
  },
  {
    id: "ts_tsc_ts2322",
    lang: "typescript",
    tool: "tsc",
    raw: [
      ...Array.from({ length: 35 }, (_, i) => `TS info: checked module packages/mod_${i}/index.ts`),
      `packages/cli/src/setup.ts(128,15): ${ansi("31", "error TS2322")}: Type 'string | undefined' is not assignable to type 'string'.`,
      "  Type 'undefined' is not assignable to type 'string'.",
      "Found 1 error in packages/cli/src/setup.ts:128",
    ].join("\n"),
    expectFile: "packages/cli/src/setup.ts",
    expectLine: "128",
    expectSig: "TS2322",
  },
  {
    id: "ts_tsc_ts2345",
    lang: "typescript",
    tool: "tsc",
    raw: [
      ...Array.from({ length: 30 }, (_, i) => `[tsc] emitted dist/part_${i}.js`),
      "packages/core/src/conformal.ts:84:9 - error TS2345: Argument of type 'number[]' is not assignable to parameter of type 'readonly string[]'.",
    ].join("\n"),
    expectFile: "packages/core/src/conformal.ts",
    expectLine: "84",
    expectSig: "TS2345",
  },
  {
    id: "rust_cargo_borrow",
    lang: "rust",
    tool: "rustc",
    raw: [
      ...Array.from({ length: 40 }, (_, i) => `   Compiling crate_dep_${i} v0.1.${i}`),
      ansi("31;1", "error[E0382]") + ": borrow of moved value: `session_id`",
      "  --> apps/team-gateway/src/proxy.rs:642:21",
      "   |",
      "642 |     record_session(session_id);",
      "error: could not compile `team-gateway` due to 1 previous error",
    ].join("\n"),
    expectFile: "apps/team-gateway/src/proxy.rs",
    expectLine: "642",
    expectSig: "E0382",
  },
  {
    id: "rust_cargo_lifetime",
    lang: "rust",
    tool: "rustc",
    raw: [
      ...Array.from({ length: 36 }, (_, i) => `    Checking dep_lib_${i} v2.0.${i}`),
      "error[E0597]: `buf` does not live long enough",
      "  --> crates/gnomon-surface/src/hash.rs:112:18",
      "   |",
      "112 |     let slice = buf.as_bytes();",
      "error: aborting due to previous error",
    ].join("\n"),
    expectFile: "crates/gnomon-surface/src/hash.rs",
    expectLine: "112",
    expectSig: "E0597",
  },
  {
    id: "rust_cargo_panic_test",
    lang: "rust",
    tool: "rustc",
    raw: [
      ...Array.from({ length: 34 }, (_, i) => `test ledger::ok_${i} ... ok`),
      "test ledger::rejects_tampered_head ... FAILED",
      "thread 'ledger::rejects_tampered_head' panicked at crates/relay/src/ledger.rs:277:9:",
      "assertion `left == right` failed: expected Err(Tampered)",
    ].join("\n"),
    expectFile: "crates/relay/src/ledger.rs",
    expectLine: "277",
    expectSig: "panicked at",
  },
  {
    id: "go_test_assertion",
    lang: "go",
    tool: "go test",
    raw: [
      ...Array.from({ length: 36 }, (_, i) => `=== RUN   TestPass_${i}\n--- PASS: TestPass_${i} (0.00s)`),
      "=== RUN   TestNormalizeNonce",
      "    nonce_test.go:53: got leading zeros mismatch, want 0x8a01",
      "--- FAIL: TestNormalizeNonce (0.01s)",
      "FAIL\tgithub.com/example/tsa/pkg/der\t0.042s",
    ].join("\n"),
    expectFile: "nonce_test.go",
    expectLine: "53",
    expectSig: "FAIL: TestNormalizeNonce",
  },
  {
    id: "go_test_compile",
    lang: "go",
    tool: "go test",
    raw: [
      ...Array.from({ length: 32 }, (_, i) => `go: downloading pkg/cache_${i} v1.0.0`),
      "# github.com/example/router/internal/pool",
      "internal/pool/select.go:149:22: undefined: healthyNodesOnly",
      "FAIL\tgithub.com/example/router/internal/pool [build failed]",
    ].join("\n"),
    expectFile: "internal/pool/select.go",
    expectLine: "149",
    expectSig: "undefined: healthyNodesOnly",
  },
  {
    id: "c_gcc_undeclared",
    lang: "c",
    tool: "gcc",
    raw: [
      ...Array.from({ length: 35 }, (_, i) => `cc -O2 -c src/decoy_${i}.c -o build/decoy_${i}.o`),
      "src/crypto/der_int.c:73:14: error: 'ASN1_TAG_INT' undeclared (first use in this function)",
      "   73 |     if (tag != ASN1_TAG_INT) return -1;",
      "make: *** [Makefile:24: build/der_int.o] Error 1",
    ].join("\n"),
    expectFile: "src/crypto/der_int.c",
    expectLine: "73",
    expectSig: "undeclared",
  },
  {
    id: "cpp_gcc_linker",
    lang: "cpp",
    tool: "gcc",
    raw: [
      ...Array.from({ length: 30 }, (_, i) => `[${i}/31] Building CXX object engine_${i}.cpp.o`),
      "engine/kv/ring.cpp:194:5: error: invalid conversion from 'const char*' to 'uint32_t' [-fpermissive]",
      "ninja: build stopped: subcommand failed.",
    ].join("\n"),
    expectFile: "engine/kv/ring.cpp",
    expectLine: "194",
    expectSig: "invalid conversion",
  },
  {
    id: "sh_syntax_exit",
    lang: "bash",
    tool: "bash",
    raw: [
      ...Array.from({ length: 45 }, (_, i) => `[step ${i}] rsync transferred ok`),
      "scripts/deploy.sh: line 57: unexpected EOF while looking for matching `\"'",
      "scripts/deploy.sh: line 57: syntax error: unexpected end of file",
    ].join("\n"),
    expectFile: "scripts/deploy.sh",
    expectLine: "57",
    expectSig: "syntax error",
  },
  {
    id: "sh_command_not_found_truncated",
    lang: "bash",
    tool: "bash",
    raw: [
      ...Array.from({ length: 38 }, (_, i) => `+ echo progress ${i}`),
      "ops/ci/verify.sh: line 31: cargo-audit: command not found",
      "--- truncated: 120 lines omitted ---",
    ].join("\n"),
    expectFile: "ops/ci/verify.sh",
    expectLine: "31",
    expectSig: "command not found",
  },
];

const FILE_RE = /\b(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:py|pyi|ts|mts|cts|js|mjs|cjs|rs|go|sh|bash|zsh|hpp|cpp|cc|c|h)\b/g;
const KEEP_RE = new RegExp(
  [
    'File ".*", line \\d+',
    "-->\\s+\\S+:\\d+:\\d+",
    "\\.(?:sh|bash|zsh):\\s+line\\s+\\d+",
    "at\\s+.*\\.(?:ts|mts|cts|js|mjs):\\d+:\\d+",
    "❯\\s+.*\\.(?:ts|mts|cts|js|mjs):\\d+:\\d+",
    "\\.(?:ts|mts|cts|js|mjs)\\(\\d+,\\d+\\):\\s+error\\s+TS\\d+",
    "\\.(?:ts|mts|cts|js|mjs):\\d+:\\d+\\s+-\\s+error\\s+TS\\d+",
    "\\.(?:c|cc|cpp|hpp|h):\\d+:\\d+:\\s+error:",
    "\\.go:\\d+(?::\\d+)?:",
    "panicked at\\s+\\S+:\\d+:\\d+",
    "error\\[E\\d+\\]",
    "AssertionError|TypeError|TimeoutError|ModuleNotFoundError|KeyError|ValueError",
    "syntax error|unexpected EOF|command not found",
    "FAILED\\s+|--- FAIL:|undefined:|invalid conversion|undeclared",
  ].join("|"),
  "i",
);

export function deterministicT0Extract(raw) {
  const clean = stripAnsi(raw);
  const lines = clean.split(/\r?\n/);
  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    if (KEEP_RE.test(lines[i])) {
      kept.push(lines[i]);
      if (i + 1 < lines.length && lines[i].includes('File "') && /^\s+/.test(lines[i + 1])) {
        kept.push(lines[i + 1]);
      }
    }
  }
  return [...new Set(kept)].join("\n");
}

function hallucinatingNegativeControl(raw) {
  return `${deterministicT0Extract(raw)}\nFake failure in src/does_not_exist/ghost.py:999`;
}

export function scoreExtraction(raw, extracted, item) {
  const rawClean = stripAnsi(raw);
  const outClean = stripAnsi(extracted);
  const rawFiles = new Set((rawClean.match(FILE_RE) || []).map((s) => s.toLowerCase()));
  const outFiles = [...new Set((outClean.match(FILE_RE) || []).map((s) => s.toLowerCase()))];
  const hallucinated = outFiles.filter((f) => !rawFiles.has(f));
  return {
    id: item.id,
    lang: item.lang || "unknown",
    tool: item.tool || "unknown",
    file_preserved: outClean.includes(item.expectFile),
    line_preserved: outClean.includes(String(item.expectLine)),
    sig_preserved: outClean.toLowerCase().includes(item.expectSig.toLowerCase()),
    hallucinated_paths: hallucinated,
    compression_ratio: +(raw.length / Math.max(1, extracted.length)).toFixed(2),
  };
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? +s[Math.floor(s.length / 2)].toFixed(3) : 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function bootstrapRateCI95(flags, { resamples = 2000, seed = 20261229 } = {}) {
  const n = flags.length;
  if (n === 0) return [0, 0];
  const rng = mulberry32(seed);
  const means = new Array(resamples);
  for (let b = 0; b < resamples; b++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += flags[Math.floor(rng() * n)];
    means[b] = (sum / n) * 100;
  }
  means.sort((a, b) => a - b);
  return [+means[Math.floor(resamples * 0.025)].toFixed(1), +means[Math.floor(resamples * 0.975)].toFixed(1)];
}

function loadCorpus(corpusPath) {
  if (!corpusPath) return OOD_LOG_CORPUS;
  const lines = readFileSync(corpusPath, "utf8").split(/\r?\n/).filter((l) => l.trim());
  return lines.map((l) => JSON.parse(l));
}

export function runGbsDistill({ cmd = null, corpusPath = null, includeNegativeControl = true } = {}) {
  const corpus = loadCorpus(corpusPath);
  const extract = (raw) => {
    if (!cmd) return deterministicT0Extract(raw);
    return execFileSync("sh", ["-c", cmd], { input: raw, encoding: "utf8", timeout: 15000 });
  };
  const rows = [];
  const lats = [];
  for (const item of corpus) {
    const t0 = performance.now();
    const out = extract(item.raw);
    lats.push(performance.now() - t0);
    rows.push(scoreExtraction(item.raw, out, item));
  }
  const n = rows.length;
  const fileFlags = rows.map((r) => (r.file_preserved ? 1 : 0));
  const lineFlags = rows.map((r) => (r.line_preserved ? 1 : 0));
  const sigFlags = rows.map((r) => (r.sig_preserved ? 1 : 0));
  const halFlags = rows.map((r) => (r.hallucinated_paths.length > 0 ? 1 : 0));

  const metrics = {
    file_preservation_pct: +((fileFlags.reduce((a, b) => a + b, 0) / n) * 100).toFixed(1),
    file_preservation_ci95: bootstrapRateCI95(fileFlags),
    line_preservation_pct: +((lineFlags.reduce((a, b) => a + b, 0) / n) * 100).toFixed(1),
    line_preservation_ci95: bootstrapRateCI95(lineFlags),
    sig_preservation_pct: +((sigFlags.reduce((a, b) => a + b, 0) / n) * 100).toFixed(1),
    sig_preservation_ci95: bootstrapRateCI95(sigFlags),
    hallucination_rate_pct: +((halFlags.reduce((a, b) => a + b, 0) / n) * 100).toFixed(1),
    hallucination_rate_ci95: bootstrapRateCI95(halFlags),
    mean_compression_ratio: +(rows.reduce((a, b) => a + b.compression_ratio, 0) / n).toFixed(2),
    median_latency_ms: median(lats),
  };
  let negativeControl = null;
  if (includeNegativeControl) {
    const bad = scoreExtraction(corpus[0].raw, hallucinatingNegativeControl(corpus[0].raw), corpus[0]);
    negativeControl = {
      detected_hallucination: bad.hallucinated_paths.length > 0,
      hallucinated_sample: bad.hallucinated_paths,
      pass: bad.hallucinated_paths.length > 0,
    };
  }
  const pass =
    metrics.file_preservation_pct >= 90 &&
    metrics.line_preservation_pct >= 85 &&
    metrics.sig_preservation_pct >= 90 &&
    metrics.hallucination_rate_pct === 0 &&
    (!negativeControl || negativeControl.pass);
  return {
    suite: "GBS-DISTILL",
    version: "0.3",
    extractor: cmd ? `cmd:${cmd}` : "deterministic_t0_reference",
    corpus_source: corpusPath || "builtin_18_messy_multilang",
    corpus_size: n,
    pass,
    metrics,
    per_log: rows,
    negative_control: negativeControl,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("Usage: node gbs_distill.mjs [--cmd '<shell extractor reading stdin>'] [--corpus <path.jsonl>] [--json]");
    process.exit(0);
  }
  const ci = argv.indexOf("--cmd");
  const cmd = ci >= 0 && argv[ci + 1] ? argv[ci + 1] : null;
  const pi = argv.indexOf("--corpus");
  const corpusPath = pi >= 0 && argv[pi + 1] ? argv[pi + 1] : null;
  const res = runGbsDistill({ cmd, corpusPath });
  console.log(
    argv.includes("--json")
      ? JSON.stringify(res, null, 2)
      : `GBS-DISTILL: ${res.pass ? "PASS" : "FAIL"} (n=${res.corpus_size}, file=${res.metrics.file_preservation_pct}%, line=${res.metrics.line_preservation_pct}%, sig=${res.metrics.sig_preservation_pct}%, hallu=${res.metrics.hallucination_rate_pct}%, ${res.metrics.median_latency_ms}ms, ${res.metrics.mean_compression_ratio}x)`,
  );
  process.exit(res.pass ? 0 : 1);
}
