import { describe, it, expect } from "vitest";
import { evaluatePrefixCacheTtl, normalizeEngineSignalFrame } from "./etp_frame.js";

describe("ETP v1 universal 3-level signal normalizer & cache TTL guard", () => {
  it("normalizes Level 2 native Augur/engine headers and computes U_t", () => {
    const frame = normalizeEngineSignalFrame({
      headers: {
        "X-Augur-Session-Id": "sess-42",
        "X-Augur-Kv-Used-Pct": "84.5",
        "X-Augur-Moe-Slots": "3264",
        "X-Augur-Mean-Entropy": "0.62",
        "X-Gnomon-Cache-Priority": "ephemeral",
        "X-Gnomon-Phase": "verify",
      },
      usage: { prompt_tokens: 12000, cached_tokens: 10800 },
      timings: { draft_n: 40, draft_n_accepted: 32, decode_tps: 64.5 },
    });
    expect(frame.telemetry_level).toBe(2);
    expect(frame.kv_status).toBe("pressure");
    expect(frame.uncached_prefill_tokens).toBe(1200);
    expect(frame.effective_cache_hit).toBe(0.9);
    expect(frame.spec_accept_rate).toBe(0.8);
    expect(frame.cache_priority).toBe("ephemeral");
    expect(frame.agent_phase).toBe("verify");
    expect(frame.moe_slots).toBe(3264);
  });

  it("falls back cleanly to Level 1 (wire-derived) and Level 0 (behavioral)", () => {
    const wire = normalizeEngineSignalFrame({
      usage: { prompt_tokens: 4000, cached_tokens: 1000 },
      timings: { ttft_ms: 420, baseline_ttft_ms: 170 },
    });
    expect(wire.telemetry_level).toBe(1);
    expect(wire.uncached_prefill_tokens).toBe(3000);
    expect(wire.inferred_queue_ms).toBe(250);

    const intrinsic = normalizeEngineSignalFrame({
      behavioral: { edit_retry_rate: 0.5, tool_oscillation_score: 0.75, deadline_share: 0.8 },
    });
    expect(intrinsic.telemetry_level).toBe(0);
    expect(intrinsic.edit_retry_rate).toBe(0.5);
  });

  it("evaluates provider prompt-cache TTL guard accurately", () => {
    const warm = evaluatePrefixCacheTtl(1_000_000, 1_120_000, 300_000);
    expect(warm.warm).toBe(true);
    expect(warm.remainingMs).toBe(180_000);
    expect(warm.recommendCleanHandover).toBe(false);

    const cold = evaluatePrefixCacheTtl(1_000_000, 1_360_000, 300_000);
    expect(cold.warm).toBe(false);
    expect(cold.remainingMs).toBe(0);
    expect(cold.recommendCleanHandover).toBe(true);
  });
});
