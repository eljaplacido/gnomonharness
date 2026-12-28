import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  calibrateMultiTierConformal,
  classifyRoutingOpKind,
  selectMultiTierConformalRoute,
} from "./sequential_eprocess.js";
import { formatRoutingSimulation, ROUTING_SIM_SCHEMA, simulateRoutingFromAudit } from "./routing_sim.js";
import { appendSimRoutingReceipt, readSimRoutingReceipts } from "./sim_memory.js";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("5-tier conformal router & offline audit replay", () => {
  it("calibrates split-conformal bounds and selects lowest admissible tier", () => {
    const obs = [
      ...Array.from({ length: 40 }, () => ({ tier: "T1_micro_local" as const, opKind: "log_digest" as const, failed: false })),
      ...Array.from({ length: 10 }, () => ({ tier: "T2_workhorse_local" as const, opKind: "routine_edit" as const, failed: true })),
      ...Array.from({ length: 40 }, () => ({ tier: "T3_heavy_local" as const, opKind: "routine_edit" as const, failed: false })),
    ];
    const cal = calibrateMultiTierConformal(obs, 0.05);
    const t1 = selectMultiTierConformalRoute({ opKind: "log_digest", calibration: cal, alpha: 0.05 });
    expect(t1.tier).toBe("T1_micro_local");
    expect(t1.riskUpperBound).toBeLessThanOrEqual(0.05);

    const stepped = selectMultiTierConformalRoute({ opKind: "routine_edit", calibration: cal, alpha: 0.05 });
    expect(stepped.tier).toBe("T3_heavy_local");
    expect(stepped.reason).toBe("conformal_step_up");

    const esc = selectMultiTierConformalRoute({ opKind: "routine_edit", eValue: 25, calibration: cal, alpha: 0.05 });
    expect(esc.tier).toBe("T4_frontier_cloud");
    expect(esc.reason).toBe("eprocess_reject_h0");
  });

  it("classifies op kinds deterministically", () => {
    expect(classifyRoutingOpKind({ toolName: "bash", outputBytes: 12000 })).toBe("log_digest");
    expect(classifyRoutingOpKind({ toolName: "ls" })).toBe("boilerplate_filter");
    expect(classifyRoutingOpKind({ toolName: "edit", editRetries: 0 })).toBe("routine_edit");
    expect(classifyRoutingOpKind({ toolName: "edit", editRetries: 3 })).toBe("complex_patch");
    expect(classifyRoutingOpKind({ role: "architect" })).toBe("ambiguous_architecture");
  });

  it("persists and reads SIM routing calibration receipts outside .gnomon/", () => {
    const root = mkdtempSync(join(tmpdir(), "gnomon-sim-rt-"));
    dirs.push(root);
    appendSimRoutingReceipt(root, {
      ts: "2026-12-28T14:00:00Z",
      op_kind: "log_digest",
      tier: "T1_micro_local",
      model: "kev-4b",
      succeeded: true,
      side_op_bytes_saved: 32000,
    });
    const rows = readSimRoutingReceipts(root);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.side_op_bytes_saved).toBe(32000);
  });

  it("simulates 5-tier conformal routing over JSONL audit trails at $0", () => {
    const auditDir = mkdtempSync(join(tmpdir(), "gnomon-audit-sim-"));
    dirs.push(auditDir);
    const records = [
      ...Array.from({ length: 24 }, () => ({ kind: "tool_result", tool: "ls", bytes: 400, bucket: "result" })),
      ...Array.from({ length: 24 }, () => ({
        kind: "tool_result",
        tool: "bash",
        bytes: 38000,
        exit: 1,
        bucket: "result",
        usage: { total_tokens: 9500 },
      })),
      ...Array.from({ length: 20 }, () => ({
        kind: "tool_result",
        tool: "read",
        bytes: 2400,
        bucket: "result",
        usage: { total_tokens: 600 },
      })),
      ...Array.from({ length: 20 }, () => ({
        kind: "tool_result",
        tool: "edit",
        bytes: 500,
        bucket: "result",
        usage: { total_tokens: 300 },
      })),
      ...Array.from({ length: 20 }, () => ({
        kind: "model_call",
        role: "implement",
        bucket: "result",
        usage: { prompt_tokens: 4000, completion_tokens: 800 },
      })),
      { kind: "model_call", role: "architect", bucket: "result", usage: { prompt_tokens: 3000, completion_tokens: 600 } },
    ];
    writeFileSync(join(auditDir, "session-1.jsonl"), records.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const report = simulateRoutingFromAudit({ auditDir, alpha: 0.05 });
    expect(report.schema).toBe(ROUTING_SIM_SCHEMA);
    expect(report.trails_scanned).toBe(1);
    expect(report.events_analyzed).toBe(records.length);
    expect(report.tier_counts.T0_deterministic).toBeGreaterThanOrEqual(20);
    expect(report.tier_counts.T1_micro_local).toBeGreaterThanOrEqual(20);
    expect(report.tier_counts.T4_frontier_cloud).toBeGreaterThanOrEqual(1);
    expect(report.savings_vs_cloud_pct).toBeGreaterThan(70);
    expect(report.empirical_false_positive_escalation_rate).toBeLessThanOrEqual(0.05);
    expect(formatRoutingSimulation(report).join("\n")).toContain("savings vs cloud-only");
  });
});
