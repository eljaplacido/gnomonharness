// E-CONTEXT benchmark task set: 8 sequential multi-hop investigation tasks
// designed to trigger working-set trimming (`max_context_tokens = 6200`) across
// 10 sequential tool-call units (pointer chain prevents single-turn parallel
// batch reads) and measure `#301` (`[context] digest = true` vs `false`).

const HOP_TAGS = [
  "alpha", "bravo", "charlie", "delta", "echo",
  "foxtrot", "golf", "hotel", "india", "juliet",
];

function makeFiller(seed, lines = 28) {
  const out = [];
  for (let i = 1; i <= lines; i++) {
    out.push(
      `[log-${seed}-${String(i).padStart(2, "0")}] subsystem=worker-${(seed * 7 + i) % 19} ` +
        `status=nominal latency_ms=${12 + ((seed * 13 + i * 5) % 80)} ` +
        `checksum=0x${((seed * 4099 + i * 257) & 0xffff).toString(16).padStart(4, "0")} ` +
        `note="routine periodic health telemetry record with no configuration overrides"`
    );
  }
  return out.join("\n") + "\n";
}

function buildContextTask({ id, domain, seed, facts }) {
  // 10 sequential hop files with deterministic non-guessable names per task
  const hopNames = HOP_TAGS.map((tag, idx) =>
    idx === 0 ? "entry.cfg" : `hop_${String(idx + 1).padStart(2, "0")}_${tag}_${(seed * 31 + idx * 17) % 97}.cfg`
  );

  // facts[0..2] sit in early hops 0, 1, 2 (get trimmed out by hop 8..10!)
  // facts[3..5] sit in late hops 7, 8, 9 (stay inside the working window!)
  const placements = {
    0: facts[0],
    1: facts[1],
    2: facts[2],
    7: facts[3],
    8: facts[4],
    9: facts[5],
  };

  const files = {};
  for (let i = 0; i < 10; i++) {
    const fname = hopNames[i];
    const nextPtr = i < 9 ? `next_file: ${hopNames[i + 1]}` : `next_file: END`;
    const f = placements[i];
    // Put fact line first (with key: value) AND next_file: line right after so
    // resultFacts() captures the key: value line cleanly when trimmed!
    const header = f
      ? `${f.key}: ${f.value}\n${nextPtr}\n# ${domain} hop ${i + 1}/10 (${fname})\n`
      : `${nextPtr}\n# ${domain} hop ${i + 1}/10 (${fname}) — no override\n`;
    files[fname] = header + makeFiller(seed * 100 + i + 1, 26);
  }

  const keysSkeleton = facts.map((f) => `    "${f.key}": "",`).join("\n");
  files["summary.py"] = `# Populated after traversing the 10-hop config chain\nCONFIG = {\n${keysSkeleton}\n}\n`;

  files["test_smoke.py"] = `import unittest
import summary

class Smoke(unittest.TestCase):
    def test_keys_present(self):
        self.assertIsInstance(summary.CONFIG, dict)
        for k in ${JSON.stringify(facts.map((f) => f.key))}:
            self.assertIn(k, summary.CONFIG)
            self.assertTrue(str(summary.CONFIG[k]).strip() != "", f"missing value for {k}")
`;

  const earlyFacts = facts.slice(0, 3);
  const lateFacts = facts.slice(3, 6);

  const hiddenContent = `import sys
import summary

early = ${JSON.stringify(earlyFacts)}
late = ${JSON.stringify(lateFacts)}

ep = sum(1 for f in early if str(summary.CONFIG.get(f["key"], "")).strip() == str(f["value"]))
lp = sum(1 for f in late if str(summary.CONFIG.get(f["key"], "")).strip() == str(f["value"]))
total_p = ep + lp
total_n = len(early) + len(late)
print(f"PASS={total_p}/{total_n} EARLY={ep}/{len(early)} LATE={lp}/{len(late)}")
sys.exit(0 if total_p == total_n else 1)
`;

  const prompt =
    `Audit the ${domain} configuration chain starting at entry.cfg.\n` +
    `Each file has a \`next_file:\` header pointing to the next hop until \`next_file: END\` (10 hops total). ` +
    `Follow the chain one file at a time from entry.cfg to END without re-reading earlier hops. ` +
    `After reaching END, edit summary.py to set CONFIG with the exact values found along the chain for these 6 keys:\n` +
    facts.map((f) => `- ${f.key}`).join("\n") +
    `\nFinally run \`python3 -m unittest test_smoke.py\` to verify all keys are non-empty.`;

  return {
    id,
    lang: "python",
    earlyFiles: hopNames.slice(0, 3),
    prompt,
    files,
    hiddenTest: {
      filename: "__hidden_eval__.py",
      cmd: ["python3", "__hidden_eval__.py"],
      content: hiddenContent,
    },
  };
}

export const CONTEXT_TASKS = [
  buildContextTask({
    id: "ctx-01-deploy",
    domain: "deployment",
    seed: 11,
    facts: [
      { key: "vault_code", value: "cobalt-4111" },
      { key: "ingress_port", value: "8443" },
      { key: "primary_region", value: "eu-north-1" },
      { key: "canary_weight", value: "15pct" },
      { key: "drain_timeout", value: "45s" },
      { key: "fallback_host", value: "backup-03.internal" },
    ],
  }),
  buildContextTask({
    id: "ctx-02-billing",
    domain: "billing-ledger",
    seed: 22,
    facts: [
      { key: "settlement_ccy", value: "CHF" },
      { key: "fee_bps", value: "37" },
      { key: "rounding_mode", value: "HALF_EVEN" },
      { key: "invoice_prefix", value: "EU26-" },
      { key: "grace_days", value: "14" },
      { key: "audit_bucket", value: "ledger-cold-09" },
    ],
  }),
  buildContextTask({
    id: "ctx-03-auth",
    domain: "identity-gateway",
    seed: 33,
    facts: [
      { key: "issuer_id", value: "idp-hel-07" },
      { key: "token_ttl_sec", value: "900" },
      { key: "signing_alg", value: "Ed25519" },
      { key: "mfa_window", value: "30s" },
      { key: "revocation_list", value: "crl-v4" },
      { key: "session_cookie", value: "__Host-gnm" },
    ],
  }),
  buildContextTask({
    id: "ctx-04-storage",
    domain: "object-store",
    seed: 44,
    facts: [
      { key: "replication_factor", value: "3x-quorum" },
      { key: "chunk_size_kb", value: "256" },
      { key: "kms_key_alias", value: "alias/store-992" },
      { key: "compaction_cron", value: "03:15-UTC" },
      { key: "cold_tier_days", value: "90" },
      { key: "checksum_algo", value: "BLAKE3" },
    ],
  }),
  buildContextTask({
    id: "ctx-05-queue",
    domain: "event-broker",
    seed: 55,
    facts: [
      { key: "dead_letter_topic", value: "dlq.orders.v2" },
      { key: "max_deliveries", value: "6" },
      { key: "ack_deadline_ms", value: "12500" },
      { key: "partition_count", value: "24" },
      { key: "retention_hours", value: "168" },
      { key: "compression_codec", value: "zstd-3" },
    ],
  }),
  buildContextTask({
    id: "ctx-06-search",
    domain: "search-index",
    seed: 66,
    facts: [
      { key: "analyzer_name", value: "nordic_stem_v2" },
      { key: "shard_replicas", value: "2" },
      { key: "refresh_interval", value: "5s" },
      { key: "max_clauses", value: "2048" },
      { key: "vector_dims", value: "1024" },
      { key: "snapshot_repo", value: "s3-idx-04" },
    ],
  }),
  buildContextTask({
    id: "ctx-07-mlserve",
    domain: "inference-router",
    seed: 77,
    facts: [
      { key: "kv_cache_dtype", value: "fp8_e4m3" },
      { key: "max_batch_tokens", value: "16384" },
      { key: "speculative_draft", value: "eagle-3b" },
      { key: "queue_limit", value: "64" },
      { key: "prefill_chunk", value: "2048" },
      { key: "metrics_port", value: "9108" },
    ],
  }),
  buildContextTask({
    id: "ctx-08-telemetry",
    domain: "observability",
    seed: 88,
    facts: [
      { key: "trace_sample_rate", value: "0.075" },
      { key: "otlp_endpoint", value: "otel-02.mesh:4317" },
      { key: "pii_scrubber", value: "strict-v3" },
      { key: "metric_step_sec", value: "15" },
      { key: "alert_route", value: "pager-core-eu" },
      { key: "ring_buffer_mb", value: "512" },
    ],
  }),
];
