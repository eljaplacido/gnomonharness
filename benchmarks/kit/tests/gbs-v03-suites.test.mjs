import test from "node:test";
import assert from "node:assert/strict";
import { runGbsEngine } from "../gbs_engine.mjs";
import { runGbsDistill, scoreExtraction, OOD_LOG_CORPUS } from "../gbs_distill.mjs";
import { runGbsConformal, SequentialEProcess, normalizeCrossProtocolMessages } from "../gbs_conformal.mjs";
import { runGbsAirgapEgress, encodeDerPositiveInteger, normalizeDerIntegerBytes, checkPackForbiddenKeys, verifyAdapterSha256 } from "../gbs_airgap_egress.mjs";

test("GBS-ENGINE passes mock ETP v1 isolation, DELETE release, and negative control", async () => {
  const res = await runGbsEngine({ includeNegativeControl: true });
  assert.equal(res.pass, true);
  assert.equal(res.checks.primary_kv_preserved, true);
  assert.equal(res.checks.delete_session_status, 200);
  assert.equal(res.negative_control.detected_kv_eviction, true);
  assert.equal(res.negative_control.detected_unauth_delete_401, true);
});

test("GBS-DISTILL deterministic T0 hits 100% preservation with 0% hallucination and catches hallucination control", () => {
  const res = runGbsDistill({ includeNegativeControl: true });
  assert.equal(res.pass, true);
  assert.equal(res.metrics.file_preservation_pct, 100);
  assert.equal(res.metrics.line_preservation_pct, 100);
  assert.equal(res.metrics.sig_preservation_pct, 100);
  assert.equal(res.metrics.hallucination_rate_pct, 0);
  assert.equal(res.negative_control.detected_hallucination, true);
  const bad = scoreExtraction(OOD_LOG_CORPUS[0].raw, "ghost in fake/missing_file.py:1", OOD_LOG_CORPUS[0]);
  assert.deepEqual(bad.hallucinated_paths, ["fake/missing_file.py"]);
});

test("GBS-CONFORMAL e-process bounds FPR <= 0.10, catches naive heuristic, and normalizes ollama->openai wire handover", () => {
  const res = runGbsConformal({ alpha: 0.1 });
  assert.equal(res.pass, true);
  assert.ok(res.eprocess_replay.fpr <= 0.1);
  assert.equal(res.negative_control_heuristic.caught_excess_fpr, true);
  assert.equal(res.cross_protocol_handover_ok, true);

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

test("GBS-AIRGAP-EGRESS verifies RFC 3161 1..8 leading-zero nonces, LoRA tamper, auth-before-400, and zero canary hits", async () => {
  const res = await runGbsAirgapEgress();
  assert.equal(res.pass, true);
  assert.equal(res.rfc3161_leading_zero_nonces, "8/8");
  assert.equal(res.lora_tamper_rejected, true);
  assert.equal(res.airgap.canary_hits, 0);
  assert.equal(res.airgap.sessionless_responses_handover_403, true);
  assert.equal(res.airgap.auth_before_400_returns_401, true);
  assert.equal(res.airgap.forbidden_singular_prompt_400, true);

  const der = encodeDerPositiveInteger(Buffer.from([0x00, 0x00, 0x80, 0x01]));
  assert.equal(der[0], 0x02);
  assert.equal(der[2], 0x00); // DER sign pad preserved
  assert.deepEqual(normalizeDerIntegerBytes(der.subarray(2)), Buffer.from([0x80, 0x01]));
  assert.deepEqual(checkPackForbiddenKeys({ nested: { raw_prompt: "hi" } }), ["nested.raw_prompt"]);
  assert.equal(verifyAdapterSha256("0".repeat(64), Buffer.from("abc")), false);
});
