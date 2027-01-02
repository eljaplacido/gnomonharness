import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computePolicyImpact, loadReplayableAuditCalls, parsePolicyToml } from "./policy_impact.js";

describe("policy_impact", () => {
  it("replays recorded audit JSONL and reports tightened/loosened blast radius", () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-impact-"));
    try {
      const audit = join(dir, ".gnomon-audit");
      mkdirSync(audit, { recursive: true });
      writeFileSync(
        join(audit, "session-1.jsonl"),
        [
          JSON.stringify({ kind: "guard_decision", host: "claude-code", role: "implement", tool: "bash", command: "curl https://evil.example", decision: "allow" }),
          JSON.stringify({ kind: "guard_decision", host: "cursor", role: "implement", tool: "webfetch", subject: "https://docs.example", decision: "allow" }),
          JSON.stringify({ kind: "guard_decision", host: "gnomon", role: "implement", tool: "bash", command: "npm test", decision: "allow" }),
          JSON.stringify({ kind: "guard_decision", host: "claude-code", role: "implement", tool: "write", path: "services/payments/charge.ts", decision: "allow" }),
          JSON.stringify({ kind: "guard_decision", host: "cursor", role: "reviewer", tool: "edit", path: "packages/auth/login.ts", decision: "allow" }),
        ].join("\n") + "\n",
        "utf8"
      );

      const calls = loadReplayableAuditCalls(audit);
      expect(calls).toHaveLength(5);

      const current = parsePolicyToml('[sandbox]\nnetwork = true\n[approval]\ndefault = "allow"\n');
      const candidate = parsePolicyToml('[sandbox]\nnetwork = false\n[approval]\ndefault = "allow"\n[governance]\nwrite = "prevent"\n[bash]\ndeny = ["curl"]\n');
      const report = computePolicyImpact(current, candidate, calls);
      expect(report.total_replayed).toBe(5);
      expect(report.tightened).toBe(4);
      expect(report.unchanged).toBe(1);
      expect(report.loosened).toBe(0);
      expect(report.by_harness["claude-code"]?.tightened).toBe(2);
      expect(report.by_harness["cursor"]?.tightened).toBe(2);
      expect(report.by_slice["services/payments"]?.tightened).toBe(1);
      expect(report.by_slice["packages/auth"]?.tightened).toBe(1);
      expect(report.by_slice["(network)"]?.tightened).toBe(1);
      expect(report.by_slice["(shell)"]?.unchanged).toBe(1);
      expect(report.top_affected).toHaveLength(4);

      const sliceReport = computePolicyImpact(current, candidate, calls, 10, {
        filter: { slice: "services/payments" },
      });
      expect(sliceReport.total_replayed).toBe(1);
      expect(sliceReport.tightened).toBe(1);
      expect(sliceReport.filter?.slice).toBe("services/payments");
      expect(sliceReport.top_affected[0]?.slice).toBe("services/payments");
      expect(Object.keys(sliceReport.by_slice)).toEqual(["services/payments"]);

      const harnessRoleReport = computePolicyImpact(current, candidate, calls, 10, {
        filter: { harness: "cursor", role: "reviewer" },
      });
      expect(harnessRoleReport.total_replayed).toBe(1);
      expect(harnessRoleReport.top_affected[0]?.slice).toBe("packages/auth");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
