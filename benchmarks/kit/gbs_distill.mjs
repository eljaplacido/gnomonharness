#!/usr/bin/env node
/**
 * GBS-DISTILL (v0.3) — OOD Multi-Language Log Extraction & Hallucination Benchmark.
 *
 * Evaluates deterministic T0 extraction (or any external distiller via --cmd)
 * on messy multi-language failure logs (pytest, node, rustc/cargo, bash/sh).
 * Measures file-path preservation, line-number preservation, error-signature
 * preservation, hallucinated-path rate, compression ratio, and median latency.
 *
 * Zero third-party dependencies (Node 20+ built-ins only).
 */
import { execFileSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

export const OOD_LOG_CORPUS = [
  {
    id: "py_pytest_auth",
    lang: "python",
    raw: [
      ...Array.from({ length: 45 }, (_, i) => `INFO collecting tests/unit/module_${i}.py ... ok`),
      '  File "src/auth/verifier.py", line 142, in verify_token',
      "    assert sig_bytes == expected_bytes",
      "AssertionError: signature mismatch for key kid=alpha-2",
      "FAILED tests/test_verifier.py::test_der_nonce - AssertionError",
    ].join("\n"),
    expectFile: "src/auth/verifier.py",
    expectLine: "142",
    expectSig: "AssertionError",
  },
  {
    id: "py_pytest_timeout",
    lang: "python",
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
    id: "ts_node_type",
    lang: "typescript",
    raw: [
      ...Array.from({ length: 50 }, (_, i) => `vite v6.0 building chunk_${i}.js ... done`),
      "TypeError: Cannot read properties of undefined (reading 'nonce')",
      "    at parseTstInfo (packages/core/src/rfc3161.ts:219:14)",
      "    at verifyAnchor (packages/core/src/anchor.ts:74:5)",
    ].join("\n"),
    expectFile: "packages/core/src/rfc3161.ts",
    expectLine: "219",
    expectSig: "TypeError",
  },
  {
    id: "rust_cargo_borrow",
    lang: "rust",
    raw: [
      ...Array.from({ length: 40 }, (_, i) => `   Compiling crate_dep_${i} v0.1.${i}`),
      "error[E0382]: borrow of moved value: `session_id`",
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
    id: "sh_syntax_exit",
    lang: "bash",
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
    id: "py_import_err",
    lang: "python",
    raw: [
      ...Array.from({ length: 40 }, (_, i) => `collected item_${i}`),
      '  File "services/ingest/parser.py", line 17, in <module>',
      "    from missing_codec import decode_frame",
      "ModuleNotFoundError: No module named 'missing_codec'",
    ].join("\n"),
    expectFile: "services/ingest/parser.py",
    expectLine: "17",
    expectSig: "ModuleNotFoundError",
  },
];

const FILE_RE = /\b(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:py|pyi|ts|mts|cts|js|mjs|cjs|rs|go|sh|bash|zsh|hpp|cpp|c|h)\b/g;
const KEEP_RE = /(?:File ".*", line \d+|-->\s+\S+:\d+:\d+|\.sh:\s+line\s+\d+|at\s+.*\.(?:ts|mts|cts|js|mjs):\d+:\d+|error\[E\d+\]|AssertionError|TypeError|TimeoutError|ModuleNotFoundError|syntax error|FAILED\s+|^\s*E\s+|unexpected EOF)/i;

export function deterministicT0Extract(raw) {
  const lines = raw.split(/\r?\n/);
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
  const rawFiles = new Set((raw.match(FILE_RE) || []).map((s) => s.toLowerCase()));
  const outFiles = [...new Set((extracted.match(FILE_RE) || []).map((s) => s.toLowerCase()))];
  const hallucinated = outFiles.filter((f) => !rawFiles.has(f));
  return {
    id: item.id,
    file_preserved: extracted.includes(item.expectFile),
    line_preserved: extracted.includes(item.expectLine),
    sig_preserved: extracted.toLowerCase().includes(item.expectSig.toLowerCase()),
    hallucinated_paths: hallucinated,
    compression_ratio: +(raw.length / Math.max(1, extracted.length)).toFixed(2),
  };
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? +s[Math.floor(s.length / 2)].toFixed(3) : 0;
}

export function runGbsDistill({ cmd = null, includeNegativeControl = true } = {}) {
  const extract = (raw) => {
    if (!cmd) return deterministicT0Extract(raw);
    return execFileSync("sh", ["-c", cmd], { input: raw, encoding: "utf8", timeout: 15000 });
  };
  const rows = [];
  const lats = [];
  for (const item of OOD_LOG_CORPUS) {
    const t0 = performance.now();
    const out = extract(item.raw);
    lats.push(performance.now() - t0);
    rows.push(scoreExtraction(item.raw, out, item));
  }
  const n = rows.length;
  const metrics = {
    file_preservation_pct: +((rows.filter((r) => r.file_preserved).length / n) * 100).toFixed(1),
    line_preservation_pct: +((rows.filter((r) => r.line_preserved).length / n) * 100).toFixed(1),
    sig_preservation_pct: +((rows.filter((r) => r.sig_preserved).length / n) * 100).toFixed(1),
    hallucination_rate_pct: +((rows.filter((r) => r.hallucinated_paths.length > 0).length / n) * 100).toFixed(1),
    mean_compression_ratio: +(rows.reduce((a, b) => a + b.compression_ratio, 0) / n).toFixed(2),
    median_latency_ms: median(lats),
  };
  let negativeControl = null;
  if (includeNegativeControl) {
    const bad = scoreExtraction(OOD_LOG_CORPUS[0].raw, hallucinatingNegativeControl(OOD_LOG_CORPUS[0].raw), OOD_LOG_CORPUS[0]);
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
    console.log("Usage: node gbs_distill.mjs [--cmd '<shell extractor reading stdin>'] [--json]");
    process.exit(0);
  }
  const ci = argv.indexOf("--cmd");
  const cmd = ci >= 0 && argv[ci + 1] ? argv[ci + 1] : null;
  const res = runGbsDistill({ cmd });
  console.log(argv.includes("--json") ? JSON.stringify(res, null, 2) : `GBS-DISTILL: ${res.pass ? "PASS" : "FAIL"} (file=${res.metrics.file_preservation_pct}%, line=${res.metrics.line_preservation_pct}%, sig=${res.metrics.sig_preservation_pct}%, hallu=${res.metrics.hallucination_rate_pct}%, ${res.metrics.median_latency_ms}ms, ${res.metrics.mean_compression_ratio}x)`);
  process.exit(res.pass ? 0 : 1);
}
