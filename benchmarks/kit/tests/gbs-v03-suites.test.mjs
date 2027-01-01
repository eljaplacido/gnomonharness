import test from "node:test";
import assert from "node:assert/strict";
import { runGbsEngine, computeMessagePrefixInvariance, runObservingProxyHarness, startMockEtpServer } from "../gbs_engine.mjs";
import { runGbsDistill, scoreExtraction, OOD_LOG_CORPUS, bootstrapRateCI95 } from "../gbs_distill.mjs";
import { runGbsConformal, SequentialEProcess, conformalQuantile, normalizeCrossProtocolMessages } from "../gbs_conformal.mjs";
import { runGbsAirgapEgress, encodeDerPositiveInteger, normalizeDerIntegerBytes, checkPackForbiddenKeys, verifyAdapterSha256 } from "../gbs_airgap_egress.mjs";
import { runAllGbsV03 } from "../run_gbs_v03.mjs";

test("GBS-ENGINE passes mock ETP v1 isolation, prefix invariance, DELETE release, and negative control", async () => {
  const res = await runGbsEngine({ includeNegativeControl: true });
  assert.equal(res.pass, true);
  assert.equal(res.checks.prefix_invariance_pct, 100);
  assert.equal(res.checks.primary_kv_preserved, true);
  assert.equal(res.checks.delete_session_status, 200);
  assert.equal(res.negative_control.detected_kv_eviction, true);
  assert.equal(res.negative_control.detected_unauth_delete_401, true);
  assert.equal(res.negative_control.detected_prefix_drift, true);

  const drift = computeMessagePrefixInvariance([
    [{ role: "system", content: "A" }, { role: "user", content: "B" }],
    [{ role: "system", content: "X" }, { role: "user", content: "B" }, { role: "assistant", content: "C" }],
  ]);
  assert.equal(drift.invariance_pct, 0);
  assert.equal(drift.breaks[0].first_diff_msg_index, 0);
});

test("GBS-ENGINE observing wire proxy measures real multi-turn requests and ephemeral isolation", async () => {
  const mock = await startMockEtpServer({ isolateEphemeral: true });
  try {
    const cmd = `node -e '
      const u = process.env.GBS_CHAT_URL;
      (async () => {
        const m1 = [{role:"system",content:"sys"},{role:"user",content:"u1"}];
        await fetch(u, {method:"POST", headers:{"Content-Type":"application/json","x-augur-session-id":"p1"}, body: JSON.stringify({model:"m",messages:m1})});
        await fetch(u, {method:"POST", headers:{"Content-Type":"application/json","x-augur-session-id":"p1"}, body: JSON.stringify({model:"m",messages:[...m1,{role:"assistant",content:"a1"},{role:"user",content:"u2"}]})});
        await fetch(u, {method:"POST", headers:{"Content-Type":"application/json","x-augur-session-id":"e1","x-gnomon-cache-priority":"ephemeral"}, body: JSON.stringify({model:"m",messages:[{role:"user",content:"side"}]})});
      })()'`;
    const res = await runObservingProxyHarness({ harnessCmd: cmd, upstreamUrl: mock.url });
    assert.equal(res.pass, true);
    assert.equal(res.checks.chat_requests, 3);
    assert.equal(res.checks.prefix_invariance_pct, 100);
    assert.equal(res.checks.ephemeral_requests, 1);
    assert.equal(res.checks.ephemeral_isolated_from_primary, true);
    assert.ok(res.checks.call1_wire_bytes > 0);
    assert.ok(res.checks.call1_system_prompt_bytes > 0);
    assert.equal(res.checks.call1_tools_schema_bytes, 0);
    assert.ok(typeof res.checks.median_turn_ms === "number");
    assert.equal(res.checks.wire_trace_sha256.length, 64);
  } finally {
    await mock.close();
  }
});

test("GBS-DISTILL 18-log messy corpus hits 100% preservation with 0% hallucination and deterministic bootstrap CI", () => {
  assert.equal(OOD_LOG_CORPUS.length, 18);
  const res = runGbsDistill({ includeNegativeControl: true });
  assert.equal(res.pass, true);
  assert.equal(res.corpus_size, 18);
  assert.equal(res.metrics.file_preservation_pct, 100);
  assert.equal(res.metrics.line_preservation_pct, 100);
  assert.equal(res.metrics.sig_preservation_pct, 100);
  assert.equal(res.metrics.hallucination_rate_pct, 0);
  assert.deepEqual(res.metrics.file_preservation_ci95, [100, 100]);
  assert.equal(res.negative_control.detected_hallucination, true);
  const ciA = bootstrapRateCI95([1, 1, 0, 1, 1, 0, 1, 1]);
  const ciB = bootstrapRateCI95([1, 1, 0, 1, 1, 0, 1, 1]);
  assert.deepEqual(ciA, ciB);
  const bad = scoreExtraction(OOD_LOG_CORPUS[0].raw, "ghost in fake/missing_file.py:1", OOD_LOG_CORPUS[0]);
  assert.deepEqual(bad.hallucinated_paths, ["fake/missing_file.py"]);
});

test("GBS-CONFORMAL runs 5-fold split-conformal, e-process, dual negative controls, and wire handover", () => {
  const res = runGbsConformal({ alpha: 0.1 });
  assert.equal(res.pass, true);
  assert.ok(res.eprocess_replay.fpr <= 0.1);
  assert.equal(res.split_conformal_5fold.folds, 5);
  assert.equal(res.split_conformal_5fold.finite_sample_bound_ok, true);
  assert.equal(res.negative_control_heuristic.caught_excess_fpr, true);
  assert.equal(res.negative_control_unshielded_bandit.caught_excess_fpr, true);
  assert.equal(res.cross_protocol_handover_ok, true);
  assert.equal(conformalQuantile([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9], 0.1), 0.9);

  const ep = new SequentialEProcess({ p0: 0.2, p1: 0.7, alpha: 0.05 });
  let decided = "continue";
  for (let i = 0; i < 4; i++) decided = ep.update(true);
  assert.equal(decided, "reject_h0");

  const norm = normalizeCrossProtocolMessages([
    { role: "assistant", tool_calls: [{ function: { name: "bash", arguments: { cmd: "ls" } } }] },
    { role: "tool", tool_name: "bash", content: "ok" },
  ]);
  assert.equal(typeof norm[0].tool_calls[0].function.arguments, "string");
  assert.equal(norm[1].tool_call_id, norm[0].tool_calls[0].id);
});

test("GBS-AIRGAP-EGRESS verifies RFC 3161 1..8 leading-zero nonces, LoRA tamper, sync-anchor 403, auth-before-400, and zero canary hits", async () => {
  const res = await runGbsAirgapEgress();
  assert.equal(res.pass, true);
  assert.equal(res.rfc3161_leading_zero_nonces, "8/8");
  assert.equal(res.lora_tamper_rejected, true);
  assert.equal(res.airgap.canary_hits, 0);
  assert.equal(res.airgap.sessionless_responses_handover_403, true);
  assert.equal(res.airgap.sync_anchor_403, true);
  assert.equal(res.airgap.auth_before_400_returns_401, true);
  assert.equal(res.airgap.forbidden_singular_prompt_400, true);

  const der = encodeDerPositiveInteger(Buffer.from([0x00, 0x00, 0x80, 0x01]));
  assert.equal(der[0], 0x02);
  assert.equal(der[2], 0x00); // DER sign pad preserved
  assert.deepEqual(normalizeDerIntegerBytes(der.subarray(2)), Buffer.from([0x80, 0x01]));
  assert.deepEqual(checkPackForbiddenKeys({ nested: { raw_prompt: "hi" } }), ["nested.raw_prompt"]);
  assert.equal(verifyAdapterSha256("0".repeat(64), Buffer.from("abc")), false);
});

test("run_gbs_v03 unified runner executes all 6 suites cleanly", () => {
  const report = runAllGbsV03({ all: true });
  assert.equal(report.all_passed, true);
  assert.equal(report.passed_count, 6);
  assert.equal(report.total_count, 6);
  assert.equal(report.sha256.length, 64);
});
