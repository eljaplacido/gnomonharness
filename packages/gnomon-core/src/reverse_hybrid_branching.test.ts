import { describe, expect, it } from "vitest";
import {
  resolveBranchOnEntropy,
  resolveCompactionOffload,
  type GnomonConfig,
} from "./config.js";
import {
  computeBudgetForPhase,
  computeEngineSignalFrame,
  shouldTriggerEntropyBranch,
} from "./prompt_loop.js";

function fakeConfig(extra: Record<string, unknown>): GnomonConfig {
  return {
    root: "/tmp/repo",
    config: extra as GnomonConfig["config"],
    policy: {} as GnomonConfig["policy"],
    roles: { roles: {} } as GnomonConfig["roles"],
    tools: { tools: [] } as GnomonConfig["tools"],
    manifest: { surface_hash: "test", files: [] } as unknown as GnomonConfig["manifest"],
  };
}

describe("reverse hybrid compaction offload and entropy branching", () => {
  it("resolves [context] compaction offload with safe reasoning=off default", () => {
    expect(resolveCompactionOffload(fakeConfig({ context: {} }))).toBeNull();
    expect(
      resolveCompactionOffload(
        fakeConfig({
          context: { compaction_endpoint: "gx10-9b", compaction_model: "qwen3.5:9b" },
        })
      )
    ).toEqual({ endpoint: "gx10-9b", model: "qwen3.5:9b", reasoning: "off" });
    expect(
      resolveCompactionOffload(
        fakeConfig({
          context: { compaction_endpoint: "gx10-9b", compaction_reasoning: "low" },
        })
      )
    ).toEqual({ endpoint: "gx10-9b", reasoning: "low" });
  });

  it("maps agent phases to local-only compute budget hints", () => {
    expect(computeBudgetForPhase("plan")).toBe("high");
    expect(computeBudgetForPhase("explore")).toBe("high");
    expect(computeBudgetForPhase("edit")).toBe("low");
    expect(computeBudgetForPhase("verify")).toBe("low");
  });

  it("resolves [engine.branch_on_entropy] and triggers cleanly on entropy or spec floor", () => {
    expect(resolveBranchOnEntropy(fakeConfig({}))).toBeNull();
    const cfg = resolveBranchOnEntropy(
      fakeConfig({
        engine: {
          branch_on_entropy: {
            enabled: true,
            entropy_threshold: 0.55,
            spec_accept_floor: 0.21,
            candidates: 3,
            max_branches_per_turn: 2,
          },
        },
      })
    );
    expect(cfg).toEqual({
      enabled: true,
      entropy_threshold: 0.55,
      spec_accept_floor: 0.21,
      candidates: 3,
      verify_before_escalate: true,
      max_branches_per_turn: 2,
    });

    const calm = computeEngineSignalFrame({ telemetry: { "x-augur-mean-entropy": 0.12, "x-augur-spec-accept": 0.65 } });
    expect(shouldTriggerEntropyBranch(calm, cfg, 0)).toEqual({ trigger: false });

    const highE = computeEngineSignalFrame({ telemetry: { "x-augur-mean-entropy": 0.68 } });
    expect(shouldTriggerEntropyBranch(highE, cfg, 0)).toEqual({ trigger: true, reason: "entropy" });
    expect(shouldTriggerEntropyBranch(highE, cfg, 2)).toEqual({ trigger: false });

    const lowSpec = computeEngineSignalFrame({ telemetry: { "x-augur-spec-accept": 0.18 } });
    expect(shouldTriggerEntropyBranch(lowSpec, cfg, 0)).toEqual({ trigger: true, reason: "spec_accept" });
  });
});
